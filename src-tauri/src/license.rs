//! Validasi lisensi offline MedicalPro menggunakan tanda tangan digital Ed25519.
//! Hanya public key yang ditanam di aplikasi; private key tidak pernah masuk ke repo atau bundle.
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use ed25519_dalek::{Signature, VerifyingKey};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};

use crate::{
    db::settings,
    error::{biz, AppResult},
};

pub const LICENSE_SETTING_KEY: &str = "license_key";

/// Public key Ed25519 resmi MedicalPro (32 byte).
/// Dibangkitkan melalui `tools/keygen init` (keypair v1.5). Private key HANYA ada di secret
/// `LICENSE_PRIVATE_KEY` + cadangan pemilik repo, tidak pernah masuk Git maupun bundle aplikasi.
pub const EMBEDDED_PUBLIC_KEY: [u8; 32] = [
    0xde, 0x08, 0xf5, 0xad, 0xbe, 0x94, 0xc4, 0x47,
    0xf2, 0x25, 0xa2, 0x8e, 0xa4, 0xb9, 0xd9, 0xea,
    0x6c, 0x0b, 0x48, 0x68, 0x6c, 0x29, 0xcd, 0x18,
    0x71, 0x5e, 0x83, 0x30, 0x76, 0x3e, 0x26, 0x35,
];

/// Menormalkan nama sekolah untuk perbandingan lisensi vs akun.
///
/// Langkah: trim → lowercase → rapikan spasi ganda → **buang tanda baca**
/// (spasi, strip, titik, koma). Pembuangan tanda baca penting karena lisensi
/// resmi memakai "SMK Al-Marwah Pamengpeuk" sedangkan akun sekolah sering
/// ditulis "SMK Almarwah Pamengpeuk"; keduanya harus dianggap sama agar
/// pengguna tidak terkunci dari lisensinya sendiri.
pub fn normalize_school(name: &str) -> String {
    name.trim()
        .to_lowercase()
        .chars()
        .filter(|c| c.is_alphanumeric())
        .collect::<String>()
}

/// `true` bila dua nama sekolah merujuk sekolah yang sama (setelah normalisasi).
pub fn school_matches(a: &str, b: &str) -> bool {
    let (na, nb) = (normalize_school(a), normalize_school(b));
    !na.is_empty() && na == nb
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct LicensePayload {
    pub school: String,
    pub tier: String,
    pub issued_at: String,
    pub id: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct LicenseStatus {
    pub active: bool,
    pub tier: String,
    pub school: Option<String>,
    pub issued_at: Option<String>,
    pub id: Option<String>,
    /// Alasan lisensi ditolak/tidak aktif (mis. nama sekolah tidak cocok).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
}

impl LicenseStatus {
    pub fn none() -> Self {
        Self {
            active: false,
            tier: "NONE".to_string(),
            school: None,
            issued_at: None,
            id: None,
            reason: None,
        }
    }

    pub fn from_payload(p: LicensePayload) -> Self {
        Self {
            active: true,
            tier: p.tier,
            school: Some(p.school),
            issued_at: Some(p.issued_at),
            id: Some(p.id),
            reason: None,
        }
    }

    /// Lisensi sah secara tanda tangan, tetapi nama sekolahnya tidak cocok
    /// dengan Akun Pusat di perangkat ini.
    pub fn school_mismatch(license_school: &str, account_school: &str) -> Self {
        Self {
            active: false,
            tier: "NONE".to_string(),
            school: Some(license_school.to_string()),
            issued_at: None,
            id: None,
            reason: Some(format!(
                "Lisensi ini diterbitkan untuk \"{license_school}\", sedangkan Akun Pusat di perangkat ini bernama \"{account_school}\"."
            )),
        }
    }
}

pub fn verify(key: &str) -> Result<LicensePayload, String> {
    let vk = VerifyingKey::from_bytes(&EMBEDDED_PUBLIC_KEY)
        .map_err(|_| "Public key lisensi tidak valid".to_string())?;
    verify_with_key(key, &vk)
}

pub fn verify_with_key(key: &str, vk: &VerifyingKey) -> Result<LicensePayload, String> {
    let key = key.trim();
    if key.is_empty() {
        return Err("Kode lisensi wajib diisi".into());
    }
    let mut parts = key.split('.');
    let Some(prefix) = parts.next() else {
        return Err("Format kode lisensi tidak valid".into());
    };
    if prefix != "MEDPRO" {
        return Err("Prefix kode lisensi harus MEDPRO.".into());
    }
    let Some(payload_b64) = parts.next() else {
        return Err("Kode lisensi tidak lengkap".into());
    };
    let Some(sig_b64) = parts.next() else {
        return Err("Tanda tangan lisensi tidak ditemukan".into());
    };
    if parts.next().is_some() || payload_b64.is_empty() || sig_b64.is_empty() {
        return Err("Format kode lisensi tidak valid".into());
    }

    let payload_bytes = URL_SAFE_NO_PAD
        .decode(payload_b64)
        .map_err(|_| "Payload lisensi bukan base64url yang valid".to_string())?;
    let sig_bytes = URL_SAFE_NO_PAD
        .decode(sig_b64)
        .map_err(|_| "Tanda tangan lisensi bukan base64url yang valid".to_string())?;
    let sig_arr: [u8; 64] = sig_bytes
        .try_into()
        .map_err(|_| "Panjang tanda tangan Ed25519 tidak valid".to_string())?;
    let sig = Signature::from_bytes(&sig_arr);

    vk.verify_strict(&payload_bytes, &sig)
        .map_err(|_| "Tanda tangan lisensi tidak valid atau kode telah diubah".to_string())?;

    let mut payload: LicensePayload = serde_json::from_slice(&payload_bytes)
        .map_err(|_| "Payload JSON lisensi tidak valid".to_string())?;
    payload.school = payload.school.trim().to_string();
    payload.tier = payload.tier.trim().to_string();
    payload.issued_at = payload.issued_at.trim().to_string();
    payload.id = payload.id.trim().to_string();

    if payload.school.is_empty() {
        return Err("Nama sekolah pada lisensi kosong".into());
    }
    if payload.id.is_empty() {
        return Err("ID lisensi kosong".into());
    }
    if payload.tier != "SCHOOL" && payload.tier != "PMR" {
        return Err(format!("Tier lisensi '{}' tidak dikenal", payload.tier));
    }

    Ok(payload)
}

pub fn current(conn: &Connection) -> LicenseStatus {
    current_with_key(conn, &EMBEDDED_PUBLIC_KEY)
}

pub fn current_with_key(conn: &Connection, pub_bytes: &[u8; 32]) -> LicenseStatus {
    let Ok(vk) = VerifyingKey::from_bytes(pub_bytes) else {
        return LicenseStatus::none();
    };
    let Ok(raw) = settings::get(conn, LICENSE_SETTING_KEY) else {
        return LicenseStatus::none();
    };
    if raw.trim().is_empty() {
        return LicenseStatus::none();
    }
    match verify_with_key(&raw, &vk) {
        Ok(p) => {
            // Signature sah, tetapi nama sekolah tetap harus cocok dengan Akun
            // Pusat. Tanpa langkah ini lisensi sekolah lain bisa dipakai.
            if let Some(acc) = account_school(conn) {
                if !school_matches(&p.school, &acc) {
                    return LicenseStatus::school_mismatch(&p.school, &acc);
                }
            }
            LicenseStatus::from_payload(p)
        }
        Err(_) => LicenseStatus::none(),
    }
}

/// Nama sekolah dari `school_account` (None bila akun belum dibuat).
fn account_school(conn: &Connection) -> Option<String> {
    crate::db::account::get(conn)
        .ok()
        .flatten()
        .and_then(|a| a["school_name"].as_str().map(str::to_string))
        .filter(|s| !s.trim().is_empty())
}

pub fn activate(conn: &Connection, key: &str) -> AppResult<LicenseStatus> {
    activate_with_key(conn, key, &EMBEDDED_PUBLIC_KEY)
}

pub fn activate_with_key(conn: &Connection, key: &str, pub_bytes: &[u8; 32]) -> AppResult<LicenseStatus> {
    let vk = VerifyingKey::from_bytes(pub_bytes)
        .map_err(|_| crate::error::AppError::Internal("Public key lisensi tidak valid".into()))?;
    let payload = match verify_with_key(key, &vk) {
        Ok(p) => p,
        Err(msg) => return biz(msg),
    };
    // Lisensi harus milik sekolah yang sama dengan Akun Pusat di perangkat ini.
    if let Some(acc) = account_school(conn) {
        if !school_matches(&payload.school, &acc) {
            return biz(format!(
                "Lisensi ini untuk \"{}\" tetapi Akun Pusat di perangkat ini bernama \"{acc}\". \
                 Aktifkan lisensi yang namanya sesuai; nama sekolah terkunci selama lisensi aktif.",
                payload.school
            ));
        }
    }
    settings::put(conn, LICENSE_SETTING_KEY, key.trim())?;
    Ok(LicenseStatus::from_payload(payload))
}

#[cfg(test)]
mod tests {
    use super::*;
    use ed25519_dalek::{Signer, SigningKey};

    fn test_signing_key() -> SigningKey {
        SigningKey::from_bytes(&[7u8; 32])
    }

    fn sign_payload(payload: &LicensePayload, sk: &SigningKey) -> String {
        let json_bytes = serde_json::to_vec(payload).unwrap();
        let sig = sk.sign(&json_bytes);
        format!(
            "MEDPRO.{}.{}",
            URL_SAFE_NO_PAD.encode(&json_bytes),
            URL_SAFE_NO_PAD.encode(sig.to_bytes())
        )
    }

    #[test]
    fn valid_school_and_pmr_pass_verification() {
        let sk = test_signing_key();
        let vk = sk.verifying_key();

        let school_lic = sign_payload(
            &LicensePayload {
                school: "SMK Negeri 1 Contoh".into(),
                tier: "SCHOOL".into(),
                issued_at: "2026-12-29".into(),
                id: "lic_001".into(),
            },
            &sk,
        );
        let p1 = verify_with_key(&school_lic, &vk).expect("SCHOOL valid");
        assert_eq!(p1.tier, "SCHOOL");
        assert_eq!(p1.school, "SMK Negeri 1 Contoh");
        assert_eq!(p1.id, "lic_001");

        let pmr_lic = sign_payload(
            &LicensePayload {
                school: "PMR Wira SMAN 2".into(),
                tier: "PMR".into(),
                issued_at: "2026-12-29".into(),
                id: "lic_002".into(),
            },
            &sk,
        );
        let p2 = verify_with_key(&pmr_lic, &vk).expect("PMR valid");
        assert_eq!(p2.tier, "PMR");
        assert_eq!(p2.school, "PMR Wira SMAN 2");
    }

    #[test]
    fn tampered_payload_by_one_char_is_rejected() {
        let sk = test_signing_key();
        let vk = sk.verifying_key();
        let token = sign_payload(
            &LicensePayload {
                school: "SMA Harapan".into(),
                tier: "SCHOOL".into(),
                issued_at: "2026-12-29".into(),
                id: "lic_003".into(),
            },
            &sk,
        );
        let mut parts: Vec<String> = token.split('.').map(String::from).collect();
        let mut bytes = parts[1].as_bytes().to_vec();
        bytes[0] = if bytes[0] == b'A' { b'B' } else { b'A' };
        parts[1] = String::from_utf8(bytes).unwrap();
        let tampered = parts.join(".");

        assert!(verify_with_key(&tampered, &vk).is_err());
    }

    #[test]
    fn fake_signature_and_wrong_prefix_are_rejected() {
        let sk = test_signing_key();
        let vk = sk.verifying_key();
        let token = sign_payload(
            &LicensePayload {
                school: "SMA Harapan".into(),
                tier: "PMR".into(),
                issued_at: "2026-12-29".into(),
                id: "lic_004".into(),
            },
            &sk,
        );

        // Wrong prefix
        let wrong_prefix = token.replacen("MEDPRO.", "OTHER.", 1);
        assert!(verify_with_key(&wrong_prefix, &vk).is_err());

        // Fake signature
        let parts: Vec<&str> = token.split('.').collect();
        let fake_sig = URL_SAFE_NO_PAD.encode([0u8; 64]);
        let forged = format!("MEDPRO.{}.{}", parts[1], fake_sig);
        assert!(verify_with_key(&forged, &vk).is_err());

        // Missing parts
        assert!(verify_with_key("MEDPRO.abc", &vk).is_err());
        assert!(verify_with_key("", &vk).is_err());
    }

    #[test]
    fn unknown_tier_is_rejected() {
        let sk = test_signing_key();
        let vk = sk.verifying_key();
        let bad_tier = sign_payload(
            &LicensePayload {
                school: "SMA Harapan".into(),
                tier: "ENTERPRISE".into(),
                issued_at: "2026-12-29".into(),
                id: "lic_005".into(),
            },
            &sk,
        );
        let err = verify_with_key(&bad_tier, &vk).unwrap_err();
        assert!(err.contains("tidak dikenal"), "err: {err}");
    }

    #[test]
    fn current_revalidates_db_value_every_read() {
        let sk = test_signing_key();
        let pub_bytes = sk.verifying_key().to_bytes();
        let dir = std::env::temp_dir().join(format!("medpro-lic-{}", crate::utils::random_token()));
        std::fs::create_dir_all(&dir).unwrap();
        let conn = crate::db::open(&dir.join("lic.db")).unwrap();

        assert!(!current_with_key(&conn, &pub_bytes).active);
        assert_eq!(current_with_key(&conn, &pub_bytes).tier, "NONE");

        let token = sign_payload(
            &LicensePayload {
                school: "SMK Merdeka".into(),
                tier: "SCHOOL".into(),
                issued_at: "2026-12-29".into(),
                id: "lic_006".into(),
            },
            &sk,
        );
        let st = activate_with_key(&conn, &token, &pub_bytes).unwrap();
        assert!(st.active);
        assert_eq!(st.tier, "SCHOOL");
        assert_eq!(current_with_key(&conn, &pub_bytes).school.as_deref(), Some("SMK Merdeka"));

        // Manual DB tampering must be caught on next read
        settings::put(&conn, LICENSE_SETTING_KEY, "MEDPRO.tampered.sig").unwrap();
        let tampered_status = current_with_key(&conn, &pub_bytes);
        assert!(!tampered_status.active);
        assert_eq!(tampered_status.tier, "NONE");

        drop(conn);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Membuat DB sementara berisi Akun Pusat dengan nama sekolah tertentu.
    fn db_with_account(school: &str) -> (std::path::PathBuf, Connection) {
        let dir = std::env::temp_dir().join(format!("medpro-licacc-{}", crate::utils::random_token()));
        std::fs::create_dir_all(&dir).unwrap();
        let conn = crate::db::open(&dir.join("lic.db")).unwrap();
        conn.execute(
            "INSERT INTO school_account(id, school_name, school_level, username, password_hash, academic_year, created_at)
             VALUES (1, ?1, 'SMK', 'demouks', 'x', '2026/2027', '2026-12-29T07:00:00')",
            [school],
        )
        .unwrap();
        (dir, conn)
    }

    #[test]
    fn school_name_normalization_ignores_case_space_and_punctuation() {
        assert!(school_matches("SMK Al-Marwah Pamengpeuk", "SMK Almarwah Pamengpeuk"));
        assert!(school_matches("  smk   almarwah   pamengpeuk ", "SMK Almarwah Pamengpeuk"));
        assert!(school_matches("SMK Negeri 1 Contoh", "smk negeri 1 contoh"));
        // Sekolah berbeda tetap ditolak.
        assert!(!school_matches("SMK Almarwah Pamengpeuk", "SMA Almarwah Pamengpeuk"));
        assert!(!school_matches("", ""));
    }

    #[test]
    fn activate_rejects_license_for_another_school() {
        let sk = test_signing_key();
        let pub_bytes = sk.verifying_key().to_bytes();
        let (dir, conn) = db_with_account("SMK Almarwah Pamengpeuk");

        let token = sign_payload(
            &LicensePayload {
                school: "SMA Harapan Bangsa".into(),
                tier: "SCHOOL".into(),
                issued_at: "2026-12-29".into(),
                id: "lic_100".into(),
            },
            &sk,
        );
        let err = activate_with_key(&conn, &token, &pub_bytes).unwrap_err();
        assert!(err.to_string().contains("Akun Pusat"), "err: {err}");
        // Tidak tersimpan: status tetap tidak aktif.
        assert!(!current_with_key(&conn, &pub_bytes).active);

        drop(conn);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn activate_accepts_matching_school_written_differently() {
        let sk = test_signing_key();
        let pub_bytes = sk.verifying_key().to_bytes();
        let (dir, conn) = db_with_account("SMK Almarwah Pamengpeuk");

        let token = sign_payload(
            &LicensePayload {
                school: "SMK Al-Marwah Pamengpeuk".into(),
                tier: "SCHOOL".into(),
                issued_at: "2026-12-29".into(),
                id: "lic_101".into(),
            },
            &sk,
        );
        let st = activate_with_key(&conn, &token, &pub_bytes).unwrap();
        assert!(st.active);
        assert_eq!(st.tier, "SCHOOL");
        // Nama resmi yang tampil = nama pada lisensi.
        assert_eq!(current_with_key(&conn, &pub_bytes).school.as_deref(), Some("SMK Al-Marwah Pamengpeuk"));

        drop(conn);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn current_is_inactive_when_account_school_changed_after_activation() {
        let sk = test_signing_key();
        let pub_bytes = sk.verifying_key().to_bytes();
        let (dir, conn) = db_with_account("SMK Almarwah Pamengpeuk");
        let token = sign_payload(
            &LicensePayload {
                school: "SMK Almarwah Pamengpeuk".into(),
                tier: "PMR".into(),
                issued_at: "2026-12-29".into(),
                id: "lic_102".into(),
            },
            &sk,
        );
        activate_with_key(&conn, &token, &pub_bytes).unwrap();
        assert!(current_with_key(&conn, &pub_bytes).active);

        // Menimpa nama sekolah langsung di DB (mis. lewat backup sekolah lain).
        conn.execute("UPDATE school_account SET school_name = 'SMA Lain'", []).unwrap();
        let st = current_with_key(&conn, &pub_bytes);
        assert!(!st.active);
        assert_eq!(st.tier, "NONE");
        assert!(st.reason.unwrap_or_default().contains("SMA Lain"));

        drop(conn);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
