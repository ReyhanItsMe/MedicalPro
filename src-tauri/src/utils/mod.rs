pub mod args;
pub mod image;
pub mod ip;
pub mod pdf;
pub mod xlsx;

use argon2::{
    password_hash::{phc::PasswordHash, PasswordHasher, PasswordVerifier},
    Argon2,
};
use chrono::{Local, NaiveDate, NaiveDateTime};
use rand::Rng;
use sha2::{Digest, Sha256};

use crate::error::{biz, AppError, AppResult};

pub const DT: &str = "%Y-%m-%dT%H:%M:%S";

pub fn now() -> NaiveDateTime {
    Local::now().naive_local()
}

pub fn fmt(dt: NaiveDateTime) -> String {
    dt.format(DT).to_string()
}

pub fn now_str() -> String {
    fmt(now())
}

pub fn today_str() -> String {
    now().date().to_string()
}

/// Format waktu yang diterima aplikasi.
///
/// Data bisa datang dengan huruf **`T`** (format internal `DT`) atau **spasi**
/// (mis. isi `demo.medpro-backup` lama, ekspor SQLite, atau tempelan manual),
/// dengan/tanpa detik, serta RFC 3339 berzona (`...+07:00`/`...Z`).
pub const DT_FORMATS: &[&str] = &[
    DT,
    "%Y-%m-%d %H:%M:%S",
    "%Y-%m-%dT%H:%M",
    "%Y-%m-%d %H:%M",
    "%Y-%m-%dT%H:%M:%S%.f",
    "%Y-%m-%d %H:%M:%S%.f",
];

pub fn parse_dt(s: &str) -> AppResult<NaiveDateTime> {
    let text = s.trim();
    if text.is_empty() {
        return biz("Format waktu tidak valid: kosong");
    }
    for f in DT_FORMATS {
        if let Ok(dt) = NaiveDateTime::parse_from_str(text, f) {
            return Ok(dt);
        }
    }
    // RFC 3339 (mis. baris dari Cloud, `...+07:00` atau `...Z`): konversi ke zona
    // waktu perangkat, bukan sekadar membuang offset-nya. Tanpa ini jam Cloud
    // tampil bergeser beberapa jam pada perangkat di WIB/WITA/WIT.
    if let Ok(dt) = chrono::DateTime::parse_from_rfc3339(text) {
        return Ok(dt.with_timezone(&Local).naive_local());
    }
    // Tanggal saja (mis. `2026-12-29`) dianggap tengah malam.
    if let Ok(d) = NaiveDate::parse_from_str(text, "%Y-%m-%d") {
        return Ok(d.and_hms_opt(0, 0, 0).unwrap_or_default());
    }
    biz(format!("Format waktu tidak valid: {s}"))
}

pub fn parse_date(s: &str) -> AppResult<NaiveDate> {
    NaiveDate::parse_from_str(s.trim(), "%Y-%m-%d")
        .or_else(|_| biz(format!("Format tanggal tidak valid: {s}")))
}

/// Batas panjang password: Argon2 memproses seluruh input, jadi password sangat
/// panjang hanya membebani perangkat tanpa menambah keamanan nyata.
pub const PASSWORD_MAX: usize = 128;

pub fn hash_password(pw: &str) -> AppResult<String> {
    let len = pw.chars().count();
    if len < 6 {
        return biz("Password minimal 6 karakter");
    }
    if len > PASSWORD_MAX {
        return biz(format!("Password maksimal {PASSWORD_MAX} karakter"));
    }
    // argon2 0.6: salt acak dibangkitkan internal (fitur `getrandom`).
    Argon2::default()
        .hash_password(pw.as_bytes())
        .map(|h| h.to_string())
        .map_err(|e| AppError::Internal(e.to_string()))
}

pub fn verify_password(pw: &str, hash: &str) -> bool {
    PasswordHash::new(hash)
        .map(|h| Argon2::default().verify_password(pw.as_bytes(), &h).is_ok())
        .unwrap_or(false)
}

pub fn random_token() -> String {
    let mut b = [0u8; 32];
    rand::rng().fill_bytes(&mut b);
    hex(&b)
}

/// Enkode base64 standar (mis. PDF/XLSX yang dikirim ke frontend).
pub fn b64_encode(b: &[u8]) -> String {
    use base64::{engine::general_purpose::STANDARD, Engine};
    STANDARD.encode(b)
}

/// Kebalikan [`b64_encode`] (uji modul report & konsumen lain).
pub fn b64_decode(s: &str) -> Vec<u8> {
    use base64::{engine::general_purpose::STANDARD, Engine};
    STANDARD.decode(s).unwrap_or_default()
}

pub fn sha256(s: &str) -> String {
    hex(&Sha256::digest(s.as_bytes()))
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}
