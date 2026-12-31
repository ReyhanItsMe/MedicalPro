pub mod client;
pub mod server;

use crate::error::{biz, AppResult};

pub const DEFAULT_PORT: u16 = 4127;

/// Alamat pairing `IP[:PORT]@username`.
pub fn parse_address(s: &str) -> AppResult<(String, u16, String)> {
    let hint = "Tulis alamat Akun Pusat seperti ini: 192.168.43.1@ukssekolahA (boleh ditambah nomor jaringan, contoh 192.168.43.1:4127@ukssekolahA)";
    let Some((host, user)) = s.trim().split_once('@') else {
        return biz(hint);
    };
    let (ip, port) = match host.split_once(':') {
        Some((ip, p)) => match p.parse() {
            Ok(p) => (ip, p),
            Err(_) => return biz(hint),
        },
        None => (host, DEFAULT_PORT),
    };
    if ip.parse::<std::net::Ipv4Addr>().is_err() || user.trim().is_empty() {
        return biz(hint);
    }
    Ok((ip.into(), port, user.trim().into()))
}

#[cfg(test)]
mod uji_lan {
    //! Uji loopback aplikasi↔aplikasi: Host (server axum) + Client (HTTP) di satu
    //! proses, memakai Core sungguhan dengan lisensi kunci uji.

    use super::*;
    use crate::core::Core;
    use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
    use ed25519_dalek::{Signer, SigningKey};
    use serde_json::json;

    const SEKOLAH: &str = "SMK Uji LAN";
    const PW: &str = "rahasia-8";

    fn dir_uji(nama: &str) -> std::path::PathBuf {
        let d = std::env::temp_dir().join(format!("medpro-lan-{nama}-{}", crate::utils::random_token()));
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    fn kode_lisensi(sk: &SigningKey, school: &str) -> String {
        let payload = crate::license::LicensePayload {
            school: school.into(),
            tier: "SCHOOL".into(),
            issued_at: "2026-12-30".into(),
            id: "medpro-uji-lan".into(),
        };
        let bytes = serde_json::to_vec(&payload).unwrap();
        let sig = sk.sign(&bytes);
        format!("MEDPRO.{}.{}", URL_SAFE_NO_PAD.encode(&bytes), URL_SAFE_NO_PAD.encode(sig.to_bytes()))
    }

    /// Host + server yang sudah berjalan pada port acak.
    async fn host_jalan(nama: &str) -> (std::sync::Arc<Core>, server::Handle, u16) {
        let sk = SigningKey::from_bytes(&[7u8; 32]);
        let core = Core::new_with_verifying_key(&dir_uji(nama), sk.verifying_key().to_bytes()).unwrap();
        core.save_device(|d| d.terms_ok = true).unwrap();
        core.clone().invoke("license.activate", json!({ "key": kode_lisensi(&sk, SEKOLAH) }), None).await.unwrap();
        core.clone().invoke(
            "app.register",
            json!({
                "school_name": SEKOLAH,
                "school_level": "SMK",
                "username": "admin-uks",
                "academic_year": "2026/2027",
                "password": PW,
                "classes": ["X IPA 1"],
            }),
            None,
        )
        .await
        .unwrap();
        let h = server::start(core.clone(), 0).await.unwrap();
        let port = h.port;
        (core, h, port)
    }

    async fn masuk(client: &client::Client, alamat: &str) -> client::Remote {
        client.login(alamat, PW, "Uji HP").await.unwrap()
    }

    #[tokio::test]
    async fn login_salah_password_ditolak() {
        let (_core, _h, port) = host_jalan("login-salah").await;
        let client = client::Client::new(&dir_uji("login-salah-c")).unwrap();
        let e = client.login(&format!("127.0.0.1:{port}@admin-uks"), "password-salah", "Uji HP").await.err().map(|x| x.to_string()).unwrap();
        assert!(e.contains("salah") || e.contains("Password") || e.contains("password"), "{e}");
    }

    #[tokio::test]
    async fn alamat_tanpa_format_ditolak_tanpa_jaringan() {
        let client = client::Client::new(&dir_uji("alamat")).unwrap();
        let e = client.login("127.0.0.1", PW, "Uji HP").await.err().map(|x| x.to_string()).unwrap();
        assert!(e.contains("192.168"), "{e}");
    }

    #[tokio::test]
    async fn siklus_lengkap_client_ke_host() {
        let (host, h, port) = host_jalan("siklus").await;
        let dir_c = dir_uji("siklus-c");
        let client = client::Client::new(&dir_c).unwrap();
        let r = masuk(&client, &format!("127.0.0.1:{port}@admin-uks")).await;
        assert_eq!(r.school_name, SEKOLAH, "balasan login membawa nama sekolah");
        assert!(!r.token.is_empty());

        // Baca bootstrap lewat HTTP → data akun Host sampai ke Client.
        let boot = client.rpc(&r, "bootstrap", json!({}), None).await.unwrap();
        assert_eq!(boot["account"]["school_name"], json!(SEKOLAH));

        // Mutasi berjalan offline-first: masuk antrean lokal dulu (Client belum
        // memulai loop koneksi), lalu flush mengirim ke Host. `patient.save`
        // sengaja dipilih karena memang diizinkan untuk perangkat Client
        // (beda dengan class.import yang HOST_ONLY).
        client.rpc(&r, "patient.save", json!({ "full_name": "Budi Uji", "class_id": 1 }), Some("req-lan-1".into())).await.unwrap();
        assert_eq!(client.queue_count(), 1, "mutasi masuk antrean lokal");
        client.flush(&host, &r).await.unwrap();
        let sisa = client.queue().unwrap();
        assert_eq!(client.queue_count(), 0, "antrean habis setelah flush: {sisa:?}");
        let pasien = host
            .with_db(|c| crate::db::rows(c, "SELECT full_name FROM patients WHERE full_name='Budi Uji'", []))
            .unwrap();
        assert_eq!(pasien.len(), 1, "Host menerima mutasi dari Client");

        // Audit log Host mencatat perangkat Client.
        let audit = host
            .with_db(|c| crate::db::rows(c, "SELECT device_name, action FROM audit_logs WHERE action='patient.save'", []))
            .unwrap();
        assert_eq!(audit[0]["device_name"], json!("Uji HP"));

        // Request id yang sama dikirim ulang: tidak menduplikasi data di Host
        // (idempoten dua lapis: antrean + processed_requests di Host).
        client.rpc(&r, "patient.save", json!({ "full_name": "Budi Uji", "class_id": 1 }), Some("req-lan-1".into())).await.unwrap();
        client.flush(&host, &r).await.unwrap();
        let jumlah: i64 = host
            .with_db(|c| crate::db::int(c, "SELECT COUNT(*) FROM patients WHERE full_name='Budi Uji'", []))
            .unwrap();
        assert_eq!(jumlah, 1, "ON CONFLICT request_id mencegah duplikasi");

        // Token palsu → ditolak server (401). Diuji lewat HTTP langsung: jalur baca
        // Client memang offline-first (dilayani cache tanpa menyentuh jaringan),
        // jadi validasi token harus diuji di batas servernya.
        let bodi = json!({ "cmd": "bootstrap", "args": {} });
        let rs = reqwest::Client::new()
            .post(format!("http://127.0.0.1:{port}/api/rpc"))
            .bearer_auth("token-palsu")
            .json(&bodi)
            .send()
            .await
            .unwrap();
        assert_eq!(rs.status(), reqwest::StatusCode::UNAUTHORIZED, "token palsu ditolak server");

        // Host menendang sesi → token ASLI pun ditolak server.
        let sid: i64 = host.with_db(|c| crate::db::int(c, "SELECT MIN(id) FROM connected_sessions WHERE is_revoked=0", [])).unwrap();
        host.run_local("session.kick".into(), json!({ "id": sid }), None, None).await.unwrap();
        let rs = reqwest::Client::new()
            .post(format!("http://127.0.0.1:{port}/api/rpc"))
            .bearer_auth(&r.token)
            .json(&bodi)
            .send()
            .await
            .unwrap();
        assert_eq!(rs.status(), reqwest::StatusCode::UNAUTHORIZED, "sesi yang ditendang ditolak server");

        // Jalur offline: server dimatikan → mutasi Client masuk antrean lokal.
        h.stop().await;
        assert!(!host.status()["server"]["running"].as_bool().unwrap_or(true), "server benar-benar berhenti");
        let _ = client.rpc(&r, "patient.save", json!({ "full_name": "Sari Uji", "class_id": 1 }), Some("req-lan-2".into())).await;
        assert_eq!(client.queue_count(), 1, "mutasi offline masuk antrean lokal");
    }

    #[tokio::test]
    async fn percobaan_login_gagal_beruntun_memicu_kunci_sementara() {
        let (_core, _h, port) = host_jalan("lockout").await;
        let client = client::Client::new(&dir_uji("lockout-c")).unwrap();
        let alamat = format!("127.0.0.1:{port}@admin-uks");
        for i in 0..5 {
            assert!(client.login(&alamat, &format!("salah-{i}"), "Uji HP").await.is_err(), "percobaan {i}");
        }
        let e = client.login(&alamat, PW, "Uji HP").await.err().map(|x| x.to_string()).unwrap();
        assert!(e.contains("Terlalu banyak percobaan"), "{e}");
    }
}
