use std::{
    io::{Read, Write},
    path::PathBuf,
    sync::Arc,
    time::Duration,
};

use base64::{engine::general_purpose::STANDARD as B64, Engine};
use serde_json::Value;
use tauri::{AppHandle, State};
use tauri_plugin_dialog::{DialogExt, FilePath};
use tauri_plugin_fs::{FsExt, OpenOptions};

use crate::{
    core::{Core, Mode},
    error::{AppError, AppResult},
    utils::random_token,
};

/// Batas ukuran berkas yang boleh lewat IPC (impor/ekspor/backup): 512 MB.
/// Backup sekolah wajar jauh di bawah ini (database + foto ≤1 MB per file).
const MAX_FILE_BYTES: usize = 512 * 1024 * 1024;

/// Jaring pengaman IPC: sebuah perintah tidak boleh menghilang tanpa jawaban.
///
/// Kalau future perintah panik, task-nya mati dan kanal jawaban IPC ikut putus:
/// WebView lalu menunggu selamanya (gejalanya "tidak menjawab dalam 20 detik"
/// padahal penyebabnya bukan jaringan). Karena itu setiap perintah dijalankan di
/// task terpisah, lalu hasilnya ditunggu dengan batas waktu. Panic dan perintah
/// yang menggantung sama-sama berubah menjadi galat terstruktur `{kind, message}`.
const IPC_GUARD: Duration = Duration::from_secs(45);

fn panic_message(e: Box<dyn std::any::Any + Send>) -> String {
    if let Some(s) = e.downcast_ref::<&str>() {
        (*s).to_string()
    } else if let Some(s) = e.downcast_ref::<String>() {
        s.clone()
    } else {
        "panic tanpa pesan".into()
    }
}

#[tauri::command]
pub async fn core_invoke(
    core: State<'_, Arc<Core>>,
    cmd: String,
    args: Value,
    request_id: Option<String>,
) -> AppResult<Value> {
    let name = cmd.clone();
    let core = core.inner().clone();
    let task = tokio::spawn(async move { core.invoke(&cmd, args, request_id).await });
    match tokio::time::timeout(IPC_GUARD, task).await {
        Ok(Ok(hasil)) => hasil,
        // Panic di dalam perintah: laporkan sebagai galat, jangan biarkan IPC diam.
        Ok(Err(e)) if e.is_panic() => {
            let detail = panic_message(e.into_panic());
            eprintln!("[ipc] panic pada {name}: {detail}");
            Err(AppError::Internal(format!(
                "Perintah {name} gagal diproses di perangkat ({detail}). Coba lagi; \
                 bila berulang, kirim pesan ini ke admin."
            )))
        }
        Ok(Err(_)) => Err(AppError::Internal(format!("Perintah {name} dihentikan sebelum selesai."))),
        Err(_) => {
            eprintln!("[ipc] {name} melewati batas {} detik", IPC_GUARD.as_secs());
            Err(AppError::Network(format!(
                "Perintah {name} tidak selesai dalam {} detik. Periksa koneksi lalu coba lagi.",
                IPC_GUARD.as_secs()
            )))
        }
    }
}

/// Nama berkas aman untuk dialog simpan: buang pemisah path dan karakter kendali
/// supaya nama kiriman tidak bisa dipakai menulis ke luar folder pilihan pengguna.
fn safe_file_name(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .filter(|c| {
            !matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|') && !c.is_control()
        })
        .collect();
    let trimmed = cleaned.trim().trim_matches('.').trim();
    if trimmed.is_empty() {
        "MedicalPro".to_string()
    } else {
        trimmed.chars().take(120).collect()
    }
}

/// Lewat plugin fs supaya URI `content://` Android juga bisa ditulis.
fn write_to(app: &AppHandle, path: FilePath, bytes: &[u8]) -> AppResult<()> {
    let mut o = OpenOptions::new();
    o.write(true).create(true).truncate(true);
    let mut f = app.fs().open(path, o)?;
    f.write_all(bytes)?;
    f.flush()?;
    Ok(())
}

/// Mengembalikan false bila pengguna membatalkan dialog.
#[tauri::command]
pub async fn save_file(app: AppHandle, name: String, data: String) -> AppResult<bool> {
    let bytes = B64
        .decode(data)
        .map_err(|e| AppError::Internal(e.to_string()))?;
    if bytes.len() > MAX_FILE_BYTES {
        return Err(AppError::Business(
            "Berkas terlalu besar untuk disimpan (maksimal 512 MB)".into(),
        ));
    }
    let name = safe_file_name(&name);
    // Dialog & penulisan berkas bersifat blocking: jalankan di thread blocking agar
    // tidak menahan runtime async (UI tetap responsif).
    tauri::async_runtime::spawn_blocking(move || {
        let Some(path) = app.dialog().file().set_file_name(name).blocking_save_file() else {
            return Ok(false);
        };
        write_to(&app, path, &bytes)?;
        Ok(true)
    })
    .await
    .map_err(|e| AppError::Internal(e.to_string()))?
}

#[tauri::command]
pub async fn save_backup(app: AppHandle, core: State<'_, Arc<Core>>) -> AppResult<bool> {
    let core = core.inner().clone();
    // Periksa mode lebih dulu: Client tidak boleh membuat/menimpa backup sekolah.
    if core.mode() != Mode::Host {
        return Err(AppError::Business(
            "Backup hanya bisa dibuat dari perangkat Akun Pusat".into(),
        ));
    }
    let (name, bytes) = core.backup_bytes()?;
    let name = safe_file_name(&name);
    tauri::async_runtime::spawn_blocking(move || {
        let Some(path) = app.dialog().file().set_file_name(name).blocking_save_file() else {
            return Ok(false);
        };
        write_to(&app, path, &bytes)?;
        core.mark_backup()?;
        Ok(true)
    })
    .await
    .map_err(|e| AppError::Internal(e.to_string()))?
}

/// Backup Cloud ke Lokal: tarik seluruh data `school_id` dari Supabase, terapkan ke
/// SQLite, lalu simpan `.medpro-backup` seperti backup biasa. Tetap boleh saat GRACE.
#[tauri::command]
pub async fn save_cloud_backup(app: AppHandle, core: State<'_, Arc<Core>>) -> AppResult<bool> {
    let core = core.inner().clone();
    if core.mode() != Mode::Host {
        return Err(AppError::Business(
            "Backup Cloud hanya bisa dibuat dari perangkat Akun Pusat".into(),
        ));
    }
    let (name, bytes) = core.cloud_backup_bytes().await?;
    let name = safe_file_name(&name);
    tauri::async_runtime::spawn_blocking(move || {
        let Some(path) = app.dialog().file().set_file_name(name).blocking_save_file() else {
            return Ok(false);
        };
        write_to(&app, path, &bytes)?;
        core.mark_backup()?;
        Ok(true)
    })
    .await
    .map_err(|e| AppError::Internal(e.to_string()))?
}

/// Dialog pilih **folder**: seluruh berkas audio di dalamnya menjadi playlist
/// (diurutkan berdasarkan nama). Plugin dialog hanya menyediakan pemilih folder
/// di desktop (`#[cfg(desktop)]`) — di Android command ini mengembalikan kosong
/// dan UI mundur ke `music_pick_files`.
#[tauri::command]
pub async fn music_pick_folder(app: AppHandle) -> AppResult<Vec<String>> {
    #[cfg(desktop)]
    {
        return tauri::async_runtime::spawn_blocking(move || -> AppResult<Vec<String>> {
            const AUDIO: [&str; 6] = ["mp3", "wav", "ogg", "oga", "m4a", "flac"];
            let picked = app.dialog().file().blocking_pick_folder();
            let Some(FilePath::Path(dir)) = picked else {
                // Batal, atau URI `content://` yang tidak bisa dibaca sebagai folder.
                return Ok(Vec::new());
            };
            let mut out: Vec<String> = Vec::new();
            for ent in std::fs::read_dir(&dir)? {
                let ent = ent?;
                if !ent.file_type()?.is_file() {
                    continue;
                }
                let nama = ent.file_name().to_string_lossy().into_owned();
                let ext = nama.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
                if AUDIO.contains(&ext.as_str()) {
                    out.push(ent.path().to_string_lossy().into_owned());
                }
            }
            out.sort();
            Ok(out)
        })
        .await
        .map_err(|e| AppError::Internal(e.to_string()))?;
    }

    #[cfg(mobile)]
    {
        let _ = app;
        Ok(Vec::new())
    }
}

/// Dialog pilih **beberapa** berkas musik (.mp3/.wav/.ogg/.m4a) untuk playlist
/// musik latar. Mengembalikan daftar path/URI (false/daftar kosong bila batal).
#[tauri::command]
pub async fn music_pick_files(app: AppHandle) -> AppResult<Vec<String>> {
    tauri::async_runtime::spawn_blocking(move || -> AppResult<Vec<String>> {
        let picked = app
            .dialog()
            .file()
            .add_filter("Audio", &["mp3", "wav", "ogg", "m4a"])
            .blocking_pick_files();
        let list = picked
            .unwrap_or_default()
            .into_iter()
            .map(|f| match f {
                FilePath::Url(u) => u.to_string(),
                FilePath::Path(p) => p.to_string_lossy().into_owned(),
            })
            .collect();
        Ok(list)
    })
    .await
    .map_err(|e| AppError::Internal(e.to_string()))?
}

/// Membaca satu berkas musik terpilih menjadi base64 `data:` URL agar bisa
/// diputar `<audio>` di WebView (dukung `content://` Android lewat plugin fs).
/// Berkas dibatasi 20 MB per lagu; ekstensi dibatasi format audio umum.
#[tauri::command]
pub async fn music_read(app: AppHandle, path: String) -> AppResult<String> {
    let ok_ext = ["mp3", "wav", "ogg", "oga", "m4a", "flac"];
    let ext = path.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    if !ok_ext.contains(&ext.as_str()) {
        return Err(AppError::Business("Format audio tidak didukung (gunakan mp3/wav/ogg/m4a/flac)".into()));
    }
    // Dialog OS memang hanya menitipkan path berkas yang dipilih pengguna; tetap
    // tolak bentuk path mencurigakan sebagai pengaman tambahan.
    if path.contains("..") {
        return Err(AppError::Business("Path musik tidak valid".into()));
    }
    let fp = if path.contains("://") {
        url::Url::parse(&path).map(FilePath::Url).map_err(|e| AppError::Internal(e.to_string()))?
    } else {
        FilePath::Path(PathBuf::from(&path))
    };
    tauri::async_runtime::spawn_blocking(move || -> AppResult<String> {
        let mut o = OpenOptions::new();
        o.read(true);
        let mut f = app.fs().open(fp, o)?;
        let mut buf: Vec<u8> = Vec::new();
        std::io::Read::by_ref(&mut f)
            .take(20 * 1024 * 1024 + 1)
            .read_to_end(&mut buf)?;
        if buf.len() > 20 * 1024 * 1024 {
            return Err(AppError::Business("Berkas musik terlalu besar (maksimal 20 MB)".into()));
        }
        Ok(B64.encode(buf))
    })
    .await
    .map_err(|e| AppError::Internal(e.to_string()))?
}

#[tauri::command]
pub async fn restore_backup(app: AppHandle, core: State<'_, Arc<Core>>) -> AppResult<bool> {
    let core = core.inner().clone();
    core.can_restore()?;
    // Nama berkas sementara unik: dua pemulihan berurutan (atau sisa berkas lama)
    // tidak boleh saling menimpa.
    let tmp: PathBuf = core.temp_path(&format!("restore-{}.zip", &random_token()[..12]));
    // Membaca berkas (bisa dari `content://` Android) bersifat blocking.
    let picked = tauri::async_runtime::spawn_blocking(move || -> AppResult<Option<Vec<u8>>> {
        let Some(path) = app.dialog().file().blocking_pick_file() else {
            return Ok(None);
        };
        let mut o = OpenOptions::new();
        o.read(true);
        let mut src = app.fs().open(path, o)?;
        let mut buf: Vec<u8> = Vec::new();
        // Baca maksimal satu byte di atas batas agar berkas kebesaran bisa ditolak
        // tanpa menghabiskan memori perangkat.
        // `by_ref` harus eksplisit dari `Read`: berkas plugin fs juga mengimplementasi `Write`.
        std::io::Read::by_ref(&mut src)
            .take(MAX_FILE_BYTES as u64 + 1)
            .read_to_end(&mut buf)?;
        Ok(Some(buf))
    })
    .await
    .map_err(|e| AppError::Internal(e.to_string()))??;
    let Some(bytes) = picked else {
        return Ok(false);
    };
    if bytes.len() > MAX_FILE_BYTES {
        return Err(AppError::Business(
            "Berkas backup terlalu besar (maksimal 512 MB)".into(),
        ));
    }
    let path = tmp.clone();
    tauri::async_runtime::spawn_blocking(move || std::fs::write(&path, &bytes))
        .await
        .map_err(|e| AppError::Internal(e.to_string()))??;
    let res = core.restore(&tmp).await;
    let _ = std::fs::remove_file(&tmp);
    res?;
    Ok(true)
}

#[cfg(test)]
mod uji {
    use super::*;

    #[test]
    fn nama_berkas_berbahaya_dibersihkan() {
        assert_eq!(safe_file_name("../../etc/passwd"), "etcpasswd", "pemisah path dibuang lalu titik tepi dipangkas");
        assert_eq!(safe_file_name("laporan: v1?.pdf"), "laporan v1.pdf");
        assert_eq!(safe_file_name("lagu\u{0000}.mp3"), "lagu.mp3", "karakter kendali dibuang");
        assert_eq!(safe_file_name("..."), "MedicalPro", "nama kosong setelah dibersihkan pakai bawaan");
        assert_eq!(safe_file_name("  ..  "), "MedicalPro");
        assert_eq!(safe_file_name("tap.dots.name"), "tap.dots.name", "titik di tengah tetap");
    }

    #[test]
    fn panic_string_dan_string_heap_sama_dibaca() {
        let s: Box<dyn std::any::Any + Send> = Box::new("panic literal");
        assert_eq!(panic_message(s), "panic literal");
        let s: Box<dyn std::any::Any + Send> = Box::new("panic heap".to_string());
        assert_eq!(panic_message(s), "panic heap");
        let s: Box<dyn std::any::Any + Send> = Box::new(42i32);
        assert_eq!(panic_message(s), "panic tanpa pesan");
    }
}
