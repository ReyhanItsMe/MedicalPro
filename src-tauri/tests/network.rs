//! Host dan Client sungguhan di dua folder data, lewat HTTP/WebSocket loopback.
use std::{path::PathBuf, sync::Arc, time::Duration};

use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use ed25519_dalek::{Signer, SigningKey};
use medicalpro_lib::{core::Core, license::LicensePayload};
use serde_json::{json, Value};

struct Dir(PathBuf);
impl Drop for Dir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}
fn dir() -> Dir {
    Dir(std::env::temp_dir().join(format!("medpro-{}", medicalpro_lib::utils::random_token())))
}

async fn call(c: &Arc<Core>, cmd: &str, a: Value) -> Value {
    c.clone().invoke(cmd, a, Some(medicalpro_lib::utils::random_token())).await.unwrap_or_else(|e| panic!("{cmd}: {e}"))
}

async fn until(what: &str, f: impl Fn() -> bool) {
    for _ in 0..150 {
        if f() {
            return;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    panic!("waktu habis: {what}");
}

fn sign_test_license(sk: &SigningKey, tier: &str) -> String {
    let payload = LicensePayload {
        school: "SMK Contoh A".into(),
        tier: tier.into(),
        issued_at: "2026-12-29".into(),
        id: "lic_test".into(),
    };
    let json_bytes = serde_json::to_vec(&payload).unwrap();
    let sig = sk.sign(&json_bytes);
    format!(
        "MEDPRO.{}.{}",
        URL_SAFE_NO_PAD.encode(&json_bytes),
        URL_SAFE_NO_PAD.encode(sig.to_bytes())
    )
}

async fn host(d: &Dir, port: u16) -> Arc<Core> {
    let sk = SigningKey::from_bytes(&[9u8; 32]);
    let vk = sk.verifying_key().to_bytes();
    let h = Core::new_with_verifying_key(&d.0, vk).unwrap();
    let lic_key = sign_test_license(&sk, "SCHOOL");
    h.set_terms_ok().unwrap();
    call(&h, "license.activate", json!({ "key": lic_key })).await;
    call(&h, "app.register", json!({ "school_name": "SMK Contoh A", "school_level": "SMK", "username": "ukssekolahA",
        "password": "rahasia1", "academic_year": "2026/2027", "classes": ["X RPL 1", "XI TKJ 2"] })).await;
    call(&h, "settings.set", json!({ "values": { "host_port": port } })).await;
    call(&h, "app.host_start", json!({})).await;
    h
}

fn free_port() -> u16 {
    std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port()
}

#[tokio::test(flavor = "multi_thread")]
async fn sync_offline_queue_and_kick() {
    let (hd, cd, port) = (dir(), dir(), free_port());
    let h = host(&hd, port).await;
    let c = Core::new(&cd.0).unwrap();
    c.set_terms_ok().unwrap();
    let addr = format!("127.0.0.1:{port}@ukssekolahA");

    let bad = c.clone().invoke("app.connect", json!({ "address": addr, "password": "salah123", "device_name": "HP Ani" }), None).await;
    assert_eq!(bad.unwrap_err().kind(), "business");
    call(&c, "app.connect", json!({ "address": addr, "password": "rahasia1", "device_name": "HP Ani" })).await;
    until("client tersambung", || c.client.is_connected()).await;

    // Mutasi Client langsung ada di Host dan disiarkan balik.
    let mut ev = c.subscribe();
    call(&c, "patient.save", json!({ "full_name": "Budi", "class_id": 1, "qr_code": "77" })).await;
    let got = tokio::time::timeout(Duration::from_secs(5), async {
        loop {
            if ev.recv().await.unwrap()["table"] == "patients" { break }
        }
    });
    got.await.expect("siaran perubahan");
    assert_eq!(call(&h, "patient.list", json!({})).await[0]["full_name"], "Budi");
    let audit = call(&h, "audit.list", json!({})).await;
    assert_eq!(audit[0]["device_name"], "HP Ani");

    // Host mati: input masuk antrean, data terakhir masih terbaca.
    call(&c, "patient.list", json!({})).await;
    call(&h, "app.host_stop", json!({})).await;
    until("client sadar terputus", || !c.client.is_connected()).await;
    assert_eq!(call(&c, "patient.save", json!({ "full_name": "Sari", "class_id": 2 })).await["queued"], true);
    assert_eq!(call(&c, "class.save", json!({ "name": "" })).await["queued"], true);
    assert_eq!(call(&c, "patient.list", json!({})).await[0]["full_name"], "Budi");
    assert_eq!(c.client.queue_count(), 2);

    // Host hidup lagi: antrean terkirim sendiri, yang ditolak aturan bisnis ditandai gagal.
    call(&h, "app.host_start", json!({})).await;
    until("antrean terkirim", || c.client.queue().unwrap().iter().all(|q| q["status"] == "FAILED")).await;
    assert_eq!(c.client.queue_count(), 1);
    assert_eq!(call(&h, "patient.list", json!({ "search": "Sari" })).await.as_array().unwrap().len(), 1);

    // Kick memutus Client seketika dan tokennya tidak berlaku lagi.
    until("tersambung ulang", || c.client.is_connected()).await;
    let s = call(&h, "session.list", json!({})).await;
    call(&h, "session.kick", json!({ "id": s[0]["id"] })).await;
    until("client keluar", || c.status()["mode"] == "none").await;
    assert_eq!(c.clone().invoke("patient.list", json!({}), None).await.unwrap_err().kind(), "unauthorized");
    call(&h, "app.host_stop", json!({})).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn rpc_requires_token_and_login_is_throttled() {
    let (hd, port) = (dir(), free_port());
    let h = host(&hd, port).await;
    let http = reqwest::Client::builder().no_proxy().build().unwrap();
    let url = |p: &str| format!("http://127.0.0.1:{port}/api/{p}");
    let r = http.post(url("rpc")).json(&json!({ "cmd": "patient.list" })).send().await.unwrap();
    assert_eq!(r.status(), 401);
    let r = http.post(url("rpc")).bearer_auth("palsu").json(&json!({ "cmd": "patient.list" })).send().await.unwrap();
    assert_eq!(r.status(), 401);
    for _ in 0..5 {
        http.post(url("login")).json(&json!({ "username": "ukssekolahA", "password": "x" })).send().await.unwrap();
    }
    let r = http.post(url("login")).json(&json!({ "username": "ukssekolahA", "password": "rahasia1" })).send().await.unwrap();
    assert_eq!(r.status(), 422);
    call(&h, "app.host_stop", json!({})).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn backup_roundtrip_with_photo_and_bad_archive() {
    let (hd, nd) = (dir(), dir());
    let h = host(&hd, free_port()).await;
    let mut png = std::io::Cursor::new(Vec::new());
    image::DynamicImage::new_rgb8(2000, 1000).write_to(&mut png, image::ImageFormat::Png).unwrap();
    use base64::Engine;
    let data = format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(png.into_inner()));
    call(&h, "item.save", json!({ "name": "Kasa", "category": "Alat P3K", "unit": "pak", "unit_price": 1, "min_stock": 0, "photo_data": data })).await;
    let photo = call(&h, "item.list", json!({})).await[0]["photo_path"].as_str().unwrap().to_string();
    let img = image::open(hd.0.join("photos").join(&photo)).unwrap();
    assert_eq!((img.width(), img.height()), (1024, 512));

    let (_, bytes) = h.backup_bytes().unwrap();
    call(&h, "item.save", json!({ "name": "Setelah backup", "category": "X", "unit": "x", "unit_price": 1, "min_stock": 0 })).await;
    let zip = hd.0.join("b.zip");
    std::fs::write(&zip, &bytes).unwrap();

    // File rusak tidak boleh menyentuh data aktif.
    let junk = hd.0.join("junk.zip");
    std::fs::write(&junk, b"bukan zip").unwrap();
    assert_eq!(h.restore(&junk).await.unwrap_err().kind(), "business");
    assert_eq!(call(&h, "item.list", json!({})).await.as_array().unwrap().len(), 2);

    h.restore(&zip).await.unwrap();
    assert_eq!(call(&h, "item.list", json!({})).await.as_array().unwrap().len(), 1);

    // Perangkat baru: pulihkan lalu masuk dengan akun yang sama.
    let n = Core::new(&nd.0).unwrap();
    n.restore(&zip).await.unwrap();
    call(&n, "app.login", json!({ "username": "ukssekolaha", "password": "rahasia1" })).await;
    assert!(call(&n, "photo.get", json!({ "name": photo })).await.as_str().unwrap().starts_with("data:image/jpeg"));
    call(&h, "app.host_stop", json!({})).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn license_guards_host_but_allows_unlicensed_client() {
    let (ud, hd, cd, port) = (dir(), dir(), dir(), free_port());

    // Tanpa lisensi: register dan aktivasi kode palsu ditolak.
    let unlicensed = Core::new(&ud.0).unwrap();
    assert_eq!(unlicensed.status()["license"]["active"], false);
    assert_eq!(unlicensed.status()["license"]["tier"], "NONE");
    let reg_err = unlicensed
        .clone()
        .invoke(
            "app.register",
            json!({ "school_name": "SMA Tanpa Lisensi", "school_level": "SMA", "username": "uks1", "password": "rahasia1", "academic_year": "2026/2027" }),
            None,
        )
        .await
        .unwrap_err();
    assert_eq!(reg_err.kind(), "business");

    let act_err = unlicensed
        .clone()
        .invoke("license.activate", json!({ "key": "MEDPRO.palsu.sig" }), None)
        .await
        .unwrap_err();
    assert_eq!(act_err.kind(), "business");

    // Client tanpa lisensi tetap bisa terhubung ke Host yang sudah berlisensi.
    let h = host(&hd, port).await;
    assert_eq!(call(&h, "license.status", json!({})).await["active"], true);
    assert_eq!(call(&h, "license.status", json!({})).await["tier"], "SCHOOL");
    assert_eq!(call(&h, "license.status", json!({})).await["school"], "SMK Contoh A");

    let c = Core::new(&cd.0).unwrap();
    c.set_terms_ok().unwrap();
    assert_eq!(c.status()["license"]["active"], false);
    let addr = format!("127.0.0.1:{port}@ukssekolahA");
    call(&c, "app.connect", json!({ "address": addr, "password": "rahasia1", "device_name": "HP Relawan" })).await;
    until("client tersambung tanpa lisensi", || c.client.is_connected()).await;
    assert_eq!(call(&c, "class.list", json!({})).await.as_array().unwrap().len(), 2);

    call(&h, "app.host_stop", json!({})).await;
}

