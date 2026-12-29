//! Server HTTP + WebSocket lokal, hanya hidup pada mode Host.
use std::{
    collections::HashMap,
    net::{IpAddr, SocketAddr},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

use axum::{
    extract::{
        ws::{Message, WebSocket, WebSocketUpgrade},
        ConnectInfo, DefaultBodyLimit, State,
    },
    http::{header::AUTHORIZATION, HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use serde_json::{json, Value};
use tokio::{net::TcpListener, sync::watch, task::JoinHandle};

use crate::{
    core::Core,
    error::{AppError, AppResult},
    utils::args::Args,
};

const MAX_FAILURES: u32 = 5;
const LOCKOUT: Duration = Duration::from_secs(60);

#[derive(Clone)]
struct Srv {
    core: Arc<Core>,
    stop: watch::Receiver<bool>,
    failures: Arc<Mutex<HashMap<IpAddr, (u32, Instant)>>>,
}

pub struct Handle {
    pub port: u16,
    stop: watch::Sender<bool>,
    task: JoinHandle<()>,
}

impl Handle {
    pub async fn stop(self) {
        let _ = self.stop.send(true);
        let abort = self.task.abort_handle();
        if tokio::time::timeout(Duration::from_secs(3), self.task).await.is_err() {
            abort.abort();
        }
    }
}

impl IntoResponse for AppError {
    fn into_response(self) -> Response {
        let code = match self {
            Self::Business(_) => StatusCode::UNPROCESSABLE_ENTITY,
            Self::Unauthorized(_) => StatusCode::UNAUTHORIZED,
            Self::Network(_) => StatusCode::BAD_GATEWAY,
            Self::Internal(_) => StatusCode::INTERNAL_SERVER_ERROR,
        };
        (code, Json(json!({ "kind": self.kind(), "message": self.to_string() }))).into_response()
    }
}

pub async fn start(core: Arc<Core>, port: u16) -> AppResult<Handle> {
    let listener = TcpListener::bind(("0.0.0.0", port)).await.map_err(|e| {
        AppError::Business(format!(
            "Nomor jaringan {port} tidak bisa dipakai ({e}). Pilih nomor lain di Pengaturan."
        ))
    })?;
    let port = listener.local_addr()?.port();
    let (stop, rx) = watch::channel(false);
    let srv = Srv { core, stop: rx.clone(), failures: Arc::default() };
    let app = Router::new()
        // Login hanya mengirim username/password/nama perangkat: batas kecil khusus
        // untuk rute ini supaya payload raksasa tidak pernah diparse.
        .route(
            "/api/login",
            post(login).layer(DefaultBodyLimit::max(8 * 1024)),
        )
        .route("/api/rpc", post(rpc))
        .route("/api/ws", get(ws))
        .layer(DefaultBodyLimit::max(20 * 1024 * 1024))
        .with_state(srv);
    let mut done = rx;
    let task = tokio::spawn(async move {
        let _ = axum::serve(listener, app.into_make_service_with_connect_info::<SocketAddr>())
            .with_graceful_shutdown(async move {
                let _ = done.wait_for(|s| *s).await;
            })
            .await;
    });
    Ok(Handle { port, stop, task })
}

async fn login(State(s): State<Srv>, ConnectInfo(addr): ConnectInfo<SocketAddr>, Json(b): Json<Value>) -> AppResult<Json<Value>> {
    let ip = addr.ip();
    {
        let mut f = s.failures.lock().unwrap_or_else(|e| e.into_inner());
        f.retain(|_, v| v.1.elapsed() < LOCKOUT);
        if f.get(&ip).is_some_and(|v| v.0 >= MAX_FAILURES) {
            return Err(AppError::Business("Terlalu banyak percobaan. Coba lagi dalam 1 menit.".into()));
        }
    }
    let (user, dev) = (b.text("username").unwrap_or_default(), b.text("device_name").unwrap_or_else(|| "Perangkat".into()));
    let pw = b.get("password").and_then(Value::as_str).unwrap_or("").to_string();
    let core = s.core.clone();
    let out =
        tokio::task::spawn_blocking(move || core.open_session(&user, &pw, &dev, &ip.to_string()))
            .await?;
    {
        let mut f = s.failures.lock().unwrap_or_else(|e| e.into_inner());
        if out.is_ok() {
            // Login berhasil: hitungan gagal IP ini direset supaya percobaan lama
            // tidak membuat perangkat terkunci pada login berikutnya.
            f.remove(&ip);
        } else {
            let e = f.entry(ip).or_insert((0, Instant::now()));
            *e = (e.0 + 1, Instant::now());
        }
    }
    out.map(Json)
}

/// Token diverifikasi pada setiap permintaan. Mengembalikan nama perangkat.
async fn auth(s: &Srv, h: &HeaderMap) -> AppResult<String> {
    let token = h
        .get(AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "))
        .ok_or_else(|| AppError::Unauthorized("Sesi berakhir. Silakan masuk kembali.".into()))?
        .to_string();
    let core = s.core.clone();
    tokio::task::spawn_blocking(move || core.check_session(&token)).await?
}

async fn rpc(State(s): State<Srv>, h: HeaderMap, Json(b): Json<Value>) -> AppResult<Json<Value>> {
    let device = auth(&s, &h).await?;
    let cmd = b.text("cmd").unwrap_or_default();
    let args = b.get("args").cloned().unwrap_or(Value::Null);
    s.core.run_local(cmd, args, b.text("request_id"), Some(device)).await.map(Json)
}

async fn ws(State(s): State<Srv>, h: HeaderMap, up: WebSocketUpgrade) -> AppResult<Response> {
    auth(&s, &h).await?;
    Ok(up.on_upgrade(move |sock| ws_loop(s, h, sock)))
}

/// Batas diam satu koneksi WebSocket: Client mengirim ping tiap 10 detik, jadi
/// 90 detik tanpa pesan berarti perangkat sudah hilang dari jaringan.
const WS_IDLE: Duration = Duration::from_secs(90);

async fn ws_loop(s: Srv, h: HeaderMap, mut sock: WebSocket) {
    let mut events = s.core.subscribe();
    let mut stop = s.stop.clone();
    let mut idle = tokio::time::interval(Duration::from_secs(15));
    let mut last_seen = Instant::now();
    loop {
        tokio::select! {
            () = async { let _ = stop.wait_for(|x| *x).await; } => break,
            // Soket yang diam terlalu lama diputus agar koneksi mati tidak
            // menggantung selamanya di daftar sesi Host.
            _ = idle.tick() => {
                if last_seen.elapsed() > WS_IDLE {
                    break;
                }
            }
            ev = events.recv() => match ev {
                Ok(ev) if ev["type"] == "session_revoked" => {
                    if auth(&s, &h).await.is_err() {
                        let _ = sock.send(Message::Text(json!({ "type": "kicked" }).to_string().into())).await;
                        break;
                    }
                }
                Ok(ev) if ev["type"] == "changed" => {
                    if sock.send(Message::Text(ev.to_string().into())).await.is_err() { break }
                }
                Ok(_) => {}
                // Tertinggal terlalu jauh: minta Client memuat ulang semuanya.
                Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => {
                    let _ = sock.send(Message::Text(json!({ "type": "changed", "table": "*" }).to_string().into())).await;
                }
                Err(_) => break,
            },
            msg = sock.recv() => match msg {
                Some(Ok(Message::Text(_))) => {
                    last_seen = Instant::now();
                    if auth(&s, &h).await.is_err() || sock.send(Message::Text("{\"type\":\"pong\"}".into())).await.is_err() { break }
                }
                Some(Ok(Message::Close(_)) | Err(_)) | None => break,
                Some(Ok(_)) => last_seen = Instant::now(),
            },
        }
    }
}
