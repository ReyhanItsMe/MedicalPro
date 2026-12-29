//! Sisi Client: HTTP ke Host, WebSocket real-time, cache baca, dan antrean offline.
use std::{
    path::Path,
    sync::{Arc, Mutex, MutexGuard},
    time::{Duration, Instant},
};

use futures_util::{SinkExt, StreamExt};
use rand::RngExt;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio_tungstenite::tungstenite::{self, client::IntoClientRequest, Message};

use crate::{
    commands::is_read,
    core::Core,
    db::rows,
    error::{AppError, AppResult},
    utils::{args::Args, now_str},
};

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Remote {
    pub ip: String,
    pub port: u16,
    pub username: String,
    pub token: String,
    pub school_name: String,
}

pub struct Client {
    http: reqwest::Client,
    db: Mutex<Connection>,
    connected: Mutex<bool>,
    flushing: tokio::sync::Mutex<()>,
}

fn net(_: reqwest::Error) -> AppError {
    AppError::Network("Akun Pusat tidak terjangkau. Pastikan perangkat berada di jaringan yang sama.".into())
}

impl Client {
    pub fn new(dir: &Path) -> AppResult<Self> {
        let db = Connection::open(dir.join("client.db"))?;
        db.execute_batch(
            "PRAGMA journal_mode = WAL;
             CREATE TABLE IF NOT EXISTS offline_queue (
               id INTEGER PRIMARY KEY AUTOINCREMENT, request_id TEXT NOT NULL UNIQUE, cmd TEXT NOT NULL, args TEXT NOT NULL,
               created_at TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'PENDING', error TEXT);
             CREATE TABLE IF NOT EXISTS read_cache (key TEXT PRIMARY KEY, value TEXT NOT NULL, at TEXT, bytes INTEGER NOT NULL DEFAULT 0);",
        )?;
        // Tabel dari versi lama belum punya kolom `at`/`bytes`.
        let _ = db.execute("ALTER TABLE read_cache ADD COLUMN at TEXT", []);
        let _ = db.execute(
            "ALTER TABLE read_cache ADD COLUMN bytes INTEGER NOT NULL DEFAULT 0",
            [],
        );
        let http = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(3))
            .timeout(Duration::from_secs(15))
            .no_proxy()
            .build()
            .map_err(|e| AppError::Internal(e.to_string()))?;
        Ok(Self { http, db: Mutex::new(db), connected: Mutex::new(false), flushing: tokio::sync::Mutex::new(()) })
    }

    /// Cache baca: satu entri maksimal 256 KB, total maksimal 4 MB, umur 7 hari.
    /// Tanpa batas ini cache bisa menggelembung dan memakan penyimpanan HP.
    const CACHE_MAX_VALUE: i64 = 256 * 1024;
    const CACHE_MAX_TOTAL: i64 = 4 * 1024 * 1024;
    const CACHE_TTL_DAYS: i64 = 7;

    fn db(&self) -> MutexGuard<'_, Connection> {
        self.db.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn is_connected(&self) -> bool {
        *self.connected.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Mengembalikan true bila status berubah.
    fn set_connected(&self, v: bool) -> bool {
        std::mem::replace(&mut *self.connected.lock().unwrap_or_else(|e| e.into_inner()), v) != v
    }

    async fn post(&self, url: String, token: Option<&str>, body: &Value) -> AppResult<Value> {
        let mut rq = self.http.post(url).json(body);
        if let Some(t) = token {
            rq = rq.bearer_auth(t);
        }
        let rs = rq.send().await.map_err(net)?;
        let code = rs.status();
        let v: Value = rs.json().await.map_err(net)?;
        if code.is_success() {
            return Ok(v);
        }
        let msg = v["message"].as_str().unwrap_or("Permintaan ditolak Akun Pusat").to_string();
        Err(match v["kind"].as_str() {
            Some("unauthorized") => AppError::Unauthorized(msg),
            Some("business") => AppError::Business(msg),
            _ => AppError::Internal(msg),
        })
    }

    pub async fn login(&self, address: &str, password: &str, device: &str) -> AppResult<Remote> {
        let (ip, port, username) = super::parse_address(address)?;
        let body = json!({ "username": username, "password": password, "device_name": device });
        let v = self.post(format!("http://{ip}:{port}/api/login"), None, &body).await.map_err(|e| match e {
            AppError::Unauthorized(m) => AppError::Business(m),
            e => e,
        })?;
        let token = v["token"].as_str().ok_or_else(|| AppError::Internal("Balasan login tidak valid".into()))?.to_string();
        // Cache & antrean milik sekolah lain tidak boleh terbawa.
        self.clear()?;
        Ok(Remote { ip, port, username, token, school_name: v["school_name"].as_str().unwrap_or("").into() })
    }

    pub fn clear(&self) -> AppResult<()> {
        self.db().execute_batch("DELETE FROM offline_queue; DELETE FROM read_cache;")?;
        Ok(())
    }

    async fn send(&self, r: &Remote, cmd: &str, args: &Value, rid: Option<&str>) -> AppResult<Value> {
        let body = json!({ "cmd": cmd, "args": args, "request_id": rid });
        self.post(format!("http://{}:{}/api/rpc", r.ip, r.port), Some(&r.token), &body).await
    }

    pub async fn rpc(&self, r: &Remote, cmd: &str, args: Value, rid: Option<String>) -> AppResult<Value> {
        let read = is_read(cmd);
        let key = format!("{cmd}:{args}");
        let cached = || self.cache_get(&key);
        if !self.is_connected() {
            // Jangan membuat pengguna menunggu timeout ketika sudah tahu terputus.
            if read {
                if let Some(v) = cached()? {
                    return Ok(serde_json::from_str(&v)?);
                }
            } else {
                return self.enqueue(cmd, &args, rid);
            }
        }
        match self.send(r, cmd, &args, rid.as_deref()).await {
            Ok(v) => {
                if read && cmd != "stats.report" {
                    self.cache_put(&key, &v.to_string())?;
                }
                Ok(v)
            }
            Err(AppError::Network(m)) if read => match cached()? {
                Some(v) => Ok(serde_json::from_str(&v)?),
                None => Err(AppError::Network(m)),
            },
            // request_id yang sama dipakai ulang, jadi aman walau Host sempat memprosesnya.
            Err(AppError::Network(_)) => self.enqueue(cmd, &args, rid),
            Err(e) => Err(e),
        }
    }

    /// Menyimpan hasil baca ke cache sekaligus merapikan entri lama/beken.
    fn cache_put(&self, key: &str, value: &str) -> AppResult<()> {
        let bytes = value.len() as i64;
        if bytes > Self::CACHE_MAX_VALUE {
            // Payload besar (mis. daftar panjang) tidak di-cache: lebih baik ambil
            // ulang saat online daripada memenuhi penyimpanan.
            return Ok(());
        }
        let c = self.db();
        c.execute(
            "INSERT OR REPLACE INTO read_cache(key, value, at, bytes) VALUES (?1,?2,?3,?4)",
            params![key, value, now_str(), bytes],
        )?;
        // Bersihkan entri kedaluwarsa, lalu bila total masih terlalu besar buang
        // yang paling lama dipakai.
        let cutoff =
            crate::utils::fmt(crate::utils::now() - chrono::Duration::days(Self::CACHE_TTL_DAYS));
        c.execute(
            "DELETE FROM read_cache WHERE at IS NOT NULL AND at < ?1",
            [cutoff],
        )?;
        let total = crate::db::int(&c, "SELECT COALESCE(SUM(bytes), 0) FROM read_cache", [])?;
        if total > Self::CACHE_MAX_TOTAL {
            c.execute(
                "DELETE FROM read_cache WHERE key IN (SELECT key FROM read_cache ORDER BY COALESCE(at, '') LIMIT 50)",
                [],
            )?;
        }
        Ok(())
    }

    /// Memeriksa satu entri cache; entri kedaluwarsa dianggap tidak ada.
    fn cache_get(&self, key: &str) -> AppResult<Option<String>> {
        let cutoff =
            crate::utils::fmt(crate::utils::now() - chrono::Duration::days(Self::CACHE_TTL_DAYS));
        Ok(self
            .db()
            .query_row(
                "SELECT value FROM read_cache WHERE key = ?1 AND (at IS NULL OR at >= ?2)",
                params![key, cutoff],
                |r| r.get(0),
            )
            .optional()?)
    }

    fn enqueue(&self, cmd: &str, args: &Value, rid: Option<String>) -> AppResult<Value> {
        let rid = rid.unwrap_or_else(crate::utils::random_token);
        self.db().execute(
            "INSERT OR IGNORE INTO offline_queue(request_id, cmd, args, created_at) VALUES (?1,?2,?3,?4)",
            params![rid, cmd, args.to_string(), now_str()],
        )?;
        Ok(json!({ "queued": true }))
    }

    pub fn queue(&self) -> AppResult<Vec<Value>> {
        rows(&self.db(), "SELECT id, cmd, args, created_at, status, error FROM offline_queue ORDER BY id", [])
    }

    pub fn queue_count(&self) -> i64 {
        crate::db::int(&self.db(), "SELECT COUNT(*) FROM offline_queue", []).unwrap_or(0)
    }

    pub fn retry(&self) -> AppResult<()> {
        self.db().execute("UPDATE offline_queue SET status='PENDING', error=NULL", [])?;
        Ok(())
    }

    pub fn discard(&self, a: &Value) -> AppResult<()> {
        self.db().execute("DELETE FROM offline_queue WHERE id=?1", [a.need_int("id", "Antrean")?])?;
        Ok(())
    }

    /// Mengirim antrean berurutan. Penolakan aturan bisnis ditandai FAILED agar bisa ditinjau.
    pub async fn flush(&self, core: &Core, r: &Remote) -> AppResult<()> {
        let Ok(_guard) = self.flushing.try_lock() else {
            return Ok(());
        };
        loop {
            let next = rows(&self.db(), "SELECT * FROM offline_queue WHERE status='PENDING' ORDER BY id LIMIT 1", [])?.pop();
            let Some(q) = next else { return Ok(()) };
            let args: Value = serde_json::from_str(q["args"].as_str().unwrap_or("null"))?;
            let res = self.send(r, q["cmd"].as_str().unwrap_or(""), &args, q["request_id"].as_str()).await;
            let id = q["id"].as_i64();
            match res {
                Ok(_) => {
                    self.db().execute("DELETE FROM offline_queue WHERE id=?1", [id])?;
                }
                Err(AppError::Business(m) | AppError::Internal(m)) => {
                    self.db().execute("UPDATE offline_queue SET status='FAILED', error=?1 WHERE id=?2", params![m, id])?;
                }
                // Termasuk `Unauthorized` (sesi tidak berlaku, mis. Host mengganti
                // password): antrean tetap tersimpan, dan pemanggil melepas koneksi
                // sekali saja alih-alih mengulang tiap 10 detik.
                Err(e) => return Err(e),
            }
            core.emit(json!({ "type": "status" }));
        }
    }
}

enum End {
    Lost,
    Kicked,
}

/// Menjaga WebSocket tetap hidup. Saat terputus, jeda mencoba lagi memakai
/// **backoff + jitter** (1s, 2s, 4s, … maksimal 30s, ditambah 0–500 ms acak) supaya
/// banyak HP tidak menyambung serentak dan baterai tidak terkuras saat Host mati.
pub async fn run(core: Arc<Core>, r: Remote) {
    let mut attempt: u32 = 0;
    loop {
        let started = Instant::now();
        let end = session(&core, &r).await;
        if core.client.set_connected(false) {
            core.emit(json!({ "type": "status" }));
        }
        if matches!(end, End::Kicked) {
            core.drop_remote();
            core.emit(json!({ "type": "kicked" }));
            return;
        }
        // Koneksi yang sempat hidup cukup lama dianggap sehat → mulai dari jeda pendek.
        attempt = if started.elapsed() > Duration::from_secs(30) {
            0
        } else {
            attempt.saturating_add(1)
        };
        let base = Duration::from_secs(1u64 << attempt.min(5)).min(Duration::from_secs(30));
        let jitter = Duration::from_millis(rand::rng().random_range(0..500));
        tokio::time::sleep(base + jitter).await;
    }
}

async fn session(core: &Arc<Core>, r: &Remote) -> End {
    let Ok(mut rq) = format!("ws://{}:{}/api/ws", r.ip, r.port).into_client_request() else {
        return End::Lost;
    };
    if let Ok(v) = format!("Bearer {}", r.token).parse() {
        rq.headers_mut().insert("authorization", v);
    }
    let mut sock =
        match tokio::time::timeout(Duration::from_secs(5), tokio_tungstenite::connect_async(rq))
            .await
        {
            Ok(Ok((s, _))) => s,
            Ok(Err(tungstenite::Error::Http(rs))) if rs.status().as_u16() == 401 => {
                return End::Kicked
            }
            _ => return End::Lost,
        };
    core.client.set_connected(true);
    if let Err(AppError::Unauthorized(_)) = core.client.flush(core, r).await {
        return End::Kicked;
    }
    core.emit(json!({ "type": "status" }));
    core.emit(json!({ "type": "changed", "table": "*" }));
    let mut tick = tokio::time::interval(Duration::from_secs(10));
    let mut last = Instant::now();
    loop {
        tokio::select! {
            m = sock.next() => match m {
                Some(Ok(Message::Text(t))) => {
                    last = Instant::now();
                    let v: Value = serde_json::from_str(t.as_str()).unwrap_or(Value::Null);
                    match v["type"].as_str() {
                        Some("kicked") => return End::Kicked,
                        Some("changed") => core.emit(v),
                        _ => {}
                    }
                }
                Some(Ok(Message::Close(_)) | Err(_)) | None => return End::Lost,
                Some(Ok(_)) => last = Instant::now(),
            },
            _ = tick.tick() => {
                if last.elapsed() > Duration::from_secs(25) || sock.send(Message::Text("{\"type\":\"ping\"}".into())).await.is_err() {
                    return End::Lost;
                }
                // Sesi ditolak → keluar sekarang, jangan mengulang tiap 10 detik.
                if let Err(AppError::Unauthorized(_)) = core.client.flush(core, r).await {
                    return End::Kicked;
                }
            }
        }
    }
}
