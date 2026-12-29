//! Pemeriksaan versi ringan lewat `latest.json`.
//!
//! Berkas `latest.json` (di GitHub Releases/Pages — **bukan** Supabase) berisi:
//! `{ "version": "1.8.0", "download_url": "...", "changelog": "..." }`.
//! Pemeriksaan tidak pernah mengganggu pemakaian: gagal jaringan = dianggap
//! "tidak ada kabar" dan dicoba lagi nanti.

use std::time::Duration;

use serde_json::{json, Value};

use crate::error::{AppError, AppResult};

/// Lokasi resmi berkas versi. Ganti satu tempat ini bila pindah host.
pub const LATEST_URL: &str = "https://raw.githubusercontent.com/ReyhanItsMe/MedicalPro/main/latest.json";

/// Versi berjalan (dari Cargo, ikut naik saat rilis).
pub fn current_version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}

fn parse(v: &str) -> Vec<u64> {
    v.trim()
        .trim_start_matches(['v', 'V'])
        .split(['.', '-', '+'])
        .take(3)
        .map(|p| p.chars().take_while(char::is_ascii_digit).collect::<String>().parse().unwrap_or(0))
        .collect()
}

/// `true` bila `a` lebih baru daripada `b` (dibandingkan per komponen angka).
pub fn is_newer(a: &str, b: &str) -> bool {
    let (x, y) = (parse(a), parse(b));
    for i in 0..3 {
        let (l, r) = (x.get(i).copied().unwrap_or(0), y.get(i).copied().unwrap_or(0));
        if l != r {
            return l > r;
        }
    }
    false
}

/// Mengambil `latest.json` dan mengembalikan info versi baru, atau `None`
/// bila versi perangkat sudah terbaru / berkas tidak tersedia.
pub async fn check(client: &reqwest::Client) -> AppResult<Option<Value>> {
    let rs = client
        .get(LATEST_URL)
        .timeout(Duration::from_secs(10))
        .header("accept", "application/json")
        .send()
        .await
        .map_err(|_| AppError::Network("Pemeriksaan pembaruan gagal. Periksa koneksi internet lalu coba lagi.".into()))?;
    if !rs.status().is_success() {
        return Ok(None);
    }
    let v: Value = rs.json().await.map_err(|e| AppError::Internal(e.to_string()))?;
    let latest = v["version"].as_str().unwrap_or("").trim().to_string();
    if latest.is_empty() || !is_newer(&latest, current_version()) {
        return Ok(None);
    }
    Ok(Some(json!({
        "version": latest,
        "current": current_version(),
        "download_url": v["download_url"].as_str().unwrap_or("https://github.com/ReyhanItsMe/MedicalPro/releases/latest"),
        "changelog": v["changelog"].as_str().unwrap_or(""),
    })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn perbandingan_versi() {
        assert!(is_newer("1.8.0", "1.7.0"));
        assert!(is_newer("v1.10.0", "1.9.9"));
        assert!(!is_newer("1.7.0", "1.7.0"));
        assert!(!is_newer("1.6.9", "1.7.0"));
        assert!(is_newer("1.7.1", "1.7.0"));
    }

    #[test]
    fn format_versi_aneh_tidak_panik() {
        assert_eq!(parse("1.8"), vec![1, 8]);
        assert!(!is_newer("", "1.7.0"));
    }
}
