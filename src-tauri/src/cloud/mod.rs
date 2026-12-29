//! Lapisan Cloud MedicalPro.
//!
//! Semua akses Supabase (Auth, REST/RPC, Storage) terjadi di sini — di dalam Rust —
//! dan UI hanya memanggilnya lewat satu pintu IPC `core_invoke` seperti fitur lokal.
//! Tidak ada koneksi langsung ke PostgreSQL dari aplikasi.
//!
//! Aturan yang dijaga modul ini:
//!  * Hanya kunci *publishable* yang dibundel; izin sebenarnya ditegakkan RLS Supabase.
//!  * Lisensi cloud hanya bisa diaktifkan/diperpanjang oleh Host (supervisor); RPC
//!    server ikut menolak client, jadi dua lapis pengaman.
//!  * Status langganan (ACTIVE / GRACE / EXPIRED) dihitung ulang secara lokal dari
//!    `expires_at` sehingga tampilan tetap benar saat perangkat offline.
//!  * Sesi (access/refresh token) disimpan di `cloud.json` perangkat, bukan di database
//!    yang ikut backup.

use std::{
    fs,
    path::{Path, PathBuf},
    sync::{Mutex, MutexGuard},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::error::{biz, AppError, AppResult};

pub mod sync;

/// Proyek Supabase MedicalPro. Kunci publishable aman dibundel: seluruh izin via RLS.
pub const SUPABASE_URL: &str = "https://wzvdlkjeimocececclsy.supabase.co";
pub const SUPABASE_KEY: &str = "sb_publishable_WhBG-iog8lwSKOHVg4_o5g_KClpOvYl";

const SESSION_FILE: &str = "cloud.json";

fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default)]
struct Session {
    email: String,
    access_token: String,
    refresh_token: String,
    /// Epoch milidetik.
    expires_at: i64,
    user_id: String,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default)]
struct Persisted {
    session: Option<Session>,
    /// Salinan status langganan terakhir agar tampilan benar walau offline.
    subscription: Option<Value>,
}

pub struct Cloud {
    http: reqwest::Client,
    path: PathBuf,
    state: Mutex<Persisted>,
    refreshing: tokio::sync::Mutex<()>,
}

fn net(e: reqwest::Error) -> AppError {
    AppError::Network(format!("Cloud tidak terjangkau: {e}. Periksa koneksi internet."))
}

/// Padanan galat PostgREST: pesan & kode dari server diteruskan apa adanya.
fn api_error(status: reqwest::StatusCode, body: &Value) -> AppError {
    let msg = body["message"].as_str().or_else(|| body["msg"].as_str()).unwrap_or("Permintaan cloud ditolak");
    let code = body["code"].as_str().unwrap_or("");
    let text = format!("{msg}{}", if code.is_empty() { String::new() } else { format!(" ({code})") });
    match status.as_u16() {
        401 | 403 => AppError::Unauthorized(text),
        413 => AppError::Business("Foto melebihi batas 1 MB. Kompres ulang sebelum mengunggah.".into()),
        _ => AppError::Business(text),
    }
}

impl Cloud {
    pub fn new(dir: &Path) -> AppResult<Self> {
        let path = dir.join(SESSION_FILE);
        let state: Persisted = fs::read(&path).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        let http = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(10))
            .timeout(Duration::from_secs(30))
            .user_agent(format!("MedicalPro/{}", env!("CARGO_PKG_VERSION")))
            .build()
            .map_err(|e| AppError::Internal(e.to_string()))?;
        Ok(Self { http, path, state: Mutex::new(state), refreshing: tokio::sync::Mutex::new(()) })
    }

    fn save(&self, st: &Persisted) -> AppResult<()> {
        let tmp = self.path.with_extension("json.tmp");
        fs::write(&tmp, serde_json::to_vec_pretty(st)?)?;
        fs::rename(tmp, &self.path)?;
        Ok(())
    }

    fn session(&self) -> Option<Session> {
        lock(&self.state).session.clone().filter(|s| !s.access_token.is_empty())
    }

    pub fn signed_in(&self) -> bool {
        self.session().is_some()
    }

    pub fn email(&self) -> Option<String> {
        self.session().map(|s| s.email)
    }

    /// Menyimpan status langganan terakhir (dipakai UI offline & notifikasi H-7/H-3).
    pub fn cached_subscription(&self) -> Option<Value> {
        lock(&self.state).subscription.clone()
    }

    pub fn store_subscription(&self, v: Value) -> AppResult<()> {
        let mut st = lock(&self.state);
        st.subscription = Some(v);
        let clone = st.clone();
        drop(st);
        self.save(&clone)
    }

    pub fn forget(&self) -> AppResult<()> {
        let mut st = lock(&self.state);
        st.session = None;
        let clone = st.clone();
        drop(st);
        self.save(&clone)
    }

    // ---- HTTP dasar -------------------------------------------------------

    async fn send(&self, method: reqwest::Method, path: &str, body: Option<&Value>, token: Option<&str>) -> AppResult<Value> {
        self.send_h(method, path, body, token, &[]).await
    }

    /// Sama seperti `send`, dengan header tambahan (mis. `Prefer` untuk upsert).
    async fn send_h(
        &self,
        method: reqwest::Method,
        path: &str,
        body: Option<&Value>,
        token: Option<&str>,
        headers: &[(&str, &str)],
    ) -> AppResult<Value> {
        let mut rq = self
            .http
            .request(method, format!("{SUPABASE_URL}{path}"))
            .header("apikey", SUPABASE_KEY)
            .header("accept", "application/json");
        for (k, v) in headers {
            rq = rq.header(*k, *v);
        }
        if let Some(t) = token {
            rq = rq.bearer_auth(t);
        }
        if let Some(b) = body {
            rq = rq.json(b);
        }
        let rs = rq.send().await.map_err(net)?;
        let status = rs.status();
        let text = rs.text().await.map_err(net)?;
        let value: Value = if text.trim().is_empty() { Value::Null } else { serde_json::from_str(&text).unwrap_or(Value::String(text)) };
        if status.is_success() {
            Ok(value)
        } else {
            Err(api_error(status, &value))
        }
    }

    /// Login email + password ke Supabase Auth, simpan sesi ke `cloud.json`.
    pub async fn sign_in(&self, email: &str, password: &str) -> AppResult<Value> {
        let email = email.trim().to_lowercase();
        if !email.contains('@') {
            return biz("Email akun cloud tidak valid");
        }
        if password.len() < 6 {
            return biz("Password cloud minimal 6 karakter");
        }
        let body = json!({ "email": email, "password": password });
        let v = self.send(reqwest::Method::POST, "/auth/v1/token?grant_type=password", Some(&body), None).await?;
        self.adopt_session(&email, &v)?;
        Ok(json!({ "email": email }))
    }

    /// Mendaftar akun cloud baru (auto-confirm aktif di proyek ini), lalu menyimpan sesi.
    pub async fn sign_up(&self, email: &str, password: &str) -> AppResult<Value> {
        let email = email.trim().to_lowercase();
        if !email.contains('@') {
            return biz("Email akun cloud tidak valid");
        }
        if password.len() < 6 {
            return biz("Password cloud minimal 6 karakter");
        }
        let body = json!({ "email": email, "password": password });
        self.send(reqwest::Method::POST, "/auth/v1/signup", Some(&body), None).await?;
        self.sign_in(&email, password).await
    }

    fn adopt_session(&self, email: &str, v: &Value) -> AppResult<()> {
        let access = v["access_token"].as_str().unwrap_or("").to_string();
        let refresh = v["refresh_token"].as_str().unwrap_or("").to_string();
        if access.is_empty() || refresh.is_empty() {
            return biz("Balasan login cloud tidak berisi token");
        }
        let ttl = v["expires_in"].as_i64().unwrap_or(3600);
        let session = Session {
            email: email.to_string(),
            access_token: access,
            refresh_token: refresh,
            expires_at: now_ms() + ttl * 1000,
            user_id: v["user"]["id"].as_str().unwrap_or("").to_string(),
        };
        let mut st = lock(&self.state);
        st.session = Some(session);
        let clone = st.clone();
        drop(st);
        self.save(&clone)
    }

    /// Memastikan token masih sah; memperbarui otomatis bila hampir kedaluwarsa.
    async fn token(&self) -> AppResult<String> {
        let Some(s) = self.session() else {
            return Err(AppError::Unauthorized("Belum masuk ke akun cloud".into()));
        };
        if s.expires_at - now_ms() > 60_000 {
            return Ok(s.access_token);
        }
        let Ok(_guard) = self.refreshing.try_lock() else {
            return Ok(s.access_token);
        };
        let body = json!({ "refresh_token": s.refresh_token });
        match self.send(reqwest::Method::POST, "/auth/v1/token?grant_type=refresh_token", Some(&body), None).await {
            Ok(v) => {
                self.adopt_session(&s.email, &v)?;
                Ok(v["access_token"].as_str().unwrap_or("").to_string())
            }
            Err(_) => {
                // Refresh token ditolak = sesi berakhir (mis. diputus Host).
                self.forget()?;
                Err(AppError::Unauthorized("Sesi cloud berakhir. Silakan masuk kembali.".into()))
            }
        }
    }

    pub async fn rpc(&self, name: &str, args: Value) -> AppResult<Value> {
        let token = self.token().await?;
        self.send(reqwest::Method::POST, &format!("/rest/v1/rpc/{name}"), Some(&args), Some(&token)).await
    }

    pub async fn rest_get(&self, path_and_query: &str) -> AppResult<Value> {
        let token = self.token().await?;
        self.send(reqwest::Method::GET, &format!("/rest/v1/{path_and_query}"), None, Some(&token)).await
    }

    /// ID sekolah Cloud dari status langganan terakhir.
    pub fn school_id(&self) -> Option<String> {
        lock(&self.state)
            .subscription
            .as_ref()
            .and_then(|s| s.get("school_id"))
            .and_then(Value::as_str)
            .map(str::to_string)
            .filter(|s| !s.is_empty())
    }

    // ---- Sinkronisasi data ------------------------------------------------

    /// Upsert baris ke tabel Cloud: kuncinya `(school_id, local_id)` sehingga data
    /// lokal Host tidak terduplikasi walau permintaan dikirim ulang.
    pub async fn upsert(&self, table: &str, rows: &[Value]) -> AppResult<()> {
        if rows.is_empty() {
            return Ok(());
        }
        let token = self.token().await?;
        let body = Value::Array(rows.to_vec());
        self.send_h(
            reqwest::Method::POST,
            &format!("/rest/v1/{table}?on_conflict=school_id,local_id"),
            Some(&body),
            Some(&token),
            &[("prefer", "resolution=merge-duplicates,return=minimal")],
        )
        .await
        .map(|_| ())
    }

    /// Menghapus satu baris Cloud berdasarkan pasangan (school_id, local_id).
    pub async fn delete_row(&self, table: &str, school_id: &str, local_id: i64) -> AppResult<()> {
        let token = self.token().await?;
        self.send_h(
            reqwest::Method::DELETE,
            &format!("/rest/v1/{table}?school_id=eq.{school_id}&local_id=eq.{local_id}"),
            None,
            Some(&token),
            &[("prefer", "return=minimal")],
        )
        .await
        .map(|_| ())
    }

    /// Mengunggah foto ke bucket `<school_id>/...` (maksimal 1 MB, ditegakkan bucket).
    pub async fn storage_put(&self, path: &str, bytes: Vec<u8>) -> AppResult<()> {
        if bytes.len() > 1_000_000 {
            return biz("Foto melebihi batas 1 MB. Kompres ulang sebelum mengunggah.");
        }
        let token = self.token().await?;
        let rs = self
            .http
            .post(format!("{SUPABASE_URL}/storage/v1/object/medicalpro-photos/{path}"))
            .header("apikey", SUPABASE_KEY)
            .header("x-upsert", "true")
            .header("content-type", "image/jpeg")
            .bearer_auth(token)
            .body(bytes)
            .send()
            .await
            .map_err(net)?;
        let status = rs.status();
        let text = rs.text().await.map_err(net)?;
        if status.is_success() {
            return Ok(());
        }
        let value: Value = serde_json::from_str(&text).unwrap_or(Value::String(text));
        Err(api_error(status, &value))
    }

    // ---- Identitas cloud tanpa login email --------------------------------

    /// Argumen aktivasi cloud dari Host (dibundel supaya tanda tangan fungsi
    /// tetap ringkas dan mudah dibaca).
    pub struct HostActivate<'a> {
        pub code: &'a str,
        pub offline_license_id: &'a str,
        pub username: &'a str,
        pub school_name: &'a str,
        pub level: &'a str,
        pub academic_year: &'a str,
        pub plan: &'a str,
        pub days: i64,
    }


    /// Menurunkan kredensial cloud secara **deterministik** dari kode lisensi
    /// cloud (Host) atau token QR Pairing (Client).
    ///
    /// Pengguna sekolah/relawan tidak pernah diminta mengisi email atau password
    /// terpisah — kode lisensi/QR itulah kredensialnya. Karena diturunkan dari
    /// rahasia yang sama, perangkat bisa masuk kembali kapan saja tanpa bantuan
    /// admin, dan akun cloud otomatis mengikuti sekolah yang benar.
    pub fn derived_credentials(scope: &str, secret: &str) -> (String, String) {
        let material = format!("medicalpro-cloud-v1|{scope}|{}", secret.trim());
        let digest = crate::utils::sha256(&material);
        let local = &digest[..24];
        let password = format!("MP{}", &digest[24..56]);
        (format!("{local}@cloud.medicalpro.id"), password)
    }

    /// Masuk ke akun cloud; bila belum ada, daftar dulu (auto-confirm aktif).
    async fn sign_in_or_sign_up(&self, email: &str, password: &str) -> AppResult<()> {
        if self.sign_in(email, password).await.is_ok() {
            return Ok(());
        }
        // Akun belum ada → daftar. Bila ternyata sudah ada (password berbeda),
        // sign_up gagal dan sign_in berikutnya yang menentukan pesan galatnya.
        let _ = self.sign_up(email, password).await;
        self.sign_in(email, password).await.map(|_| ())
    }

    /// Aktivasi cloud dari **kode lisensi cloud** saja (Host).
    ///
    /// Langkah: turunkan identitas → masuk/daftar → pastikan sekolah ada di
    /// cloud (`create_school` bila belum) → aktifkan lisensi lewat RPC yang juga
    /// memverifikasi nama sekolah, username, dan ID lisensi offline.
    pub async fn host_activate(&self, a: HostActivate<'_>) -> AppResult<Value> {
        let (email, password) = Self::derived_credentials("host", a.code);
        self.sign_in_or_sign_up(&email, &password).await?;

        // Verifikasi ke server: kode lisensi harus benar-benar terdaftar
        // (cloud_licenses / licenses). Bila terdaftar, akun turunan langsung
        // menjadi anggota sekolah tersebut — bukan membuat sekolah baru.
        if !self.redeem_code(a.code, a.offline_license_id, a.school_name, a.username).await? {
            // Kode belum ada di cloud: daftarkan sekolah baru dari data lokal
            // (jalur aktivasi pertama), lalu server tetap memverifikasi kode.
            self.rpc(
                "create_school",
                json!({
                    "p_name": a.school_name.trim(),
                    "p_level": a.level.trim(),
                    "p_city": Value::Null,
                    "p_advisor": Value::Null,
                    "p_academic_year": a.academic_year.trim(),
                }),
            )
            .await?;
        }
        self.activate(
            a.code,
            a.offline_license_id,
            a.username,
            a.school_name,
            a.plan,
            a.days,
        )
        .await
    }

    /// Client menukar **token QR Pairing Cloud** menjadi keanggotaan sekolah,
    /// tanpa form email: identitas cloud diturunkan dari token tersebut.
    pub async fn claim_with_token(&self, token: &str, device_name: &str, platform: &str) -> AppResult<Value> {
        let (email, password) = Self::derived_credentials("client", token);
        self.sign_in_or_sign_up(&email, &password).await?;
        self.pair_claim(token, device_name, platform).await
    }

    // ---- Lisensi cloud ----------------------------------------------------

    /// Memverifikasi kode lisensi ke server dan mendaftarkan perangkat ini sebagai
    /// anggota sekolah pemilik kode.
    ///
    /// `Ok(true)` = kode dikenali (keanggotaan terpasang), `Ok(false)` = kode belum
    /// terdaftar di cloud (pemanggil boleh membuat sekolah baru).
    pub async fn redeem_code(
        &self,
        code: &str,
        offline_license_id: &str,
        school_name: &str,
        display: &str,
    ) -> AppResult<bool> {
        let v = self
            .rpc(
                "cloud_redeem_code",
                json!({
                    "p_code": code.trim(),
                    "p_offline_id": offline_license_id.trim(),
                    "p_school_name": school_name.trim(),
                    "p_display": display.trim(),
                }),
            )
            .await?;
        if v["claimed"].as_bool().unwrap_or(false) {
            // Simpan status langganan agar UI langsung menampilkan plan/GRACE.
            let sub = self.rpc("cloud_subscription", json!({})).await.unwrap_or(Value::Null);
            self.store_subscription(sub)?;
            return Ok(true);
        }
        Ok(false)
    }

    /// Aktivasi/perpanjangan lisensi cloud dari Host. Verifikasi lisensi offline lama,
    /// username, dan nama sekolah dilakukan server (RPC `cloud_activate_license`).
    pub async fn activate(&self, code: &str, offline_license_id: &str, username: &str, school_name: &str, plan: &str, days: i64) -> AppResult<Value> {
        let args = json!({
            "p_code": code.trim(),
            "p_offline_license_id": offline_license_id.trim(),
            "p_username": username.trim(),
            "p_school_name": school_name.trim(),
            "p_plan": plan,
            "p_duration_days": days,
        });
        let v = self.rpc("cloud_activate_license", args).await?;
        self.store_subscription(v.clone())?;
        Ok(v)
    }

    /// Cek ulang status langganan ke server (tombol "Perbarui Status Langganan").
    pub async fn refresh(&self) -> AppResult<Value> {
        let v = self.rpc("cloud_subscription", json!({})).await?;
        self.store_subscription(v.clone())?;
        Ok(v)
    }

    pub async fn pair_create(&self, rotate: bool, hours: i64) -> AppResult<Value> {
        let name = if rotate { "cloud_pair_rotate" } else { "cloud_pair_create" };
        self.rpc(name, json!({ "p_hours": hours })).await
    }

    pub async fn pair_claim(&self, token: &str, device_name: &str, platform: &str) -> AppResult<Value> {
        let v = self
            .rpc("cloud_pair_claim", json!({ "p_token": token.trim(), "p_device_name": device_name, "p_platform": platform }))
            .await?;
        self.store_subscription(self.rpc("cloud_subscription", json!({})).await.unwrap_or(Value::Null))?;
        Ok(v)
    }

    pub async fn devices(&self) -> AppResult<Value> {
        self.rpc("cloud_devices", json!({})).await
    }

    pub async fn revoke_device(&self, device_id: &str) -> AppResult<Value> {
        self.rpc("cloud_revoke_device", json!({ "p_device_id": device_id })).await
    }

    // ---- Status untuk UI --------------------------------------------------

    /// Ringkasan siap-tampil: sesi, peran, sekolah, status langganan lengkap dengan
    /// sisa hari. Dihitung ulang dari `expires_at` agar tetap benar saat offline.
    pub fn status(&self) -> Value {
        let session = self.session();
        let sub = lock(&self.state).subscription.clone();
        let Some(sub) = sub.filter(|s| s.is_object()) else {
            return json!({
                "signed_in": session.is_some(),
                "email": session.as_ref().map(|s| s.email.clone()),
                "status": "NONE",
                "cloud_active": false,
                "can_write": true,
                "in_grace": false,
            });
        };
        json!({
            "signed_in": session.is_some(),
            "email": session.as_ref().map(|s| s.email.clone()),
            "school_id": sub["school_id"],
            "role": sub["role"],
            "plan": sub["plan"],
            "status": sub["status"],
            "cloud_active": sub["cloud_active"],
            "in_grace": sub["in_grace"],
            "can_write": sub["can_write"],
            "starts_at": sub["starts_at"],
            "expires_at": sub["expires_at"],
            "grace_until": sub["grace_until"],
            "days_left": sub["days_left"],
            "grace_days_left": sub["grace_days_left"],
        })
    }

    /// Status langganan versi lokal (tanpa jaringan), dari salinan terakhir.
    /// ACTIVE / GRACE (7 hari setelah expires_at) / EXPIRED / NONE.
    pub fn local_state(&self) -> (String, i64) {
        let sub = match lock(&self.state).subscription.clone() {
            Some(v) if v.is_object() => v,
            _ => return ("NONE".into(), 0),
        };
        let expires = sub["expires_at"].as_str().unwrap_or("");
        let Ok(dt) = chrono::DateTime::parse_from_rfc3339(expires).map(|d| d.with_timezone(&chrono::Utc)) else {
            return (sub["status"].as_str().unwrap_or("NONE").to_string(), 0);
        };
        let now = chrono::Utc::now();
        if now <= dt {
            let days = (dt - now).num_days();
            ("ACTIVE".into(), days)
        } else if now <= dt + chrono::Duration::days(7) {
            let days = ((dt + chrono::Duration::days(7)) - now).num_days();
            ("GRACE".into(), days)
        } else {
            ("EXPIRED".into(), 0)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir() -> PathBuf {
        let d = std::env::temp_dir().join(format!("medpro-cloud-{}", crate::utils::random_token()));
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn session_and_subscription_persist_between_launches() {
        let dir = temp_dir();
        {
            let c = Cloud::new(&dir).unwrap();
            assert!(c.session().is_none());
            c.store_subscription(json!({ "school_id": "s1", "status": "ACTIVE" })).unwrap();
            let mut st = lock(&c.state);
            st.session = Some(Session { email: "a@b.c".into(), access_token: "t".into(), refresh_token: "r".into(), expires_at: now_ms() + 900_000, user_id: "u".into() });
            let clone = st.clone();
            drop(st);
            c.save(&clone).unwrap();
        }
        let c2 = Cloud::new(&dir).unwrap();
        assert_eq!(c2.email().as_deref(), Some("a@b.c"));
        assert_eq!(c2.cached_subscription().unwrap()["school_id"], "s1");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn local_state_follows_active_gracing_expired() {
        let dir = temp_dir();
        let c = Cloud::new(&dir).unwrap();
        let at = |days: i64| (chrono::Utc::now() + chrono::Duration::days(days)).to_rfc3339();
        c.store_subscription(json!({ "expires_at": at(10), "status": "ACTIVE" })).unwrap();
        let (s, d) = c.local_state();
        assert_eq!(s, "ACTIVE");
        assert!((9..=10).contains(&d), "sisa hari: {d}");

        c.store_subscription(json!({ "expires_at": at(-2), "status": "GRACE" })).unwrap();
        let (s, d) = c.local_state();
        assert_eq!(s, "GRACE");
        assert!((4..=5).contains(&d), "sisa tenggang: {d}");

        c.store_subscription(json!({ "expires_at": at(-10), "status": "EXPIRED" })).unwrap();
        assert_eq!(c.local_state().0, "EXPIRED");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn without_subscription_writes_are_allowed() {
        let dir = temp_dir();
        let c = Cloud::new(&dir).unwrap();
        assert_eq!(c.local_state().0, "NONE");
        assert_eq!(c.status()["can_write"], json!(true));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
