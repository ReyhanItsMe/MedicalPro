//! Uji lapis Cloud Rust terhadap Supabase sungguhan.
//!
//!   cargo run --no-default-features --example cloudcheck -- <email> <password>
//!
//! Alur: daftar/masuk akun -> daftarkan sekolah -> terbitkan lisensi cloud ->
//! verifikasi token Cloud -> cek status langganan -> buat QR cloud -> pastikan
//! perangkat lain tidak bisa memakai token yang sama untuk menjadi Akun Pusat.
use medicalpro_lib::cloud::{Cloud, CloudVerify};

#[tokio::main(flavor = "current_thread")]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut args = std::env::args().skip(1);
    let email = args.next().expect("email akun cloud");
    let password = args.next().expect("password akun cloud");
    let dir = std::env::temp_dir().join(format!("medpro-cloudcheck-{}", std::process::id()));
    std::fs::create_dir_all(&dir)?;

    let cloud = Cloud::new(&dir)?;
    println!("1. daftar/masuk: {:?}", cloud.sign_up(&email, &password).await?);
    println!("   sesi tersimpan: {}", cloud.signed_in());

    let school = format!("ZZ RS UJI {}", std::process::id());
    let sid = cloud.rpc("create_school", serde_json::json!({ "p_name": school, "p_level": "SMK" })).await?;
    println!("2. create_school: {sid}");

    // Token harus berbentuk seperti yang diterbitkan `admin_grant_cloud_license`
    // (`CLOUD-XXXX-XXXX-XXXX`, hex kapital), karena `verify_code` memvalidasinya.
    let hex = medicalpro_lib::utils::random_token().to_uppercase();
    let code = format!("CLOUD-{}-{}-{}", &hex[0..4], &hex[4..8], &hex[8..12]);
    let terbit = cloud
        .rpc(
            "cloud_activate_license",
            serde_json::json!({
                "p_code": code,
                "p_offline_license_id": "lic_rs_offline_001",
                "p_username": "uksuji",
                "p_school_name": school,
                "p_plan": "SCHOOL",
                "p_duration_days": 30,
            }),
        )
        .await?;
    println!("3. terbitkan lisensi cloud (admin): {terbit}");

    let sub = cloud
        .verify_code(CloudVerify {
            code: &code,
            offline_license_id: "lic_rs_offline_001",
            username: "uksuji",
            school_name: &school,
        })
        .await?;
    println!("4. verifikasi token Cloud: {sub}");
    println!("5. status lokal (offline-safe): {:?}", cloud.local_state());

    let pair = cloud.pair_create(false, 24).await?;
    println!("6. cloud_pair_create: {pair}");

    let devs = cloud.devices().await?;
    println!("7. cloud_devices: {devs}");

    // Akun kedua: klaim QR lalu pastikan aktivasi lisensi ditolak server.
    let dir2 = std::env::temp_dir().join(format!("medpro-cloudcheck2-{}", std::process::id()));
    std::fs::create_dir_all(&dir2)?;
    let client = Cloud::new(&dir2)?;
    let cemail = format!("client-{email}");
    println!("8. client sign_up: {:?}", client.sign_up(&cemail, &password).await?);
    let token = pair["token"].as_str().unwrap_or_default();
    println!("9. cloud_pair_claim: {:?}", client.pair_claim(token, "HP Uji Rust", "ANDROID").await?);
    println!("10. client status: {}", client.refresh().await?);
    let tolak = client
        .verify_code(CloudVerify {
            code: &code,
            offline_license_id: "lic_rs_offline_001",
            username: "uksuji",
            school_name: &school,
        })
        .await;
    println!("11. client coba verifikasi token yang sama (harus gagal): {:?}", tolak.err().map(|e| e.to_string()));

    cloud.forget()?;
    println!("12. keluar: sesi kosong = {}", !cloud.signed_in());
    Ok(())
}
