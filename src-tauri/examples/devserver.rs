//! Menjalankan inti Rust + frontend `dist/` di browser biasa untuk pengujian UI.
//! Hanya untuk pengembangan: endpoint /dev tidak berautentikasi dan terikat ke loopback.
//! Pakai: cargo run --no-default-features --example devserver -- <folder-data> <port>
use std::{convert::Infallible, path::PathBuf, sync::Arc};

use axum::{
    body::Bytes,
    extract::{DefaultBodyLimit, State},
    response::sse::{Event, Sse},
    routing::{get, post},
    Json, Router,
};
use medicalpro_lib::{core::Core, error::AppResult};
use serde_json::{json, Value};
use tokio_stream::{wrappers::BroadcastStream, Stream, StreamExt};

type S = State<Arc<Core>>;

async fn invoke(State(c): S, Json(b): Json<Value>) -> AppResult<Json<Value>> {
    let rid = b["request_id"].as_str().map(String::from);
    c.invoke(b["cmd"].as_str().unwrap_or(""), b["args"].clone(), rid).await.map(Json)
}

async fn events(State(c): S) -> Sse<impl Stream<Item = Result<Event, Infallible>>> {
    Sse::new(BroadcastStream::new(c.subscribe()).filter_map(|e| e.ok()).map(|e| Ok(Event::default().data(e.to_string()))))
}

async fn backup(State(c): S) -> AppResult<Vec<u8>> {
    let (_, b) = c.backup_bytes()?;
    c.mark_backup()?;
    Ok(b)
}

async fn restore(State(c): S, body: Bytes) -> AppResult<Json<Value>> {
    let p = c.temp_path("restore-upload.zip");
    std::fs::write(&p, &body)?;
    let r = c.restore(&p).await;
    let _ = std::fs::remove_file(&p);
    r?;
    Ok(Json(json!(true)))
}

#[tokio::main]
async fn main() {
    let mut args = std::env::args().skip(1);
    let dir = PathBuf::from(args.next().expect("folder data"));
    let port: u16 = args.next().and_then(|p| p.parse().ok()).unwrap_or(1430);
    let core = Core::new(&dir).expect("core");
    tokio::spawn(core.clone().run_background());
    let dist = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../dist");
    let app = Router::new()
        .route("/dev/invoke", post(invoke))
        .route("/dev/events", get(events))
        .route("/dev/backup", get(backup))
        .route("/dev/restore", post(restore))
        .layer(DefaultBodyLimit::max(200 * 1024 * 1024))
        .with_state(core)
        .fallback_service(tower_http::services::ServeDir::new(dist));
    let l = tokio::net::TcpListener::bind(("127.0.0.1", port)).await.expect("bind");
    println!("http://127.0.0.1:{port}");
    axum::serve(l, app).await.expect("serve");
}
