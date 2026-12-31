pub mod backup;
pub mod cloud;
pub mod updates;
pub mod commands;
pub mod core;
pub mod db;
pub mod error;
pub mod license;
pub mod network;
pub mod utils;

#[cfg(feature = "app")]
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    use tauri::{Emitter, Manager};

    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init());
    #[cfg(mobile)]
    let builder = builder.plugin(tauri_plugin_barcode_scanner::init());
    builder
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            let core = core::Core::new(&dir).map_err(|e| e.to_string())?;
            app.manage(core.clone());
            let handle = app.handle().clone();
            let mut events = core.subscribe();
            tauri::async_runtime::spawn(async move {
                use tokio::sync::broadcast::error::RecvError;
                loop {
                    match events.recv().await {
                        Ok(ev) => drop(handle.emit("medpro", ev)),
                        Err(RecvError::Lagged(_)) => {}
                        Err(RecvError::Closed) => break,
                    }
                }
            });
            tauri::async_runtime::spawn(core.run_background());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::ipc::core_invoke,
            commands::ipc::save_file,
            commands::ipc::save_backup,
            commands::ipc::save_cloud_backup,
            commands::ipc::restore_backup,
            commands::ipc::music_pick_folder,
            commands::ipc::music_pick_files,
            commands::ipc::music_read
        ])
        .run(tauri::generate_context!())
        .expect("gagal menjalankan MedicalPro");
}
