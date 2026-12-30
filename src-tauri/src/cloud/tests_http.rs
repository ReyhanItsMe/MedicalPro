//! Pengujian alur app↔Cloud dengan **mock HTTP** (axum di 127.0.0.1).
//!
//! URL Server Pusat diarahkan ke mock lewat env `MEDPRO_CLOUD_URL` (lihat
//! `cloud_url()`), sehingga protokol — auth, redeem, langganan, upsert, delete,
//! storage — diuji ketat tanpa menyentuh data sekolah sungguhan. Karena env
//! bersifat global, semua uji mock berjalan serial lewat `MOCK_GUARD`.

use super::*;
use axum::{
    extract::{Request, State},
    http::{HeaderMap, StatusCode},
    response::IntoResponse,
    routing::any,
    Router,
};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};

/// Env `MEDPRO_CLOUD_URL` global ke proses: semua uji mock berjalan serial.
/// Pakai `tokio::sync::Mutex` agar guard boleh dipegang lintas `.await`
/// (clippy `await_holding_lock` menolak `std::sync::Mutex` di test async).
static MOCK_GUARD: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

type Log = Arc<Mutex<Vec<String>>>;
type Routes = Arc<Mutex<HashMap<String, (u16, String)>>>;

/// Menjalankan satu mock Supabase pada port acak. Kunci rute = `METHOD /path`
/// (query diabaikan); seluruh request dicatat ke log untuk asersi.
async fn spawn_mock(routes: Routes, log: Log) -> String {
    async fn handle(State((routes, log)): State<(Routes, Log)>, req: Request) -> impl IntoResponse {
        let method = req.method().as_str().to_string();
        let full = req.uri().path_and_query().map(|p| p.to_string()).unwrap_or_default();
        let path = full.split('?').next().unwrap_or("").to_string();
        let headers: HeaderMap = req.headers().clone();
        let body = axum::body::to_bytes(req.into_body(), 32 * 1024 * 1024).await.unwrap_or_default();
        let prefer = headers.get("prefer").and_then(|v| v.to_str().ok()).unwrap_or("");
        log.lock().unwrap_or_else(|e| e.into_inner()).push(format!(
            "{method} {full} | prefer={prefer} | {}",
            String::from_utf8_lossy(&body)
        ));
        let (status, resp) = routes
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(&format!("{method} {path}"))
            .cloned()
            .unwrap_or((404u16, "{\"message\":\"mock: rute tidak disiapkan\"}".into()));
        (StatusCode::from_u16(status).unwrap(), resp)
    }
    let app = Router::new().fallback(any(handle)).with_state((routes, log));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://127.0.0.1:{}", listener.local_addr().unwrap().port());
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    url
}

const SESI_JSON: &str =
    r#"{"access_token":"acc-1","refresh_token":"ref-1","expires_in":3600,"user":{"id":"u-1"}}"#;
const SUB_JSON: &str = r#"{"school_id":"s-1","status":"ACTIVE","plan":"SCHOOL","can_write":true,"expires_at":"2099-01-01T00:00:00Z","grace_until":"2099-01-08T00:00:00Z"}"#;

fn dir_uji() -> std::path::PathBuf {
    let d = std::env::temp_dir().join(format!("medpro-cloudhttp-{}", crate::utils::random_token()));
    std::fs::create_dir_all(&d).unwrap();
    d
}

/// Cloud baru + log/routes mock. URL env dipasang oleh pemanggil setelah
/// `spawn_mock` (lihat pola di uji di bawah).
fn baru() -> (Cloud, Log, Routes) {
    let log: Log = Arc::default();
    let routes: Routes = Arc::default();
    let cloud = Cloud::new(&dir_uji()).unwrap();
    (cloud, log, routes)
}

fn bersih() {
    std::env::remove_var("MEDPRO_CLOUD_URL");
}

#[tokio::test]
async fn kredensial_turunan_stabil_dan_berbeda_per_scope() {
    let (e1, p1) = Cloud::derived_credentials("host", "CLOUD-FC39-AEBF-85F1");
    let (e2, p2) = Cloud::derived_credentials("host", " CLOUD-FC39-AEBF-85F1 ");
    let (e3, _) = Cloud::derived_credentials("client", "CLOUD-FC39-AEBF-85F1");
    assert_eq!(e1, e2, "trim tidak boleh mengubah turunan");
    assert_eq!(p1, p2);
    assert_ne!(e1, e3, "scope host & client wajib beda akun");
    assert!(e1.ends_with("@cloud.medicalpro.id"));
    assert_eq!(p1.len(), 34, "password turunan: MP + 32 hex");
    assert!(p1.starts_with("MP"));
}

#[test]
fn klasifikasi_galat_sesi_dan_kredensial() {
    assert!(sesi_berakhir(&AppError::Unauthorized("x".into())));
    assert!(sesi_berakhir(&AppError::Business("invalid_grant: token expired".into())));
    assert!(!sesi_berakhir(&AppError::Network("timeout".into())), "timeout TIDAK boleh menghapus sesi");
    assert!(!sesi_berakhir(&AppError::Business("Foto melebihi batas".into())));
    assert!(kredensial_tidak_cocok(&AppError::Unauthorized("Invalid login credentials".into())));
    assert!(!kredensial_tidak_cocok(&AppError::Business("Foto melebihi batas".into())));
}

#[tokio::test]
async fn sign_in_menyimpan_sesi_dan_menormalkan_email() {
    let _g = MOCK_GUARD.lock().await;
    let (cloud, log, routes) = baru();
    routes.lock().unwrap().insert("POST /auth/v1/token".into(), (200, SESI_JSON.into()));
    let url = spawn_mock(routes.clone(), log.clone()).await;
    std::env::set_var("MEDPRO_CLOUD_URL", &url);
    cloud.sign_in("Uji@Example.com", "rahasia-panjang").await.unwrap();
    assert!(cloud.signed_in());
    assert_eq!(cloud.email().as_deref(), Some("uji@example.com"), "email dinormalkan ke huruf kecil");
    bersih();
}

#[tokio::test]
async fn sign_in_email_tak_valid_ditolak_tanpa_jaringan() {
    let _g = MOCK_GUARD.lock().await;
    let (cloud, log, routes) = baru();
    let url = spawn_mock(routes.clone(), log.clone()).await;
    std::env::set_var("MEDPRO_CLOUD_URL", &url);
    let n0 = log.lock().unwrap().len();
    assert!(cloud.sign_in("tanpa-email", "rahasia-panjang").await.is_err());
    assert_eq!(log.lock().unwrap().len(), n0, "validasi bentuk email tidak boleh memanggil jaringan");
    bersih();
}

#[tokio::test]
async fn verifikasi_token_cloud_berhasil_lengkap() {
    let _g = MOCK_GUARD.lock().await;
    let (cloud, log, routes) = baru();
    {
        let mut r = routes.lock().unwrap();
        r.insert("POST /auth/v1/token".into(), (200, SESI_JSON.into()));
        r.insert("POST /rest/v1/rpc/cloud_redeem_code".into(), (200, r#"{"claimed":true}"#.into()));
        r.insert("POST /rest/v1/rpc/cloud_subscription".into(), (200, SUB_JSON.into()));
        r.insert("POST /rest/v1/classes".into(), (200, "[]".into()));
        r.insert("DELETE /rest/v1/classes".into(), (204, String::new()));
    }
    let url = spawn_mock(routes.clone(), log.clone()).await;
    std::env::set_var("MEDPRO_CLOUD_URL", &url);
    let sub = cloud
        .verify_code(CloudVerify {
            code: "cloud-fc39-aebf-85f1",
            offline_license_id: "medpro-uji-000001",
            username: "admin-uks",
            school_name: "SMK Uji Coba",
        })
        .await
        .unwrap();
    assert_eq!(sub["school_id"].as_str(), Some("s-1"));
    assert_eq!(cloud.school_id().as_deref(), Some("s-1"), "school_id tersimpan untuk sinkronisasi");

    // Upsert + delete memakai URL/header/body yang benar.
    cloud
        .upsert(
            "classes",
            &[json!({"id":"11111111-1111-1111-1111-111111111111","school_id":"s-1","local_id":1,"name":"X IPA 1"})],
        )
        .await
        .unwrap();
    cloud
        .delete_rows("classes", "s-1", &["11111111-1111-1111-1111-111111111111".into()])
        .await
        .unwrap();
    let l = log.lock().unwrap();
    let up = l.iter().find(|x| x.contains("POST /rest/v1/classes?on_conflict=id")).expect("upsert tercatat");
    assert!(up.contains("prefer=resolution=merge-duplicates"), "{up}");
    assert!(up.contains("X IPA 1"));
    let del = l.iter().find(|x| x.contains("DELETE /rest/v1/classes?")).expect("delete tercatat");
    assert!(del.contains("school_id=eq.s-1"), "{del}");
    assert!(del.contains("id=in.(11111111-1111-1111-1111-111111111111)"), "{del}");
    drop(l);
    bersih();
}

#[tokio::test]
async fn verifikasi_token_tidak_dikenal_ditolak_dan_diingat() {
    let _g = MOCK_GUARD.lock().await;
    let (cloud, log, routes) = baru();
    {
        let mut r = routes.lock().unwrap();
        r.insert(
            "POST /auth/v1/token".into(),
            (400, r#"{"error":"invalid_grant","error_description":"Invalid login credentials"}"#.into()),
        );
        r.insert("POST /rest/v1/rpc/cloud_cek_kode".into(), (200, "false".into()));
    }
    let url = spawn_mock(routes.clone(), log.clone()).await;
    std::env::set_var("MEDPRO_CLOUD_URL", &url);
    let v = CloudVerify {
        code: "CLOUD-0000-0000-0001",
        offline_license_id: "medpro-x",
        username: "admin-uks",
        school_name: "SMK Uji Coba",
    };
    let err = cloud.verify_code(v).await.unwrap_err();
    assert!(err.to_string().contains("tidak dikenali"), "{err}");
    assert!(!cloud.signed_in(), "sesi sisa dibuang setelah token ditolak");
    let jumlah = log.lock().unwrap().len();

    // Panggilan berikutnya cepat gagal TANPA satu pun request (kode diingat).
    let err2 = cloud.verify_code(v).await.unwrap_err();
    assert!(err2.to_string().contains("tidak dikenali"));
    assert_eq!(log.lock().unwrap().len(), jumlah, "token yang sudah ditolak tidak boleh menembak server lagi");
    bersih();
}

#[tokio::test]
async fn redeem_belum_terdaftar_mengembalikan_none() {
    let _g = MOCK_GUARD.lock().await;
    let (cloud, log, routes) = baru();
    {
        let mut r = routes.lock().unwrap();
        r.insert("POST /auth/v1/token".into(), (200, SESI_JSON.into()));
        r.insert("POST /rest/v1/rpc/cloud_redeem_code".into(), (200, r#"{"claimed":false}"#.into()));
    }
    let url = spawn_mock(routes.clone(), log.clone()).await;
    std::env::set_var("MEDPRO_CLOUD_URL", &url);
    // redeem_code memakai rpc_fast → wajib punya sesi lebih dulu.
    cloud.sign_in("uji@example.com", "rahasia-panjang").await.unwrap();
    let hasil = cloud.redeem_code("CLOUD-FC39-AEBF-85F1", "medpro-x", "SMK Uji", "admin-uks").await.unwrap();
    assert!(hasil.is_none(), "claimed=false wajib None, bukan error");
    bersih();
}

#[tokio::test]
async fn upsert_tanpa_sesi_cloud_ditolak_jelas() {
    let _g = MOCK_GUARD.lock().await;
    let (cloud, log, routes) = baru();
    let url = spawn_mock(routes.clone(), log.clone()).await;
    std::env::set_var("MEDPRO_CLOUD_URL", &url);
    let err = cloud.upsert("classes", &[json!({"id":"x","school_id":"s"})]).await.unwrap_err();
    assert!(matches!(err, AppError::Unauthorized(_)), "{err}");
    assert!(err.to_string().contains("Belum tersambung"));
    bersih();
}

#[tokio::test]
async fn storage_put_get_roundtrip() {
    let _g = MOCK_GUARD.lock().await;
    let (cloud, log, routes) = baru();
    {
        let mut r = routes.lock().unwrap();
        r.insert("POST /auth/v1/token".into(), (200, SESI_JSON.into()));
        r.insert("POST /storage/v1/object/medicalpro-photos/s-1/uji.jpg".into(), (200, "{}".into()));
        r.insert("GET /storage/v1/object/medicalpro-photos/s-1/uji.jpg".into(), (200, "ISINYA".into()));
    }
    let url = spawn_mock(routes.clone(), log.clone()).await;
    std::env::set_var("MEDPRO_CLOUD_URL", &url);
    cloud.sign_in("uji@example.com", "rahasia-panjang").await.unwrap();
    cloud.storage_put("s-1/uji.jpg", b"ISINYA".to_vec()).await.unwrap();
    let bytes = cloud.storage_get("s-1/uji.jpg").await.unwrap();
    assert_eq!(bytes, b"ISINYA");
    let err = cloud.storage_put("s-1/besar.jpg", vec![0u8; 1_000_001]).await.unwrap_err();
    assert!(err.to_string().contains("1 MB"), "{err}");
    bersih();
}

#[tokio::test]
async fn ping_menjawab_dengan_status_dan_waktu() {
    let _g = MOCK_GUARD.lock().await;
    let (cloud, log, routes) = baru();
    routes.lock().unwrap().insert("GET /rest/v1/".into(), (200, "{}".into()));
    let url = spawn_mock(routes.clone(), log.clone()).await;
    std::env::set_var("MEDPRO_CLOUD_URL", &url);
    let v = cloud.ping().await.unwrap();
    assert_eq!(v["ok"], json!(true));
    assert_eq!(v["status"], json!(200));
    assert!(v["ms"].as_u64().is_some());
    bersih();
}

#[tokio::test]
async fn galat_server_dipetakan_dengan_pesan_yang_jelas() {
    let _g = MOCK_GUARD.lock().await;
    let (cloud, log, routes) = baru();
    {
        let mut r = routes.lock().unwrap();
        r.insert("POST /auth/v1/token".into(), (200, SESI_JSON.into()));
        r.insert(
            "POST /rest/v1/rpc/cloud_subscription".into(),
            (400, r#"{"message":"maaf","code":"PGRST106"}"#.into()),
        );
    }
    let url = spawn_mock(routes.clone(), log.clone()).await;
    std::env::set_var("MEDPRO_CLOUD_URL", &url);
    cloud.sign_in("uji@example.com", "rahasia-panjang").await.unwrap();
    let err = cloud.refresh().await.unwrap_err();
    assert!(err.to_string().contains("maaf"), "{err}");
    assert!(err.to_string().contains("PGRST106"), "{err}");
    bersih();
}

#[tokio::test]
async fn profil_sekolah_disimpan_dan_dibaca_dengan_url_yang_benar() {
    let _g = MOCK_GUARD.lock().await;
    let (cloud, log, routes) = baru();
    {
        let mut r = routes.lock().unwrap();
        r.insert("POST /auth/v1/token".into(), (200, SESI_JSON.into()));
        r.insert("PATCH /rest/v1/schools".into(), (204, String::new()));
        r.insert(
            "GET /rest/v1/schools".into(),
            (
                200,
                r#"[{"name":"SMK Al-Marwah Pamengpeuk","level":"SMK","academic_year":"2026/2027","advisor_name":"Bu Rina","username":"admin-uks"}]"#.into(),
            ),
        );
    }
    let url = spawn_mock(routes.clone(), log.clone()).await;
    std::env::set_var("MEDPRO_CLOUD_URL", &url);
    cloud.sign_in("uji@example.com", "rahasia-panjang").await.unwrap();

    cloud
        .school_profile_save("s-1", &json!({ "name": "SMK Al-Marwah Pamengpeuk", "level": "SMK", "username": "admin-uks" }))
        .await
        .unwrap();
    // Guard log dibatasi blok: clippy `await_holding_lock` menuntut guard std
    // selesai sebelum `.await` berikutnya (drop() saja tidak dihitung).
    let patch = {
        let l = log.lock().unwrap();
        l.iter().find(|x| x.contains("PATCH /rest/v1/schools?id=eq.s-1")).expect("PATCH profil tercatat").clone()
    };
    assert!(patch.contains("\"name\":\"SMK Al-Marwah Pamengpeuk\""), "{patch}");

    let p = cloud.school_profile("s-1").await.unwrap();
    assert_eq!(p["name"], json!("SMK Al-Marwah Pamengpeuk"));
    assert_eq!(p["level"], json!("SMK"));
    assert_eq!(p["advisor_name"], json!("Bu Rina"));
    bersih();
}
