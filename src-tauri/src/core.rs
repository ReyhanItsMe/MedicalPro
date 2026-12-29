//! Keadaan aplikasi: mode perangkat (Host/Client), database, server, dan event UI.
//! Tidak bergantung pada Tauri supaya bisa diuji penuh tanpa WebView.
use std::{
    fs,
    path::{Path, PathBuf},
    sync::{Arc, Mutex, MutexGuard},
    time::Duration,
};

use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::{sync::broadcast, task::JoinHandle};

use crate::{
    backup,
    cloud::Cloud,
    commands::{self, Ctx},
    db::{self, account, settings},
    error::{biz, AppError, AppResult},
    license,
    network::{
        client::{self, Client, Remote},
        server, DEFAULT_PORT,
    },
    utils::{self, args::Args, ip::local_ips, now_str},
};

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Mode {
    #[default]
    None,
    Host,
    Client,
}

/// Keadaan khusus perangkat ini; sengaja di luar database agar tidak ikut backup.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default)]
struct Device {
    mode: Mode,
    device_name: String,
    host_enabled: bool,
    remote: Option<Remote>,
    /// True bila perangkat ini memakai transport Cloud (langganan sekolah aktif).
    cloud: bool,
}

pub struct Core {
    dir: PathBuf,
    db: Mutex<Option<Connection>>,
    device: Mutex<Device>,
    events: broadcast::Sender<Value>,
    server: tokio::sync::Mutex<Option<server::Handle>>,
    port: Mutex<Option<u16>>,
    pub client: Client,
    client_task: Mutex<Option<JoinHandle<()>>>,
    pub cloud: Cloud,
    verifying_key: [u8; 32],
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

fn default_device_name() -> String {
    std::env::var("COMPUTERNAME")
        .ok()
        .or_else(|| fs::read_to_string("/etc/hostname").ok())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| if cfg!(target_os = "android") { "HP Android".into() } else { "Komputer UKS".into() })
}

impl Core {
    pub fn new(dir: &Path) -> AppResult<Arc<Self>> {
        Self::new_with_verifying_key(dir, license::EMBEDDED_PUBLIC_KEY)
    }

    #[doc(hidden)]
    pub fn new_with_verifying_key(dir: &Path, verifying_key: [u8; 32]) -> AppResult<Arc<Self>> {
        fs::create_dir_all(dir.join("photos"))?;
        let mut device: Device =
            fs::read(dir.join("device.json")).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        if device.device_name.is_empty() {
            device.device_name = default_device_name();
        }
        let path = dir.join(backup::DB_NAME);
        let conn = if path.is_file() { Some(db::open(&path)?) } else { None };
        let core = Arc::new(Self {
            dir: dir.into(),
            db: Mutex::new(conn),
            device: Mutex::new(device),
            events: broadcast::channel(256).0,
            server: tokio::sync::Mutex::new(None),
            port: Mutex::new(None),
            client: Client::new(dir)?,
            client_task: Mutex::new(None),
            cloud: Cloud::new(dir)?,
            verifying_key,
        });
        core.housekeeping()?;
        Ok(core)
    }

    fn photos(&self) -> PathBuf {
        self.dir.join("photos")
    }

    pub fn temp_path(&self, name: &str) -> PathBuf {
        self.dir.join(name)
    }

    pub fn subscribe(&self) -> broadcast::Receiver<Value> {
        self.events.subscribe()
    }

    pub fn emit(&self, v: Value) {
        let _ = self.events.send(v);
    }

    fn save_device(&self, f: impl FnOnce(&mut Device)) -> AppResult<()> {
        let mut d = lock(&self.device);
        f(&mut d);
        let tmp = self.dir.join("device.json.tmp");
        fs::write(&tmp, serde_json::to_vec_pretty(&*d)?)?;
        fs::rename(tmp, self.dir.join("device.json"))?;
        Ok(())
    }

    fn with_db<T>(&self, f: impl FnOnce(&mut Connection) -> AppResult<T>) -> AppResult<T> {
        match lock(&self.db).as_mut() {
            Some(c) => f(c),
            None => biz("Akun Pusat belum dibuat di perangkat ini"),
        }
    }

    /// Membuang foto yatim dan catatan request lama.
    fn housekeeping(&self) -> AppResult<()> {
        let mut g = lock(&self.db);
        let Some(c) = g.as_mut() else { return Ok(()) };
        let old = utils::fmt(utils::now() - chrono::Duration::days(60));
        c.execute("DELETE FROM processed_requests WHERE created_at < ?1", [old])?;
        for e in fs::read_dir(self.photos())?.flatten() {
            let name = e.file_name().to_string_lossy().into_owned();
            if db::int(c, "SELECT COUNT(*) FROM inventory_items WHERE photo_path=?1", [name])? == 0 {
                let _ = fs::remove_file(e.path());
            }
        }
        Ok(())
    }

    /// Dipanggil sekali saat startup: menghidupkan lagi server/koneksi terakhir dan
    /// memeriksa presensi jaga setiap menit.
    pub async fn run_background(self: Arc<Self>) {
        let d = lock(&self.device).clone();
        match d.mode {
            Mode::Host if d.host_enabled => {
                if let Err(e) = self.start_host().await {
                    self.emit(json!({ "type": "error", "message": e.to_string() }));
                }
            }
            Mode::Client => self.spawn_client(),
            _ => {}
        }
        let mut tick = tokio::time::interval(Duration::from_secs(60));
        loop {
            tick.tick().await;
            if lock(&self.device).mode != Mode::Host {
                continue;
            }
            let added = self.with_db(|c| {
                let tx = c.transaction()?;
                let n = db::duty::evaluate(&tx, utils::now())?;
                tx.commit()?;
                Ok(n)
            });
            if matches!(added, Ok(n) if n > 0) {
                self.emit(json!({ "type": "changed", "table": "duty_attendances" }));
                self.emit(json!({ "type": "absent", "count": added.unwrap_or(0) }));
            }
        }
    }

    // ---- Akses data ----

    pub async fn run_local(self: &Arc<Self>, cmd: String, args: Value, request_id: Option<String>, remote: Option<String>) -> AppResult<Value> {
        let me = self.clone();
        tokio::task::spawn_blocking(move || {
            let ctx = Ctx {
                remote: remote.is_some(),
                device: remote.unwrap_or_else(|| format!("{} (Pusat)", lock(&me.device).device_name)),
                photos: me.photos(),
                request_id,
            };
            let (v, table) = me.with_db(|c| commands::execute(c, &ctx, &cmd, &args))?;
            if let Some(t) = table {
                me.emit(json!({ "type": "changed", "table": t }));
                if cmd == "session.kick" || cmd == "account.change_password" {
                    me.emit(json!({ "type": "session_revoked" }));
                }
            }
            Ok(v)
        })
        .await?
    }

    /// Pintu masuk tunggal dari UI.
    pub async fn invoke(self: Arc<Self>, cmd: &str, a: Value, request_id: Option<String>) -> AppResult<Value> {
        match cmd {
            "app.status" => return Ok(self.status()),
            "license.status" => return Ok(serde_json::to_value(self.license_status())?),
            "license.activate" => return self.activate_license(a).await,
            "app.register" => return self.register(a).await,
            "app.login" => return self.login(a).await,
            "app.logout" => return self.logout().await,
            "app.connect" => return self.connect(a).await,
            "app.set_device_name" => {
                let n = a.need_text("device_name", "Nama perangkat")?;
                self.save_device(|d| d.device_name = n)?;
                return Ok(Value::Null);
            }
            "app.host_start" => {
                self.start_host().await?;
                self.save_device(|d| d.host_enabled = true)?;
                self.emit(json!({ "type": "status" }));
                return Ok(self.status());
            }
            "app.host_stop" => {
                self.stop_host().await;
                self.save_device(|d| d.host_enabled = false)?;
                self.emit(json!({ "type": "status" }));
                return Ok(self.status());
            }
            "queue.list" => return Ok(self.client.queue()?.into()),
            "queue.retry" => {
                self.client.retry()?;
                let r = lock(&self.device).remote.clone();
                if let Some(r) = r.filter(|_| self.client.is_connected()) {
                    let _ = self.client.flush(&self, &r).await;
                }
                self.emit(json!({ "type": "status" }));
                return Ok(Value::Null);
            }
            "queue.discard" => {
                self.client.discard(&a)?;
                self.emit(json!({ "type": "status" }));
                return Ok(Value::Null);
            }
            // ---- Cloud (Akses Online). Semua lewat pintu IPC yang sama. ----
            "cloud.status" => return Ok(self.cloud_payload()),
            "cloud.login" => return self.cloud_login(a).await,
            "cloud.logout" => return self.cloud_logout(),
            "cloud.activate" => return self.cloud_activate(a).await,
            "cloud.refresh" => return self.cloud_refresh().await,
            "cloud.pair" => return self.cloud_pair(a).await,
            "cloud.claim" => return self.cloud_claim(a).await,
            "cloud.devices" => return self.cloud_devices().await,
            "cloud.revoke" => return self.cloud_revoke(a).await,
            _ => {}
        }
        let d = lock(&self.device).clone();
        match (d.mode, d.remote) {
            (Mode::Host, _) => self.run_local(cmd.into(), a, request_id, None).await,
            (Mode::Client, Some(r)) => {
                // Mode Cloud: Client wajib selalu terhubung agar tidak bentrok data.
                if d.cloud && !self.client.is_connected() && !commands::is_read(cmd) {
                    return biz(
                        "Mode Cloud: perangkat Client harus terhubung ke Cloud/Host. Sambungkan internet lalu coba lagi.",
                    );
                }
                let res = self.client.rpc(&r, cmd, a, request_id).await;
                match &res {
                    Ok(v) if v["queued"] == true => self.emit(json!({ "type": "status" })),
                    Err(AppError::Unauthorized(_)) => {
                        self.stop_client();
                        self.drop_remote();
                        self.emit(json!({ "type": "kicked" }));
                    }
                    _ => {}
                }
                res
            }
            _ => Err(AppError::Unauthorized("Silakan masuk terlebih dahulu".into())),
        }
    }

    pub fn license_status(&self) -> license::LicenseStatus {
        match lock(&self.db).as_ref() {
            Some(c) => license::current_with_key(c, &self.verifying_key),
            None => license::LicenseStatus::none(),
        }
    }

    pub fn status(&self) -> Value {
        let d = lock(&self.device).clone();
        let port = *lock(&self.port);
        let account = self.with_db(|c| account::get(c)).ok().flatten();
        let lic = self.license_status();
        let (cloud_state, cloud_days) = self.cloud.local_state();
        json!({
            "mode": d.mode,
            "cloud_enabled": d.cloud,
            "cloud_state": cloud_state,
            "cloud_days_left": cloud_days,
            "cloud": self.cloud.status(),
            "device_name": d.device_name,
            "local_account": account.map(|a| json!({ "school_name": a["school_name"], "username": a["username"] })),
            "server": { "running": port.is_some(), "port": port, "ips": if port.is_some() { local_ips() } else { vec![] } },
            "remote": d.remote.map(|r| json!({ "ip": r.ip, "port": r.port, "username": r.username, "school_name": r.school_name })),
            "connected": self.client.is_connected(),
            "queue_count": self.client.queue_count(),
            "license": lic,
        })
    }

    // ---- Cloud: status, login, lisensi, QR, perangkat ----

    /// Ringkasan siap tampil untuk header & Profil Sekolah: sesi cloud, peran,
    /// status langganan, sisa hari, dan jumlah data yang menunggu sinkronisasi.
    pub fn cloud_payload(&self) -> Value {
        let d = lock(&self.device).clone();
        let (state, days) = self.cloud.local_state();
        let mut v = self.cloud.status();
        v["local_state"] = json!(state);
        v["local_days_left"] = json!(days);
        v["cloud_enabled"] = json!(d.cloud);
        v["pending_sync"] = json!(self.client.queue_count());
        v["offline"] = json!(!d.cloud || !self.client.is_connected() && d.mode == Mode::Client);
        v
    }

    /// Menyimpan salinan langganan ke SQLite lokal agar notifikasi H-7/H-3 dan
    /// tampilan offline memakai data yang sama tanpa memanggil jaringan.
    fn cache_cloud(&self, sub: &Value) {
        if !sub.is_object() {
            return;
        }
        let raw = sub.to_string();
        let _ = self.with_db(|c| settings::put(c, "cloud_subscription", &raw));
        let _ = self.with_db(|c| settings::put(c, "cloud_synced_at", &crate::utils::now_str()));
    }

    async fn cloud_login(self: Arc<Self>, a: Value) -> AppResult<Value> {
        let email = a.need_text("email", "Email akun cloud")?;
        let pw = a.get("password").and_then(Value::as_str).unwrap_or("").to_string();
        self.cloud.sign_in(&email, &pw).await?;
        match self.cloud.refresh().await {
            Ok(sub) => {
                self.cache_cloud(&sub);
                let aktif = sub["can_write"].as_bool().unwrap_or(false);
                self.save_device(|d| d.cloud = aktif)?;
            }
            Err(e) => {
                // Login berhasil tapi sekolah belum berlangganan cloud: bukan kegagalan.
                self.emit(json!({ "type": "error", "message": e.to_string() }));
            }
        }
        self.audit_cloud("cloud.login", "Masuk akun cloud");
        self.emit(json!({ "type": "status" }));
        self.emit(json!({ "type": "changed", "table": "app_settings" }));
        Ok(self.cloud_payload())
    }

    fn cloud_logout(&self) -> AppResult<Value> {
        self.cloud.forget()?;
        self.save_device(|d| d.cloud = false)?;
        self.with_db(|c| {
            let tx = c.transaction()?;
            tx.execute("DELETE FROM app_settings WHERE key IN ('cloud_subscription','cloud_synced_at')", [])?;
            tx.commit()?;
            Ok(())
        })?;
        self.emit(json!({ "type": "status" }));
        self.emit(json!({ "type": "changed", "table": "app_settings" }));
        Ok(self.cloud_payload())
    }

    /// Aktivasi / perpanjangan lisensi cloud. Hanya Host; verifikasi lisensi offline
    /// lama, username, dan nama sekolah diambil dari data lokal lalu diperiksa server.
    async fn cloud_activate(self: Arc<Self>, a: Value) -> AppResult<Value> {
        if lock(&self.device).mode != Mode::Host {
            return biz("Aktivasi lisensi cloud hanya bisa dilakukan di perangkat Akun Pusat (Host)");
        }
        let lic = self.license_status();
        if !lic.active {
            return biz("Aktifkan lisensi offline MedicalPro terlebih dahulu sebelum lisensi cloud");
        }
        let offline_id = a.text("offline_license_id").or(lic.id).unwrap_or_default();
        let acc = self
            .with_db(|c| account::get(c))?
            .ok_or_else(|| AppError::Business("Akun Pusat belum dibuat di perangkat ini".into()))?;
        let username = a.text("username").or_else(|| acc["username"].as_str().map(String::from)).unwrap_or_default();
        let school_name = a.text("school_name").or_else(|| acc["school_name"].as_str().map(String::from)).unwrap_or_default();
        let code = a.need_text("code", "Kode lisensi cloud")?;
        let plan = a.text("plan").unwrap_or_else(|| "SCHOOL".into());
        let days = a.int("duration_days").unwrap_or(365);
        let sub = self.cloud.activate(&code, &offline_id, &username, &school_name, &plan, days).await?;
        self.cache_cloud(&sub);
        self.save_device(|d| d.cloud = true)?;
        self.audit_cloud("cloud.activate", &format!("Lisensi cloud aktif ({plan}, {days} hari)"));
        self.emit(json!({ "type": "status" }));
        self.emit(json!({ "type": "changed", "table": "app_settings" }));
        let mut out = self.cloud_payload();
        out["subscription"] = sub;
        Ok(out)
    }

    async fn cloud_refresh(self: Arc<Self>) -> AppResult<Value> {
        let sub = self.cloud.refresh().await?;
        self.cache_cloud(&sub);
        let aktif = sub["can_write"].as_bool().unwrap_or(false);
        self.save_device(|d| d.cloud = aktif)?;
        self.emit(json!({ "type": "status" }));
        let mut out = self.cloud_payload();
        out["subscription"] = sub;
        Ok(out)
    }

    async fn cloud_pair(self: Arc<Self>, a: Value) -> AppResult<Value> {
        if lock(&self.device).mode != Mode::Host {
            return biz("QR cloud hanya bisa dibuat dari perangkat Akun Pusat (Host)");
        }
        let rotate = a.flag("rotate");
        let hours = a.int("hours").unwrap_or(24).clamp(1, 720);
        let v = self.cloud.pair_create(rotate, hours).await?;
        self.audit_cloud("cloud.pair", if rotate { "QR cloud dirotasi" } else { "QR cloud dibuat" });
        Ok(v)
    }

    /// Client menukar token QR cloud menjadi keanggotaan + perangkat di sekolah.
    async fn cloud_claim(self: Arc<Self>, a: Value) -> AppResult<Value> {
        let token = a.need_text("token", "Token QR cloud")?;
        let name = a.text("device_name").unwrap_or_else(|| "Perangkat Client".into());
        let platform = if cfg!(target_os = "android") { "ANDROID" } else { "WINDOWS" };
        let info = self.cloud.pair_claim(&token, &name, platform).await?;
        self.save_device(|d| d.cloud = true)?;
        self.emit(json!({ "type": "status" }));
        Ok(info)
    }

    async fn cloud_devices(self: Arc<Self>) -> AppResult<Value> {
        self.cloud.devices().await
    }

    async fn cloud_revoke(self: Arc<Self>, a: Value) -> AppResult<Value> {
        if lock(&self.device).mode != Mode::Host {
            return biz("Hanya Akun Pusat (Host) yang boleh mencabut perangkat Client");
        }
        let id = a.need_text("device_id", "Perangkat")?;
        let v = self.cloud.revoke_device(&id).await?;
        self.audit_cloud("cloud.revoke", "Mencabut akses perangkat Client di cloud");
        self.emit(json!({ "type": "session_revoked" }));
        Ok(v)
    }

    fn audit_cloud(&self, action: &str, summary: &str) {
        let device = format!("{} (Pusat)", lock(&self.device).device_name);
        let _ = self.with_db(|c| {
            c.execute(
                "INSERT INTO audit_logs(device_name, action, target_table, summary, created_at) VALUES (?1,?2,'app_settings',?3,?4)",
                params![device, action, summary, now_str()],
            )?;
            Ok(())
        });
    }

    // ---- Lisensi, akun & sesi ----

    async fn activate_license(self: Arc<Self>, a: Value) -> AppResult<Value> {
        if lock(&self.device).mode == Mode::Client {
            return biz("Aktivasi lisensi hanya dilakukan di perangkat Akun Pusat (Host)");
        }
        let key = a.need_text("key", "Kode lisensi")?;
        let me = self.clone();
        let st = tokio::task::spawn_blocking(move || {
            let mut g = lock(&me.db);
            if g.is_none() {
                *g = Some(db::open(&me.dir.join(backup::DB_NAME))?);
            }
            let Some(c) = g.as_mut() else { return biz("Database tidak bisa dibuka") };
            let tx = c.transaction()?;
            let st = license::activate_with_key(&tx, &key, &me.verifying_key)?;
            let summary = format!(
                "Aktivasi lisensi {} ({})",
                st.tier,
                st.school.as_deref().unwrap_or("-")
            );
            tx.execute(
                "INSERT INTO audit_logs(device_name, action, target_table, target_id, summary, created_at) VALUES (?1,'license.activate','app_settings',NULL,?2,?3)",
                params![lock(&me.device).device_name, summary, now_str()],
            )?;
            tx.commit()?;
            Ok(st)
        })
        .await??;
        self.emit(json!({ "type": "status" }));
        self.emit(json!({ "type": "changed", "table": "app_settings" }));
        Ok(serde_json::to_value(st)?)
    }

    async fn register(self: Arc<Self>, a: Value) -> AppResult<Value> {
        let me = self.clone();
        tokio::task::spawn_blocking(move || {
            let mut g = lock(&me.db);
            if g.is_none() {
                *g = Some(db::open(&me.dir.join(backup::DB_NAME))?);
            }
            let Some(c) = g.as_mut() else { return biz("Database tidak bisa dibuka") };
            if !license::current_with_key(c, &me.verifying_key).active {
                return biz("Lisensi MedicalPro belum aktif. Aktivasi kode lisensi terlebih dahulu untuk membuat Akun Pusat (Host). Perangkat Client tidak memerlukan lisensi.");
            }
            let tx = c.transaction()?;
            let d = account::register(&tx, &a)?;
            tx.execute(
                "INSERT INTO audit_logs(device_name, action, target_table, target_id, summary, created_at) VALUES (?1,'app.register',?2,?3,?4,?5)",
                params![lock(&me.device).device_name, d.table, d.id, d.summary, now_str()],
            )?;
            tx.commit()?;
            Ok(())
        })
        .await??;
        self.enter_host()
    }

    fn enter_host(&self) -> AppResult<Value> {
        self.stop_client();
        self.save_device(|d| {
            d.mode = Mode::Host;
            d.remote = None;
        })?;
        Ok(self.status())
    }

    async fn login(self: Arc<Self>, a: Value) -> AppResult<Value> {
        let user = a.need_text("username", "Username")?;
        let pw = a.get("password").and_then(Value::as_str).unwrap_or("").to_string();
        let me = self.clone();
        let ok = tokio::task::spawn_blocking(move || me.with_db(|c| account::check_login(c, &user, &pw))).await??;
        if !ok {
            return biz("Username atau password salah");
        }
        self.enter_host()
    }

    async fn logout(self: Arc<Self>) -> AppResult<Value> {
        self.stop_host().await;
        self.stop_client();
        self.client.clear()?;
        self.save_device(|d| {
            d.mode = Mode::None;
            d.remote = None;
            d.host_enabled = false;
        })?;
        Ok(self.status())
    }

    async fn connect(self: Arc<Self>, a: Value) -> AppResult<Value> {
        let device = a.need_text("device_name", "Nama perangkat")?;
        let addr = a.need_text("address", "Alamat Akun Pusat")?;
        let pw = a.get("password").and_then(Value::as_str).unwrap_or("");
        let r = self.client.login(&addr, pw, &device).await?;
        self.stop_host().await;
        self.stop_client();
        self.save_device(|d| {
            d.mode = Mode::Client;
            d.device_name = device;
            d.host_enabled = false;
            d.remote = Some(r);
        })?;
        self.spawn_client();
        Ok(self.status())
    }

    fn spawn_client(self: &Arc<Self>) {
        if let Some(r) = lock(&self.device).remote.clone() {
            let t = tokio::spawn(client::run(self.clone(), r));
            if let Some(old) = lock(&self.client_task).replace(t) {
                old.abort();
            }
        }
    }

    fn stop_client(&self) {
        if let Some(t) = lock(&self.client_task).take() {
            t.abort();
        }
    }

    pub fn drop_remote(&self) {
        let _ = self.save_device(|d| {
            d.mode = Mode::None;
            d.remote = None;
        });
    }

    async fn start_host(self: &Arc<Self>) -> AppResult<()> {
        if lock(&self.device).mode != Mode::Host {
            return biz("Hanya Akun Pusat yang bisa mengaktifkan jaringan");
        }
        if !self.license_status().active {
            return biz("Lisensi MedicalPro belum aktif. Aktivasi kode lisensi di Pengaturan untuk menyalakan Server Lokal (Host).");
        }
        let mut s = self.server.lock().await;
        if s.is_none() {
            let port = self.with_db(|c| settings::get_int(c, "host_port"))?;
            let h = server::start(self.clone(), u16::try_from(port).unwrap_or(DEFAULT_PORT)).await?;
            *lock(&self.port) = Some(h.port);
            *s = Some(h);
        }
        Ok(())
    }

    async fn stop_host(&self) {
        if let Some(h) = self.server.lock().await.take() {
            h.stop().await;
        }
        *lock(&self.port) = None;
    }

    pub fn open_session(&self, user: &str, pw: &str, device: &str, ip: &str) -> AppResult<Value> {
        let token = utils::random_token();
        let device: String = device.chars().take(60).collect();
        let v = self.with_db(|c| {
            if !account::check_login(c, user, pw)? {
                return Err(AppError::Unauthorized("Username atau password salah".into()));
            }
            c.execute(
                "INSERT INTO connected_sessions(device_name, ip_address, token_hash, connected_at, last_seen_at) VALUES (?1,?2,?3,?4,?4)",
                params![device, ip, utils::sha256(&token), now_str()],
            )?;
            c.execute(
                "INSERT INTO audit_logs(device_name, action, target_table, target_id, summary, created_at) VALUES (?1,'session.login','connected_sessions',?2,?3,?4)",
                params![device, c.last_insert_rowid(), format!("Perangkat terhubung dari {ip}"), now_str()],
            )?;
            let acc = account::get(c)?.unwrap_or(Value::Null);
            Ok(json!({ "token": token, "school_name": acc["school_name"] }))
        })?;
        self.emit(json!({ "type": "changed", "table": "connected_sessions" }));
        Ok(v)
    }

    pub fn check_session(&self, token: &str) -> AppResult<String> {
        self.with_db(|c| {
            let s = db::row(
                c,
                "SELECT id, device_name FROM connected_sessions WHERE token_hash=?1 AND is_revoked=0",
                [utils::sha256(token)],
            )?
            .ok_or_else(|| AppError::Unauthorized("Sesi diputus oleh Akun Pusat".into()))?;
            c.execute("UPDATE connected_sessions SET last_seen_at=?1 WHERE id=?2", params![now_str(), s["id"].as_i64()])?;
            Ok(s["device_name"].as_str().unwrap_or("Perangkat").to_string())
        })
    }

    // ---- Backup ----

    pub fn backup_bytes(&self) -> AppResult<(String, Vec<u8>)> {
        if lock(&self.device).mode != Mode::Host {
            return biz("Backup dibuat dari perangkat Akun Pusat");
        }
        let bytes = self.with_db(|c| backup::create(c, &self.photos(), &self.temp_path("snapshot.tmp")))?;
        Ok((format!("MedicalPro-{}.zip", utils::now().format("%Y%m%d-%H%M")), bytes))
    }

    pub fn mark_backup(&self) -> AppResult<()> {
        self.with_db(|c| settings::put(c, "last_backup_at", &now_str()))?;
        self.emit(json!({ "type": "changed", "table": "app_settings" }));
        Ok(())
    }

    /// Restore boleh dilakukan Host yang sudah masuk, atau perangkat yang belum punya akun.
    pub fn can_restore(&self) -> AppResult<()> {
        let has = self.with_db(|c| account::get(c)).ok().flatten().is_some();
        match (lock(&self.device).mode, has) {
            (Mode::Host, _) | (Mode::None, false) => Ok(()),
            _ => biz("Masuk sebagai Akun Pusat untuk memulihkan backup"),
        }
    }

    pub async fn restore(self: &Arc<Self>, archive: &Path) -> AppResult<()> {
        self.can_restore()?;
        let (me, archive) = (self.clone(), archive.to_path_buf());
        tokio::task::spawn_blocking(move || {
            let stage = me.temp_path("restore-stage");
            if let Err(e) = backup::unpack(&archive, &stage) {
                let _ = fs::remove_dir_all(&stage);
                return Err(e);
            }
            let mut g = lock(&me.db);
            *g = None;
            let swapped = backup::swap(&me.dir, &stage);
            let path = me.dir.join(backup::DB_NAME);
            if path.is_file() {
                *g = Some(db::open(&path)?);
            }
            swapped?;
            if let Some(c) = g.as_ref() {
                c.execute(
                    "INSERT INTO audit_logs(device_name, action, target_table, summary, created_at) VALUES (?1,'backup.restore','*','Memulihkan data dari backup',?2)",
                    params![lock(&me.device).device_name, now_str()],
                )?;
            }
            Ok(())
        })
        .await??;
        self.emit(json!({ "type": "session_revoked" }));
        self.emit(json!({ "type": "changed", "table": "*" }));
        self.emit(json!({ "type": "status" }));
        Ok(())
    }
}
