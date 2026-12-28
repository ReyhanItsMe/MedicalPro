//! Host dan Client sungguhan di dua folder data, lewat HTTP/WebSocket loopback.
use std::{path::PathBuf, sync::Arc, time::Duration};

use medicalpro_lib::core::Core;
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

async fn host(d: &Dir, port: u16) -> Arc<Core> {
    let h = Core::new(&d.0).unwrap();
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
