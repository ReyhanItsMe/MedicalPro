//! Keadaan aplikasi: mode perangkat (Host/Client), database, server, dan event UI.
//! Tidak bergantung pada Tauri supaya bisa diuji penuh tanpa WebView.
use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
    sync::{Arc, Mutex, MutexGuard},
    time::Duration,
};

use rusqlite::{params, Connection, OptionalExtension};
use tokio_tungstenite::tungstenite::{client::IntoClientRequest, Message};

// SinkExt (ws.send) & StreamExt (ws.next) untuk Realtime — pola sama dengan client.rs.
use futures_util::{SinkExt, StreamExt};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::{sync::broadcast, task::JoinHandle};

use crate::{
    backup,
    cloud::{
        realtime,
        sync,
        Cloud,
    },
    commands::{self, Ctx},
    db::{self, account, settings},
    error::{biz, AppError, AppResult},
    license,
    network::{
        client::{self, Client, Remote},
        server, DEFAULT_PORT,
    },
    updates,
    utils::{self, args::Args, ip::local_ips, now_str},
};

/// Galat sementara (jaringan/5xx/internal) → boleh dicoba ulang dengan backoff.
/// Galat lain (ditolak server: RLS/validasi/4xx) bersifat permanen.
fn galat_sementara(e: &AppError) -> bool {
    matches!(e, AppError::Network(_) | AppError::Internal(_))
}

/// Perintah yang tetap boleh walau lisensi belum aktif (aktivasi, onboarding,
/// Cloud, antrean, dan pembaruan status) — sisanya butuh lisensi.
fn license_exempt(cmd: &str) -> bool {
    ["app.", "license.", "cloud.", "queue.", "notify.read"].iter().any(|p| cmd.starts_with(p))
}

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
pub(crate) struct Device {
    mode: Mode,
    device_name: String,
    host_enabled: bool,
    remote: Option<Remote>,
    /// True bila perangkat ini memakai transport Cloud (langganan sekolah aktif).
    cloud: bool,
    /// Persetujuan Ketentuan Layanan & Kebijakan Privasi. Sekali per instalasi:
    /// logout tidak menghapusnya karena tersimpan di state perangkat (bukan DB);
    /// kembali ditanyakan hanya bila data aplikasi dihapus/install ulang.
    pub(crate) terms_ok: bool,
}

/// Keadaan unduhan foto dari Server Pusat, ditampilkan di halaman Setelan.
///
/// Unduhan berjalan di latar (satu perangkat, satu unduhan sekaligus) sehingga UI
/// hanya perlu membaca angka di sini; tidak ada request jaringan saat memantau.
#[derive(Clone, Debug, Default, Serialize)]
struct PhotoJob {
    running: bool,
    /// Dijeda pengguna. Unduhan otomatis tidak boleh membukanya sendiri.
    paused: bool,
    /// Berkas yang diunduh pada sesi ini; ikut dihapus bila pengguna menekan Hapus.
    downloaded: Vec<String>,
    done: usize,
    failed: usize,
    bytes: i64,
    /// Waktu (epoch ms) unduhan otomatis terakhir dimulai, untuk mencegah spam.
    last_auto_ms: i64,
}

/// Daftar foto Cloud (nama + ukuran) beserta waktu pengambilannya.
type DaftarFotoCloud = Option<(Vec<(String, i64)>, i64)>;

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
    /// Status langganan terakhir yang sudah ditangani (untuk notifikasi sekali jalan).
    cloud_seen: Mutex<String>,
    /// Mencegah dua proses sinkronisasi berjalan bersamaan.
    syncing: Mutex<bool>,
    /// Galat sinkronisasi terakhir (agar notifikasi tidak berulang tiap menit).
    sync_seen: Mutex<String>,
    /// Status pemulihan data di sekolah (NONE/RUNNING/DONE/CANCELLED) yang
    /// terakhir diketahui perangkat ini.
    restore_state: Mutex<String>,
    /// Keadaan unduhan foto dari Server Pusat.
    photo_job: Mutex<PhotoJob>,
    /// Cache daftar foto Cloud (2 menit) agar kartu Setelan tidak memanggil server
    /// berulang kali saat dipantau.
    photo_cloud: Mutex<DaftarFotoCloud>,
    verifying_key: [u8; 32],
}

/// Waktu sekarang dalam epoch milidetik (dipakai jeda unduhan otomatis).
fn epoch_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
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
            cloud_seen: Mutex::new(String::new()),
            syncing: Mutex::new(false),
            sync_seen: Mutex::new(String::new()),
            restore_state: Mutex::new(String::new()),
            photo_job: Mutex::new(PhotoJob::default()),
            photo_cloud: Mutex::new(None),
            verifying_key,
        });
        core.housekeeping()?;
        Ok(core)
    }

    fn photos(&self) -> PathBuf {
        self.dir.join("photos")
    }

    /// Mode perangkat saat ini (`None` sebelum onboarding selesai).
    pub fn mode(&self) -> Mode {
        lock(&self.device).mode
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

    /// True bila perangkat ini Client yang terhubung **hanya** lewat Cloud.
    pub fn is_cloud_client(&self) -> bool {
        let d = lock(&self.device);
        d.mode == Mode::Client && d.cloud && d.remote.is_none() && self.cloud.signed_in()
    }

    /// Tandai persetujuan Ketentuan & Privasi. Dipakai uji integrasi; di produksi
    /// tanda ini ditulis otomatis saat aktivasi/berhasil masuk mode.
    pub fn set_terms_ok(&self) -> AppResult<()> {
        self.save_device(|d| d.terms_ok = true)
    }

    pub(crate) fn save_device(&self, f: impl FnOnce(&mut Device)) -> AppResult<()> {
        let mut d = lock(&self.device);
        f(&mut d);
        let tmp = self.dir.join("device.json.tmp");
        fs::write(&tmp, serde_json::to_vec_pretty(&*d)?)?;
        fs::rename(tmp, self.dir.join("device.json"))?;
        Ok(())
    }

    /// Membuka (atau membuat) database cermin di perangkat ini.
    ///
    /// Perangkat Client Cloud mulai tanpa database: seluruh isinya datang dari
    /// tarikan Cloud. Tanpa ini semua perintah baca gagal dengan "Akun Pusat belum
    /// dibuat di perangkat ini", padahal perangkat Client memang tidak punya akun.
    fn ensure_db(&self) -> AppResult<()> {
        let mut g = lock(&self.db);
        if g.is_some() {
            return Ok(());
        }
        let conn = db::open(&self.dir.join(backup::DB_NAME))?;
        *g = Some(conn);
        Ok(())
    }

    pub fn with_db<T>(&self, f: impl FnOnce(&mut Connection) -> AppResult<T>) -> AppResult<T> {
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
            // Sisa unduhan yang terputus (berkas sementara) dibuang saat aplikasi
            // dibuka supaya folder foto tidak menggelembung.
            if name.ends_with(".part") {
                let _ = fs::remove_file(e.path());
                continue;
            }
            // Foto bisa dipakai barang inventaris **atau** profil relawan. Dulu
            // hanya barang inventaris yang diperiksa, sehingga foto relawan yang
            // baru diunduh ikut terhapus setiap aplikasi dibuka (avatar kosong).
            let dipakai = db::int(c, "SELECT COUNT(*) FROM inventory_items WHERE photo_path=?1", [&name])?
                + db::int(c, "SELECT COUNT(*) FROM volunteers WHERE photo_path=?1", [&name])?;
            if dipakai == 0 {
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
            Mode::Client => {
                self.spawn_client();
                // Client Cloud: segarkan cermin lokal begitu aplikasi dibuka supaya
                // data terbaru dari Akun Pusat langsung terlihat.
                if self.is_cloud_client() {
                    let me = self.clone();
                    tokio::spawn(async move {
                        if let Ok(n) = me.pull_cloud(true).await {
                            if n > 0 {
                                me.emit(json!({ "type": "changed", "table": "cloud" }));
                                // Foto (avatar relawan, foto obat) menyusul otomatis.
                                me.auto_start_photos();
                            }
                            me.emit(json!({ "type": "status" }));
                        }
                    });
                }
            }
            _ => {}
        }
        // Realtime Cloud (Supabase): event "data berubah" -> tarik segera.
        // Tugas ini mengurus konek ulang & sinkron-ulang sendiri; polling
        // periodik di bawah tetap berjalan sebagai jaring pengaman.
        self.spawn_realtime();
        let mut tick = tokio::time::interval(Duration::from_secs(60));
        let mut beat: u32 = 0;
        loop {
            tick.tick().await;
            beat = beat.wrapping_add(1);
            // Aturan langganan Cloud berlaku untuk Host maupun Client.
            self.enforce_cloud_state().await;
            // Denyut kehadiran (sync_pulse): perangkat lain tahu kita online,
            // dan perubahan baris ini memicu event Realtime di perangkat lain.
            self.publish_pulse().await;
            // Sisa hari & masa tenggang diperbarui tiap 5 menit (hemat kuota).
            if beat % 5 == 0 {
                self.refresh_cloud_quiet().await;
            }
            // Sinkronisasi bertingkat (hemat kuota & egress):
            //  * tiap menit   : kirim antrean lokal (0 request bila antrean kosong),
            //  * tiap 5 menit : tarik perubahan Cloud ke-20 tabel + unggah foto.
            let tarik = beat % 5 == 0;
            let _ = self.sync_cycle(tarik).await;
            // Client Cloud hanya menarik: cermin lokalnya diisi ulang tiap 5 menit
            // supaya data dari Akun Pusat (dan perangkat lain) tetap segar.
            if tarik && self.is_cloud_client() {
                let _ = self.pull_cloud(false).await;
                self.emit(json!({ "type": "status" }));
            }
            // Cek versi ringan (latest.json) tiap 6 jam, tanpa mengganggu pemakaian.
            if beat % 360 == 3 {
                if let Ok(v) = self.update_check(false).await {
                    if !v.is_null() {
                        self.emit(json!({ "type": "update", "update": v }));
                    }
                }
            }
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
            // Pemindaian notifikasi berkala (stok, kapasitas UKS, pasien istirahat
            // > 7 jam, agenda) tiap 2 menit — pemindaian hanya kueri SQLite lokal
            // (tanpa jaringan), jadi sering tidak berisiko kuota. Yang baru dibuat
            // dikirim ke UI agar muncul di halaman Notifikasi sekaligus sebagai
            // notifikasi native OS.
            if beat % 2 == 0 {
                let fresh = self.with_db(|c| {
                    let tx = c.transaction()?;
                    let done = db::notify::sync(&tx)?;
                    tx.commit()?;
                    Ok(done.value.get("created").cloned().unwrap_or_else(|| json!([])))
                });
                if let Ok(items) = fresh {
                    if items.as_array().is_some_and(|a| !a.is_empty()) {
                        self.emit(json!({ "type": "notify", "items": items }));
                        self.emit(json!({ "type": "changed", "table": "notifications" }));
                    }
                }
            }
        }
    }

    // ---- Aturan langganan Cloud (GRACE / EXPIRED) ----

    /// Menegakkan aturan langganan pada perangkat ini:
    ///
    /// * **GRACE / EXPIRED + Client** → perangkat langsung di-logout (sesi jaringan
    ///   dihapus, kembali ke layar awal) dengan notifikasi jelas; Client harus
    ///   memindai QR Pairing **lokal** dari Host lagi.
    /// * **GRACE / EXPIRED + Host** → Server Akun Pusat dinyalakan lagi supaya QR
    ///   Pairing **lokal** otomatis tampil. Data Cloud tetap boleh dibaca dan
    ///   di-backup selama masa tenggang.
    pub async fn enforce_cloud_state(self: &Arc<Self>) {
        let d = lock(&self.device).clone();
        if !d.cloud {
            return;
        }
        let (state, _) = self.cloud.local_state();
        let changed = {
            let mut seen = lock(&self.cloud_seen);
            let ch = *seen != state;
            *seen = state.clone();
            ch
        };
        if state == "ACTIVE" {
            if changed {
                self.emit(json!({ "type": "status" }));
            }
            return;
        }
        match d.mode {
            Mode::Client => {
                let label = if state == "GRACE" { "masa tenggang 7 hari" } else { "berakhir (EXPIRED)" };
                if d.remote.is_some() {
                    self.stop_client();
                    let _ = self.client.clear();
                    self.drop_remote();
                    let _ = self.save_device(|d| d.cloud = false);
                } else {
                    // Client Cloud (tanpa remote LAN): sesi Cloud dihapus total
                    // supaya tidak ada lagi akses baca cermin lokal.
                    let _ = self.cloud_logout();
                }
                self.emit(json!({
                    "type": "cloud_locked",
                    "cloud_state": state,
                    "message": format!(
                        "Langganan Cloud sekolah sedang {label}. Perangkat ini otomatis keluar; minta Akun Pusat menampilkan QR Pairing lokal untuk masuk kembali."
                    ),
                }));
                self.emit(json!({ "type": "status" }));
            }
            Mode::Host => {
                // Kembali ke jalur lokal: QR Pairing lokal tampil lagi.
                if self.server.lock().await.is_none() {
                    if let Err(e) = self.start_host().await {
                        self.emit(json!({ "type": "error", "message": e.to_string() }));
                    } else if changed {
                        self.emit(json!({
                            "type": "cloud_local_fallback",
                            "cloud_state": state,
                            "message": format!(
                                "Mode Cloud {}. Server Akun Pusat dinyalakan lagi dan QR Pairing lokal ditampilkan; data Cloud masih bisa dibaca & di-backup selama masa tenggang.",
                                if state == "GRACE" { "dalam masa tenggang" } else { "berakhir" }
                            ),
                        }));
                    }
                }
                if changed {
                    self.emit(json!({ "type": "status" }));
                }
            }
            Mode::None => {}
        }
    }

    /// Menyegarkan status langganan tanpa mengganggu UI (dipanggil loop latar).
    async fn refresh_cloud_quiet(self: &Arc<Self>) {
        let d = lock(&self.device).clone();
        if !d.cloud || !self.cloud.signed_in() {
            return;
        }
        match self.cloud.refresh().await {
            Ok(sub) => {
                self.cache_cloud(&sub);
                self.emit(json!({ "type": "status" }));
            }
            Err(e) => {
                // Perangkat yang dicabut Host kehilangan keanggotaannya: RPC
                // status menjawab "akun belum terhubung ke sekolah". Keluar
                // segera, jangan diam-diam tetap memakai cermin lokal.
                if e.to_string().contains("belum terhubung")
                    && lock(&self.device).mode == Mode::Client
                {
                    let _ = self.cloud_logout();
                    self.emit(json!({
                        "type": "cloud_locked",
                        "cloud_state": "REVOKED",
                        "message": "Akses perangkat ini dicabut oleh Akun Pusat. Minta QR Pairing baru untuk masuk kembali.",
                    }));
                    self.emit(json!({ "type": "status" }));
                }
            }
        }
    }

    /// Rekonsiliasi ringan saat relog (masuk ulang Host).
    ///
    /// Membandingkan jumlah baris lokal dengan Cloud per tabel cermin lewat SATU
    /// request RPC (`cloud_counts`); bila ada tabel yang berbeda, tarik penuh
    /// sekali (sama dengan tombol Sinkronkan) supaya data perangkat kembali sama.
    /// Cooldown 10 menit mencegah spam Supabase bila login/logout berulang;
    /// kegagalan jaringan diabaikan diam-diam karena siklus tarik 5 menit tetap
    /// berjalan sebagai jaring pengaman.
    async fn reconcile_relog(self: Arc<Self>) {
        let d = lock(&self.device).clone();
        if !d.cloud || !self.cloud.signed_in() || self.cloud.school_id().is_none() {
            return;
        }
        let kunci = "cloud_reconciled_ms";
        let terakhir: i64 = self
            .with_db(|c| {
                Ok(settings::get(c, kunci)?.trim().parse::<i64>().unwrap_or(0))
            })
            .unwrap_or(0);
        if epoch_ms() - terakhir < 600_000 && terakhir > 0 {
            return;
        }
        let Some(school) = self.cloud.school_id() else { return };
        let cloud = match self.cloud.rpc("cloud_counts", json!({ "p_school": school })).await {
            Ok(v) => v,
            Err(_) => return,
        };
        let mut beda: Vec<String> = Vec::new();
        let arr = cloud.as_array().cloned().unwrap_or_default();
        let _ = self.with_db(|c| {
            for item in &arr {
                let Some(t) = item["table_name"].as_str() else { continue };
                let Some(n_cloud) = item["n"].as_i64() else { continue };
                if !sync::mirrored(t) {
                    continue;
                }
                // Tabel dengan penanda hapus dihitung tanpa baris yang sudah dihapus
                // supaya sebanding dengan Cloud (yang menahan `deleted_at IS NULL`).
                let ada_is_deleted = db::rows(c, &format!("PRAGMA table_info({t})"), [])?
                    .iter()
                    .any(|r| r["name"].as_str() == Some("is_deleted"));
                let sql = if ada_is_deleted {
                    format!("SELECT COUNT(*) AS n FROM {t} WHERE is_deleted = 0")
                } else {
                    format!("SELECT COUNT(*) AS n FROM {t}")
                };
                let n_lokal = db::int(c, &sql, []).unwrap_or(-1);
                if n_lokal != n_cloud {
                    beda.push(t.to_string());
                }
            }
            Ok(())
        });
        if beda.is_empty() {
            let _ = self.with_db(|c| settings::put(c, kunci, &epoch_ms().to_string()));
            return;
        }
        if let Ok(n) = self.pull_cloud(true).await {
            let _ = self.with_db(|c| settings::put(c, kunci, &epoch_ms().to_string()));
            for t in &beda {
                self.emit(json!({ "type": "changed", "table": t }));
            }
            if n > 0 {
                self.emit(json!({ "type": "status" }));
            }
        }
    }

    // ---- Akses data ----

    pub async fn run_local(self: &Arc<Self>, cmd: String, args: Value, request_id: Option<String>, remote: Option<String>) -> AppResult<Value> {
        // Lisensi sekolah wajib aktif untuk menulis data di perangkat Akun Pusat.
        // Perangkat Client tetap gratis — ia hanya menumpang Host yang berlisensi.
        // Membaca data, aktivasi lisensi, onboarding, dan fitur Cloud tetap terbuka
        // supaya pengguna bisa masuk lalu mengaktifkan lisensinya.
        // Client Cloud tidak punya lisensi offline: hak tulisnya berasal dari
        // langganan Cloud sekolah (sudah diperiksa di `run_cloud_client`).
        let client_cloud = lock(&self.device).mode == Mode::Client;
        if !client_cloud && !commands::is_read(&cmd) && !license_exempt(&cmd) && !self.license_status().active {
            return biz(
                "Lisensi sekolah belum aktif. Aktivasi kode lisensi di Pengaturan > Profil Sekolah \
                 (atau buka https://medicalpro.prixmastudio.web.id) sebelum menambah data.",
            );
        }
        // Simpan nilai `settings.set` SEKARANG: `args` ikut berpindah ke
        // spawn_blocking di bawah, jadi tidak bisa dibaca lagi setelahnya.
        let nilai_settings = if cmd == "settings.set" { args.get("values").cloned() } else { None };
        let me = self.clone();
        let out: AppResult<(Value, Option<&'static str>)> = tokio::task::spawn_blocking(move || {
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
                // Host + lisensi ACTIVE: catat perubahan untuk dikirim ke Cloud.
                me.record_cloud_change(t, &v, &args, ctx.request_id.clone());
            }
            Ok((v, table))
        })
        .await?;
        let (v, table) = out?;
        if table == Some("school_account") {
            // Profil sekolah berubah (account.update): dorong ke Cloud agar
            // perangkat Client Cloud milik sekolah ini ikut memperbarui tampilan.
            let me = self.clone();
            tokio::spawn(async move {
                if let Err(e) = me.push_school_profile().await {
                    eprintln!("[cloud] push profil sekolah gagal: {e}");
                }
            });
        }
        if table.is_some() {
            self.schedule_sync();
        }
        if let Some(vals) = nilai_settings {
            // Pengaturan operasional sekolah berubah: dorong ke tabel
            // `school_settings` Cloud agar perangkat Client Cloud sekolah ini
            // memakai aturan yang sama (kunci perangkat tidak ikut).
            let me = self.clone();
            tokio::spawn(async move {
                if let Err(e) = me.push_school_settings(&vals).await {
                    eprintln!("[cloud] push pengaturan sekolah gagal: {e}");
                }
            });
        }
        Ok(v)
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
            "cloud.logout" => return self.cloud_logout(),
            "cloud.ping" => return self.cloud_ping().await,
            "cloud.activate" => return self.cloud_activate(a).await,
            "cloud.refresh" => return self.cloud_refresh().await,
            "cloud.pair" => return self.cloud_pair(a).await,
            "cloud.claim" => return self.cloud_claim(a).await,
            "cloud.devices" => return self.cloud_devices().await,
            "cloud.revoke" => return self.cloud_revoke(a).await,
            "app.update" => return self.update_check(true).await,
            "cloud.diag" => return self.diagnostik().await,
            "cloud.sync" => return self.cloud_sync_now().await,
            "cloud.retry_failed" => {
                let n = self.with_db(|c| sync::retry_failed(c))?;
                self.emit(json!({ "type": "status" }));
                return Ok(json!({ "retried": n }));
            }
            // Tabel "Antrean Cloud": rincian per baris + aksi retry & buang.
            "cloud.queue_list" => {
                let v = self.with_db(|c| sync::list_queue(c, 200))?;
                return Ok(Value::Array(v));
            }
            "cloud.queue_retry" => {
                let id = a.need_int("id", "Baris antrean")?;
                self.with_db(|c| sync::retry_one(c, id))?;
                // Kirim segera di latar belakang: pengguna tidak menunggu siklus
                // 60 detik, dan jawaban IPC tetap instan walau jaringan lambat.
                let inti = self.clone();
                tokio::spawn(async move {
                    let _ = inti.flush_sync_batch(2).await;
                    inti.emit(json!({ "type": "status" }));
                });
                self.emit(json!({ "type": "status" }));
                return Ok(json!({ "ok": true }));
            }
            "cloud.queue_discard" => {
                let id = a.need_int("id", "Baris antrean")?;
                let r = self.with_db(|c| sync::discard_one(c, id))?;
                // 'changed' agar semua halaman ikut segar: data lokalnya hilang.
                self.emit(json!({ "type": "changed", "table": "cloud" }));
                return Ok(r);
            }
            "cloud.pull" => return self.cloud_pull_now().await,
            // ---- Pengelola unduhan foto (halaman Setelan) ----
            "cloud.photos" => return self.cloud_photos_info(a.flag("refresh")).await,
            "cloud.photos.start" => return self.start_photo_job(),
            "cloud.photos.pause" => return Ok(self.pause_photo_job()),
            "cloud.photos.delete" => return Ok(self.delete_photo_job()),
            // ---- Penanda konflik antar perangkat ----
            "cloud.conflicts" => {
                let v = self
                    .with_db(|c| Ok(json!({ "count": sync::conflict_count(c), "items": sync::conflicts(c, 20) })))
                    .unwrap_or_else(|_| json!({ "count": 0, "items": [] }));
                return Ok(v);
            }
            // ---- Pemulihan data (backup) saat mode Cloud aktif ----
            "cloud.restore_begin" => return self.cloud_restore_begin().await,
            "cloud.restore_push" => return self.cloud_restore_push().await,
            "cloud.restore_end" => return self.cloud_restore_end(a).await,
            "cloud.restore_state" => return self.cloud_restore_state().await,
            "cloud.restore_clear" => {
                let _ = self.with_db(|c| {
                    c.execute("DELETE FROM app_settings WHERE key = 'cloud_restore_pending'", [])?;
                    Ok(())
                });
                return Ok(json!({ "cleared": true }));
            }
            "cloud.conflicts_clear" => {
                let n = self.with_db(|c| sync::clear_conflicts(c)).unwrap_or(0);
                self.emit(json!({ "type": "status" }));
                return Ok(json!({ "cleared": n }));
            }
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
            // Client Cloud: tidak punya alamat LAN, jadi membaca dari cermin lokal
            // yang diisi `pull_cloud`, bukan lewat websocket Akun Pusat.
            (Mode::Client, None) if d.cloud => self.run_cloud_client(cmd.into(), a, request_id).await,
            _ => Err(AppError::Unauthorized("Silakan masuk terlebih dahulu".into())),
        }
    }

    /// Perintah dari perangkat Client Cloud.
    ///
    /// Tahap ini **baca-saja**: cermin lokal selalu boleh dibaca (juga saat offline),
    /// sedangkan penulisan ditolak dengan pesan yang menyebut di mana harus menulis.
    /// Penulisan dari Client Cloud butuh penomoran `local_id` per perangkat lebih
    /// dulu supaya data Akun Pusat dan Client tidak saling menimpa saat sinkron.
    async fn run_cloud_client(self: Arc<Self>, cmd: String, a: Value, request_id: Option<String>) -> AppResult<Value> {
        // Membaca tidak butuh sesi Cloud: cermin lokal tetap bisa dibuka offline.
        if !commands::is_read(&cmd) {
            // Saat Akun Pusat memulihkan data, isi Cloud belum final: Client
            // menunggu dulu supaya tidak ada data yang masuk ke tengah proses.
            if lock(&self.restore_state).as_str() == "RUNNING" {
                return biz(
                    "Akun Pusat sedang memulihkan data. Mohon tunggu sampai selesai sebelum menambah data.",
                );
            }
            if !self.cloud.signed_in() {
                return biz("Sesi Cloud berakhir. Sambungkan internet lalu buka ulang aplikasi untuk memuat sesi baru.");
            }
            // Menulis ikut aturan langganan: hanya saat ACTIVE. Antrean tetap
            // disimpan lokal dan dikirim saat jaringan kembali.
            let (state, _) = self.cloud.local_state();
            if state != "ACTIVE" {
                return biz(if state == "GRACE" {
                    "Langganan Cloud dalam masa tenggang: perangkat Client hanya boleh membaca. \
                     Perpanjang lisensi untuk menambah data."
                } else {
                    "Langganan Cloud sudah berakhir: perangkat Client hanya boleh membaca. \
                     Perpanjang lisensi Cloud sekolah."
                });
            }
        }
        self.run_local(cmd, a, request_id, Some("Cloud".into())).await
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
        let antrean = self.with_db(|c| Ok(sync::stats(c))).unwrap_or((0, 0));
        // Sisa pemulihan yang belum diunduh ulang perangkat ini (khusus Client).
        let restore_pending =
            self.with_db(|c| settings::get(c, "cloud_restore_pending")).unwrap_or_default();
        let restore_pending =
            if restore_pending.trim().is_empty() { Value::Null } else { Value::String(restore_pending) };
        json!({
            "cloud_restore_pending": restore_pending,
            "restore_running": lock(&self.restore_state).as_str() == "RUNNING",
            "mode": d.mode,
            "cloud_enabled": d.cloud,
            "cloud_state": cloud_state,
            // `pending_sync` hanya menghitung baris PENDING yang benar-benar menunggu;
            // `sync_failed` memperlihatkan baris yang menyerah (perlu kirim ulang).
            "pending_sync": antrean.0,
            "sync_failed": antrean.1,
            "cloud_days_left": cloud_days,
            "cloud": self.cloud.status(),
            "device_name": d.device_name,
            "terms_ok": d.terms_ok,
            "local_account": account.map(|a| json!({ "school_name": a["school_name"], "username": a["username"] })),
            "server": { "running": port.is_some(), "port": port, "ips": if port.is_some() { local_ips() } else { vec![] } },
            "remote": d.remote.map(|r| json!({ "ip": r.ip, "port": r.port, "username": r.username, "school_name": r.school_name })),
            "connected": self.client.is_connected(),
            // Mode jaringan yang dipilih pengguna (LAN/HOTSPOT/WIFI/CLOUD):
            // dipakai pill status untuk menampilkan nama jaringan lokal.
            "network_mode": self
                .with_db(|c| settings::get(c, "network_mode"))
                .ok()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| "WIFI".into()),
            // Jumlah perangkat LAN yang sesinya masih hidup: dipakai pill status
            // untuk membedakan "Host Tunggal" dan "LAN aktif".
            "lan_clients": self
                .with_db(|c| crate::db::int(c, "SELECT COUNT(*) FROM connected_sessions WHERE is_revoked = 0", []))
                .unwrap_or(0),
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

    fn cloud_logout(&self) -> AppResult<Value> {
        // Client Cloud tidak punya jalur lain: setelah keluar cloud ia harus
        // memindai QR baru, jadi kembalikan ke Onboarding (bukan layar kosong).
        let kembali_onboarding = self.is_cloud_client();
        self.cloud.forget()?;
        self.save_device(|d| {
            d.cloud = false;
            if kembali_onboarding {
                d.mode = Mode::None;
                d.remote = None;
            }
        })?;
        self.with_db(|c| {
            let tx = c.transaction()?;
            tx.execute("DELETE FROM app_settings WHERE key IN ('cloud_subscription','cloud_synced_at')", [])?;
            tx.commit()?;
            Ok(())
        })?;
        self.emit(json!({ "type": "status" }));
        self.emit(json!({ "type": "changed", "table": "app_settings" }));
        Ok(self.status())
    }

    /// **Verifikasi token Cloud** (tombol "Verifikasi" di Setelan). Hanya Host.
    ///
    /// Tidak ada paket/durasi yang dikirim dari aplikasi: masa aktif dan paket
    /// sepenuhnya ditetapkan admin saat menerbitkan token, lalu diperiksa Server
    /// Pusat (nama sekolah + ID lisensi offline + masa berlaku).
    /// "Tes Koneksi": memastikan Server Pusat terjangkau sebelum hal lain dicoba.
    ///
    /// Tidak butuh lisensi aktif maupun akun, karena tujuannya hanya menilai
    /// jaringan. Pesan galatnya berasal dari `cloud::ping` (DNS/TLS/koneksi/waktu).
    async fn cloud_ping(self: Arc<Self>) -> AppResult<Value> {
        self.cloud.ping().await
    }

    async fn cloud_activate(self: Arc<Self>, a: Value) -> AppResult<Value> {
        if lock(&self.device).mode != Mode::Host {
            return biz("Verifikasi Cloud hanya bisa dilakukan di perangkat Akun Pusat (Host)");
        }
        let lic = self.license_status();
        if !lic.active {
            return biz("Aktifkan kode lisensi MedicalPro terlebih dahulu, lalu verifikasi token Cloud");
        }
        let offline_id = a.text("offline_license_id").or(lic.id).unwrap_or_default();
        let acc = self
            .with_db(|c| account::get(c))?
            .ok_or_else(|| AppError::Business("Akun Pusat belum dibuat di perangkat ini".into()))?;
        let username = a.text("username").or_else(|| acc["username"].as_str().map(String::from)).unwrap_or_default();
        let school_name = a.text("school_name").or_else(|| acc["school_name"].as_str().map(String::from)).unwrap_or_default();
        let token = a.need_text("code", "Token Cloud")?;
        let sub = self
            .cloud
            .verify_code(crate::cloud::CloudVerify {
                code: &token,
                offline_license_id: &offline_id,
                username: &username,
                school_name: &school_name,
            })
            .await?;
        let aktif = sub["can_write"].as_bool().unwrap_or(false) || sub["status"].as_str() == Some("GRACE");
        self.cache_cloud(&sub);
        self.save_device(|d| d.cloud = aktif)?;
        // Catch-up: data yang dibuat sebelum Cloud aktif ikut tersinkron sekarang.
        if aktif {
            let _ = self.catch_up_cloud();
            // Profil Host (nama/tingkat/tahun/pembina) ikut dituliskan ke Cloud
            // untuk perangkat Client Cloud milik sekolah yang sama.
            if let Err(e) = self.push_school_profile().await {
                eprintln!("[cloud] push profil sekolah gagal: {e}");
            }
            self.schedule_sync();
        }
        let plan = sub["plan"].as_str().unwrap_or("CLOUD").to_string();
        self.audit_cloud("cloud.verify", &format!("Token Cloud diverifikasi ({plan})"));
        self.emit(json!({ "type": "status" }));
        self.emit(json!({ "type": "changed", "table": "app_settings" }));
        // Balasan = status aplikasi penuh (ada `mode`, `cloud_state`, `cloud`) plus
        // langganan terbaru. UI bisa langsung `setStatus(...)` tanpa memanggil
        // `app.status` lagi, jadi spinner berhenti tepat setelah server menjawab.
        let mut out = self.status();
        out["subscription"] = sub;
        Ok(out)
    }

    async fn cloud_refresh(self: Arc<Self>) -> AppResult<Value> {
        let sub = self.cloud.refresh().await?;
        self.cache_cloud(&sub);
        let aktif = sub["can_write"].as_bool().unwrap_or(false);
        self.save_device(|d| d.cloud = aktif)?;
        self.emit(json!({ "type": "status" }));
        let mut out = self.status();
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
        self.wajib_setuju()?;
        let token = a.need_text("token", "Token QR cloud")?;
        let name = a.text("device_name").unwrap_or_else(|| "Perangkat Client".into());
        let platform = if cfg!(target_os = "android") { "ANDROID" } else { "WINDOWS" };
        // Tidak perlu login email: identitas cloud diturunkan dari token QR.
        let info = self.cloud.claim_with_token(&token, &name, platform).await?;
        // Setelah klaim, perangkat ini benar-benar menjadi **Client Cloud**:
        // tidak ada alamat LAN (`remote` kosong), semua data lewat cermin Cloud.
        // Tanpa langkah ini klaim hanya menampilkan notifikasi lalu aplikasi tetap
        // di Onboarding karena `mode` masih "none".
        self.ensure_db()?;
        self.save_device(|d| {
            d.mode = Mode::Client;
            d.cloud = true;
            d.remote = None;
            d.terms_ok = true;
        })?;
        // Awal masuk Cloud = SAMAKAN dengan Server Pusat: cermin lokal dibersihkan
        // lalu diisi penuh dari Cloud (tarik di bawah). Tidak ada pengiriman data
        // perangkat ke Cloud pada langkah ini — perubahan baru SETELAH masuk yang
        // ikut tersinkronkan.
        let _ = self.with_db(|c| sync::wipe_local(c));
        // Tarik seluruh data sekolah supaya aplikasi langsung berisi. Gagal jaringan
        // tidak membatalkan klaim: data menyusul pada tarikan berkala. Galatnya tetap
        // dilaporkan (`pull_error`) supaya UI bisa memberi tahu, bukan diam saja
        // dengan dashboard kosong yang terlihat seperti aplikasi rusak.
        let (pulled, pull_error) = match self.pull_cloud(true).await {
            Ok(n) => (n, None),
            Err(e) => (0, Some(e.to_string())),
        };
        // Avatar & foto pasien langsung diunduh di latar setelah klaim berhasil.
        self.auto_start_photos();
        self.emit(json!({ "type": "status" }));
        let mut out = self.status();
        out["claimed"] = info;
        out["pulled"] = json!(pulled);
        out["pull_error"] = json!(pull_error);
        Ok(out)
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

    // ---- Cek versi (latest.json) -------------------------------------------

    /// Mengecek versi terbaru ke `latest.json` (GitHub, bukan Supabase).
    /// `force = false` memakai cache 12 jam agar hemat kuota pengguna.
    pub async fn update_check(self: &Arc<Self>, force: bool) -> AppResult<Value> {
        let last = self.with_db(|c| settings::get(c, "update_checked_at")).unwrap_or_default();
        let fresh = !last.trim().is_empty()
            && chrono::DateTime::parse_from_rfc3339(&last)
                .map(|t| chrono::Utc::now().signed_duration_since(t.with_timezone(&chrono::Utc)).num_hours() < 12)
                .unwrap_or(false);
        if !force && fresh {
            return Ok(self.with_db(|c| settings::get(c, "update_available")).ok().filter(|v| v.starts_with('{'))
                .and_then(|v| serde_json::from_str(&v).ok())
                .unwrap_or(Value::Null));
        }
        let client = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(8))
            // Tanpa batas total, permintaan bisa menggantung lama di jaringan buruk
            // dan tombol "Periksa pembaruan" terlihat terus berputar.
            .timeout(Duration::from_secs(12))
            .user_agent(format!("MedicalPro/{}", env!("CARGO_PKG_VERSION")))
            .build()
            .map_err(|e| AppError::Internal(e.to_string()))?;
        let found = updates::check(&client).await;
        self.with_db(|c| settings::put(c, "update_checked_at", &chrono::Utc::now().to_rfc3339()))?;
        match found {
            Ok(Some(v)) => {
                self.with_db(|c| settings::put(c, "update_available", &v.to_string()))?;
                Ok(v)
            }
            Ok(None) => {
                self.with_db(|c| settings::put(c, "update_available", "null"))?;
                Ok(Value::Null)
            }
            // Offline bukan masalah: cukup diamkan, coba lagi nanti.
            Err(e) => Err(e),
        }
    }

    // ---- Sinkronisasi Cloud -------------------------------------------------

    /// Mencatat satu perubahan lokal ke antrean Cloud. Hanya Host dengan lisensi
    /// ACTIVE; Client tidak pernah menulis langsung ke Cloud (ditolak juga oleh RLS).
    fn record_cloud_change(&self, table: &'static str, value: &Value, args: &Value, request_id: Option<String>) {
        let d = lock(&self.device).clone();
        // Host maupun Client Cloud sama-sama menulis ke Cloud; identitas baris
        // memakai UUID (skema v7) sehingga penomoran tiap perangkat tidak bentrok.
        if d.mode == Mode::None || !d.cloud {
            return;
        }
        let (state, _) = self.cloud.local_state();
        if state != "ACTIVE" {
            return;
        }
        let id = value
            .get("id")
            .and_then(Value::as_i64)
            .or_else(|| args.get("id").and_then(Value::as_i64));
        let Some(id) = id else { return };
        let rid = request_id.unwrap_or_else(sync::new_request_id);
        let _ = self.with_db(|c| sync::enqueue(c, table, id, &rid));
    }

    /// Menjadwalkan siklus sinkronisasi di latar setelah ada perubahan data.
    fn schedule_sync(self: &Arc<Self>) {
        let d = lock(&self.device).clone();
        if d.mode == Mode::None || !d.cloud || !self.cloud.signed_in() {
            return;
        }
        let me = self.clone();
        tokio::spawn(async move {
            // Setelah mutasi lokal: cukup kirim antrean (PUSH), tanpa menarik
            // 20 tabel ke Cloud pada setiap perubahan data.
            let _ = me.sync_cycle(false).await;
        });
    }

    /// Catch-up **sekali per perangkat**: mengantrekan SEMUA data lokal ke Cloud.
    ///
    /// Menutup celah lama: `record_cloud_change` melewatkan baris yang dibuat
    /// SEBELUM langganan Cloud aktif, dan satu-satunya pengantar massal dulu hanya
    /// ada di alur pemulihan backup — akibatnya data yang dibuat sebelum verifikasi
    /// kode Cloud tidak pernah terkirim. Ditandai `cloud_catch_up_done` supaya
    /// berjalan sekali (antrean yang sudah PENDING tetap dilewati `enqueue_all`).
    fn catch_up_cloud(&self) -> AppResult<usize> {
        // HANYA Host yang boleh mengunggah seluruh data lokalnya (Host sumber
        // kebenaran sekolah). Client Cloud tidak pernah: saat bergabung ia
        // MENIRU isi Cloud (tarik penuh), bukan mengirim datanya ke atas.
        if lock(&self.device).mode != Mode::Host {
            return Ok(0);
        }
        let (state, _) = self.cloud.local_state();
        if state != "ACTIVE" {
            return Ok(0);
        }
        let sudah = self.with_db(|c| settings::get(c, "cloud_catch_up_done"))?;
        if sudah == "1" {
            return Ok(0);
        }
        let n = self.with_db(|c| sync::enqueue_all(c))?;
        self.with_db(|c| settings::put(c, "cloud_catch_up_done", "1"))?;
        if n > 0 {
            eprintln!("[cloud] catch-up: {n} baris lokal diantrekan ke Cloud");
        }
        Ok(n)
    }

    /// Host menuliskan profil sekolah (nama/tingkat/tahun ajaran/pembina/username)
    /// ke baris `schools` Cloud supaya perangkat Client Cloud menampilkannya juga.
    async fn push_school_profile(self: &Arc<Self>) -> AppResult<()> {
        if lock(&self.device).mode != Mode::Host {
            return Ok(());
        }
        if !self.cloud.signed_in() {
            return Ok(());
        }
        let Some(school) = self.cloud.school_id() else { return Ok(()) };
        let Some(acc) = self.with_db(|c| account::get(c))? else { return Ok(()) };
        let profil = json!({
            "name": acc["school_name"],
            "level": acc["school_level"],
            "academic_year": acc["academic_year"],
            "advisor_name": acc["advisor_name"],
            "username": acc["username"],
        });
        self.cloud.school_profile_save(&school, &profil).await?;
        Ok(())
    }

    /// Kunci `app_settings` yang ikut disinkronkan lewat Cloud (`school_settings`).
    /// Kunci khas perangkat (host_port, network_mode, last_backup_at) sengaja
    /// dikeluarkan karena bisa berbeda antar perangkat.
    const SYNC_SETTING_KEYS: &'static [&'static str] = &[
        "sanction_light_text",
        "sanction_medium_text",
        "sanction_heavy_text",
        "sanction_reset_period",
        "expiry_warning_days",
        "rest_limit_minutes",
        "uks_capacity",
        "late_after_minutes",
        "absent_after_minutes",
        "backup_interval_days",
    ];

    /// Dorong pengaturan operasional sekolah ke tabel `school_settings` Cloud.
    /// Host maupun Client Cloud boleh menulis (upsert per kunci, penulis
    /// terakhir menang); perangkat LAN murni tak punya koneksi Cloud sehingga
    /// otomatis dilewati (signed_in = false).
    async fn push_school_settings(&self, values: &Value) -> AppResult<()> {
        if !self.cloud.signed_in() {
            return Ok(());
        }
        let Some(school) = self.cloud.school_id() else { return Ok(()) };
        let Some(map) = values.as_object() else { return Ok(()) };
        let rows: Vec<Value> = map
            .iter()
            .filter(|(k, _)| Self::SYNC_SETTING_KEYS.contains(&k.as_str()))
            .map(|(k, v)| {
                let text = v.as_str().map(String::from).unwrap_or_else(|| v.to_string());
                json!({ "school_id": school, "key": k, "value": text })
            })
            .collect();
        if rows.is_empty() {
            return Ok(());
        }
        self.cloud.upsert_on("school_settings", "school_id,key", &rows).await
    }

    /// Pulihkan baris induk yang hilang di Cloud untuk batch anak yang gagal FK.
    /// Setiap relasi `RELASI` milik tabel ini dicek: UUID induk pada payload
    /// dicari baris lokalnya (lewat `cloud_id`), lalu baris induk didorong ke
    /// Cloud. Mengembalikan true bila ada induk yang berhasil didorong.
    async fn pulihkan_induk(&self, table: &str, rows: &[Value], school: &str) -> bool {
        let mut berubah = false;
        for &(_anak, kolom, induk) in sync::RELASI.iter().filter(|f| f.0 == table) {
            let mut uuids: Vec<String> = rows
                .iter()
                .filter_map(|r| r[kolom].as_str().map(String::from))
                .collect();
            uuids.sort();
            uuids.dedup();
            let mut dorong: Vec<Value> = Vec::new();
            for uid in uuids {
                // Induk dicari lewat UUID Cloud-nya di kolom cloud_id lokal.
                // Tidak ada di lokal (sudah dihapus / beda perangkat): biarkan —
                // batch tetap ditandai gagal agar terlihat, bukan hilang diam-diam.
                let payload = self
                    .with_db(|c| {
                        let lid: Option<i64> = c
                            .query_row(&format!("SELECT id FROM {induk} WHERE cloud_id = ?1"), [uid.as_str()], |r| r.get(0))
                            .optional()?;
                        match lid {
                            None => Ok(None),
                            Some(l) => {
                                let row = db::row(c, &format!("SELECT * FROM {induk} WHERE id = ?1"), [l])?;
                                Ok(row.and_then(|p| sync::cloud_row(c, induk, &p, school, &uid)))
                            }
                        }
                    })
                    .ok()
                    .flatten();
                if let Some(p) = payload {
                    dorong.push(p);
                }
            }
            if !dorong.is_empty() && self.cloud.upsert(induk, &dorong).await.is_ok() {
                berubah = true;
            }
        }
        berubah
    }

    /// Tarik pengaturan operasional sekolah dari Cloud lalu terapkan ke
    /// `app_settings` lokal. Host di-skip: dialah sumber kebenarannya.
    async fn pull_school_settings(&self) -> AppResult<usize> {
        let Some(school) = self.cloud.school_id() else { return Ok(0) };
        let q = format!("/rest/v1/school_settings?school_id=eq.{school}&select=key,value");
        let v = self.cloud.rest_get(&q).await?;
        let rows = v.as_array().cloned().unwrap_or_default();
        let mut n = 0usize;
        for r in &rows {
            let (Some(k), Some(val)) = (r["key"].as_str(), r["value"].as_str()) else { continue };
            if !Self::SYNC_SETTING_KEYS.contains(&k) {
                continue;
            }
            let k = k.to_string();
            let val = val.to_string();
            self.with_db(|c| settings::put(c, &k, &val))?;
            n += 1;
        }
        if n > 0 {
            // Beri tahu UI bahwa pengaturan berubah (teks sanksi, batas waktu, dst.).
            self.emit(json!({ "type": "changed", "table": "app_settings" }));
        }
        Ok(n)
    }

    /// Client Cloud mengisi `school_account` lokal dari profil `schools` Cloud:
    /// nama sekolah, tingkat, tahun ajaran, dan pembina tampil tanpa onboarding
    /// (Client tidak punya form registrasi). Host di-skip: dialah sumber kebenaran.
    /// Mengembalikan true bila profil benar-benar berubah (untuk emit ke UI).
    fn apply_school_profile(&self, v: &Value) -> AppResult<bool> {
        // Host adalah sumber kebenaran profil: jangan pernah menimpanya dari Cloud.
        if lock(&self.device).mode == Mode::Host {
            return Ok(false);
        }
        let nama = v["name"].as_str().unwrap_or("").trim().to_string();
        let level = v["level"].as_str().unwrap_or("").trim().to_uppercase();
        // Tingkat harus dikenal skema lokal (CHECK school_account.school_level).
        if nama.is_empty() || !["SD", "SMP", "SMA", "SMK", "KULIAH"].contains(&level.as_str()) {
            return Ok(false);
        }
        let tahun = v["academic_year"].as_str().unwrap_or("").trim().to_string();
        let pembina = v["advisor_name"].as_str().unwrap_or("").trim().to_string();
        let user = v["username"].as_str().unwrap_or("admin-uks").trim().to_string();
        let berubah: bool = self.with_db(|c| {
            let lama: Option<(String, String, String, String, Option<String>)> = c
                .query_row(
                    "SELECT school_name, school_level, academic_year, username, advisor_name FROM school_account WHERE id = 1",
                    [],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
                )
                .optional()?;
            let sudah_sama = matches!(&lama, Some((n, l, t, u, p))
                if n == &nama && l == &level && t == &tahun && u == &user
                    && p.as_deref().unwrap_or("").trim() == pembina);
            if sudah_sama {
                return Ok(false);
            }
            c.execute(
                "INSERT INTO school_account(id, school_name, school_level, username, password_hash, academic_year, advisor_name, created_at)
                 VALUES (1, ?1, ?2, ?3, '', ?4, ?5, ?6)
                 ON CONFLICT(id) DO UPDATE SET school_name = excluded.school_name, school_level = excluded.school_level,
                   username = excluded.username, academic_year = excluded.academic_year, advisor_name = excluded.advisor_name",
                params![
                    nama,
                    level,
                    user,
                    tahun,
                    if pembina.is_empty() { None } else { Some(pembina.clone()) },
                    now_str(),
                ],
            )?;
            Ok(true)
        })?;
        Ok(berubah)
    }

    /// Satu siklus: tarik data Cloud dulu, lalu kirim antrean lokal, lalu unggah foto.
    /// Saat GRACE/EXPIRED penulisan tidak dicoba sama sekali (RLS juga menolak),
    /// tetapi pembacaan tetap tersedia lewat `cloud.pull` / Backup Cloud.
    pub(crate) async fn sync_cycle(self: &Arc<Self>, pull: bool) -> AppResult<usize> {
        let d = lock(&self.device).clone();
        if d.mode == Mode::None || !d.cloud || !self.cloud.signed_in() {
            return Ok(0);
        }
        {
            let mut busy = lock(&self.syncing);
            if *busy {
                return Ok(0);
            }
            *busy = true;
        }
        let (state, _) = self.cloud.local_state();
        let result = async {
            if state != "ACTIVE" {
                return Ok(0);
            }
            // Catch-up sekali untuk perangkat yang sudah Cloud-aktif sebelum
            // pembaruan aplikasi: data pra-verifikasi kini ikut diantrekan.
            let _ = self.catch_up_cloud();
            let mut n = 0usize;
            let mut menarik = 0usize;
            let mut gagal: Option<AppError> = None;
            // Tarik hanya bila diminta (tiap 5 menit / tombol Sinkronkan).
            if pull {
                match self.pull_cloud(false).await {
                    Ok(k) => {
                        n += k;
                        menarik += k;
                    }
                    // Jangan sampai kegagalan tarik ikut menahan pengiriman antrean.
                    Err(e) => gagal = Some(e),
                }
                // Baris antrean yang dulu gagal (mis. konflik unik) dibaca ulang
                // dengan payload segar: tarikan tadi mungkin mengadopsi baris lawan,
                // sehingga kirim ulang sekarang bisa berhasil tanpa tombol manual.
                let pulih = self.with_db(|c| sync::requeue_failed(c)).unwrap_or(0);
                if pulih > 0 {
                    menarik += pulih;
                    n += pulih;
                }
            }
            let terkirim = self.flush_sync().await?;
            n += terkirim;
            if terkirim > 0 {
                // Beri tahu perangkat lain lewat tabel denyut (Realtime): data baru saja berubah.
                let me = self.clone();
                tokio::spawn(async move { me.publish_pulse().await; });
            }
            // Foto diunggah saat tarik rutin MAUPUN sesudah ada data terkirim
            // (baris berfoto baru tersinkron → fotonya langsung menyusul, tidak
            // menunggu siklus tarik 5 menit). Gagal unggah tidak menggagalkan
            // siklus: dilewati dan dicoba lagi nanti.
            if pull || terkirim > 0 {
                n += self.sync_photos().await.unwrap_or(0);
            }
            // Baru saja mengirim data? Tarik segera supaya perubahan perangkat lain
            // sampai cepat, bukan menunggu siklus tarik 5 menit berikutnya.
            if !pull && terkirim > 0 {
                if let Ok(k) = self.pull_cloud(false).await {
                    n += k;
                    menarik += k;
                }
            }
            // Ada data baru dari Server Pusat → fotonya ikut diunduh otomatis
            // (hemat kuota: berkas yang sudah ada tidak diminta ulang).
            if menarik > 0 {
                self.auto_start_photos();
            }
            match gagal {
                Some(e) => Err(e),
                None => Ok::<usize, AppError>(n),
            }
        }
        .await;
        *lock(&self.syncing) = false;
        match &result {
            Ok(n) if *n > 0 => {
                *lock(&self.sync_seen) = String::new();
                self.emit(json!({ "type": "status" }));
            }
            Ok(_) => {}
            Err(e) => {
                let msg = e.to_string();
                let mut seen = lock(&self.sync_seen);
                if *seen != msg {
                    *seen = msg.clone();
                    drop(seen);
                    self.emit(json!({ "type": "sync_error", "message": msg }));
                }
            }
        }
        result
    }

    /// Kunci cursor tarik untuk satu tabel (`cloud_last_pull:<tabel>`).
    fn pull_key(table: &str) -> String {
        format!("cloud_last_pull:{table}")
    }

    /// Menarik baris baru dari Cloud lalu menerapkannya ke SQLite (Cloud lebih dulu).
    ///
    /// Cursor disimpan **per tabel**, sehingga bila penarikan tabel ke-19 gagal
    /// (mis. timeout), tabel 1–18 tidak ikut ditarik ulang dari awal pada siklus
    /// berikutnya — masing-masing hanya menarik perubahan sejak waktu terakhirnya
    /// sendiri berhasil.
    ///
    /// `full = true` hanya dipakai **Full Resync** (Backup Cloud ke Lokal): semua
    /// cursor diabaikan dan seluruh isi tabel ditarik ulang.
    async fn pull_cloud(self: &Arc<Self>, full: bool) -> AppResult<usize> {
        let Some(school) = self.cloud.school_id() else { return Ok(0) };
        if !self.cloud.signed_in() {
            return Ok(0);
        }
        let mut total = 0usize;
        let mut gagal: Option<AppError> = None;
        for &table in sync::TABLES {
            let key = Self::pull_key(table);
            let last = self.with_db(|c| settings::get(c, &key)).unwrap_or_default();
            let since = if full || last.trim().is_empty() {
                "1970-01-01T00:00:00Z".to_string()
            } else {
                sync::rfc_from_local(&last)
            };
            // Tarik berhalaman (maks 1000 baris/request): tabel besar tidak
            // lagi melewatkan baris ke-1001 dan seterusnya.
            let mut lewat = 0i64;
            let mut terakhir: Option<String> = None;
            loop {
                let q = sync::pull_query(table, &school, &since, 1000, lewat);
                let v = match self.cloud.rest_get(&q).await {
                    Ok(v) => v,
                    Err(e) => {
                        // Tabel lain tetap dicoba; kegagalan pertama dilaporkan di akhir.
                        if gagal.is_none() {
                            gagal = Some(e);
                        }
                        break;
                    }
                };
                let n = match v {
                    Value::Array(ref rows) => {
                        if !rows.is_empty() {
                            total += self.with_db(|c| sync::apply_rows(c, table, rows))?;
                            // Cursor dari stempel baris TERAKHIR yang diterima
                            // (bukan jam lokal/server): perubahan yang commit pada
                            // detik yang sama tidak lagi terlewat.
                            terakhir = rows.last().and_then(sync::stempel_baris);
                        }
                        rows.len()
                    }
                    _ => 0,
                };
                if n < 1000 {
                    break;
                }
                lewat += 1000;
            }
            // Cursor tabel ini baru maju setelah tabel ini benar-benar sukses.
            // Tanpa baris baru: maju ke jam server hanya pada tarikan penuh;
            // tarikan delta mempertahankan cursor lama agar tidak ada yang terlewat.
            let nilai = terakhir.unwrap_or_else(|| {
                if full { sync::server_now_str() } else { last.clone() }
            });
            let _ = self.with_db(|c| settings::put(c, &key, &nilai));
        }
        // Catatan hapus (tombstone): baris yang dihapus perangkat lain ikut
        // dihapus di sini — tarikan biasa tidak pernah memberi tahu.
        match self.pull_deleted(&school).await {
            Ok(n) => total += n,
            Err(e) => {
                if gagal.is_none() {
                    gagal = Some(e);
                }
            }
        }
        // Profil sekolah: Host menulis baris `schools`, perangkat Client Cloud
        // membacanya supaya nama/tingkat/tahun/pembina terisi tanpa onboarding.
        match self.cloud.school_profile(&school).await {
            Ok(v) => {
                if self.apply_school_profile(&v)? {
                    self.emit(json!({ "type": "changed", "table": "school_account" }));
                }
            }
            Err(e) => {
                if gagal.is_none() {
                    gagal = Some(e);
                }
            }
        }
        // Pengaturan operasional sekolah (school_settings Cloud → app_settings
        // lokal): hanya untuk perangkat Client — Host adalah sumber kebenarannya.
        // Klaim Cloud memanggil pull_cloud(full) sehingga perangkat baru langsung
        // mewarisi aturan sekolah.
        if lock(&self.device).mode != Mode::Host {
            match self.pull_school_settings().await {
                Ok(n) => total += n,
                Err(e) => {
                    if gagal.is_none() {
                        gagal = Some(e);
                    }
                }
            }
        }
        if full {
            // Kunci lama (versi ≤ 1.11.0) ikut dimajukan agar tidak memicu tarik penuh.
            let _ = self.with_db(|c| settings::put(c, "cloud_last_pull", &sync::server_now_str()));
        }
        if total > 0 {
            self.emit(json!({ "type": "changed", "table": "cloud" }));
        }
        match gagal {
            Some(e) => Err(e),
            None => Ok(total),
        }
    }

    /// Menarik catatan hapus (`cloud_deleted`) lalu menghapus cermin lokalnya.
    /// Berhalaman seperti `pull_cloud`; kursor disimpan per server dengan
    /// stempel `deleted_at` baris terakhir yang diterima.
    async fn pull_deleted(self: &Arc<Self>, school: &str) -> AppResult<usize> {
        let key = "cloud_last_pull:cloud_deleted".to_string();
        let last = self.with_db(|c| settings::get(c, &key)).unwrap_or_default();
        let pertama = last.trim().is_empty();
        let since = if pertama { "1970-01-01T00:00:00Z".to_string() } else { sync::rfc_from_local(&last) };
        let mut total = 0usize;
        let mut terakhir: Option<String> = None;
        let mut lewat = 0i64;
        loop {
            let q = format!(
                "cloud_deleted?select=table_name,cloud_id,deleted_at&school_id=eq.{s}&deleted_at=gt.{sejak}&order=deleted_at.asc&limit=1000&offset={o}",
                s = urlencoding::encode(school),
                sejak = urlencoding::encode(&since),
                o = lewat
            );
            let v = match self.cloud.rest_get(&q).await {
                Ok(v) => v,
                Err(e) => {
                    // Sekali saja per siklus: pembersihan lama tetap dijalankan.
                    let _ = self.cloud.rpc_fast("bersihkan_hapus_lama", json!({})).await;
                    return Err(e);
                }
            };
            let n = match v {
                Value::Array(ref rows) => {
                    if !rows.is_empty() {
                        total += self.with_db(|c| sync::terapkan_hapus(c, rows))?;
                        terakhir =
                            rows.last().and_then(|r| r.get("deleted_at").and_then(Value::as_str)).map(str::to_string);
                    }
                    rows.len()
                }
                _ => 0,
            };
            if n < 1000 {
                break;
            }
            lewat += 1000;
        }
        let _ = self.cloud.rpc_fast("bersihkan_hapus_lama", json!({})).await;
        // Perangkat baru tidak perlu catatan hapus lama: mulai dari sekarang.
        let nilai = terakhir.unwrap_or_else(|| if pertama { sync::server_now_str() } else { last.clone() });
        let _ = self.with_db(|c| settings::put(c, &key, &nilai));
        Ok(total)
    }

    /// Mengirim antrean lokal ke Server Pusat.
    ///
    /// Baris dikelompokkan **per tabel**: satu request upsert array untuk semua baris
    /// `UPSERT` pada tabel yang sama, dan satu request hapus massal untuk baris
    /// `DELETE`. Sebelumnya satu baris antrean = satu request HTTP.
    ///
    /// Kegagalan dibedakan: jaringan/5xx → `mark_retry` (backoff, maksimal
    /// `sync::MAX_ATTEMPTS`), ditolak server (4xx/RLS) → `mark_failed` permanen
    /// sehingga tidak pernah diambil ulang oleh `take()`.
    async fn flush_sync(self: &Arc<Self>) -> AppResult<usize> {
        self.flush_sync_batch(usize::MAX).await
    }

    /// `flush_sync` dengan batas jumlah putaran. Dipakai jalur yang ditunggu
    /// pengguna (pemulihan data): satu panggilan tidak boleh berjalan lebih lama
    /// daripada jaring pengaman IPC, jadi sisanya dilanjutkan panggilan berikutnya.
    async fn flush_sync_batch(self: &Arc<Self>, maks_putaran: usize) -> AppResult<usize> {
        let Some(school) = self.cloud.school_id() else { return Ok(0) };
        let mut sent = 0usize;
        let mut putaran = 0usize;
        while putaran < maks_putaran {
            putaran += 1;
            let batch = self.with_db(|c| sync::take(c, 200))?;
            if batch.is_empty() {
                break;
            }
            let mut groups: BTreeMap<(String, String), Vec<sync::Item>> = BTreeMap::new();
            for item in batch {
                groups.entry((item.table.clone(), item.op.clone())).or_default().push(item);
            }
            for ((table, op), items) in groups {
                if op == "DELETE" {
                    // Baris Cloud dihapus lewat UUID-nya. Baris yang tidak pernah
                    // terkirim (tanpa `cloud_id`) tidak perlu apa-apa.
                    let (hapus, tanpa_id): (Vec<sync::Item>, Vec<sync::Item>) =
                        items.into_iter().partition(|i| i.local_id.is_some());
                    for item in tanpa_id {
                        self.with_db(|c| sync::mark_sent(c, item.id))?;
                        sent += 1;
                    }
                    if hapus.is_empty() {
                        continue;
                    }
                    // UUID Cloud diambil dari payload `enqueue_delete` bila ada
                    // (baris lokal sudah dihapus, `cloud_id_of` tidak bisa dipakai);
                    // kalau tidak, dicari dari baris lokal yang masih ada.
                    let ids: Vec<String> = hapus
                        .iter()
                        .filter_map(|i| {
                            if let Some(cid) = i.payload.as_ref().and_then(|p| p["cloud_id"].as_str()) {
                                return Some(cid.to_string());
                            }
                            i.local_id
                                .and_then(|lid| self.with_db(|c| Ok(sync::cloud_id_of(c, &table, lid))).ok().flatten())
                        })
                        .collect();
                    if ids.is_empty() {
                        for item in &hapus {
                            self.with_db(|c| sync::mark_sent(c, item.id))?;
                            sent += 1;
                        }
                        continue;
                    }
                    match self.cloud.delete_rows(&table, &school, &ids).await {
                        Ok(()) => {
                            for item in &hapus {
                                self.with_db(|c| sync::mark_sent(c, item.id))?;
                                sent += 1;
                            }
                        }
                        Err(e) if galat_sementara(&e) => {
                            for item in &hapus {
                                self.with_db(|c| sync::mark_retry(c, item.id, &e.to_string()))?;
                            }
                            return Ok(sent);
                        }
                        Err(e) => {
                            for item in &hapus {
                                self.with_db(|c| sync::mark_failed(c, item.id, &e.to_string()))?;
                            }
                        }
                    }
                    continue;
                }
                // UPSERT: kumpulkan payload tabel ini menjadi satu array.
                let mut siap: Vec<(i64, Value)> = Vec::new();
                for item in items {
                    let Some(payload) = item.payload.clone() else {
                        // Baris lokal sudah hilang / bukan tabel cermin.
                        self.with_db(|c| sync::mark_sent(c, item.id))?;
                        sent += 1;
                        continue;
                    };
                    // Baris baru mendapat UUID Cloud di sini (sekali, lalu dipakai ulang).
                    let cid = item
                        .local_id
                        .map(|lid| self.with_db(|c| sync::ensure_cloud_id(c, &table, lid, &school)).ok().flatten());
                    let cid = match cid {
                        Some(Some(id)) => id,
                        _ => {
                            self.with_db(|c| sync::mark_sent(c, item.id))?;
                            sent += 1;
                            continue;
                        }
                    };
                    match self.with_db(|c| Ok(sync::cloud_row(c, &table, &payload, &school, &cid))).ok().flatten() {
                        Some(row) => siap.push((item.id, row)),
                        // Induk relasinya belum punya UUID Cloud: tunda, jangan buang.
                        None => {
                            self.with_db(|c| sync::mark_retry(c, item.id, "menunggu data induk terkirim"))?;
                        }
                    }
                }
                if siap.is_empty() {
                    continue;
                }
                let rows: Vec<Value> = siap.iter().map(|(_, r)| r.clone()).collect();
                match self.cloud.upsert(&table, &rows).await {
                    Ok(()) => {
                        for (id, _) in &siap {
                            self.with_db(|c| sync::mark_sent(c, *id))?;
                            sent += 1;
                        }
                    }
                    Err(e) if galat_sementara(&e) => {
                        for (id, _) in &siap {
                            self.with_db(|c| sync::mark_retry(c, *id, &e.to_string()))?;
                        }
                        return Ok(sent);
                    }
                    Err(e) => {
                        // FK 23503 (mis. "violates foreign key constraint
                        // patients_class_id_fkey"): baris induk (kelas pasien)
                        // belum ada di Cloud walau UUID-nya sudah dirujuk —
                        // biasanya karena baris induk dulu gagal terkirim atau
                        // dibuat sebelum Cloud aktif. Pulihkan otomatis: dorong
                        // baris induk dari lokal, lalu coba sekali lagi sebelum
                        // menyerah. Tanpa ini suntingan pasien gagal permanen
                        // dan tombol Coba Lagi tak pernah berhasil.
                        let teks = e.to_string();
                        let pulih = if !galat_sementara(&e)
                            && (teks.contains("foreign key") || teks.contains("23503"))
                        {
                            self.pulihkan_induk(&table, &rows, &school).await
                        } else {
                            false
                        };
                        if pulih {
                            match self.cloud.upsert(&table, &rows).await {
                                Ok(()) => {
                                    for (id, _) in &siap {
                                        self.with_db(|c| sync::mark_sent(c, *id))?;
                                        sent += 1;
                                    }
                                }
                                Err(e2) => {
                                    for (id, _) in &siap {
                                        self.with_db(|c| sync::mark_failed(c, *id, &e2.to_string()))?;
                                    }
                                }
                            }
                        } else {
                            for (id, _) in &siap {
                                self.with_db(|c| sync::mark_failed(c, *id, &e.to_string()))?;
                            }
                        }
                    }
                }
            }
        }
        if sent > 0 {
            self.with_db(|c| sync::prune(c))?;
        }
        Ok(sent)
    }

    /// Mengunggah foto lokal yang belum ada di Storage (`<school_id>/...`).
    ///
    /// File sudah dikompres ≤1 MB saat disimpan; cache lokal tetap dipakai untuk tampilan.
    /// Satu foto yang gagal **tidak** menghentikan sisa batch: foto bermasalah
    /// dilewati dan dicoba lagi pada siklus berikutnya. Pengiriman hanya dihentikan
    /// bila beberapa foto berturut-turut gagal, tanda jaringannya yang bermasalah.
    async fn sync_photos(self: &Arc<Self>) -> AppResult<usize> {
        let Some(school) = self.cloud.school_id() else { return Ok(0) };
        let dir = self.photos();
        let mut names: Vec<String> = fs::read_dir(&dir)?
            .flatten()
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .filter(|n| utils::image::is_safe_name(n) && !n.ends_with(".tmp") && !n.ends_with(".part"))
            .collect();
        names.sort();
        let mut n = 0usize;
        let mut gagal = 0u32;
        for name in names {
            if self.with_db(|c| Ok(sync::photo_uploaded(c, &name)))? {
                continue;
            }
            let Ok(bytes) = fs::read(dir.join(&name)) else { continue };
            if bytes.len() > 1_000_000 {
                // Lewati & catat: foto lama di atas 1 MB tidak boleh menggagalkan antrean.
                continue;
            }
            let len = bytes.len() as i64;
            match self.cloud.storage_put(&format!("{school}/{name}"), bytes).await {
                Ok(()) => {
                    self.with_db(|c| sync::mark_photo(c, &name, len))?;
                    n += 1;
                }
                // Satu foto bermasalah (rusak/ditolak/jaringan): lewati saja.
                Err(_) => {
                    gagal += 1;
                    if gagal >= 3 {
                        break;
                    }
                }
            }
            if n >= 20 {
                break;
            }
        }
        Ok(n)
    }

    // ---- Unduhan foto dari Server Pusat ------------------------------------

    /// Daftar foto di Server Pusat (nama + ukuran). Hasilnya di-cache 2 menit
    /// supaya kartu Setelan tidak memanggil server berulang kali saat dipantau.
    async fn foto_cloud(self: &Arc<Self>, paksa: bool) -> AppResult<Vec<(String, i64)>> {
        let Some(school) = self.cloud.school_id() else { return Ok(Vec::new()) };
        if !paksa {
            if let Some((files, at)) = lock(&self.photo_cloud).clone() {
                if epoch_ms() - at < 120_000 {
                    return Ok(files);
                }
            }
        }
        let files = self.cloud.storage_list_files(&school).await?;
        *lock(&self.photo_cloud) = Some((files.clone(), epoch_ms()));
        Ok(files)
    }

    /// Jumlah foto yang sudah ada di perangkat ini (berkas nyata, bukan `.part`).
    fn foto_lokal(&self) -> (usize, i64) {
        let mut n = 0usize;
        let mut bytes = 0i64;
        if let Ok(rd) = fs::read_dir(self.photos()) {
            for e in rd.flatten() {
                let name = e.file_name().to_string_lossy().into_owned();
                if !utils::image::is_safe_name(&name) || name.ends_with(".part") {
                    continue;
                }
                n += 1;
                bytes += e.metadata().map(|m| m.len() as i64).unwrap_or(0);
            }
        }
        (n, bytes)
    }

    /// Ringkasan unduhan foto untuk halaman Setelan.
    ///
    /// `total`/`total_bytes` berasal dari Server Pusat, `have`/`have_bytes` dari
    /// berkas yang benar-benar sudah ada di perangkat (jadi hemat kuota: yang
    /// sudah ada tidak diunduh lagi).
    async fn cloud_photos_info(self: &Arc<Self>, paksa: bool) -> AppResult<Value> {
        let dir = self.photos();
        let (lokal_n, lokal_bytes) = self.foto_lokal();
        let job = lock(&self.photo_job).clone();
        // Dijeda dibaca lebih dulu: saat unduhan sedang berjalan lalu pengguna
        // menekan Jeda, tombol Lanjutkan harus langsung aktif.
        let state = if job.paused {
            "paused"
        } else if job.running {
            "running"
        } else {
            "idle"
        };
        let dasar = json!({
            "done": job.done,
            "failed": job.failed,
            "bytes": job.bytes,
            "state": state,
            "have_local": lokal_n,
            "have_local_bytes": lokal_bytes,
            "signed_in": self.cloud.signed_in(),
        });
        let mut out = match self.foto_cloud(paksa).await {
            Ok(files) => {
                let total = files.len();
                let total_bytes: i64 = files.iter().map(|(_, b)| *b).sum();
                let mut ada = 0usize;
                let mut ada_bytes = 0i64;
                for (name, ukuran) in &files {
                    let path = dir.join(name);
                    if let Ok(m) = fs::metadata(&path) {
                        ada += 1;
                        ada_bytes += if *ukuran > 0 { *ukuran } else { m.len() as i64 };
                    }
                }
                json!({
                    "total": total,
                    "total_bytes": total_bytes,
                    "have": ada,
                    "have_bytes": ada_bytes,
                    "pending": total.saturating_sub(ada),
                })
            }
            // Offline / server tidak menjawab: tampilkan angka lokal saja, jangan
            // gagalkan seluruh kartu. Pesannya dipakai UI sebagai keterangan.
            Err(e) => json!({
                "total": lokal_n,
                "total_bytes": lokal_bytes,
                "have": lokal_n,
                "have_bytes": lokal_bytes,
                "pending": 0,
                "offline": true,
                "message": e.to_string(),
            }),
        };
        if let (Some(a), Some(b)) = (out.as_object_mut(), dasar.as_object()) {
            for (k, v) in b {
                a.insert(k.clone(), v.clone());
            }
        }
        Ok(out)
    }

    /// Memulai (atau melanjutkan) unduhan foto. Aman dipanggil berkali-kali.
    fn start_photo_job(self: &Arc<Self>) -> AppResult<Value> {
        if !self.cloud.signed_in() {
            return biz("Sambungkan perangkat ke internet lalu masuk ke akun Cloud terlebih dahulu");
        }
        let (perlu_spawn, sudah) = {
            let mut job = lock(&self.photo_job);
            let sudah = job.running;
            job.paused = false;
            if sudah {
                (false, true)
            } else {
                job.running = true;
                job.done = 0;
                job.failed = 0;
                job.bytes = 0;
                job.downloaded.clear();
                job.last_auto_ms = epoch_ms();
                (true, false)
            }
        };
        if perlu_spawn {
            let me = self.clone();
            tokio::spawn(async move { me.run_photo_job().await });
        }
        self.emit(json!({ "type": "photos" }));
        Ok(json!({ "state": "running", "resumed": sudah }))
    }

    /// Menjeda unduhan. Berkas yang sudah selesai tetap disimpan.
    fn pause_photo_job(self: &Arc<Self>) -> Value {
        let mut job = lock(&self.photo_job);
        job.paused = true;
        drop(job);
        self.emit(json!({ "type": "photos" }));
        json!({ "state": "paused" })
    }

    /// Membatalkan unduhan dan menghapus hasil yang belum selesai (termasuk berkas
    /// setengah jadi `.part`), supaya sisa kuota tidak terpakai untuk data yang
    /// tidak diinginkan. Foto yang sudah selesai sebelumnya **tidak** dihapus.
    fn delete_photo_job(self: &Arc<Self>) -> Value {
        let downloaded = {
            let mut job = lock(&self.photo_job);
            job.running = false;
            job.paused = false;
            job.done = 0;
            job.failed = 0;
            job.bytes = 0;
            job.last_auto_ms = epoch_ms();
            std::mem::take(&mut job.downloaded)
        };
        let dir = self.photos();
        let mut hapus = 0usize;
        for name in downloaded {
            if fs::remove_file(dir.join(&name)).is_ok() {
                hapus += 1;
            }
        }
        if let Ok(rd) = fs::read_dir(&dir) {
            for e in rd.flatten() {
                let name = e.file_name().to_string_lossy().into_owned();
                if name.ends_with(".part") && fs::remove_file(e.path()).is_ok() {
                    hapus += 1;
                }
            }
        }
        self.emit(json!({ "type": "photos" }));
        json!({ "deleted": hapus })
    }

    /// Memulai unduhan otomatis setelah ada data baru dari Server Pusat.
    ///
    /// Dijaga agar tidak spam: satu unduhan sekaligus, unduhan yang dijeda pengguna
    /// tidak dibuka paksa, dan minimal 5 menit sejak percobaan otomatis terakhir.
    /// Unduhan yang macet (mis. sinyal hilang) juga tidak memicu loop karena
    /// `finish` selalu mengisi `last_auto_ms`.
    fn auto_start_photos(self: &Arc<Self>) {
        if !self.cloud.signed_in() || self.cloud.school_id().is_none() {
            return;
        }
        {
            let job = lock(&self.photo_job);
            if job.running || job.paused || epoch_ms() - job.last_auto_ms < 300_000 {
                return;
            }
        }
        let _ = self.start_photo_job();
    }

    /// Satu putaran unduh: lewati berkas yang sudah ada, jangan hentikan antrean
    /// karena satu foto gagal, dan berhenti bila dijeda atau dibatalkan.
    async fn run_photo_job(self: Arc<Self>) {
        let dir = self.photos();
        let files = match self.foto_cloud(true).await {
            Ok(f) => f,
            Err(_) => {
                self.finish_photo_job();
                return;
            }
        };
        let Some(school) = self.cloud.school_id() else {
            self.finish_photo_job();
            return;
        };
        let mut gagal_beruntun = 0u32;
        for (name, ukuran) in files {
            if !utils::image::is_safe_name(&name) {
                continue;
            }
            // Tunggu selama dijeda; berhenti bila pengguna menekan Hapus.
            loop {
                let (jalan, jeda) = {
                    let j = lock(&self.photo_job);
                    (j.running, j.paused)
                };
                if !jalan {
                    return;
                }
                if !jeda {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(600)).await;
            }
            if dir.join(&name).is_file() {
                let mut j = lock(&self.photo_job);
                j.done += 1;
                continue;
            }
            let sukses = match self.cloud.storage_get(&format!("{school}/{name}")).await {
                Ok(bytes) if !bytes.is_empty() && bytes.len() <= 1_000_000 => {
                    // Selama menunggu jawaban server pengguna bisa menekan Hapus:
                    // jangan menulis apa pun kalau unduhan sudah dibatalkan.
                    if !lock(&self.photo_job).running {
                        return;
                    }
                    // Ditulis ke `.part` lalu diganti nama: unduhan yang terputus
                    // tidak meninggalkan foto rusak yang tampil di aplikasi.
                    let sementara = dir.join(format!("{name}.part"));
                    let ok = fs::write(&sementara, &bytes).is_ok() && fs::rename(&sementara, dir.join(&name)).is_ok();
                    if ok {
                        let mut j = lock(&self.photo_job);
                        j.done += 1;
                        j.bytes += if ukuran > 0 { ukuran } else { bytes.len() as i64 };
                        j.downloaded.push(name.clone());
                        drop(j);
                        // Berkas ini sudah ada di Server Pusat, jadi catat supaya
                        // tidak diunggah balik pada siklus berikutnya (hemat kuota).
                        let _ = self.with_db(|c| sync::mark_photo(c, &name, bytes.len() as i64));
                    } else {
                        let _ = fs::remove_file(&sementara);
                        let mut j = lock(&self.photo_job);
                        j.failed += 1;
                    }
                    ok
                }
                // Satu foto bermasalah (rusak/ditolak/jaringan) dilewati saja.
                _ => {
                    let mut j = lock(&self.photo_job);
                    j.failed += 1;
                    false
                }
            };
            if sukses {
                gagal_beruntun = 0;
            } else {
                gagal_beruntun += 1;
            }
            self.emit(json!({ "type": "photos" }));
            // Berhenti hanya bila jaringan tampak bermasalah (beberapa gagal
            // berturut-turut), bukan karena satu berkas.
            if gagal_beruntun >= 5 {
                break;
            }
            tokio::time::sleep(Duration::from_millis(80)).await;
        }
        self.finish_photo_job();
    }

    fn finish_photo_job(self: &Arc<Self>) {
        {
            let mut job = lock(&self.photo_job);
            job.running = false;
            job.last_auto_ms = epoch_ms();
        }
        self.emit(json!({ "type": "photos" }));
        self.emit(json!({ "type": "changed", "table": "cloud" }));
    }

    /// Tombol "Sinkronkan Sekarang" / setelah re-otorisasi: tarik lalu kirim.
    async fn cloud_sync_now(self: &Arc<Self>) -> AppResult<Value> {
        if !self.cloud.signed_in() {
            return biz("Masuk ke akun cloud terlebih dahulu");
        }
        let (state, _) = self.cloud.local_state();
        if state != "ACTIVE" {
            return biz(if state == "GRACE" {
                "Langganan Cloud dalam masa tenggang: hanya baca & backup. Perpanjang lisensi untuk mengirim data."
            } else {
                "Langganan Cloud sudah berakhir: sinkronisasi dikunci. Perpanjang lisensi cloud."
            });
        }
        // Re-otorisasi: token diperbarui dulu, lalu tarik **secara inkremental**
        // (hanya perubahan sejak cursor per tabel), baru kirim antrean.
        self.cloud.refresh().await.ok();
        let pulled = self.pull_cloud(false).await?;
        let sent = self.flush_sync().await?;
        let photos = self.sync_photos().await?;
        // Data baru berarti foto baru: unduhan jalan sendiri, tanpa tombol.
        if pulled > 0 || sent > 0 {
            self.auto_start_photos();
        }
        self.emit(json!({ "type": "status" }));
        let (pending, failed) = self.with_db(|c| Ok(sync::stats(c)))?;
        Ok(json!({
            "pulled": pulled, "sent": sent, "photos": photos,
            "pending": pending, "failed": failed,
        }))
    }

    /// **Full Resync**: menarik seluruh data Cloud tanpa mengirim apa pun.
    ///
    /// Hanya dipakai jalur pemulihan (Backup Cloud ke Lokal) yang memang butuh
    /// salinan utuh; tombol "Sinkronkan Sekarang" memakai cursor inkremental.
    /// Tetap boleh saat GRACE selama masa tenggang 7 hari.
    async fn cloud_pull_now(self: &Arc<Self>) -> AppResult<Value> {
        if !self.cloud.signed_in() {
            return biz("Masuk ke akun cloud terlebih dahulu");
        }
        let (state, _) = self.cloud.local_state();
        if state == "EXPIRED" {
            return biz("Langganan Cloud berakhir: data Cloud terkunci. Hubungi penerbit lisensi.");
        }
        let pulled = self.pull_cloud(true).await?;
        self.emit(json!({ "type": "changed", "table": "cloud" }));
        Ok(json!({ "pulled": pulled }))
    }

    // ---- Pemulihan data (restore) saat mode Cloud aktif -------------------

    /// Menandai di Server Pusat bahwa Akun Pusat **sedang** memulihkan data.
    ///
    /// Dipanggil sebelum berkas backup dipulihkan supaya perangkat Client tahu
    /// harus menunggu, bukan menarik data setengah jadi.
    async fn cloud_restore_begin(self: &Arc<Self>) -> AppResult<Value> {
        if lock(&self.device).mode != Mode::Host {
            return biz("Pemulihan data ke Server Pusat hanya dilakukan dari perangkat Akun Pusat");
        }
        if !self.cloud.signed_in() {
            return biz("Sambungkan perangkat ke akun Cloud terlebih dahulu");
        }
        let device = lock(&self.device).device_name.clone();
        let v = self.cloud.rpc("cloud_restore_mulai", json!({ "p_device": device })).await?;
        *lock(&self.restore_state) = "RUNNING".into();
        self.emit(json!({ "type": "status" }));
        Ok(v)
    }

    /// Mengirim seluruh isi database hasil pemulihan ke Server Pusat.
    ///
    /// Semua baris tabel cermin dimasukkan ke antrean sekali, lalu dikirim per
    /// batch oleh `flush_sync`. Bila jaringan terputus di tengah jalan, sisanya
    /// tetap di antrean dan dilanjutkan otomatis pada siklus berikutnya.
    async fn cloud_restore_push(self: &Arc<Self>) -> AppResult<Value> {
        if lock(&self.device).mode != Mode::Host {
            return biz("Pemulihan data ke Server Pusat hanya dilakukan dari perangkat Akun Pusat");
        }
        if !self.cloud.signed_in() {
            return biz("Sambungkan perangkat ke akun Cloud terlebih dahulu");
        }
        // Saat masa tenggang/berakhir, Server Pusat menolak tulisan. Mengirim
        // sekarang hanya akan membuat antrean berstatus gagal permanen, jadi
        // pemulihan ditutup tanpa unggah dan pengguna diminta memperpanjang.
        let (state, _) = self.cloud.local_state();
        if state != "ACTIVE" {
            return biz(if state == "GRACE" {
                "Langganan Cloud dalam masa tenggang: data hasil pemulihan belum bisa diunggah. Perpanjang lisensi lalu jalankan Sinkronkan Sekarang."
            } else {
                "Langganan Cloud sudah berakhir: data hasil pemulihan belum bisa diunggah. Perpanjang lisensi cloud terlebih dahulu."
            });
        }
        let queued = self.with_db(|c| sync::enqueue_all(c))?;
        // Maksimal 15 batch (200 baris per batch) per panggilan; pemanggil
        // mengulang selama masih ada sisa, jadi layar kunci tetap bisa
        // menampilkan kemajuan tanpa memutus koneksi IPC.
        let sent = self.flush_sync_batch(15).await?;
        let (pending, failed) = self.with_db(|c| Ok(sync::stats(c)))?;
        self.emit(json!({ "type": "status" }));
        Ok(json!({ "queued": queued, "sent": sent, "pending": pending, "failed": failed }))
    }

    /// Menutup status pemulihan di Server Pusat (`DONE` atau `CANCELLED`).
    async fn cloud_restore_end(self: &Arc<Self>, a: Value) -> AppResult<Value> {
        if lock(&self.device).mode != Mode::Host {
            return biz("Hanya Akun Pusat yang boleh menutup status pemulihan");
        }
        let status = a.text("status").unwrap_or_else(|| "DONE".into()).to_uppercase();
        let kirim = if status == "CANCELLED" { "CANCELLED" } else { "DONE" };
        let v = self.cloud.rpc("cloud_restore_selesai", json!({ "p_status": kirim })).await?;
        *lock(&self.restore_state) = kirim.into();
        self.emit(json!({ "type": "status" }));
        Ok(v)
    }

    /// Status pemulihan terbaru dari Server Pusat (dipakai perangkat Client).
    ///
    /// Bila pemulihan sudah selesai dan perangkat ini belum menindaklanjutinya,
    /// `restart` bernilai true: aplikasi perlu dibuka ulang lalu menawarkan
    /// unduhan ulang data. Saat offline, status terakhir yang diketahui dipakai
    /// supaya layar tidak berubah-ubah tanpa alasan.
    async fn cloud_restore_state(self: &Arc<Self>) -> AppResult<Value> {
        if !self.cloud.signed_in() {
            return Ok(json!({ "status": "NONE", "restart": false }));
        }
        let v = match self.cloud.rpc("cloud_restore_status", json!({})).await {
            Ok(v) => v,
            Err(AppError::Network(_)) => {
                json!({ "status": lock(&self.restore_state).clone() })
            }
            Err(e) => return Err(e),
        };
        let status = v["status"].as_str().unwrap_or("NONE").to_string();
        let selesai = v["finished_at"].as_str().filter(|s| !s.trim().is_empty()).map(str::to_string);
        *lock(&self.restore_state) = status.clone();
        let mut mulai_ulang = false;
        if status == "DONE" {
            if let Some(waktu) = selesai.as_deref() {
                let dilihat = self.with_db(|c| settings::get(c, "cloud_restore_seen")).unwrap_or_default();
                if dilihat != waktu {
                    let _ = self.with_db(|c| settings::put(c, "cloud_restore_seen", waktu));
                    let _ = self.with_db(|c| settings::put(c, "cloud_restore_pending", waktu));
                    mulai_ulang = true;
                }
            }
        }
        Ok(json!({ "status": status, "finished_at": selesai, "restart": mulai_ulang }))
    }

    /// Backup Cloud ke Lokal: tarik semua data sekolah dari Supabase, terapkan ke
    /// SQLite lokal, lalu buat berkas `.medpro-backup` memakai jalur backup biasa.
    pub async fn cloud_backup_bytes(self: &Arc<Self>) -> AppResult<(String, Vec<u8>)> {
        if lock(&self.device).mode != Mode::Host {
            return biz("Backup Cloud dibuat dari perangkat Akun Pusat");
        }
        let pulled = self.cloud_pull_now().await?;
        let (name, bytes) = self.backup_bytes()?;
        self.emit(json!({ "type": "status" }));
        let _ = pulled;
        Ok((name.replace(".zip", "-cloud.medpro-backup.zip"), bytes))
    }

    // ---- Lisensi, akun & sesi ----

    /// Gerbang legal: Ketentuan Layanan & Kebijakan Privasi wajib disetujui
    /// sekali per instalasi sebelum perangkat masuk ke sebuah mode.
    fn wajib_setuju(&self) -> AppResult<()> {
        if !lock(&self.device).terms_ok {
            return biz(
                "Baca lalu centang persetujuan Ketentuan Layanan & Kebijakan Privasi di layar masuk (tautan dokumennya tersedia di sana).",
            );
        }
        Ok(())
    }

    async fn activate_license(self: Arc<Self>, a: Value) -> AppResult<Value> {
        self.wajib_setuju()?;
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
            let Some(c) = g.as_mut() else { return biz("Data sekolah di perangkat ini tidak bisa dibuka") };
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
        self.save_device(|d| d.terms_ok = true)?;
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
            let Some(c) = g.as_mut() else { return biz("Data sekolah di perangkat ini tidak bisa dibuka") };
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
        let st = self.enter_host()?;
        // Relog: samakan data lokal dengan Cloud bila ada yang berbeda
        // (cooldown 10 menit — lihat `reconcile_relog`). Berjalan di latar
        // supaya layar utama langsung terbuka tanpa menunggu internet.
        let me = self.clone();
        tokio::spawn(async move { me.reconcile_relog().await });
        Ok(st)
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
        self.wajib_setuju()?;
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
            d.terms_ok = true;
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

    // ==================== Realtime Cloud (Supabase) ====================

    fn spawn_realtime(self: &Arc<Self>) {
        // Hindari tugas ganda: statis modul realtime menandai mulai sekali.
        if realtime::mulai_sekali() {
            let me = self.clone();
            tokio::spawn(async move { realtime_loop(me).await; });
        }
    }

    /// Denyut kehadiran + penanda "data berubah" untuk Realtime (tabel
    /// `sync_pulse`, satu baris per perangkat). Diam bila tidak signed-in.
    async fn publish_pulse(&self) {
        if !self.cloud.signed_in() {
            return;
        }
        let Some(school) = self.cloud.school_id() else { return };
        let device_id = match self.with_db(|c| settings::get(c, "pulse_device_id")) {
            Ok(v) if !v.trim().is_empty() => v,
            _ => {
                let baru = sync::new_cloud_id();
                let _ = self.with_db(|c| settings::put(c, "pulse_device_id", &baru));
                baru
            }
        };
        let row = json!({
            "school_id": school,
            "device_id": device_id,
            "device_name": lock(&self.device).device_name.clone(),
            "updated_at": sync::server_now_str(),
        });
        let _ = self.cloud.upsert_on("sync_pulse", "school_id,device_id", &[row]).await;
    }

    /// Diagnostik sinkron satu payload (audit ketiga #12): status realtime,
    /// tarik terakhir, antrean menunggu/gagal + sampel penyebab, konflik
    /// belum ditinjau, dan daftar perangkat lain sesuai denyut terakhir.
    async fn diagnostik(self: &Arc<Self>) -> AppResult<Value> {
        let rt = json!({
            "state": realtime::state_str(),
            "last_event_secs_ago": realtime::event_terakhir_dtk(),
        });
        let last_pull = self.with_db(|c| settings::get(c, "cloud_last_pull")).unwrap_or_default();
        let (menunggu, gagal, sampel) = match self.with_db(|c| -> AppResult<(i64, i64, Vec<Value>)> {
            let p: i64 = c.query_row("SELECT COUNT(*) FROM sync_queue WHERE status='PENDING'", [], |r| r.get(0))?;
            let f: i64 = c.query_row("SELECT COUNT(*) FROM sync_queue WHERE status='FAILED'", [], |r| r.get(0))?;
            let s = db::rows(c, "SELECT table_name, op, error FROM sync_queue WHERE status='FAILED' ORDER BY id DESC LIMIT 3", [])?;
            Ok((p, f, s))
        }) {
            Ok(v) => v,
            Err(_) => (0, 0, Vec::new()),
        };
        let konflik = self.with_db(|c| Ok(sync::conflict_count(c))).unwrap_or(0);
        let mut perangkat: Vec<Value> = Vec::new();
        if let Some(school) = self.cloud.school_id() {
            let q = format!("/rest/v1/sync_pulse?school_id=eq.{school}&select=device_name,device_id,updated_at&order=updated_at.desc&limit=20");
            if let Ok(v) = self.cloud.rest_get(&q).await {
                if let Some(rows) = v.as_array() {
                    perangkat = rows.clone();
                }
            }
        }
        Ok(json!({
            "realtime": rt,
            "last_pull": last_pull,
            "queue": { "pending": menunggu, "failed": gagal, "failed_sample": sampel },
            "conflicts": konflik,
            "devices": perangkat,
        }))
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
        // Cek awal: hanya Akun Pusat (atau perangkat yang belum punya akun) yang boleh memulihkan.
        self.can_restore()?;
        // Kunci lisensi perangkat TIDAK boleh tertimpa isi backup, jadi kunci diambil
        // dari perangkat ini lebih dulu dan dipasang kembali setelah penukaran data.
        // Dibaca dengan `lock(&self.db)` langsung: perangkat baru (belum punya akun)
        // tidak punya database terbuka, dan itu bukan kesalahan.
        let license_key = lock(&self.db).as_ref().and_then(|c| {
            let key = settings::get(c, license::LICENSE_SETTING_KEY).unwrap_or_default();
            Some(key).filter(|k| !k.trim().is_empty())
        });
        let (me, archive) = (self.clone(), archive.to_path_buf());
        tokio::task::spawn_blocking(move || {
            let stage = me.temp_path("restore-stage");
            if let Err(e) = backup::unpack(&archive, &stage) {
                let _ = fs::remove_dir_all(&stage);
                return Err(e);
            }
            // Baca nama sekolah di dalam backup SEBELUM data aktif disentuh.
            let backup_school = match backup::read_school_name(&stage.join(backup::DB_NAME)) {
                Ok(v) => v,
                Err(e) => {
                    let _ = fs::remove_dir_all(&stage);
                    return Err(e);
                }
            };
            // Cek ulang TEPAT sebelum data aktif disentuh: selama ekstraksi berjalan
            // mode perangkat atau lisensi bisa berubah (mis. pengguna keluar atau
            // lisensi dinonaktifkan), jadi keputusan akhir diambil dari kondisi
            // sekarang, bukan dari kondisi saat tombol ditekan.
            if let Err(e) = me.can_restore() {
                let _ = fs::remove_dir_all(&stage);
                return Err(e);
            }
            let school_now = match lock(&me.db).as_ref() {
                Some(c) => {
                    let lic = license::current_with_key(c, &me.verifying_key);
                    lic.active.then_some(lic.school).flatten()
                }
                // Belum ada database = perangkat baru tanpa lisensi.
                None => None,
            };
            if let Err(e) = backup::ensure_same_school(school_now.as_deref(), &backup_school) {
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
                // Kembalikan lisensi perangkat ini (atau bersihkan bila memang belum ada).
                match license_key.as_deref() {
                    Some(key) => settings::put(c, license::LICENSE_SETTING_KEY, key)?,
                    None => {
                        c.execute("DELETE FROM app_settings WHERE key = ?1", [license::LICENSE_SETTING_KEY])?;
                    }
                }
                c.execute(
                    "INSERT INTO audit_logs(device_name, action, target_table, summary, created_at) VALUES (?1,'backup.restore','*',?2,?3)",
                    params![
                        lock(&me.device).device_name,
                        format!("Memulihkan data dari backup sekolah {backup_school}"),
                        now_str()
                    ],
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


/// Tugas Realtime Cloud: WS phoenix ke Supabase Realtime, berlangganan
/// `postgres_changes` tabel `sync_pulse` (filter sekolah; RLS menjamin
/// perangkat hanya menerima event sekolahnya). Event = tanda "ada perubahan"
/// → tarik inkremental segera (debounce 5 dtk, event sendiri diabaikan).
/// Konek ulang dengan backoff; setelah pulih, sinkron-ulang penuh dijalankan;
/// polling periodik tetap berjalan sebagai jaring pengaman.
async fn realtime_loop(core: Arc<Core>) {
    let mut backoff: u64 = 3;
    loop {
        tokio::time::sleep(Duration::from_secs(backoff)).await;
        if !core.cloud.signed_in() {
            realtime::set_state(realtime::OFF);
            backoff = 5;
            continue;
        }
        let Some(school) = core.cloud.school_id() else { continue };
        realtime::set_state(realtime::CONNECTING);
        let token = match core.cloud.token().await {
            Ok(t) => t,
            Err(_) => {
                realtime::set_state(realtime::OFF);
                backoff = (backoff * 2).min(60);
                continue;
            }
        };
        let device_saya = core
            .with_db(|c| settings::get(c, "pulse_device_id"))
            .unwrap_or_default();
        let request = match realtime::ws_url().as_str().into_client_request() {
            Ok(r) => r,
            Err(_) => {
                realtime::set_state(realtime::OFF);
                return; // URL salah → jangan buang CPU, polling tetap jalan.
            }
        };
        match tokio_tungstenite::connect_async(request).await {
            Ok((mut ws, _resp)) => {
                realtime::set_state(realtime::CONNECTED);
                backoff = 3;
                // Sinkron-ulang setelah koneksi pulih (audit ketiga #4).
                if realtime::boleh_picu() {
                    let c = core.clone();
                    tokio::spawn(async move { let _ = c.sync_cycle(true).await; });
                }
                let _ = ws.send(Message::Text(realtime::join_msg(&school, &token).into())).await;
                let _ = ws.send(Message::Text(realtime::token_msg(&token).into())).await;
                let mut detak = tokio::time::interval(Duration::from_secs(25));
                loop {
                    tokio::select! {
                        _ = detak.tick() => {
                            let _ = ws.send(Message::Text(realtime::heartbeat_msg().into())).await;
                        }
                        masuk = ws.next() => {
                            match masuk {
                                Some(Ok(Message::Text(t))) => {
                                    if let Some((sekolah_ev, perangkat_ev)) = realtime::parse_pulse_event(&t) {
                                        realtime::catat_event();
                                        if sekolah_ev == school
                                            && perangkat_ev != device_saya
                                            && realtime::boleh_picu()
                                        {
                                            let c = core.clone();
                                            tokio::spawn(async move { let _ = c.sync_cycle(true).await; });
                                        }
                                    }
                                }
                                Some(Ok(Message::Ping(p))) => {
                                    let _ = ws.send(Message::Pong(p)).await;
                                }
                                Some(Ok(Message::Close(_))) | Some(Err(_)) | None => break,
                                _ => {}
                            }
                        }
                    }
                }
                realtime::set_state(realtime::CONNECTING);
                backoff = (backoff * 2).min(60);
            }
            Err(_) => {
                realtime::set_state(realtime::OFF);
                backoff = (backoff * 2).min(60);
            }
        }
    }
}

#[cfg(test)]
mod uji {
    use super::*;
    use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
    use ed25519_dalek::{Signer, SigningKey};

    const SEKOLAH: &str = "SMK Uji Core";
    const PW: &str = "rahasia-8";

    fn dir_uji(nama: &str) -> std::path::PathBuf {
        let d = std::env::temp_dir().join(format!("medpro-core-{nama}-{}", crate::utils::random_token()));
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    fn kode_lisensi(sk: &SigningKey, school: &str) -> String {
        let payload = crate::license::LicensePayload {
            school: school.into(),
            tier: "SCHOOL".into(),
            issued_at: "2026-12-30".into(),
            id: "medpro-uji-core".into(),
        };
        let bytes = serde_json::to_vec(&payload).unwrap();
        let sig = sk.sign(&bytes);
        format!("MEDPRO.{}.{}", URL_SAFE_NO_PAD.encode(&bytes), URL_SAFE_NO_PAD.encode(sig.to_bytes()))
    }

    #[test]
    fn status_sebelum_onboarding_mode_none_dan_network_mode_wifi() {
        let core = Core::new(&dir_uji("none")).unwrap();
        let st = core.status();
        assert_eq!(st["mode"], json!("none"));
        assert_eq!(st["network_mode"], json!("WIFI"), "bawaan mode jaringan");
        assert_eq!(st["server"]["running"], json!(false));
        assert_eq!(st["lan_clients"], json!(0));
        assert!(!core.is_cloud_client());
    }

    #[tokio::test]
    async fn tulis_ditolak_tanpa_lisensi_dan_dibuka_setelah_aktif() {
        let sk = SigningKey::from_bytes(&[11u8; 32]);
        let core = Core::new_with_verifying_key(&dir_uji("guard"), sk.verifying_key().to_bytes()).unwrap();
        // Guard lisensi: penulisan ditolak (bahkan sebelum akun ada).
        let e = core
            .run_local("class.import".into(), json!({ "names": ["X IPA 1"] }), None, None)
            .await
            .unwrap_err();
        assert!(e.to_string().to_lowercase().contains("lisensi"), "{e}");

        // Alur produksi: setuju legal → aktivasi → register → tulis dibuka + audit.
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
                "classes": [],
            }),
            None,
        )
        .await
        .unwrap();
        core.run_local("class.import".into(), json!({ "names": ["X IPA 1"] }), None, None).await.unwrap();
        let kelas = core.with_db(|c| crate::db::rows(c, "SELECT name FROM classes", [])).unwrap();
        assert_eq!(kelas[0]["name"], "X IPA 1");
        let audit = core
            .with_db(|c| crate::db::rows(c, "SELECT action, device_name FROM audit_logs ORDER BY id DESC LIMIT 1", []))
            .unwrap();
        assert_eq!(audit[0]["action"], "class.import", "mutasi dicatat audit");
        let acc = core.with_db(|c| crate::db::account::get(c)).unwrap().unwrap();
        assert_eq!(acc["school_name"], SEKOLAH);
        let baca = core.run_local("class.list".into(), json!({}), None, None).await.unwrap();
        assert!(baca.as_array().unwrap().len() == 1);
    }

    #[tokio::test]
    async fn lisensi_dari_kunci_lain_ditolak() {
        let core = Core::new(&dir_uji("kunci")).unwrap();
        core.save_device(|d| d.terms_ok = true).unwrap();
        // Kode ditandatangani kunci ASING → verifikasi terhadap kunci yang
        // disuntikkan ke core menolaknya.
        let asing = SigningKey::from_bytes(&[42u8; 32]);
        let e = core
            .invoke("license.activate", json!({ "key": kode_lisensi(&asing, SEKOLAH) }), None)
            .await
            .unwrap_err();
        assert!(e.to_string().to_lowercase().contains("tanda tangan") || e.to_string().to_lowercase().contains("tidak valid"), "{e}");
    }

    #[tokio::test]
    async fn backup_ditolak_di_luar_mode_host() {
        let core = Core::new(&dir_uji("backup")).unwrap();
        let e = core.backup_bytes().err().map(|x| x.to_string()).unwrap();
        assert!(e.contains("Akun Pusat"), "{e}");
    }

    #[test]
    fn client_cloud_mengisi_profil_sekolah_dari_cloud() {
        let sk = SigningKey::from_bytes(&[7u8; 32]);
        let core = Core::new_with_verifying_key(&dir_uji("profil"), sk.verifying_key().to_bytes()).unwrap();
        core.ensure_db().unwrap();
        core.save_device(|d| d.mode = Mode::Client).unwrap();

        let profil = json!({
            "name": "SMK Al-Marwah Pamengpeuk",
            "level": "SMK",
            "academic_year": "2026/2027",
            "advisor_name": "Bu Rina",
            "username": "admin-uks",
        });
        assert!(core.apply_school_profile(&profil).unwrap(), "profil pertama diterapkan");
        let acc = core.with_db(|c| account::get(c)).unwrap().unwrap();
        assert_eq!(acc["school_name"], "SMK Al-Marwah Pamengpeuk");
        assert_eq!(acc["school_level"], "SMK");
        assert_eq!(acc["academic_year"], "2026/2027");
        assert_eq!(acc["advisor_name"], "Bu Rina");
        assert_eq!(acc["username"], "admin-uks");

        // Sama persis → tidak ada perubahan (tidak spam emit ke UI).
        assert!(!core.apply_school_profile(&profil).unwrap());

        // Perubahan pembina diterapkan.
        let mut baru = profil.clone();
        baru["advisor_name"] = json!("Bu Sari");
        assert!(core.apply_school_profile(&baru).unwrap());
        let acc = core.with_db(|c| account::get(c)).unwrap().unwrap();
        assert_eq!(acc["advisor_name"], "Bu Sari");

        // Tingkat tak dikenal (melanggar CHECK skema) ditolak apa adanya.
        assert!(!core.apply_school_profile(&json!({ "name": "X", "level": "TK" })).unwrap());
        // Nama kosong ditolak.
        assert!(!core.apply_school_profile(&json!({ "name": "", "level": "SMK" })).unwrap());

        // Host adalah sumber kebenaran: apply di-skip apa pun isinya.
        core.save_device(|d| d.mode = Mode::Host).unwrap();
        assert!(!core.apply_school_profile(&json!({ "name": "Lain Sekali", "level": "SMA" })).unwrap());
        let acc = core.with_db(|c| account::get(c)).unwrap().unwrap();
        assert_eq!(acc["school_name"], "SMK Al-Marwah Pamengpeuk", "Host tidak tertimpa");
    }
}
