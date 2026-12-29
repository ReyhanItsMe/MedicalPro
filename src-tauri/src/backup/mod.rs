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

/// Batas keras saat mengekstrak arsip (anti "zip bomb"): satu entry maksimal 512 MB,
/// total hasil ekstraksi maksimal 2 GB, dan jumlah entry maksimal 20.000. Arsip
/// sekolah normal jauh di bawah angka ini (database + foto ≤1 MB per file).
const MAX_ENTRY: u64 = 512 * 1024 * 1024;
const MAX_TOTAL: u64 = 2 * 1024 * 1024 * 1024;
const MAX_ENTRIES: usize = 20_000;
/// `manifest.json` hanya berisi beberapa field; file besar berarti arsip aneh.
const MAX_MANIFEST: u64 = 16 * 1024;

/// Isi `manifest.json` yang wajib ada di setiap arsip MedicalPro.
#[derive(serde::Deserialize)]
struct Manifest {
    app: String,
    format: u32,
}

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
    if z.len() > MAX_ENTRIES {
        return Err(bad());
    }
    let mut raw = String::new();
    {
        let mut f = z.by_name("manifest.json").map_err(|_| bad())?;
        if f.size() > MAX_MANIFEST {
            return Err(bad());
        }
        f.take(MAX_MANIFEST)
            .read_to_string(&mut raw)
            .map_err(|_| bad())?;
    }
    // Validasi manifest dengan parsing JSON sungguhan: `contains("MedicalPro")`
    // bisa lolos hanya karena teks itu muncul di tempat lain.
    let manifest: Manifest = serde_json::from_str(&raw).map_err(|_| bad())?;
    if manifest.app != "MedicalPro" || manifest.format != 1 {
        return Err(bad());
    }
    let mut total: u64 = 0;
    for i in 0..z.len() {
        let mut f = z.by_index(i)?;
        // zip 9: `name()` mengembalikan Result<Cow<str>, ZipError>.
        let name = f.name().map_err(|_| bad())?.to_string();
        let dest = match name.strip_prefix("photos/") {
            Some(p) if is_safe_name(p) => stage.join("photos").join(p),
            None if name == DB_NAME => stage.join(DB_NAME),
            _ => continue,
        };
        // Batas per entry DAN batas total: banyak entry kecil pun bisa menghabiskan
        // penyimpanan perangkat.
        if f.size() > MAX_ENTRY {
            return Err(bad());
        }
        total = total.saturating_add(f.size());
        if total > MAX_TOTAL {
            return Err(AppError::Business(
                "Isi backup terlalu besar untuk dipulihkan di perangkat ini".into(),
            ));
        }
        std::io::copy(
            &mut f.by_ref().take(MAX_ENTRY),
            &mut fs::File::create(dest)?,
        )?;
    }
    let path = stage.join(DB_NAME);
    if !path.is_file() {
        return Err(bad());
    }
    let c = db::open(&path).map_err(|e| {
        if matches!(e, AppError::Business(_)) {
            e
        } else {
            bad()
        }
    })?;
    let check: String = c.query_row("PRAGMA integrity_check", [], |r| r.get(0))?;
    if check != "ok" || db::account::get(&c)?.is_none() {
        return biz("Backup rusak atau tidak berisi Akun Pusat");
    }
    c.execute("UPDATE connected_sessions SET is_revoked = 1", [])?;
    // Kunci lisensi di dalam backup TIDAK pernah dipakai: lisensi terikat perangkat
    // ini, dan `core::restore` memasang kembali kunci perangkat setelah penukaran.
    c.execute(
        "DELETE FROM app_settings WHERE key = ?1",
        [crate::license::LICENSE_SETTING_KEY],
    )?;
    // Kembali ke satu file agar bisa dipindah tanpa -wal/-shm.
    c.pragma_update(None, "journal_mode", "DELETE")?;
    Ok(())
}

/// Membaca nama sekolah dari sebuah file database (dipakai sebelum menimpa data aktif).
pub fn read_school_name(db_path: &Path) -> AppResult<String> {
    let c = db::open(db_path)?;
    let name: String = c.query_row("SELECT school_name FROM school_account", [], |r| r.get(0)).map_err(|_| {
        AppError::Business("File backup tidak memuat Akun Pusat/nama sekolah".into())
    })?;
    if name.trim().is_empty() {
        return biz("Nama sekolah di dalam backup kosong");
    }
    Ok(name)
}

/// Menolak restore bila lisensi aktif di perangkat ini diterbitkan untuk sekolah
/// lain daripada sekolah di dalam file backup.
pub fn ensure_same_school(active_license_school: Option<&str>, backup_school: &str) -> AppResult<()> {
    let Some(lic) = active_license_school.filter(|s| !s.trim().is_empty()) else {
        return Ok(());
    };
    if !crate::license::school_matches(lic, backup_school) {
        return biz(format!(
            "Backup ini milik \"{backup_school}\", sedangkan lisensi aktif di perangkat ini untuk \"{lic}\". \
             Restore dibatalkan supaya data sekolah lain tidak menimpa data Anda."
        ));
    }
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

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_db(school: Option<&str>) -> (std::path::PathBuf, std::path::PathBuf) {
        let dir = std::env::temp_dir().join(format!("medpro-backup-{}", crate::utils::random_token()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join(DB_NAME);
        let c = db::open(&path).unwrap();
        if let Some(name) = school {
            c.execute(
                "INSERT INTO school_account(id, school_name, school_level, username, password_hash, academic_year, created_at)
                 VALUES (1, ?1, 'SMK', 'demouks', 'x', '2026/2027', '2026-12-29T07:00:00')",
                [name],
            )
            .unwrap();
        }
        drop(c);
        (dir, path)
    }

    #[test]
    fn reads_school_name_from_backup_database() {
        let (dir, path) = temp_db(Some("SMK Almarwah Pamengpeuk"));
        assert_eq!(read_school_name(&path).unwrap(), "SMK Almarwah Pamengpeuk");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn rejects_restore_from_other_school_when_license_active() {
        let err = ensure_same_school(Some("SMK Almarwah Pamengpeuk"), "SMA Harapan Bangsa").unwrap_err();
        assert!(err.to_string().contains("Restore dibatalkan"), "err: {err}");
    }

    #[test]
    fn allows_restore_for_same_school_written_differently() {
        assert!(ensure_same_school(Some("SMK Al-Marwah Pamengpeuk"), "SMK Almarwah Pamengpeuk").is_ok());
        // Tanpa lisensi aktif: restore bebas.
        assert!(ensure_same_school(None, "Sekolah Apa Saja").is_ok());
    }
}
