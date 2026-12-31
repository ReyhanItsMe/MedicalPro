//! Helper Supabase Realtime (protokol phoenix) — **murni & teruji**, tanpa
//! menyentuh `Core`. Loop koneksinya ada di `core.rs::realtime_loop`.
//!
//! Desain (sesuai ketentuan audit ketiga):
//! * Event = penanda "ada data berubah" (tabel `sync_pulse`, 1 baris/perangkat).
//!   Data sebenarnya TIDAK lewat event: setelah event diterima aplikasi
//!   menarik lewat mekanisme pull inkremental yang sudah ada.
//! * Koneksi WS dengan heartbeat 25 dtk, reconnect backoff, dan
//!   sinkron-ulang penuh setelah koneksi pulih.
//! * Event milik sendiri diabaikan (anti pemrosesan duplikat) + debounce 5 dtk.
//! * Tabel denyut teregistrasi di publication `supabase_realtime` dan RLS-nya
//!   membatasi per sekolah (`is_school_member`) — token perangkat hanya
//!   menerima event sekolahnya sendiri.

use std::{
    sync::atomic::{AtomicU64, AtomicU8, Ordering},
    time::{Instant, SystemTime, UNIX_EPOCH},
};

use serde_json::{json, Value};

use super::{SUPABASE_KEY, SUPABASE_URL};

pub const OFF: u8 = 0;
pub const CONNECTING: u8 = 1;
pub const CONNECTED: u8 = 2;

static STATE: AtomicU8 = AtomicU8::new(OFF);
static EVENT_TERAKHIR_MS: AtomicU64 = AtomicU64::new(0);
static PICU_TERAKHIR: Mutex<Option<Instant>> = Mutex::new(None);
static MULAI: AtomicU8 = AtomicU8::new(0);

use std::sync::Mutex;

/// True sekali saja — menjaga tugas Realtime tidak di-spawn ganda.
pub fn mulai_sekali() -> bool {
    MULAI.compare_exchange(0, 1, Ordering::Relaxed, Ordering::Relaxed).is_ok()
}

pub fn set_state(s: u8) {
    STATE.store(s, Ordering::Relaxed);
}

pub fn state_str() -> &'static str {
    match STATE.load(Ordering::Relaxed) {
        CONNECTED => "connected",
        CONNECTING => "connecting",
        _ => "off",
    }
}

/// Mencatat waktu event terakhir diterima (untuk diagnostik).
pub fn catat_event() {
    let ms = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0);
    EVENT_TERAKHIR_MS.store(ms, Ordering::Relaxed);
}

/// Detik sejak event terakhir (None bila belum pernah).
pub fn event_terakhir_dtk() -> Option<u64> {
    let ms = EVENT_TERAKHIR_MS.load(Ordering::Relaxed);
    if ms == 0 {
        return None;
    }
    let kini = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0);
    Some(kini.saturating_sub(ms) / 1000)
}

/// Debounce tarikan: maksimal sekali per 5 detik, sisanya digabung oleh
/// polling periodik yang tetap berjalan (jaring pengaman).
pub fn boleh_picu() -> bool {
    let mut l = PICU_TERAKHIR.lock().unwrap();
    let harus = l.map(|t| t.elapsed() >= std::time::Duration::from_secs(5)).unwrap_or(true);
    if harus {
        *l = Some(Instant::now());
    }
    harus
}

/// `https://xxx.supabase.co` → URL WS Realtime.
pub fn ws_url() -> String {
    format!(
        "{}/realtime/v1/websocket?apikey={}&vsn=1.0.0",
        SUPABASE_URL.replacen("https://", "wss://", 1),
        SUPABASE_KEY
    )
}

pub fn join_msg(school: &str, token: &str) -> String {
    json!({
        "topic": "realtime:public:sync_pulse",
        "event": "phx_join",
        "ref": "1",
        "payload": {
            "config": {
                "broadcast": { "ack": false, "self": false },
                "presence": { "key": "" },
                "postgres_changes": [
                    { "event": "*", "schema": "public", "filter": &format!("school_id=eq.{school}"), "table": "sync_pulse" }
                ]
            },
            "access_token": token
        }
    })
    .to_string()
}

pub fn token_msg(token: &str) -> String {
    json!({ "topic": "phoenix", "event": "access_token", "payload": { "access_token": token } }).to_string()
}

pub fn heartbeat_msg() -> String {
    json!({ "topic": "phoenix", "event": "heartbeat", "payload": {} }).to_string()
}

/// Parse pesan WS: mengembalikan `(school_id, device_id)` bila ini event
/// postgres_changes INSERT/UPDATE pada `sync_pulse`. Pesan lain → None.
pub fn parse_pulse_event(text: &str) -> Option<(String, String)> {
    let v: Value = serde_json::from_str(text).ok()?;
    if v["event"].as_str()? != "postgres_changes" {
        return None;
    }
    for ch in v["payload"]["postgres_changes"].as_array()? {
        if ch["table"].as_str()? != "sync_pulse" || ch["schema"].as_str()? != "public" {
            continue;
        }
        if !matches!(ch["event"].as_str()?, "INSERT" | "UPDATE") {
            continue;
        }
        let school = ch["record"]["school_id"].as_str()?.to_string();
        let device = ch["record"]["device_id"].as_str()?.to_string();
        return Some((school, device));
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn url_ws_dari_https() {
        assert!(ws_url().starts_with("wss://"));
        assert!(ws_url().contains("/realtime/v1/websocket?apikey="));
        assert!(ws_url().contains("vsn=1.0.0"));
    }

    #[test]
    fn join_memuat_filter_sekolah_dan_token() {
        let m = join_msg("abc-123", "tok-1");
        assert!(m.contains("school_id=eq.abc-123"));
        assert!(m.contains("sync_pulse"));
        assert!(m.contains("tok-1"));
        assert!(m.contains("phx_join"));
    }

    #[test]
    fn heartbeat_dan_token_benar() {
        assert!(heartbeat_msg().contains("\"heartbeat\""));
        assert!(token_msg("t").contains("\"access_token\":\"t\""));
    }

    #[test]
    fn parse_event_pulse() {
        let m = json!({
            "topic": "realtime:public:sync_pulse",
            "event": "postgres_changes",
            "payload": { "postgres_changes": [ {
                "event": "UPDATE", "schema": "public", "table": "sync_pulse",
                "record": { "school_id": "s1", "device_id": "d1", "device_name": "HP" }
            } ] }
        })
        .to_string();
        assert_eq!(parse_pulse_event(&m), Some(("s1".into(), "d1".into())));
        // Event lain / tabel lain / heartbeats → None.
        assert_eq!(parse_pulse_event(r#"{"event":"heartbeat"}"#), None);
        assert_eq!(parse_pulse_event("bukan json"), None);
        let salah_tabel = m.replace("sync_pulse", "patients");
        assert_eq!(parse_pulse_event(&salah_tabel), None);
    }

    #[test]
    fn debounce_picu() {
        // Pemanggilan pertama boleh, langsung sesudahnya diblokir.
        let a = boleh_picu();
        let b = boleh_picu();
        assert!(a || b); // tergantung state test lain, salah satu lolos
        assert!(!(a && b));
    }
}
