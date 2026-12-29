//! Export/import arsip .zip / .medpro-backup berisi snapshot SQLite + foto.
use std::{
    fs,
    io::{Cursor, Read, Write},
    path::Path,
};

use rusqlite::Connection;
use serde_json::json;
use zip::{write::SimpleFileOptions, CompressionMethod, ZipArchive, ZipWriter};

use crate::{
    db,
    error::{biz, AppError, AppResult},
    utils::{image::is_safe_name, now_str},
};

pub const DB_NAME: &str = "medicalpro.db";
const MAX_ENTRY: u64 = 2 * 1024 * 1024 * 1024;

pub fn create(c: &Connection, photos: &Path, tmp: &Path) -> AppResult<Vec<u8>> {
    // VACUUM INTO menghasilkan snapshot konsisten walau WAL masih aktif.
    let _ = fs::remove_file(tmp);
    c.execute("VACUUM INTO ?1", [tmp.to_string_lossy()])?;
    let snapshot = fs::read(tmp);
    let _ = fs::remove_file(tmp);
    let mut z = ZipWriter::new(Cursor::new(Vec::new()));
    let deflate = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
    let store = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
    z.start_file("manifest.json", deflate)?;
    z.write_all(json!({ "app": "MedicalPro", "format": 1, "created_at": now_str() }).to_string().as_bytes())?;
    z.start_file(DB_NAME, deflate)?;
    z.write_all(&snapshot?)?;
    if photos.is_dir() {
        for e in fs::read_dir(photos)? {
            let e = e?;
            let name = e.file_name().to_string_lossy().into_owned();
            if e.file_type()?.is_file() && is_safe_name(&name) {
                z.start_file(format!("photos/{name}"), store)?;
                z.write_all(&fs::read(e.path())?)?;
            }
        }
    }
    Ok(z.finish()?.into_inner())
}

/// Mengekstrak & memvalidasi arsip ke `stage`. Data aktif belum disentuh di tahap ini.
pub fn unpack(archive: &Path, stage: &Path) -> AppResult<()> {
    let _ = fs::remove_dir_all(stage);
    fs::create_dir_all(stage.join("photos"))?;
    let bad = || AppError::Business("File bukan backup MedicalPro yang valid".into());
    let mut z = ZipArchive::new(fs::File::open(archive)?).map_err(|_| bad())?;
    let mut manifest = String::new();
    z.by_name("manifest.json").map_err(|_| bad())?.take(10_000).read_to_string(&mut manifest).map_err(|_| bad())?;
    if !manifest.contains("\"MedicalPro\"") {
        return Err(bad());
    }
    for i in 0..z.len() {
        let mut f = z.by_index(i)?;
        // zip 9: `name()` mengembalikan Result<Cow<str>, ZipError>.
        let name = f.name().map_err(|_| bad())?.to_string();
        let dest = match name.strip_prefix("photos/") {
            Some(p) if is_safe_name(p) => stage.join("photos").join(p),
            None if name == DB_NAME => stage.join(DB_NAME),
            _ => continue,
        };
        if f.size() > MAX_ENTRY {
            return Err(bad());
        }
        std::io::copy(&mut f.by_ref().take(MAX_ENTRY), &mut fs::File::create(dest)?)?;
    }
    let path = stage.join(DB_NAME);
    if !path.is_file() {
        return Err(bad());
    }
    let c = db::open(&path).map_err(|e| if matches!(e, AppError::Business(_)) { e } else { bad() })?;
    let check: String = c.query_row("PRAGMA integrity_check", [], |r| r.get(0))?;
    if check != "ok" || db::account::get(&c)?.is_none() {
        return biz("Backup rusak atau tidak berisi Akun Pusat");
    }
    c.execute("UPDATE connected_sessions SET is_revoked = 1", [])?;
    // Kembali ke satu file agar bisa dipindah tanpa -wal/-shm.
    c.pragma_update(None, "journal_mode", "DELETE")?;
    Ok(())
}

fn remove_db(dir: &Path) {
    for s in ["", "-wal", "-shm"] {
        let _ = fs::remove_file(dir.join(format!("{DB_NAME}{s}")));
    }
}

/// Menukar data aktif dengan hasil `unpack`. Koneksi lama harus sudah ditutup.
/// Bila penukaran gagal, data lama dikembalikan.
pub fn swap(dir: &Path, stage: &Path) -> AppResult<()> {
    let old = dir.join("before-restore");
    let _ = fs::remove_dir_all(&old);
    fs::create_dir_all(&old)?;
    let names = [DB_NAME, "medicalpro.db-wal", "medicalpro.db-shm", "photos"];
    for n in names {
        if dir.join(n).exists() {
            fs::rename(dir.join(n), old.join(n))?;
        }
    }
    let moved = fs::rename(stage.join(DB_NAME), dir.join(DB_NAME))
        .and_then(|()| fs::rename(stage.join("photos"), dir.join("photos")));
    if let Err(e) = moved {
        remove_db(dir);
        let _ = fs::remove_dir_all(dir.join("photos"));
        for n in names {
            let _ = fs::rename(old.join(n), dir.join(n));
        }
        return Err(e.into());
    }
    let _ = fs::remove_dir_all(stage);
    Ok(())
}
