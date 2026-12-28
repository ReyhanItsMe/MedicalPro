pub mod args;
pub mod image;
pub mod ip;

use argon2::{
    password_hash::{rand_core::OsRng, PasswordHash, PasswordHasher, PasswordVerifier, SaltString},
    Argon2,
};
use chrono::{Local, NaiveDate, NaiveDateTime};
use rand::RngCore;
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

pub fn parse_dt(s: &str) -> AppResult<NaiveDateTime> {
    NaiveDateTime::parse_from_str(s, DT)
        .or_else(|_| NaiveDateTime::parse_from_str(s, "%Y-%m-%dT%H:%M"))
        .or_else(|_| biz(format!("Format waktu tidak valid: {s}")))
}

pub fn parse_date(s: &str) -> AppResult<NaiveDate> {
    NaiveDate::parse_from_str(s, "%Y-%m-%d").or_else(|_| biz(format!("Format tanggal tidak valid: {s}")))
}

pub fn hash_password(pw: &str) -> AppResult<String> {
    if pw.chars().count() < 6 {
        return biz("Password minimal 6 karakter");
    }
    let salt = SaltString::generate(&mut OsRng);
    Argon2::default()
        .hash_password(pw.as_bytes(), &salt)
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
    rand::thread_rng().fill_bytes(&mut b);
    hex(&b)
}

pub fn sha256(s: &str) -> String {
    hex(&Sha256::digest(s.as_bytes()))
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}
