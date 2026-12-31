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

pub mod realtime;
pub mod sync;

/// Proyek Supabase MedicalPro. Kunci publishable aman dibundel: seluruh izin via RLS.
pub const SUPABASE_URL: &str = "https://wzvdlkjeimocececclsy.supabase.co";
pub const SUPABASE_KEY: &str = "sb_publishable_WhBG-iog8lwSKOHVg4_o5g_KClpOvYl";

/// URL Server Pusat yang dipakai saat ini. Produksi selalu memakai URL resmi;
/// env `MEDPRO_CLOUD_URL` HANYA dipakai pengujian (mock HTTP di CI) supaya alur
/// app↔Cloud bisa diuji tanpa menyentuh data sekolah sungguhan.
pub fn cloud_url() -> String {
    std::env::var("MEDPRO_CLOUD_URL")
        .ok()
        .filter(|u| !u.trim().is_empty())
        .unwrap_or_else(|| SUPABASE_URL.to_string())
}

const SESSION_FILE: &str = "cloud.json";

/// Batas waktu satu request Cloud biasa (sinkronisasi/backup boleh lambat).
const TIMEOUT_NORMAL: Duration = Duration::from_secs(30);
/// Batas waktu jalur verifikasi token Cloud: pengguna menunggu di depan spinner,
/// jadi request ditutup lebih cepat alih-alih menggantung setengah menit.
const TIMEOUT_VERIFY: Duration = Duration::from_secs(12);
/// Batas waktu membuka koneksi TCP/TLS.
const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
/// Batas waktu **total** satu klik "Verifikasi" (login + klaim + baca status).
/// Beberapa request berurutan tidak boleh menumpuk melewati angka ini. Angkanya
/// sengaja di bawah jaring pengaman tampilan (20 detik) supaya jawaban Rust selalu
/// sampai lebih dulu; pengguna tidak pernah melihat pesan "tidak menjawab".
const VERIFY_TOTAL: Duration = Duration::from_secs(12);

/// Batas waktu pemeriksaan koneksi ke Server Pusat ("Tes Koneksi").
const TIMEOUT_PING: Duration = Duration::from_secs(6);

/// Format resmi token Cloud dari RPC `admin_grant_cloud_license`
/// (`supabase/migrations/013_token_cloud.sql` → `cloud_token_baru()`):
/// `CLOUD-XXXX-XXXX-XXXX` dengan 12 karakter heksadesimal kapital.
const CLOUD_CODE_LAYOUT: &str = "CLOUD-XXXX-XXXX-XXXX";

/// Merapikan token Cloud yang ditempel pengguna: kapital, tanpa spasi, dan token
/// tanpa tanda hubung (`CLOUDFC39AEBF85F1`) diberi tanda hubung sesuai format.
pub fn normalize_cloud_code(raw: &str) -> String {
    let flat: String = raw
        .trim()
        .to_uppercase()
        .chars()
        .filter(|c| !c.is_whitespace() && *c != '_')
        .collect();
    // Tanpa tanda hubung: "CLOUD" + 12 karakter heksadesimal → beri tanda hubung.
    if let Some(body) = flat.strip_prefix("CLOUD") {
        if !body.contains('-') && body.len() == 12 && body.chars().all(|c| c.is_ascii_hexdigit()) {
            return format!("CLOUD-{}-{}-{}", &body[0..4], &body[4..8], &body[8..12]);
        }
    }
    flat
}

/// `true` hanya bila kode sudah berbentuk token Cloud yang bisa diterbitkan server.
pub fn valid_cloud_code(raw: &str) -> bool {
    let c = normalize_cloud_code(raw);
    let mut parts = c.split('-');
    if parts.next() != Some("CLOUD") {
        return false;
    }
    let sisa: Vec<&str> = parts.collect();
    sisa.len() == 3
        && sisa
            .iter()
            .all(|p| p.len() == 4 && p.chars().all(|x| matches!(x, '0'..='9' | 'A'..='F')))
}

/// Pesan seragam (bahasa awam) saat token lolos format tetapi tidak terdaftar di
/// Server Pusat — dipakai jalur verifikasi maupun saat kode sudah pernah ditolak.
fn token_tidak_dikenal() -> AppError {
    AppError::Business(format!(
        "Token Cloud tidak dikenali. Pastikan admin sudah menerbitkan langganan Cloud untuk sekolah ini, \
         lalu salin token dengan benar (bentuknya {}).",
        CLOUD_CODE_LAYOUT
    ))
}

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
    /// Token Cloud yang sudah pernah ditolak Server Pusat. Daftar ini mencegah
    /// percobaan berulang pada kode yang sama mendaftarkan akun baru di server.
    #[serde(default)]
    rejected_codes: Vec<String>,
    /// Catatan galat transport terakhir (DNS, TLS, koneksi, batas waktu).
    /// Di Android tidak ada terminal, jadi pesan ini disimpan ke `cloud.json` dan
    /// bisa dibaca dari `cloud.status` untuk memastikan penyebab sebenarnya.
    #[serde(default)]
    diag: Vec<String>,
    /// Selisih jam perangkat terhadap jam Server Pusat (milidetik), disimpan agar
    /// perangkat yang baru dibuka tanpa internet tetap memakai stempel yang wajar.
    #[serde(default)]
    clock_offset_ms: i64,
}

/// Menyisakan 20 catatan diagnostik terakhir.
fn trim_diag(diag: &mut Vec<String>) {
    let lebih = diag.len().saturating_sub(20);
    if lebih > 0 {
        diag.drain(..lebih);
    }
}

/// Menyiapkan TLS untuk semua koneksi ke Server Pusat.
///
/// Sengaja **tidak** memakai `rustls-platform-verifier` (fitur `rustls` reqwest
/// bawaan). Di Android verifier itu perlu konteks JNI/Java yang diinisialisasi
/// khusus; bila tidak tersedia, pencarian CA store gagal atau panik di dalam task
/// sehingga jawaban IPC tidak pernah terkirim dan WebView menunggu selamanya.
/// Dengan akar sertifikat webpki-roots, daftar CA ikut di dalam binary: tidak ada
/// JNI, tidak ada pembacaan trust store sistem, sama di Android maupun desktop.
fn tls_bawaan() -> rustls::ClientConfig {
    let akar = rustls::RootCertStore::from_iter(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
    let provider = std::sync::Arc::new(rustls::crypto::aws_lc_rs::default_provider());
    rustls::ClientConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .expect("versi TLS bawaan rustls selalu didukung")
        .with_root_certificates(akar)
        .with_no_client_auth()
}

pub struct Cloud {
    http: reqwest::Client,
    path: PathBuf,
    state: Mutex<Persisted>,
    refreshing: tokio::sync::Mutex<()>,
}

/// Menerjemahkan galat transport reqwest menjadi pesan yang menyebut penyebabnya.
///
/// Tanpa ini semua kegagalan tampil sebagai "periksa koneksi internet", padahal
/// penyebabnya bisa DNS, jam perangkat (sertifikat), atau jaringan yang memblokir.
fn klasifikasi_net(e: &reqwest::Error, batas: Option<&str>) -> AppError {
    let detail = e.to_string();
    let kecil = detail.to_lowercase();
    if e.is_timeout() {
        return match batas {
            Some(b) => AppError::Network(format!("Server Pusat tidak menjawab dalam {b}. Coba lagi.")),
            None => AppError::Network("Server Pusat tidak menjawab (batas waktu habis). Coba lagi.".into()),
        };
    }
    if kecil.contains("dns") || kecil.contains("lookup") || kecil.contains("resolve") {
        return AppError::Network(format!(
            "Nama server Pusat tidak bisa dicari (DNS). Ganti jaringan atau nyalakan ulang data/Wi-Fi. Detail: {detail}"
        ));
    }
    if kecil.contains("tls")
        || kecil.contains("certificate")
        || kecil.contains("handshake")
        || kecil.contains("invalid peer")
        || kecil.contains("webpki")
    {
        return AppError::Network(format!(
            "Koneksi aman (TLS) ke Server Pusat gagal. Periksa tanggal & jam perangkat. Detail: {detail}"
        ));
    }
    if e.is_connect() {
        return AppError::Network(format!(
            "Tidak bisa membuka koneksi ke Server Pusat. Jaringan ini mungkin memblokir. Detail: {detail}"
        ));
    }
    AppError::Network(format!("Cloud tidak terjangkau: {detail}"))
}

/// Padanan galat PostgREST: pesan & kode dari server diteruskan apa adanya.
fn api_error(status: reqwest::StatusCode, body: &Value) -> AppError {
    let msg = body["message"]
        .as_str()
        .or_else(|| body["error_description"].as_str())
        .or_else(|| body["msg"].as_str())
        .or_else(|| body["error"].as_str())
        .unwrap_or("Permintaan cloud ditolak");
    let code = body["code"].as_str().unwrap_or("");
    let text = format!("{msg}{}", if code.is_empty() { String::new() } else { format!(" ({code})") });
    match status.as_u16() {
        401 | 403 => AppError::Unauthorized(text),
        413 => {
            AppError::Business("Foto melebihi batas 1 MB. Kompres ulang sebelum mengunggah.".into())
        }
        _ => AppError::Business(text),
    }
}

/// Apakah galat ini berarti email+password turunan kode tidak cocok, yaitu akun
/// cloud untuk kode tersebut memang belum pernah dibuat?
///
/// Sengaja ketat: hanya galat 400/401 dari Supabase Auth yang dihitung. Timeout,
/// DNS, TLS, dan galat 5xx **tidak** termasuk, supaya gangguan jaringan tidak
/// pernah disalahartikan sebagai "token salah" lalu memicu pendaftaran akun baru.
fn kredensial_tidak_cocok(e: &AppError) -> bool {
    match e {
        AppError::Unauthorized(_) => true,
        AppError::Business(msg) => {
            let m = msg.to_lowercase();
            [
                "invalid login credentials",
                "invalid_grant",
                "invalid grant",
                "user not found",
                "email not confirmed",
            ]
            .iter()
            .any(|k| m.contains(k))
        }
        _ => false,
    }
}

/// Apakah galat ini berarti sesi Cloud benar-benar tidak berlaku lagi?
///
/// Hanya galat seperti ini yang boleh menghapus sesi lokal. Timeout, tidak ada
/// internet, atau 5xx **bukan** alasan untuk membuang sesi: Host harus tetap bisa
/// bekerja offline dan mencoba refresh lagi saat sinyal kembali.
fn sesi_berakhir(e: &AppError) -> bool {
    match e {
        AppError::Unauthorized(_) => true,
        AppError::Business(msg) => {
            let m = msg.to_lowercase();
            [
                "invalid_grant",
                "invalid refresh token",
                "refresh_token_not_found",
                "token has expired",
                "jwt expired",
            ]
            .iter()
            .any(|k| m.contains(k))
        }
        _ => false,
    }
}

/// Data yang dibutuhkan untuk memverifikasi token Cloud di perangkat Host.
#[derive(Clone, Copy)]
pub struct CloudVerify<'a> {
    pub code: &'a str,
    pub offline_license_id: &'a str,
    pub username: &'a str,
    pub school_name: &'a str,
}

impl Cloud {
    pub fn new(dir: &Path) -> AppResult<Self> {
        let path = dir.join(SESSION_FILE);
        let mut state: Persisted =
            fs::read(&path).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        // Stempel waktu yang dikirim ke Cloud memakai jam server; selisih terakhir
        // dipakai lagi sebelum ada jawaban server pada sesi ini.
        sync::set_clock_offset_ms(state.clock_offset_ms);
        // Batas waktu total dipasang per request (lihat `send_h`), bukan di sini,
        // supaya jalur verifikasi bisa memakai batas yang lebih pendek.
        let tls = tls_bawaan();
        let http = reqwest::Client::builder()
            // Catatan: reqwest mengharapkan `ClientConfig` langsung, bukan `Some(...)`;
            // bentuk `Some` menghasilkan galat "Unknown TLS backend".
            .tls_backend_preconfigured(tls)
            .connect_timeout(CONNECT_TIMEOUT)
            .pool_idle_timeout(Duration::from_secs(30))
            .user_agent(format!("MedicalPro/{}", env!("CARGO_PKG_VERSION")))
            .build()
            .map_err(|e| {
                let msg = format!(
                    "Gagal menyiapkan koneksi aman (HTTPS) ke Server Pusat: {e}. \
                     Kirim pesan ini ke admin bila berulang."
                );
                eprintln!("[cloud] ClientBuilder gagal: {e}");
                state.diag.push(format!("client: {e}"));
                trim_diag(&mut state.diag);
                AppError::Internal(msg)
            })?;
        Ok(Self { http, path, state: Mutex::new(state), refreshing: tokio::sync::Mutex::new(()) })
    }

    /// Mencatat galat transport agar bisa diperiksa di HP (tanpa terminal).
    fn note_diag(&self, msg: String) {
        eprintln!("[cloud] {msg}");
        let mut st = lock(&self.state);
        st.diag.push(msg);
        trim_diag(&mut st.diag);
        let clone = st.clone();
        drop(st);
        let _ = self.save(&clone);
    }

    /// Versi `send_h` yang mencatat penyebab gagal ke diagnostik.
    fn net_diag(&self, e: reqwest::Error, batas: Option<&str>) -> AppError {
        let err = klasifikasi_net(&e, batas);
        self.note_diag(err.to_string());
        err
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
        self.send_h(method, path, body, token, &[], TIMEOUT_NORMAL).await
    }

    /// Request jalur verifikasi token Cloud (`TIMEOUT_VERIFY`).
    async fn send_fast(&self, method: reqwest::Method, path: &str, body: Option<&Value>, token: Option<&str>) -> AppResult<Value> {
        self.send_h(method, path, body, token, &[], TIMEOUT_VERIFY).await
    }

    /// Sama seperti `send`, dengan header tambahan (mis. `Prefer` untuk upsert)
    /// dan batas waktu eksplisit per request.
    /// Pintu utama: bila token ditolak 401 di tengah permintaan (revoke
    /// perangkat, geser jam, sesi diputar server), segarkan token SEKALI lalu
    /// ulang permintaan yang sama. Tanpa ini operasi bisa gagal padahal
    /// refresh token masih valid.
    async fn send_h(
        &self,
        method: reqwest::Method,
        path: &str,
        body: Option<&Value>,
        token: Option<&str>,
        headers: &[(&str, &str)],
        timeout: Duration,
    ) -> AppResult<Value> {
        match self.send_once(method.clone(), path, body, token, headers, timeout).await {
            Err(AppError::Unauthorized(_)) if token.is_some() && !path.contains("/auth/v1/") => {
                self.force_refresh().await?;
                self.send_once(method, path, body, token, headers, timeout).await
            }
            hasil => hasil,
        }
    }

    /// Segarkan sesi secara paksa (dipakai retry-401). Gagal `sesi berakhir`
    /// dilaporkan jelas; gagal jaringan DIBIARKAN (sesi lokal dipertahankan
    /// agar tetap bisa bekerja offline — pola sama dengan `token()`).
    async fn force_refresh(&self) -> AppResult<()> {
        let Ok(_guard) = self.refreshing.try_lock() else {
            return Ok(());
        };
        let Some(s) = self.session() else { return Ok(()) };
        let body = json!({ "refresh_token": s.refresh_token });
        // Langsung send_once (BUKAN send/send_h): menghindari rekursi async
        // retry-401 — refresh token memang tidak boleh di-retry-401 lagi.
        match self
            .send_once(reqwest::Method::POST, "/auth/v1/token?grant_type=refresh_token", Some(&body), None, &[], TIMEOUT_NORMAL)
            .await
        {
            Ok(v) => {
                self.adopt_session(&s.email, &v)?;
                Ok(())
            }
            Err(e) if sesi_berakhir(&e) => {
                self.forget()?;
                Err(AppError::Unauthorized("Sesi berakhir. Silakan sambungkan ulang.".into()))
            }
            Err(e) => Err(e),
        }
    }

    async fn send_once(
        &self,
        method: reqwest::Method,
        path: &str,
        body: Option<&Value>,
        token: Option<&str>,
        headers: &[(&str, &str)],
        timeout: Duration,
    ) -> AppResult<Value> {
        let mut rq = self
            .http
            .request(method, format!("{}{path}", cloud_url()))
            .timeout(timeout)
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
        let batas = format!("{} detik", timeout.as_secs());
        let rs = rq.send().await.map_err(|e| self.net_diag(e, Some(&batas)))?;
        let status = rs.status();
        // Header `Date` dari Server Pusat dipakai menormalkan `updated_at`, sehingga
        // jam HP yang mundur tidak membuat perubahan dilewatkan perangkat lain.
        let jam_server = rs
            .headers()
            .get(reqwest::header::DATE)
            .and_then(|v| v.to_str().ok())
            .map(str::to_string);
        let text = rs.text().await.map_err(|e| self.net_diag(e, Some(&batas)))?;
        if let Some(jam) = jam_server {
            self.atur_selisih_jam(&jam);
        }
        // Jalur sukses wajib JSON valid (atau badan kosong): membungkus body HTML
        // error page proxy/CDN sebagai Value::String membuat pemanggil yang
        // mengekspektasi objek gagal diam-diam di tempat lain. Jalur galat tetap
        // toleran (string jadi pesan `api_error`).
        let value: Value = if text.trim().is_empty() {
            Value::Null
        } else if status.is_success() {
            serde_json::from_str(&text).map_err(|_| {
                AppError::Internal(format!(
                    "Respons Cloud tidak valid (bukan JSON): {}",
                    text.chars().take(120).collect::<String>()
                ))
            })?
        } else {
            serde_json::from_str(&text).unwrap_or(Value::String(text))
        };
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
        let v = self.send_fast(reqwest::Method::POST, "/auth/v1/token?grant_type=password", Some(&body), None).await?;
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
        let v = self.send_fast(reqwest::Method::POST, "/auth/v1/signup", Some(&body), None).await?;
        // Proyek ini memakai auto-confirm: server langsung mengembalikan sesi, jadi
        // tidak perlu `sign_in` susulan. Bila ternyata sesi tidak dikirim, satu
        // panggilan masuk menutup prosesnya.
        if v["access_token"].as_str().is_some_and(|t| !t.is_empty()) {
            self.adopt_session(&email, &v)?;
            return Ok(json!({ "email": email }));
        }
        self.sign_in(&email, password).await
    }

    fn adopt_session(&self, email: &str, v: &Value) -> AppResult<()> {
        let access = v["access_token"].as_str().unwrap_or("").to_string();
        let refresh = v["refresh_token"].as_str().unwrap_or("").to_string();
        if access.is_empty() || refresh.is_empty() {
            return biz("Server Pusat tidak mengirim sesi. Periksa koneksi internet lalu coba lagi.");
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
    pub(crate) async fn token(&self) -> AppResult<String> {
        let Some(s) = self.session() else {
            return Err(AppError::Unauthorized("Belum tersambung ke Server Pusat".into()));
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
            // Server menolak refresh token → sesi memang sudah tidak berlaku.
            Err(e) if sesi_berakhir(&e) => {
                self.forget()?;
                Err(AppError::Unauthorized("Sesi berakhir. Silakan sambungkan ulang.".into()))
            }
            // Timeout / tidak ada internet / 5xx: sesi lokal DIPERTAHANKAN agar Host
            // tetap bisa bekerja offline dan mencoba lagi saat online.
            Err(e) => Err(e),
        }
    }

    pub async fn rpc(&self, name: &str, args: Value) -> AppResult<Value> {
        let token = self.token().await?;
        self.send(reqwest::Method::POST, &format!("/rest/v1/rpc/{name}"), Some(&args), Some(&token)).await
    }

    /// `rpc` dengan batas waktu pendek untuk alur yang ditunggu pengguna.
    pub(crate) async fn rpc_fast(&self, name: &str, args: Value) -> AppResult<Value> {
        let token = self.token().await?;
        self.send_fast(reqwest::Method::POST, &format!("/rest/v1/rpc/{name}"), Some(&args), Some(&token)).await
    }

    pub async fn rest_get(&self, path_and_query: &str) -> AppResult<Value> {
        let token = self.token().await?;
        self.send(reqwest::Method::GET, &format!("/rest/v1/{path_and_query}"), None, Some(&token)).await
    }

    /// Profil sekolah dari baris `schools` Cloud (nama, tingkat, tahun ajaran,
    /// pembina, username). Dipakai perangkat Client Cloud untuk mengisi profil
    /// lokal tanpa onboarding.
    pub async fn school_profile(&self, school_id: &str) -> AppResult<Value> {
        let token = self.token().await?;
        let v = self
            .send_h(
                reqwest::Method::GET,
                &format!(
                    "/rest/v1/schools?id=eq.{school_id}&select=name,level,academic_year,advisor_name,username"
                ),
                None,
                Some(&token),
                &[],
                TIMEOUT_NORMAL,
            )
            .await?;
        Ok(v.as_array().and_then(|a| a.first().cloned()).unwrap_or(Value::Null))
    }

    /// Host menuliskan profil sekolah lokal ke baris `schools` Cloud.
    /// RLS: hanya anggota berperan OWNER/ADVISOR (Akun Pusat) yang boleh mengubah.
    pub async fn school_profile_save(&self, school_id: &str, profil: &Value) -> AppResult<()> {
        let token = self.token().await?;
        self.send_h(
            reqwest::Method::PATCH,
            &format!("/rest/v1/schools?id=eq.{school_id}"),
            Some(profil),
            Some(&token),
            &[("prefer", "return=minimal")],
            TIMEOUT_NORMAL,
        )
        .await
        .map(|_| ())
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
    /// Upsert baris ke tabel cermin dengan kunci **`id` (UUID)**.
    ///
    /// UUID dibuat di perangkat (`sync::ensure_cloud_id`) sebelum dikirim, jadi:
    /// * percobaan ulang memakai UUID sama → tidak pernah membuat baris ganda;
    /// * dua perangkat tidak mungkin berebut nomor, karena `local_id` bukan kunci.
    pub async fn upsert(&self, table: &str, rows: &[Value]) -> AppResult<()> {
        self.upsert_on(table, "id", rows).await
    }

    /// Upsert dengan kolom konflik khusus (mis. `school_settings` memakai
    /// `school_id,key`, bukan `id`) — perilaku merge-duplicates sama.
    pub async fn upsert_on(&self, table: &str, conflict: &str, rows: &[Value]) -> AppResult<()> {
        if rows.is_empty() {
            return Ok(());
        }
        let token = self.token().await?;
        let body = Value::Array(rows.to_vec());
        self.send_h(
            reqwest::Method::POST,
            &format!("/rest/v1/{table}?on_conflict={conflict}"),
            Some(&body),
            Some(&token),
            &[("prefer", "resolution=merge-duplicates,return=minimal")],
            TIMEOUT_NORMAL,
        )
        .await
        .map(|_| ())
    }

    /// Menghapus **banyak** baris sekaligus (satu request, `id=in.(…)`).
    /// Dipakai `flush_sync` agar 1 baris antrean tidak menjadi 1 request HTTP.
    /// (Versi satu baris `delete_row` dihapus: tidak pernah dipanggil.)
    pub async fn delete_rows(&self, table: &str, school_id: &str, cloud_ids: &[String]) -> AppResult<()> {
        if cloud_ids.is_empty() {
            return Ok(());
        }
        let token = self.token().await?;
        // Setiap UUID di-encode agar karakter aneh (bila ada) tidak memecah filter `in.()`.
        let list = cloud_ids.iter().map(|id| urlencoding::encode(id).into_owned()).collect::<Vec<_>>().join(",");
        self.send_h(
            reqwest::Method::DELETE,
            &format!("/rest/v1/{table}?school_id=eq.{}&id=in.({list})", urlencoding::encode(school_id)),
            None,
            Some(&token),
            &[("prefer", "return=minimal")],
            TIMEOUT_NORMAL,
        )
        .await
        .map(|_| ())
    }

    /// Menyimpan selisih jam terhadap Server Pusat (dari header `Date`).
    ///
    /// Hanya ditulis ulang ke `cloud.json` bila selisihnya berubah lebih dari 2
    /// detik, supaya berkas tidak ditulis pada setiap request.
    fn atur_selisih_jam(&self, tanggal: &str) {
        let Ok(t) = chrono::DateTime::parse_from_rfc2822(tanggal.trim()) else { return };
        let server_ms = t.timestamp_millis();
        if server_ms <= 0 {
            return;
        }
        let selisih = (server_ms - now_ms()).clamp(-86_400_000, 86_400_000);
        sync::set_clock_offset_ms(selisih);
        let mut st = lock(&self.state);
        if (selisih - st.clock_offset_ms).abs() < 2_000 {
            return;
        }
        st.clock_offset_ms = selisih;
        let clone = st.clone();
        drop(st);
        let _ = self.save(&clone);
    }

    /// Daftar foto milik sekolah di bucket Storage: nama berkas + ukurannya.
    /// Ukuran dipakai halaman Setelan untuk menampilkan total foto yang harus
    /// diunduh sebelum pengguna memutuskan mulai.
    pub async fn storage_list_files(&self, prefix: &str) -> AppResult<Vec<(String, i64)>> {
        let token = self.token().await?;
        let body = json!({ "prefix": format!("{prefix}/"), "limit": 1000 });
        let v = self
            .send_h(
                reqwest::Method::POST,
                "/storage/v1/object/list/medicalpro-photos",
                Some(&body),
                Some(&token),
                &[],
                TIMEOUT_NORMAL,
            )
            .await?;
        Ok(v.as_array()
            .map(|a| {
                a.iter()
                    // Objek bertingkat (folder) tidak dipakai: foto selalu satu tingkat.
                    .filter_map(|o| {
                        let name = o["name"].as_str()?;
                        if name.is_empty() || name.contains('/') {
                            return None;
                        }
                        let size = o["metadata"]["size"].as_i64().unwrap_or(0).max(0);
                        Some((name.to_string(), size))
                    })
                    .collect()
            })
            .unwrap_or_default())
    }

    /// Mengunduh satu foto dari Storage. Dipakai agar perangkat lain bisa menampilkan
    /// foto yang diunggah Host.
    pub async fn storage_get(&self, path: &str) -> AppResult<Vec<u8>> {
        let token = self.token().await?;
        let rs = self
            .http
            .get(format!(
                "{}/storage/v1/object/medicalpro-photos/{path}",
                cloud_url()
            ))
            .timeout(TIMEOUT_NORMAL)
            .header("apikey", SUPABASE_KEY)
            .bearer_auth(token)
            .send()
            .await
            .map_err(|e| self.net_diag(e, None))?;
        let status = rs.status();
        if !status.is_success() {
            return Err(api_error(status, &Value::Null));
        }
        Ok(rs.bytes().await.map_err(|e| self.net_diag(e, None))?.to_vec())
    }

    /// Mengunggah foto ke bucket `<school_id>/...` (maksimal 1 MB, ditegakkan bucket).
    pub async fn storage_put(&self, path: &str, bytes: Vec<u8>) -> AppResult<()> {
        if bytes.len() > 1_000_000 {
            return biz("Foto melebihi batas 1 MB. Kompres ulang sebelum mengunggah.");
        }
        let token = self.token().await?;
        let rs = self
            .http
            .post(format!(
                "{}/storage/v1/object/medicalpro-photos/{path}",
                cloud_url()
            ))
            .header("apikey", SUPABASE_KEY)
            .header("x-upsert", "true")
            .header("content-type", "image/jpeg")
            .bearer_auth(token)
            // Unggahan foto bisa menggantung lama di sinyal buruk; batasi waktunya
            // seperti request Cloud lain (30 detik).
            .timeout(TIMEOUT_NORMAL)
            .body(bytes)
            .send()
            .await
            .map_err(|e| self.net_diag(e, None))?;
        let status = rs.status();
        let text = rs.text().await.map_err(|e| self.net_diag(e, None))?;
        if status.is_success() {
            return Ok(());
        }
        let value: Value = serde_json::from_str(&text).unwrap_or(Value::String(text));
        Err(api_error(status, &value))
    }

    // ---- Identitas cloud tanpa login email --------------------------------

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

    /// Masuk ke akun cloud. Pendaftaran akun baru **kecuali** (`allow_sign_up`),
    /// dan hanya dipakai pada kondisi yang memang membutuhkannya.
    ///
    /// Rangkaian request dijaga sependek mungkin karena satu klik **Verifikasi**
    /// menunggu seluruh rangkaian ini:
    ///   * akun sudah ada  → 1 request auth,
    ///   * akun baru       → 2 request auth (signup sudah mengembalikan sesi),
    ///   * kode asal-asalan → langsung ditolak tanpa request pendaftaran, supaya
    ///     tidak menunggu lama dan tidak membuat akun sampah di Server Pusat,
    ///   * jaringan buruk  → berhenti di request pertama yang gagal; galat
    ///     timeout/tidak ada internet **tidak** diulang dengan request lain.
    async fn sign_in_or_sign_up(&self, email: &str, password: &str, allow_sign_up: bool) -> AppResult<()> {
        match self.sign_in(email, password).await {
            Ok(_) => Ok(()),
            // Server menjawab kombinasi email+password tidak cocok. Karena kredensial
            // diturunkan dari kode lisensi, artinya akun cloud untuk kode itu belum
            // pernah dibuat.
            Err(AppError::Unauthorized(_) | AppError::Business(_)) if allow_sign_up => {
                self.sign_up(email, password).await.map(|_| ()).map_err(|e| match e {
                    // Jaringan bisa putus di antara dua request: teruskan apa adanya
                    // supaya pesan "periksa koneksi" tidak berubah jadi "token salah".
                    AppError::Network(_) | AppError::Internal(_) => e,
                    _ => AppError::Business(
                        "Token Cloud tidak cocok dengan akun sekolah ini. Periksa kembali token dari admin.".into(),
                    ),
                })
            }
            // Tidak boleh mendaftar: hentikan di sini, jangan buang waktu & kuota.
            Err(AppError::Unauthorized(_) | AppError::Business(_)) => Err(AppError::Business(format!(
                "Token Cloud tidak dikenali. Periksa kembali token dari admin (bentuknya {}).",
                CLOUD_CODE_LAYOUT
            ))),
            // Timeout / tidak ada internet: langsung gagal cepat, tanpa request ulang.
            Err(e) => Err(e),
        }
    }

    /// Apakah perangkat ini boleh membuat akun cloud baru untuk `email`?
    ///
    /// Pendaftaran hanya dibuka untuk kunci yang memang belum punya akun **dan**
    /// perangkat belum terhubung ke akun cloud lain. Dengan begitu salah ketik
    /// token pada perangkat yang sudah berlangganan tidak menghasilkan akun baru
    /// di Server Pusat, dan proses verifikasi gagal cepat.
    fn may_create_account(&self, email: &str) -> bool {
        match self.email() {
            Some(milik) => milik.eq_ignore_ascii_case(email),
            None => true,
        }
    }

    /// Apakah token ini sudah pernah ditolak server pada perangkat ini?
    fn was_rejected(&self, code: &str) -> bool {
        lock(&self.state).rejected_codes.iter().any(|c| c == code)
    }

    /// Mencatat token yang ditolak server (maksimal 10 terakhir) supaya percobaan
    /// berikutnya tidak lagi menembak pendaftaran akun.
    fn remember_rejected(&self, code: &str) -> AppResult<()> {
        let mut st = lock(&self.state);
        st.rejected_codes.retain(|c| c != code);
        st.rejected_codes.push(code.to_string());
        if st.rejected_codes.len() > 10 {
            st.rejected_codes.remove(0);
        }
        let clone = st.clone();
        drop(st);
        self.save(&clone)
    }

    /// **Memverifikasi token Cloud** dari perangkat Akun Pusat (Host).
    ///
    /// Alur: identitas cloud diturunkan dari token → masuk/daftar otomatis →
    /// server memeriksa bahwa token memang terdaftar untuk sekolah ini (nama
    /// sekolah dan ID lisensi offline ikut dicocokkan) → status langganan
    /// (paket, tanggal berakhir, masa tenggang) dibaca ulang dari Server Pusat.
    ///
    /// Fungsi ini **tidak** mengubah masa aktif: durasi dan paket hanya bisa
    /// ditetapkan admin lewat halaman penerbitan lisensi Cloud.
    pub async fn verify_code(&self, v: CloudVerify<'_>) -> AppResult<Value> {
        // 1) Format diperiksa lebih dulu, tanpa satu pun panggilan HTTP: ketikan yang
        //    jelas bukan token Cloud tidak boleh membuat pengguna menunggu jaringan.
        //    Bentuk resminya berasal dari RPC `admin_grant_cloud_license`.
        let kode = normalize_cloud_code(v.code);
        if !valid_cloud_code(&kode) {
            return biz(format!(
                "Kode Cloud tidak valid. Bentuk token dari admin adalah {}.",
                CLOUD_CODE_LAYOUT
            ));
        }
        // 2) Seluruh rangkaian (login, klaim, baca status) dibatasi 15 detik supaya
        //    spinner tidak mungkin berputar tanpa henti.
        match tokio::time::timeout(
            VERIFY_TOTAL,
            self.verify_code_inner(&kode, &v),
        )
        .await
        {
            Ok(hasil) => hasil,
            Err(_) => biz(format!(
                "Verifikasi token Cloud melebihi {} detik. Periksa koneksi internet perangkat, lalu coba lagi.",
                VERIFY_TOTAL.as_secs()
            )),
        }
    }

    /// Isi `verify_code` tanpa batas waktu: login → klaim kode → status langganan.
    /// Menanyakan ke Server Pusat (tanpa login) apakah kode ini memang terdaftar.
    ///
    /// `Some(true/false)` = server menjawab. `None` = RPC `cloud_cek_kode` belum ada
    /// di server (migrasi 014 belum dijalankan) atau gagal jaringan; pemanggil lalu
    /// memakai jalur lama supaya aktivasi lisensi baru tidak ikut mati.
    async fn code_terdaftar(&self, kode: &str) -> Option<bool> {
        let body = json!({ "p_code": kode });
        match self.send_fast(reqwest::Method::POST, "/rest/v1/rpc/cloud_cek_kode", Some(&body), None).await {
            Ok(v) => Some(v.as_bool().or_else(|| v["ada"].as_bool()).unwrap_or(false)),
            Err(e) => {
                let m = e.to_string().to_lowercase();
                if m.contains("does not exist") || m.contains("could not find") || m.contains("pgrst202") {
                    eprintln!("[cloud] RPC cloud_cek_kode belum ada di server; pakai jalur lama");
                }
                None
            }
        }
    }

    async fn verify_code_inner(&self, kode: &str, v: &CloudVerify<'_>) -> AppResult<Value> {
        // Kode yang sudah pernah ditolak server tidak diulang: tidak ada request
        // pendaftaran, dan pengguna langsung mendapat jawaban.
        if self.was_rejected(kode) {
            return Err(token_tidak_dikenal());
        }
        let (email, password) = Self::derived_credentials("host", kode);
        // Langkah 1: masuk sebagai akun turunan kode. Tidak ada pendaftaran di sini,
        // jadi kode asal-asalan tidak membuat akun apa pun.
        match self.sign_in(&email, &password).await {
            Ok(_) => {}
            Err(e) if kredensial_tidak_cocok(&e) => {
                // Akun belum ada. Sebelum mendaftar, pastikan kodenya memang terdaftar
                // di Server Pusat. Kode salah karena itu ditolak lebih awal, tanpa akun
                // sampah, dan tanpa menunggu klaim yang pasti gagal.
                match self.code_terdaftar(kode).await {
                    Some(false) => {
                        let _ = self.remember_rejected(kode);
                        let _ = self.forget();
                        return Err(token_tidak_dikenal());
                    }
                    Some(true) | None => {
                        // `None`: server belum punya pemeriksa kode, jadi pendaftaran
                        // hanya dibuka bila perangkat belum terikat akun cloud lain.
                        if !self.may_create_account(&email) {
                            let _ = self.remember_rejected(kode);
                            return Err(token_tidak_dikenal());
                        }
                        self.sign_up(&email, &password).await?;
                    }
                }
            }
            // Kompatibilitas versi lama: token dulu dipakai apa adanya, jadi akun yang
            // sudah terlanjur terdaftar bisa memakai bentuk aslinya (mis. huruf kecil
            // atau berspasi). Coba sekali, tanpa mendaftar.
            Err(galat) => {
                let asli = v.code.trim();
                let (email_lama, password_lama) = Self::derived_credentials("host", asli);
                if !kredensial_tidak_cocok(&galat) || asli == kode || asli.is_empty() || email_lama == email {
                    return Err(galat);
                }
                self.sign_in(&email_lama, &password_lama).await?;
            }
        }
        // `redeem_code` sudah mengembalikan status langganan terbaru (termasuk masa
        // tenggang) dan menyimpannya lokal — tidak ada panggilan `cloud_subscription`
        // kedua di sini.
        let Some(sub) = self.redeem_code(kode, v.offline_license_id, v.school_name, v.username).await? else {
            // Kode lolos format tetapi tidak terdaftar: catat kode ini, lalu lepaskan
            // sesi yang mungkin baru terbentuk agar perangkat tidak tertahan pada akun
            // yang salah dan percobaan berikutnya tidak mendaftar lagi.
            let _ = self.remember_rejected(kode);
            let _ = self.forget();
            return Err(token_tidak_dikenal());
        };
        Ok(sub)
    }

    /// Client menukar **token QR Pairing Cloud** menjadi keanggotaan sekolah,
    /// tanpa form email: identitas cloud diturunkan dari token tersebut.
    pub async fn claim_with_token(&self, token: &str, device_name: &str, platform: &str) -> AppResult<Value> {
        let (email, password) = Self::derived_credentials("client", token);
        let boleh_daftar = self.may_create_account(&email);
        self.sign_in_or_sign_up(&email, &password, boleh_daftar).await?;
        self.pair_claim(token, device_name, platform).await
    }

    // ---- Lisensi cloud ----------------------------------------------------

    /// Memverifikasi kode lisensi ke server dan mendaftarkan perangkat ini sebagai
    /// anggota sekolah pemilik kode.
    ///
    /// `Ok(Some(status))` = kode dikenali (keanggotaan terpasang) sekaligus status
    /// langganan terbaru; `Ok(None)` = kode belum terdaftar di cloud (pemanggil boleh
    /// membuat sekolah baru).
    ///
    /// Alur ini memakai batas waktu pendek karena dipanggil dari tombol Verifikasi
    /// yang ditunggu pengguna, dan `cloud_subscription` hanya diambil **sekali**.
    pub async fn redeem_code(
        &self,
        code: &str,
        offline_license_id: &str,
        school_name: &str,
        display: &str,
    ) -> AppResult<Option<Value>> {
        let v = self
            .rpc_fast(
                "cloud_redeem_code",
                json!({
                    "p_code": code.trim(),
                    "p_offline_id": offline_license_id.trim(),
                    "p_school_name": school_name.trim(),
                    "p_display": display.trim(),
                }),
            )
            .await?;
        // Pesan kegagalan resmi dari server (kode salah/nama sekolah tidak cocok/
        // Akun Pusat sudah ada) ditampilkan apa adanya; jalur gagal ini sudah
        // tercatat di server sebagai percobaan (anti-brute-force).
        if let Some(pesan) = v["error"].as_str().map(str::trim).filter(|s| !s.is_empty()) {
            return Err(AppError::Business(pesan.to_string()));
        }
        if !v["claimed"].as_bool().unwrap_or(false) {
            return Ok(None);
        }
        // Satu-satunya pembacaan status langganan pada alur verifikasi: dipakai UI
        // langsung dan disimpan lokal agar tampilan benar saat offline.
        let sub = self.rpc_fast("cloud_subscription", json!({})).await?;
        self.store_subscription(sub.clone())?;
        Ok(Some(sub))
    }

    /// Cek ulang status langganan ke server (tombol "Perbarui Status Langganan").
    /// Memeriksa apakah Server Pusat benar-benar terjangkau dari perangkat ini.
    ///
    /// Dipakai sebelum verifikasi token dan oleh tombol "Tes Koneksi". Jawaban HTTP
    /// apa pun (termasuk 401/404) berarti jaringan sehat; yang dianggap gagal hanya
    /// kegagalan transport, dan pesannya dibedakan (DNS, TLS, koneksi, batas waktu).
    pub async fn ping(&self) -> AppResult<Value> {
        let started = std::time::Instant::now();
        let batas = format!("{} detik", TIMEOUT_PING.as_secs());
        let rs = self
            .http
            .get(format!("{}/rest/v1/", cloud_url()))
            .timeout(TIMEOUT_PING)
            .header("apikey", SUPABASE_KEY)
            .send()
            .await
            .map_err(|e| self.net_diag(e, Some(&batas)))?;
        Ok(json!({
            "ok": true,
            "status": rs.status().as_u16(),
            "ms": started.elapsed().as_millis() as u64,
        }))
    }

    pub async fn refresh(&self) -> AppResult<Value> {
        // Tombol "Perbarui Status Langganan" ditunggu pengguna, jadi memakai batas
        // waktu jalur verifikasi (12 detik), bukan batas sinkronisasi (30 detik).
        let v = self.rpc_fast("cloud_subscription", json!({})).await?;
        self.store_subscription(v.clone())?;
        Ok(v)
    }

    pub async fn pair_create(&self, rotate: bool, hours: i64) -> AppResult<Value> {
        let name = if rotate { "cloud_pair_rotate" } else { "cloud_pair_create" };
        self.rpc(name, json!({ "p_hours": hours })).await
    }

    pub async fn pair_claim(&self, token: &str, device_name: &str, platform: &str) -> AppResult<Value> {
        let v = self
            .rpc_fast("cloud_pair_claim", json!({ "p_token": token.trim(), "p_device_name": device_name, "p_platform": platform }))
            .await?;
        self.store_subscription(self.rpc_fast("cloud_subscription", json!({})).await.unwrap_or(Value::Null))?;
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
                "diag": lock(&self.state).diag.clone(),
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
            "diag": lock(&self.state).diag.clone(),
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
        // Pakai jam Server Pusat (offset tersinkron), bukan jam perangkat:
        // memundurkan jam HP/PC tidak lagi memperpanjang langganan secara lokal.
        let now = chrono::Utc::now() + chrono::Duration::milliseconds(lock(&self.state).clock_offset_ms);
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
    fn format_token_cloud_sesuai_rpc() {
        // Bentuk yang diterbitkan `public.cloud_token_baru()`.
        assert!(valid_cloud_code("CLOUD-FC39-AEBF-85F1"));
        // Huruf kecil, spasi, dan tempelan tanpa tanda hubung tetap diterima.
        assert!(valid_cloud_code("cloud-fc39-aebf-85f1"));
        assert!(valid_cloud_code(" CLOUD FC39 AEBF 85F1 "));
        assert_eq!(normalize_cloud_code("cloudfc39aebf85f1"), "CLOUD-FC39-AEBF-85F1");
        // Yang tidak pernah diterbitkan server ditolak tanpa menyentuh jaringan.
        assert!(!valid_cloud_code(""));
        assert!(!valid_cloud_code("CLOUD-FC39-AEBF"));
        assert!(!valid_cloud_code("CLOUD-FC39-AEBF-85F1-0000"));
        assert!(!valid_cloud_code("CLOUD-ZZZZ-AEBF-85F1"));
        assert!(!valid_cloud_code("ADMIN:CLOUD-FC39-AEBF-85F1"));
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

#[cfg(test)]
mod tests_http;
