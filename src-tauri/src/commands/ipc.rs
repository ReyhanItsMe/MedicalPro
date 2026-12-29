use std::{io::Write, path::PathBuf, sync::Arc};

use base64::{engine::general_purpose::STANDARD as B64, Engine};
use serde_json::Value;
use tauri::{AppHandle, State};
use tauri_plugin_dialog::{DialogExt, FilePath};
use tauri_plugin_fs::{FsExt, OpenOptions};

use crate::{
    core::Core,
    error::{AppError, AppResult},
};

#[tauri::command]
pub async fn core_invoke(
    core: State<'_, Arc<Core>>,
    cmd: String,
    args: Value,
    request_id: Option<String>,
) -> AppResult<Value> {
    core.inner().clone().invoke(&cmd, args, request_id).await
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
    let bytes = B64.decode(data).map_err(|e| AppError::Internal(e.to_string()))?;
    let Some(path) = app.dialog().file().set_file_name(name).blocking_save_file() else {
        return Ok(false);
    };
    write_to(&app, path, &bytes)?;
    Ok(true)
}

#[tauri::command]
pub async fn save_backup(app: AppHandle, core: State<'_, Arc<Core>>) -> AppResult<bool> {
    let core = core.inner().clone();
    let (name, bytes) = core.backup_bytes()?;
    let Some(path) = app.dialog().file().set_file_name(name).blocking_save_file() else {
        return Ok(false);
    };
    write_to(&app, path, &bytes)?;
    core.mark_backup()?;
    Ok(true)
}

/// Backup Cloud ke Lokal: tarik seluruh data `school_id` dari Supabase, terapkan ke
/// SQLite, lalu simpan `.medpro-backup` seperti backup biasa. Tetap boleh saat GRACE.
#[tauri::command]
pub async fn save_cloud_backup(app: AppHandle, core: State<'_, Arc<Core>>) -> AppResult<bool> {
    let core = core.inner().clone();
    let (name, bytes) = core.cloud_backup_bytes().await?;
    let Some(path) = app.dialog().file().set_file_name(name).blocking_save_file() else {
        return Ok(false);
    };
    write_to(&app, path, &bytes)?;
    core.mark_backup()?;
    Ok(true)
}

#[tauri::command]
pub async fn restore_backup(app: AppHandle, core: State<'_, Arc<Core>>) -> AppResult<bool> {
    let core = core.inner().clone();
    core.can_restore()?;
    let Some(path) = app.dialog().file().blocking_pick_file() else {
        return Ok(false);
    };
    let mut o = OpenOptions::new();
    o.read(true);
    let mut src = app.fs().open(path, o)?;
    let tmp: PathBuf = core.temp_path("restore-upload.zip");
    std::io::copy(&mut src, &mut std::fs::File::create(&tmp)?)?;
    let res = core.restore(&tmp).await;
    let _ = std::fs::remove_file(&tmp);
    res?;
    Ok(true)
}
