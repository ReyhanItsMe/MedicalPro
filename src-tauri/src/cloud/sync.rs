//! Antrean sinkronisasi Cloud.
//!
//! Alur (semua di dalam Rust, UI hanya memanggil `core_invoke`):
//!
//! 1. Setiap mutasi Host yang berhasil dicatat ke `sync_queue` dengan `request_id`
//!    unik → aman dikirim ulang berkali-kali (idempoten, tidak pernah dobel).
//! 2. Saat perangkat online (lisensi ACTIVE) antrean dikirim ke Supabase dengan
//!    upsert `(school_id, local_id)`, foto diunggah ke Storage `<school_id>/...`.
//! 3. Sebelum mengirim, data Cloud ditarik lebih dulu lalu diterapkan ke SQLite
//!    (LWW: baris Cloud yang lebih baru menimpa lokal) agar dua perangkat tidak
//!    saling menimpa.
//!
//! Pemetaan kolom: identitas baris di Cloud adalah `id` (UUID) dan kolom relasinya
//! juga UUID (`patients.class_id`). SQLite menyimpan UUID itu di kolom `cloud_id`
//! (skema v7), sedangkan kolom relasi lokal tetap `class_id` berisi rowid lokal.
//! Semua konversi terjadi di satu tempat ini.

use std::sync::atomic::{AtomicI64, Ordering};

use rusqlite::{params, Connection};
use serde_json::{Map, Value};

use crate::{
    db,
    error::{biz, AppError, AppResult},
    utils::{fmt, now, now_str, random_token},
};

/// Batas percobaan sebelum satu baris antrean dinyatakan gagal permanen.
pub const MAX_ATTEMPTS: i64 = 5;
/// Jeda dasar backoff (detik): 15s, 30s, 60s, 120s, lalu menyerah.
const RETRY_BASE_SECS: i64 = 15;
/// Batas atas jeda backoff agar antrean tidak "tertidur" terlalu lama (15 menit).
const RETRY_MAX_SECS: i64 = 900;

/// Kolom relasi lokal yang nilainya rowid lokal, beserta tabel induknya.
///
/// Di Cloud kolom yang sama menyimpan **UUID** induk, jadi saat push nilainya
/// diubah dari rowid menjadi `cloud_id` induk, dan saat pull dikembalikan lagi
/// menjadi rowid lokal di perangkat ini. `stock_mutations.ref_id` dan
/// `audit_logs.target_id` sengaja tidak ada di sini: keduanya rujukan bebas,
/// bukan kunci asing.
pub const RELASI: &[(&str, &str, &str)] = &[
    ("patients", "class_id", "classes"),
    ("volunteers", "patient_id", "patients"),
    ("patient_flags", "patient_id", "patients"),
    ("inventory_batches", "item_id", "inventory_items"),
    ("stock_mutations", "item_id", "inventory_items"),
    ("stock_mutations", "batch_id", "inventory_batches"),
    ("treatments", "patient_id", "patients"),
    ("treatment_items", "treatment_id", "treatments"),
    ("treatment_items", "item_id", "inventory_items"),
    ("duty_schedules", "volunteer_id", "volunteers"),
    ("duty_attendances", "volunteer_id", "volunteers"),
    // `swap_with_id` adalah UUID **relawan pengganti** (FK Cloud & skema lokal
    // sama-sama menunjuk `volunteers`), bukan baris kehadiran lain. Salah target
    // membuat push presensi tukar-shift tertunda selamanya atau gagal FK di Cloud.
    ("duty_attendances", "swap_with_id", "volunteers"),
    ("sanction_logs", "volunteer_id", "volunteers"),
    ("cash_transactions", "ref_rab_id", "rab_plans"),
    ("rab_items", "rab_id", "rab_plans"),
    ("rab_items", "item_id", "inventory_items"),
    ("letters", "treatment_id", "treatments"),
    ("shopping_items", "inventory_item_id", "inventory_items"),
    ("treatment_handlers", "treatment_id", "treatments"),
    ("treatment_handlers", "volunteer_id", "volunteers"),
];

/// Tabel induk untuk satu kolom relasi lokal (mis. ("patients","class_id") -> "classes").
fn induk(table: &str, kolom: &str) -> Option<&'static str> {
    RELASI.iter().find(|(t, k, _)| *t == table && *k == kolom).map(|(_, _, induk)| *induk)
}

/// UUID baru untuk identitas baris Cloud (v4 via crate `uuid`; penyusunan manual
/// dari token acak tidak lagi dipakai karena bergantung pada asumsi format token).
pub fn new_cloud_id() -> String {
    uuid::Uuid::new_v4().to_string()
}

/// UUID v4-format **deterministik** dari sebuah seed (mis. `school_id|tabel|tanggal`).
///
/// Dipakai tabel berkunci alami (`duty_holidays`, `duty_active_days`) supaya dua
/// perangkat menyimpulkan UUID yang **sama** untuk baris logis yang sama — upsert
/// Cloud (unik per `(school_id, date)`) tidak pernah menduplikasi baris.
fn deterministic_cloud_id(seed: &str) -> String {
    use sha2::{Digest, Sha256};
    let d = Sha256::digest(seed.as_bytes());
    let mut v = [0u8; 16];
    v.copy_from_slice(&d[..16]);
    // Patuhkan UUID v4: nibble versi pada grup ke-3, varian RFC 4122 pada grup ke-4.
    v[6] = (v[6] & 0x0f) | 0x40;
    v[8] = (v[8] & 0x3f) | 0x80;
    format!(
        "{:02x}{:02x}{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}{:02x}{:02x}{:02x}{:02x}",
        v[0], v[1], v[2], v[3], v[4], v[5], v[6], v[7], v[8], v[9], v[10], v[11], v[12], v[13], v[14], v[15]
    )
}

/// `cloud_id` milik satu baris lokal.
pub fn cloud_id_of(c: &Connection, table: &str, local_id: i64) -> Option<String> {
    if !mirrored(table) {
        return None;
    }
    db::row(c, &format!("SELECT cloud_id FROM {table} WHERE id = ?1"), [local_id])
        .ok()
        .flatten()
        .and_then(|v| v["cloud_id"].as_str().map(str::to_string))
        .filter(|s| !s.is_empty())
}

/// Menyimpan UUID Cloud pada baris lokal (idempoten).
pub fn bind_cloud_id(c: &Connection, table: &str, local_id: i64, cloud_id: &str) -> AppResult<()> {
    if !mirrored(table) {
        return Ok(());
    }
    c.execute(
        &format!("UPDATE {table} SET cloud_id = ?1 WHERE id = ?2"),
        params![cloud_id, local_id],
    )?;
    Ok(())
}

/// Mengambil UUID Cloud untuk sebuah baris lokal; dibuat dan disimpan bila belum ada.
///
/// Dibuat di sisi perangkat supaya push bisa idempoten: percobaan ulang memakai UUID
/// yang sama, sehingga tidak pernah membuat baris ganda di Cloud. Untuk tabel
/// berkunci alami (`duty_holidays`, `duty_active_days`) UUID **disimpulkan
/// deterministik** dari `(school_id, tabel, tanggal)` agar dua perangkat menghasilkan
/// UUID yang sama dan unik Cloud per tanggal tidak pernah ditabrakkan.
pub fn ensure_cloud_id(c: &Connection, table: &str, local_id: i64, school_id: &str) -> AppResult<Option<String>> {
    if !mirrored(table) {
        return Ok(None);
    }
    if let Some(id) = cloud_id_of(c, table, local_id) {
        return Ok(Some(id));
    }
    let id = if table == "duty_holidays" || table == "duty_active_days" || table == "daily_checklists" {
        let tanggal: Option<String> = db::row(c, &format!("SELECT date FROM {table} WHERE id = ?1"), [local_id])
            .ok()
            .flatten()
            .and_then(|v| v["date"].as_str().map(str::to_string))
            .filter(|s| !s.is_empty());
        match tanggal {
            Some(t) => deterministic_cloud_id(&format!("{school_id}|{table}|{t}")),
            // Tanggal tidak terbaca (kondisi tak wajar): fallback acak tetap aman.
            None => new_cloud_id(),
        }
    } else {
        new_cloud_id()
    };
    bind_cloud_id(c, table, local_id, &id)?;
    Ok(Some(id))
}

/// Rowid lokal yang memiliki UUID Cloud tertentu.
pub fn local_id_for_cloud(c: &Connection, table: &str, cloud_id: &str) -> Option<i64> {
    if !mirrored(table) {
        return None;
    }
    db::row(c, &format!("SELECT id FROM {table} WHERE cloud_id = ?1 LIMIT 1"), [cloud_id])
        .ok()
        .flatten()
        .and_then(|v| v["id"].as_i64())
}

/// Tabel cermin yang ikut disinkronkan (semua punya kunci `(school_id, local_id)`).
pub const TABLES: &[&str] = &[
    "classes",
    "patients",
    "volunteers",
    "patient_flags",
    "emergency_contacts",
    "inventory_items",
    "inventory_batches",
    "stock_mutations",
    "treatments",
    "treatment_items",
    "duty_schedules",
    "duty_attendances",
    "sanction_logs",
    "cash_transactions",
    "rab_plans",
    "rab_items",
    "medical_assets",
    "calendar_events",
    "notifications",
    "audit_logs",
    // Tabel status berkunci tanggal (UUID Cloud deterministik, lihat
    // `ensure_cloud_id`); keduanya punya kolom `cloud_id` sejak migrasi v9.
    "duty_holidays",
    "duty_active_days",
    // Fitur v12: surat, ceklis harian, draf belanja.
    "letters",
    "daily_checklists",
    "shopping_items",
    // Audit kedua #4: penangan kunjungan ikut tersinkron (butuh kolom cloud_id
    // lokal via schema_v13 + kolom cloud di Server Pusat).
    "treatment_handlers",
];

pub fn mirrored(table: &str) -> bool {
    TABLES.contains(&table)
}

/// Kolom penanda waktu untuk menarik perubahan (sebagian tabel hanya punya created_at).
fn stamp_column(table: &str) -> &'static str {
    if table == "audit_logs" {
        "created_at"
    } else {
        "updated_at"
    }
}

/// Satu baris antrean.
pub struct Item {
    pub id: i64,
    pub table: String,
    pub local_id: Option<i64>,
    pub op: String,
    pub payload: Option<Value>,
}

/// Mencatat perubahan lokal untuk dikirim ke Cloud. `ON CONFLICT DO NOTHING`
/// menjaga agar pengiriman ulang dengan `request_id` sama tidak menambah baris.
pub fn enqueue(c: &Connection, table: &str, local_id: i64, request_id: &str) -> AppResult<()> {
    if !mirrored(table) {
        return Ok(());
    }
    // Baris masih ada → upsert (termasuk hapus lunak lewat `deleted_at`);
    // baris sudah hilang dari SQLite → hapus di Cloud.
    let payload = row_payload(c, table, local_id);
    let op = if payload.is_some() { "UPSERT" } else { "DELETE" };
    c.execute(
        "INSERT INTO sync_queue(request_id, table_name, local_id, op, payload, created_at)
         VALUES (?1,?2,?3,?4,?5,?6) ON CONFLICT(request_id) DO NOTHING",
        params![request_id, table, local_id, op, payload.map(|p| p.to_string()), now_str()],
    )?;
    Ok(())
}

/// `request_id` baru bila pemanggil tidak mengirimkannya.
pub fn new_request_id() -> String {
    random_token()
}

/// Terapkan catatan hapus dari Cloud (tombstone `cloud_deleted`).
///
/// Tarikan delta hanya mengirim baris yang MASIH ada; baris yang dihapus
/// perangkat lain tidak pernah muncul lagi. Tanpa tombstone, salinan lokal di
/// perangkat lain jadi hantu yang tak pernah hilang. Baris yang sedang menunggu
/// dikirim ikut dibuang dari antrean supaya tidak gagal mendorong baris mati.
pub fn terapkan_hapus(c: &Connection, rows: &[Value]) -> AppResult<usize> {
    let mut n = 0usize;
    for r in rows {
        let Some(table) = r.get("table_name").and_then(Value::as_str) else { continue };
        if !mirrored(table) {
            continue;
        }
        let Some(cloud_id) = r.get("cloud_id").and_then(Value::as_str) else { continue };
        let Some(local_id) = local_id_for_cloud(c, table, cloud_id) else { continue };
        let _ = c.execute(
            "DELETE FROM sync_queue WHERE table_name = ?1 AND local_id = ?2",
            params![table, local_id],
        );
        c.execute(&format!("DELETE FROM {table} WHERE id = ?1"), params![local_id])?;
        n += 1;
    }
    Ok(n)
}

/// Bersihkan seluruh cermin lokal + antrean kirim + kursor tarik.
/// Dipakai saat perangkat bergabung ke Cloud: isinya akan diisi PENUH dari
/// Server Pusat (Cloud sumber kebenaran), bukan dikirim dari perangkat.
pub fn wipe_local(c: &Connection) -> AppResult<()> {
    for t in TABLES {
        c.execute(&format!("DELETE FROM {t}"), [])?;
    }
    c.execute("DELETE FROM sync_queue", [])?;
    c.execute("DELETE FROM cloud_conflicts", [])?;
    c.execute("DELETE FROM app_settings WHERE key LIKE 'cloud_last_pull%'", [])?;
    c.execute("DELETE FROM app_settings WHERE key = 'cloud_catch_up_done'", [])?;
    Ok(())
}

/// Membaca satu baris lokal sebagai JSON (hanya untuk tabel pada daftar putih).
pub fn row_payload(c: &Connection, table: &str, id: i64) -> Option<Value> {
    if !mirrored(table) {
        return None;
    }
    db::row(c, &format!("SELECT * FROM {table} WHERE id = ?1"), [id]).ok().flatten()
}

/// Memasukkan **semua** baris tabel cermin ke antrean kirim sekali jalan.
///
/// Dipakai setelah pemulihan backup: isi database lokal berubah total, jadi Server
/// Pusat harus menerima salinan barunya. Baris yang sudah punya antrean `PENDING`
/// dilewati supaya tidak menumpuk saat tombol dipakai berulang.
pub fn enqueue_all(c: &Connection) -> AppResult<usize> {
    let mut n = 0usize;
    for &table in TABLES {
        if !mirrored(table) {
            continue;
        }
        let ids = db::rows(c, &format!("SELECT id FROM {table}"), [])?;
        for row in ids {
            let Some(id) = row["id"].as_i64() else { continue };
            let sudah = db::int(
                c,
                "SELECT COUNT(*) FROM sync_queue WHERE table_name = ?1 AND local_id = ?2 AND status = 'PENDING'",
                params![table, id],
            )
            .unwrap_or(0)
                > 0;
            if sudah {
                continue;
            }
            enqueue(c, table, id, &new_request_id())?;
            n += 1;
        }
    }
    Ok(n)
}

/// Jumlah baris yang benar-benar menunggu dikirim (dipakai header
/// "menunggu sinkronisasi"). Baris `FAILED` **tidak** dihitung: baris itu tidak
/// akan dicoba lagi sampai pengguna memintanya, jadi bukan antrean aktif.
pub fn pending(c: &Connection) -> i64 {
    db::int(c, "SELECT COUNT(*) FROM sync_queue WHERE status = 'PENDING'", []).unwrap_or(0)
}

/// Jumlah baris yang gagal permanen (butuh perhatian/ kirim ulang manual).
pub fn failed(c: &Connection) -> i64 {
    db::int(c, "SELECT COUNT(*) FROM sync_queue WHERE status = 'FAILED'", []).unwrap_or(0)
}

/// Ringkasan antrean untuk status aplikasi.
pub fn stats(c: &Connection) -> (i64, i64) {
    (pending(c), failed(c))
}

/// Mengembalikan baris `FAILED` ke antrean (tombol "Kirim ulang data gagal").
pub fn retry_failed(c: &Connection) -> AppResult<usize> {
    let n = c.execute(
        "UPDATE sync_queue SET status='PENDING', attempts=0, next_retry_at=NULL, error=NULL WHERE status='FAILED'",
        [],
    )?;
    Ok(n)
}

/// Mengambil baris antrean yang **siap dikirim sekarang**:
/// * hanya `status = 'PENDING'` — `SENT` dan `FAILED` tidak pernah ikut, sehingga
///   `loop {}` di `flush_sync` tidak bisa berputar tanpa akhir pada baris gagal;
/// * `next_retry_at` kosong atau sudah lewat — inilah backoff-nya.
pub fn take(c: &Connection, limit: i64) -> AppResult<Vec<Item>> {
    let rows = db::rows(
        c,
        "SELECT id, table_name, local_id, op, payload FROM sync_queue
          WHERE status = 'PENDING'
            AND (next_retry_at IS NULL OR next_retry_at <= ?2)
          ORDER BY id LIMIT ?1",
        params![limit.max(1), now_str()],
    )?;
    Ok(rows
        .into_iter()
        .map(|r| Item {
            id: r["id"].as_i64().unwrap_or(0),
            table: r["table_name"].as_str().unwrap_or("").to_string(),
            local_id: r["local_id"].as_i64(),
            op: r["op"].as_str().unwrap_or("UPSERT").to_string(),
            payload: r["payload"].as_str().and_then(|s| serde_json::from_str(s).ok()),
        })
        .collect())
}

pub fn mark_sent(c: &Connection, id: i64) -> AppResult<()> {
    c.execute("UPDATE sync_queue SET status='SENT', sent_at=?2, error=NULL WHERE id=?1", params![id, now_str()])?;
    Ok(())
}

/// Jeda berikutnya untuk sebuah baris (detik), tumbuh 2× tiap percobaan.
pub fn backoff_secs(attempts_after: i64) -> i64 {
    let n = attempts_after.clamp(1, 16);
    let secs = RETRY_BASE_SECS.saturating_mul(1i64 << (n - 1).min(10));
    secs.min(RETRY_MAX_SECS)
}

/// Galat sementara (jaringan/5xx) → tetap PENDING, tetapi diberi jeda
/// (15s → 30s → 60s → 120s). Setelah `MAX_ATTEMPTS` percobaan baris dinyatakan
/// `FAILED` supaya tidak ada percobaan tanpa akhir.
pub fn mark_retry(c: &Connection, id: i64, err: &str) -> AppResult<()> {
    let attempts = db::int(c, "SELECT attempts FROM sync_queue WHERE id = ?1", [id]).unwrap_or(0) + 1;
    if attempts >= MAX_ATTEMPTS {
        return mark_failed(c, id, err);
    }
    let next = fmt(now() + chrono::Duration::seconds(backoff_secs(attempts)));
    c.execute(
        "UPDATE sync_queue SET attempts = ?2, error = ?3, next_retry_at = ?4 WHERE id = ?1",
        params![id, attempts, err, next],
    )?;
    Ok(())
}

/// Galat permanen (ditolak server: RLS/validasi/4xx) → FAILED, tetap terlihat di UI.
/// Baris begini tidak pernah diambil ulang otomatis oleh `take()`.
/// Kelompokkan penyebab kegagalan supaya UI tidak hanya menampilkan
/// "Coba lagi" — kategori dicantumkan sebagai awalan teks galat, pesan asli
/// tetap utuh di belakangnya.
pub fn klasifikasi_galat(err: &str) -> &'static str {
    let e = err.to_lowercase();
    if e.contains("foreign key") || e.contains("23503") {
        "Ketergantungan data"
    } else if e.contains("401") || e.contains("jwt") || e.contains("unauthorized") || e.contains("token") || e.contains("sesi") {
        "Autentikasi"
    } else if e.contains("42501") || e.contains("row-level security") || e.contains("policy") || e.contains("permission") {
        "Izin (RLS)"
    } else if e.contains("23505") || e.contains("duplicate key") || e.contains("unique constraint") {
        "Konflik unik"
    } else if e.contains("timeout") || e.contains("timed out") || e.contains("koneksi") || e.contains("jaringan") || e.contains("dns") || e.contains("gagal tersambung") {
        "Jaringan"
    } else if e.contains("23514") || e.contains("check constraint") || e.contains("null value") || e.contains("not-null") {
        "Validasi"
    } else {
        "Database"
    }
}

pub fn mark_failed(c: &Connection, id: i64, err: &str) -> AppResult<()> {
    // Awalan kategori hanya sekali: bila penelepon sudah mengirim teks
    // berkategori, simpan apa adanya.
    let berlabel = if err.starts_with('[') { err.to_string() } else { format!("[{}] {err}", klasifikasi_galat(err)) };
    c.execute(
        "UPDATE sync_queue SET status='FAILED', attempts = attempts + 1, error = ?2, next_retry_at = NULL WHERE id = ?1",
        params![id, berlabel],
    )?;
    Ok(())
}

/// Membuang antrean yang sudah terkirim agar database tidak menggelembung.
pub fn prune(c: &Connection) -> AppResult<()> {
    c.execute("DELETE FROM sync_queue WHERE status='SENT'", [])?;
    Ok(())
}

/// Menjadikan ulang baris `FAILED` yang datanya masih ada di SQLite.
///
/// Payload **dibaca ulang** dari baris lokal (termasuk `cloud_id` hasil adopsi
/// tarikan terakhir), sehingga konflik unik lintas perangkat (kelas/QR sama,
/// presensi ganda) bisa pulih sendiri setelah baris lawan ditarik dari Cloud —
/// tanpa tombol "kirim ulang" manual. Maks 200 baris per panggilan; baris yang
/// lokalnya sudah hilang dibiarkan `FAILED` (memang tidak bisa direkonstruksi).
pub fn requeue_failed(c: &Connection) -> AppResult<usize> {
    let gagal = db::rows(
        c,
        "SELECT id, table_name, local_id FROM sync_queue WHERE status='FAILED' AND op='UPSERT' ORDER BY id LIMIT 200",
        [],
    )?;
    let mut n = 0usize;
    for r in gagal {
        let (qid, table, lid) = (
            r["id"].as_i64().unwrap_or(0),
            r["table_name"].as_str().unwrap_or(""),
            r["local_id"].as_i64(),
        );
        let Some(lid) = lid else { continue };
        if !mirrored(table) || row_payload(c, table, lid).is_none() {
            continue;
        }
        mark_sent(c, qid)?;
        enqueue(c, table, lid, &new_request_id())?;
        n += 1;
    }
    Ok(n)
}

// ---- Tabel Antrean Cloud di UI (rincian per baris + retry + buang) ------

/// Nama tabel dalam bahasa Indonesia untuk ditampilkan ke pengguna.
pub fn table_label(table: &str) -> &'static str {
    match table {
        "classes" => "Kelas",
        "patients" => "Pasien",
        "volunteers" => "Relawan",
        "patient_flags" => "Riwayat Penyakit",
        "emergency_contacts" => "Kontak Darurat",
        "inventory_items" => "Obat / Alat",
        "inventory_batches" => "Batch Stok",
        "stock_mutations" => "Mutasi Stok",
        "treatments" => "Kunjungan",
        "treatment_items" => "Obat Dipakai",
        "duty_schedules" => "Jadwal Jaga",
        "duty_attendances" => "Presensi Jaga",
        "sanction_logs" => "Sanksi Jaga",
        "cash_transactions" => "Kas",
        "rab_plans" => "RAB",
        "rab_items" => "Item RAB",
        "medical_assets" => "Aset UKS",
        "calendar_events" => "Agenda",
        "notifications" => "Notifikasi",
        "audit_logs" => "Log Aktivitas",
        "duty_holidays" => "Libur Jaga",
        "duty_active_days" => "Hari Aktif Jaga",
        "letters" => "Surat",
        "daily_checklists" => "Ceklis Harian",
        "shopping_items" => "Draf Belanja",
        _ => "Data",
    }
}

/// Potongan identitas baris dari payload (bidang "nama" yang paling wajar).
fn label_payload(payload: Option<&Value>) -> String {
    let Some(Value::Object(m)) = payload else { return String::new() };
    for k in ["full_name", "name", "title", "item_name", "action", "summary", "complaint", "category", "kind", "note"] {
        if let Some(v) = m.get(k).and_then(Value::as_str) {
            if !v.trim().is_empty() {
                return v.chars().take(60).collect();
            }
        }
    }
    String::new()
}

/// Isi antrean sinkron untuk tabel "Antrean Cloud" di UI: FAILED dulu, lalu
/// PENDING, lalu sisanya. Maksimal `limit` baris.
pub fn list_queue(c: &Connection, limit: i64) -> AppResult<Vec<Value>> {
    let rs = db::rows(
        c,
        "SELECT id, table_name, local_id, op, status, attempts, error, next_retry_at, created_at, payload \
         FROM sync_queue \
         ORDER BY CASE status WHEN 'FAILED' THEN 0 WHEN 'PENDING' THEN 1 ELSE 2 END, id DESC LIMIT ?1",
        [limit],
    )?;
    let mut out = Vec::with_capacity(rs.len());
    for r in rs {
        let table = r["table_name"].as_str().unwrap_or("").to_string();
        let payload: Option<Value> = r["payload"].as_str().and_then(|s| serde_json::from_str(s).ok());
        let sudah = payload
            .as_ref()
            .and_then(|p| p.get("cloud_id"))
            .and_then(Value::as_str)
            .is_some()
            || r["local_id"].as_i64().and_then(|lid| cloud_id_of(c, &table, lid)).is_some();
        out.push(serde_json::json!({
            "id": r["id"].clone(),
            "table": table,
            "table_label": table_label(r["table_name"].as_str().unwrap_or("")),
            "local_id": r["local_id"].clone(),
            "op": r["op"].clone(),
            "status": r["status"].clone(),
            "attempts": r["attempts"].clone(),
            "error": r["error"].clone(),
            "next_retry_at": r["next_retry_at"].clone(),
            "created_at": r["created_at"].clone(),
            "label": label_payload(payload.as_ref()),
            "in_cloud": sudah,
        }));
    }
    Ok(out)
}

/// Tombol "Coba lagi" per baris: kembalikan antrean ke PENDING dan reset
/// percobaan supaya backoff tidak menahannya.
pub fn retry_one(c: &Connection, id: i64) -> AppResult<()> {
    let n = c.execute(
        "UPDATE sync_queue SET status='PENDING', attempts=0, next_retry_at=NULL, error=NULL \
         WHERE id=?1 AND status IN ('PENDING','FAILED')",
        [id],
    )?;
    if n == 0 {
        return biz("Baris antrean sudah terkirim atau tidak ada");
    }
    Ok(())
}

/// Kumpulkan baris `rid` di `table` beserta seluruh turunannya (kaskade via
/// `RELASI`, rekursif) untuk dihapus mulai dari anak terdalam. Tiap entri
/// menyimpan UUID Cloud bila barisnya sempat terkirim, agar penghapusannya
/// juga diteruskan ke Cloud.
fn kumpulkan_pohon(c: &Connection, table: &str, rid: i64, out: &mut Vec<(String, i64, Option<String>)>) -> AppResult<()> {
    out.push((table.to_string(), rid, cloud_id_of(c, table, rid)));
    for (child, kolom, _) in RELASI.iter().filter(|(_, _, p)| *p == table) {
        let anak = db::rows(c, &format!("SELECT id FROM {child} WHERE {kolom}=?1"), [rid])?;
        for a in anak {
            kumpulkan_pohon(c, child, a["id"].as_i64().unwrap_or(0), out)?;
        }
    }
    Ok(())
}

/// Tombol "Hapus" per baris antrean.
///
/// * Baris yang **sudah pernah terkirim** (punya UUID Cloud): hanya entri
///   antreannya yang dibuang. Data lokal TIDAK dihapus — laporan pengguna:
///   menyunting pasien gagal sinkron lalu menekan Hapus malah menghilangkan
///   seluruh datanya. Suntingan yang gagal kirim tetap tersimpan lokal dan
///   otomatis dicoba lagi (`requeue_failed`), jadi membuang antrean aman.
/// * Baris yang **belum pernah terkirim** (tanpa UUID, bawaan fitur lama):
///   dihapus bersama seluruh turunannya (pasien → kunjungan → obat dipakai)
///   secara atomik — membuang data yang memang tidak pernah sampai ke Cloud.
/// * Entri antrean lain yang menunjuk baris yang sama ikut dibuang.
pub fn discard_one(c: &Connection, id: i64) -> AppResult<Value> {
    let Some(e) = db::row(c, "SELECT table_name, local_id, op FROM sync_queue WHERE id=?1", [id])? else {
        return biz("Baris antrean tidak ada (mungkin sudah terkirim)");
    };
    let table = e["table_name"].as_str().unwrap_or("").to_string();
    let op = e["op"].as_str().unwrap_or("").to_string();
    let lid = e["local_id"].as_i64();
    let label_tabel = table_label(&table);

    // Entri hapus / non-cermin / tanpa baris lokal: cukup buang antreannya,
    // baris lokalnya memang sudah tidak ada.
    if op != "UPSERT" || !mirrored(&table) || lid.is_none() {
        c.execute("DELETE FROM sync_queue WHERE id=?1", [id])?;
        return Ok(serde_json::json!({ "removed": 0, "cloud": 0, "label": label_tabel }));
    }
    let lid = lid.unwrap_or_default();

    // Sudah pernah terkirim (ada di Cloud & perangkat lain): buang ANTRIAN-nya
    // saja. Menghapus data lokalnya justru memicu tombstone → data hilang di
    // semua perangkat, padahal yang diminta pengguna hanya membuang baris gagal.
    if cloud_id_of(c, &table, lid).is_some() {
        c.execute("DELETE FROM sync_queue WHERE id=?1", [id])?;
        return Ok(serde_json::json!({ "removed": 0, "cloud": 0, "label": label_tabel }));
    }

    let mut pohon: Vec<(String, i64, Option<String>)> = Vec::new();
    kumpulkan_pohon(c, &table, lid, &mut pohon)?;

    c.execute_batch("BEGIN IMMEDIATE").map_err(|e| AppError::Internal(e.to_string()))?;
    let mut terhapus = 0usize;
    let mut ke_cloud: Vec<String> = Vec::new();
    for (t, rid, cid) in pohon.iter().rev() {
        match c.execute(&format!("DELETE FROM {t} WHERE id=?1"), [*rid]) {
            Ok(n) => terhapus += n,
            Err(e) => {
                let _ = c.execute_batch("ROLLBACK");
                return biz(format!(
                    "Data {} masih dirujuk data lain sehingga tidak bisa dihapus ({e}). Hapus dulu data yang merujuknya.",
                    table_label(t)
                ));
            }
        }
        if let Some(cid) = cid {
            ke_cloud.push(cid.clone());
        }
    }
    // Entri antrean lain yang menunjuk baris yang sudah dihapus ikut dibuang
    // (dilakukan lebih dulu agar entri hapus-Cloud yang baru tidak tersapu).
    for (t, rid, _) in &pohon {
        c.execute("DELETE FROM sync_queue WHERE table_name=?1 AND local_id=?2", params![t.as_str(), *rid])?;
    }
    for cid in &ke_cloud {
        let req = new_request_id();
        c.execute(
            "INSERT INTO sync_queue(request_id, table_name, local_id, op, payload, created_at)
             VALUES (?1,?2,?3,'DELETE',?4,?5) ON CONFLICT(request_id) DO NOTHING",
            params![req, table, lid, serde_json::json!({ "cloud_id": cid }).to_string(), now_str()],
        )?;
    }
    c.execute_batch("COMMIT").map_err(|e| AppError::Internal(e.to_string()))?;
    Ok(serde_json::json!({ "removed": terhapus, "cloud": ke_cloud.len(), "label": label_tabel }))
}

/// Mencatat **hapus keras** ke antrean. Dipanggil **sebelum** `DELETE`: UUID Cloud
/// baris ikut disimpan di payload, karena begitu baris lokal hilang, `cloud_id_of`
/// tidak bisa lagi menemukannya dan penghapusan tidak akan diteruskan ke Cloud.
/// Baris yang belum pernah terkirim (tanpa `cloud_id`) tidak perlu dicatat.
pub fn enqueue_delete(c: &Connection, table: &str, local_id: i64, request_id: &str) -> AppResult<()> {
    if !mirrored(table) {
        return Ok(());
    }
    let Some(cid) = cloud_id_of(c, table, local_id) else {
        return Ok(());
    };
    c.execute(
        "INSERT INTO sync_queue(request_id, table_name, local_id, op, payload, created_at)
         VALUES (?1,?2,?3,'DELETE',?4,?5) ON CONFLICT(request_id) DO NOTHING",
        params![request_id, table, local_id, serde_json::json!({ "cloud_id": cid }).to_string(), now_str()],
    )?;
    Ok(())
}

// ---- Jam Server Pusat ---------------------------------------------------

/// Selisih jam perangkat terhadap jam Server Pusat (milidetik).
///
/// Nilainya diambil dari header `Date` pada setiap jawaban Server Pusat, jadi
/// perangkat yang jamnya mundur jauh tidak lagi menulis `updated_at` yang lebih
/// tua daripada datanya sendiri. Perangkat lain menarik perubahan dengan
/// `updated_at > cursor`, sehingga stempel yang mundur membuat perubahan itu
/// **tidak pernah terlihat**.
static CLOCK_OFFSET_MS: AtomicI64 = AtomicI64::new(0);

/// Menyimpan selisih jam terbaru (dipanggil `Cloud` setiap ada jawaban server).
pub fn set_clock_offset_ms(v: i64) {
    CLOCK_OFFSET_MS.store(v, Ordering::Relaxed);
}

pub fn clock_offset_ms() -> i64 {
    CLOCK_OFFSET_MS.load(Ordering::Relaxed)
}

/// Waktu Server Pusat dalam format lokal, dipakai sebagai stempel `updated_at`.
///
/// Selisih dibatasi ±1 hari: cukup untuk jam perangkat yang salah, tanpa risiko
/// nilai ekstrem dari berkas sesi lama.
pub fn server_now_str() -> String {
    let ms = clock_offset_ms().clamp(-86_400_000, 86_400_000);
    fmt(now() + chrono::Duration::milliseconds(ms))
}

// ---- Penanda konflik ----------------------------------------------------

/// Apakah baris lokal ini punya perubahan yang **belum terkirim** ke Cloud?
///
/// Bila ya dan versi Cloud yang lebih baru menimpanya, pengguna perlu tahu:
/// perubahannya kalah (perubahan terakhir menang).
fn ada_perubahan_tertunda(c: &Connection, table: &str, local_id: i64) -> bool {
    db::int(
        c,
        "SELECT COUNT(*) FROM sync_queue WHERE table_name = ?1 AND local_id = ?2 AND status = 'PENDING'",
        params![table, local_id],
    )
    .unwrap_or(0)
        > 0
}

/// Label manusiawi dari satu baris (nama pasien/obat/kelas) untuk pemberitahuan
/// konflik. Diambil dari kolom teks pertama yang berisi.
fn label_baris(row: &Value) -> String {
    for k in ["full_name", "name", "title", "batch_code", "code", "summary", "note"] {
        if let Some(t) = row.get(k).and_then(Value::as_str).map(str::trim).filter(|t| !t.is_empty()) {
            return t.chars().take(60).collect();
        }
    }
    String::new()
}

/// Stempel waktu sebuah baris (`updated_at`, lalu `created_at`).
pub fn stempel_baris(row: &Value) -> Option<String> {
    ["updated_at", "created_at", "check_in_at"]
        .iter()
        .find_map(|k| row.get(*k).and_then(Value::as_str).map(str::to_string))
}

/// Mencatat bahwa perubahan lokal pada satu baris tertimpa versi dari perangkat
/// lain. Satu baris hanya muncul sekali (dibuat ulang bila kejadiannya berulang).
fn catat_konflik(c: &Connection, table: &str, local_id: i64, label: &str, local_at: Option<&str>, server_at: Option<&str>) {
    let _ = c.execute(
        "INSERT INTO cloud_conflicts(tabel, row_id, label, local_at, server_at, created_at)
         VALUES (?1,?2,?3,?4,?5,?6)
         ON CONFLICT(tabel, row_id) DO UPDATE SET
           label = excluded.label, local_at = excluded.local_at,
           server_at = excluded.server_at, created_at = excluded.created_at",
        params![table, local_id, label, local_at, server_at, now_str()],
    );
    // Cukup 50 kejadian terakhir yang disimpan agar database tidak menggelembung.
    let _ = c.execute(
        "DELETE FROM cloud_conflicts WHERE id NOT IN (SELECT id FROM cloud_conflicts ORDER BY id DESC LIMIT 50)",
        [],
    );
}

/// Jumlah konflik yang belum ditinjau pengguna.
pub fn conflict_count(c: &Connection) -> i64 {
    db::int(c, "SELECT COUNT(*) FROM cloud_conflicts", []).unwrap_or(0)
}

/// Daftar konflik terbaru untuk halaman Setelan (maksimal 20).
pub fn conflicts(c: &Connection, limit: i64) -> Value {
    let rows = db::rows(
        c,
        "SELECT tabel, label, local_at, server_at FROM cloud_conflicts ORDER BY id DESC LIMIT ?1",
        [limit.clamp(1, 20)],
    )
    .unwrap_or_default();
    Value::Array(rows)
}

/// Menandai semua pemberitahuan konflik sudah dibaca.
pub fn clear_conflicts(c: &Connection) -> AppResult<usize> {
    Ok(c.execute("DELETE FROM cloud_conflicts", [])?)
}

// ---- Konversi baris lokal → baris Cloud ---------------------------------

/// Mengubah satu baris SQLite menjadi baris PostgREST.
///
/// * `id` (UUID) diambil dari `cloud_id` baris lokal (`ensure_cloud_id` sudah
///   memastikannya ada sebelum fungsi ini dipanggil), jadi upsert di Cloud
///   memakai kunci `id` dan percobaan ulang tidak pernah menggandakan baris;
/// * kolom relasi (`class_id`, `patient_id`, ...) diisi **UUID induk**, bukan
///   rowid lokal, sehingga perangkat lain bisa menyelesaikan relasinya;
/// * `local_id` dan `*_local_id` tidak lagi dikirim: keduanya hanya bermakna di
///   perangkat asal dan sudah digantikan identitas UUID;
/// * `is_deleted` → `deleted_at` (NULL bila aktif), `school_id` dari sesi.
///
/// `None` berarti baris ini belum bisa dikirim: induk relasinya belum punya UUID
/// Cloud (antrean induk belum terkirim). Pemanggil menundanya, bukan membuangnya.
pub fn cloud_row(c: &Connection, table: &str, local: &Value, school_id: &str, cloud_id: &str) -> Option<Value> {
    let src = local.as_object()?;
    let mut out = Map::new();
    out.insert("id".into(), Value::String(cloud_id.to_string()));
    out.insert("school_id".into(), Value::String(school_id.to_string()));
    let deleted = src.get("is_deleted").and_then(Value::as_i64).unwrap_or(0) != 0;
    for (k, v) in src {
        match k.as_str() {
            // Identitas lokal & kolom yang tidak ada di Cloud.
            "id" | "is_deleted" | "cloud_id" => {}
            "created_at" if v.is_string() => {
                out.insert(k.clone(), Value::String(rfc3339(v.as_str().unwrap_or_default())));
            }
            // `updated_at` sengaja tidak memakai jam perangkat: nilainya diisi jam
            // Server Pusat di bagian bawah fungsi ini (lihat komentar di sana).
            "updated_at" => {}
            kolom if induk(table, kolom).is_some() => {
                // Rowid lokal -> UUID induk. NULL tetap NULL.
                match v.as_i64() {
                    Some(rid) => {
                        let cid = cloud_id_of(c, induk(table, kolom)?, rid)?;
                        out.insert(kolom.to_string(), Value::String(cid));
                    }
                    None => {
                        out.insert(kolom.to_string(), Value::Null);
                    }
                }
            }
            // Rujukan bebas: dikirim sebagai angka biasa.
            "ref_id" | "target_id" => {
                out.insert(k.to_string(), v.clone());
            }
            other if other.ends_with("_local_id") => {}
            other => {
                out.insert(other.to_string(), v.clone());
            }
        }
    }
    if deleted {
        out.insert("deleted_at".into(), Value::String(rfc3339(&server_now_str())));
    }
    // Tabel cermin menarik perubahan lewat `updated_at=gt.<cursor>`. Sebagian
    // tabel lokal (mis. `patients`) tidak punya kolom itu, jadi tanpa pengisian
    // di sini perubahan nama/kelas tidak akan pernah terlihat oleh perangkat
    // lain. `audit_logs` dikecualikan karena memakai `created_at` sebagai stempel.
    if table != "audit_logs" && !out.contains_key("updated_at") {
        out.insert("updated_at".into(), Value::String(rfc3339(&server_now_str())));
    }
    Some(Value::Object(out))
}

/// Kebalikan `rfc3339`: teks lokal → waktu RFC3339 untuk filter PostgREST.
pub fn rfc_from_local(s: &str) -> String {
    let t = s.trim();
    if t.is_empty() {
        return "1970-01-01T00:00:00Z".to_string();
    }
    if t.contains('T') {
        return t.to_string();
    }
    format!("{}Z", t.replace(' ', "T"))
}

/// `2026-12-29 09:26:12` → `2026-12-29T09:26:12Z` (format timestamptz Postgres).
fn rfc3339(s: &str) -> String {
    s.trim().replace(' ', "T") + if s.contains('+') || s.ends_with('Z') { "" } else { "Z" }
}

/// Kebalikannya: nilai Cloud → teks lokal `YYYY-MM-DD HH:MM:SS`.
fn local_stamp(s: &str) -> String {
    let t = s.trim();
    match chrono::DateTime::parse_from_rfc3339(t) {
        Ok(d) => d.format("%Y-%m-%d %H:%M:%S").to_string(),
        Err(_) => t.replace('T', " ").trim_end_matches('Z').chars().take(19).collect(),
    }
}

// ---- Menerapkan data Cloud ke SQLite -----------------------------------

fn to_sql(v: &Value) -> rusqlite::types::Value {
    use rusqlite::types::Value as S;
    match v {
        Value::Null => S::Null,
        Value::Bool(b) => S::Integer(i64::from(*b)),
        Value::Number(n) => n.as_i64().map(S::Integer).or_else(|| n.as_f64().map(S::Real)).unwrap_or(S::Null),
        Value::String(s) => S::Text(s.clone()),
        other => S::Text(other.to_string()),
    }
}

fn local_columns(c: &Connection, table: &str) -> AppResult<Vec<String>> {
    let rows = db::rows(c, &format!("PRAGMA table_info({table})"), [])?;
    Ok(rows.iter().filter_map(|r| r["name"].as_str().map(str::to_string)).collect())
}

/// Menerapkan baris Cloud ke tabel lokal memakai identitas UUID.
///
/// Untuk setiap baris Cloud:
/// 1. cari baris lokal lewat `cloud_id`;
/// 2. bila belum ada tetapi baris Cloud punya `local_id` lama (data sebelum
///    migrasi v7), adopsi baris lokal dengan `id = local_id` supaya data yang
///    sudah ada tidak terduplikasi;
/// 3. bila tetap belum ada, sisipkan baris baru (rowid lokal baru dari
///    AUTOINCREMENT perangkat ini) lalu ikat `cloud_id`-nya;
/// 4. kolom relasi `*_id` (UUID) diubah menjadi rowid lokal. Baris yang induknya
///    belum dikenal **ditunda** (tidak diterapkan sekarang) dan akan dicoba pada
///    tarikan berikutnya, jadi tidak pernah ada relasi yang putus diam-diam.
///
/// Hanya kolom yang dikenal SQLite yang dipakai, sehingga perubahan skema Cloud
/// yang lebih baru tidak merusak database lokal.
pub fn apply_rows(c: &mut Connection, table: &str, rows: &[Value]) -> AppResult<usize> {
    if !mirrored(table) || rows.is_empty() {
        return Ok(0);
    }
    let cols = local_columns(c, table)?;
    let has = |name: &str| cols.iter().any(|c| c == name);
    if !has("cloud_id") {
        return Ok(0);
    }
    let tx = c.transaction()?;
    let mut applied = 0usize;
    for r in rows {
        let Some(obj) = r.as_object() else { continue };
        let Some(cloud_id) = obj.get("id").and_then(Value::as_str).filter(|s| !s.is_empty()) else { continue };

        // 1-3. Cari atau siapkan baris lokal.
        let mut local_id = tx
            .query_row(&format!("SELECT id FROM {table} WHERE cloud_id = ?1 LIMIT 1"), [cloud_id], |r| {
                r.get::<_, i64>(0)
            })
            .ok();
        if local_id.is_none() {
            if let Some(lama) = obj.get("local_id").and_then(Value::as_i64) {
                let kosong = tx
                    .query_row(&format!("SELECT id FROM {table} WHERE id = ?1 AND cloud_id IS NULL"), [lama], |r| {
                        r.get::<_, i64>(0)
                    })
                    .ok();
                if let Some(id) = kosong {
                    tx.execute(&format!("UPDATE {table} SET cloud_id = ?1 WHERE id = ?2"), params![cloud_id, id])?;
                    local_id = Some(id);
                }
            }
        }
        let baru = local_id.is_none();
        // Salinan versi lokal sebelum ditimpa + apakah perangkat ini punya
        // perubahan yang belum terkirim. Bila keduanya benar, versi Cloud yang
        // menang menimpa perubahan lokal → dicatat sebagai konflik.
        let (lama, tertunda) = match (baru, local_id) {
            (false, Some(id)) => (
                db::row(&tx, &format!("SELECT * FROM {table} WHERE id = ?1"), [id]).ok().flatten(),
                ada_perubahan_tertunda(&tx, table, id),
            ),
            _ => (None, false),
        };
        // LWW ringan: versi lokal yang LEBIH BARU dan tidak sedang menunggu
        // dikirim tidak ditimpa oleh versi Cloud yang lebih tua. Baris yang
        // masih PENDING tetap ditimpa + dicatat sebagai konflik (di bawah).
        if !baru && !tertunda {
            let lokal = lama.as_ref().and_then(stempel_baris)
                .and_then(|s| chrono::DateTime::parse_from_rfc3339(&s).ok());
            let server = stempel_baris(r)
                .and_then(|s| chrono::DateTime::parse_from_rfc3339(&s).ok());
            if let (Some(l), Some(s)) = (lokal, server) {
                if l >= s {
                    continue;
                }
            }
        }

        // 4. Susun kolom + nilai (relasi sudah diterjemahkan ke rowid lokal).
        let mut names: Vec<String> = vec!["cloud_id".into()];
        let mut values: Vec<rusqlite::types::Value> = vec![rusqlite::types::Value::Text(cloud_id.to_string())];
        let mut relasi_hilang = false;
        for (k, v) in obj {
            match k.as_str() {
                // `local_id` adalah penomoran perangkat asal: tidak pernah dipakai
                // sebagai kunci di perangkat ini.
                "id" | "school_id" | "local_id" | "user_id" | "cloud_id" => continue,
                "deleted_at" => {
                    if has("is_deleted") {
                        names.push("is_deleted".into());
                        values.push(rusqlite::types::Value::Integer(i64::from(!v.is_null())));
                    }
                    // Tabel yang hapus-lunaknya memakai `is_active` (classes,
                    // volunteers, emergency_contacts, medical_assets) tetap
                    // menerima status hapus dari Cloud.
                    if has("is_active") {
                        names.push("is_active".into());
                        values.push(rusqlite::types::Value::Integer(i64::from(v.is_null())));
                    }
                    continue;
                }
                kolom if induk(table, kolom).is_some() => {
                    if !has(kolom) {
                        continue;
                    }
                    if v.is_null() {
                        names.push(kolom.into());
                        values.push(rusqlite::types::Value::Null);
                        continue;
                    }
                    let Some(uuid) = v.as_str() else { continue };
                    match local_id_for_cloud(&tx, induk(table, kolom).unwrap_or_default(), uuid) {
                        Some(rid) => {
                            names.push(kolom.into());
                            values.push(rusqlite::types::Value::Integer(rid));
                        }
                        // Induk belum ada di perangkat ini: tunda seluruh baris.
                        None => {
                            relasi_hilang = true;
                            break;
                        }
                    }
                }
                other => {
                    if !has(other) {
                        continue;
                    }
                    let value = match (other, v) {
                        ("created_at" | "updated_at" | "check_in_at" | "check_out_at" | "sent_at", Value::String(t)) => {
                            rusqlite::types::Value::Text(local_stamp(t))
                        }
                        _ => to_sql(v),
                    };
                    names.push(other.to_string());
                    values.push(value);
                }
            }
        }
        if relasi_hilang {
            continue;
        }

        let hasil = if baru {
            let placeholders = (1..=names.len()).map(|i| format!("?{i}")).collect::<Vec<_>>().join(",");
            tx.execute(
                &format!("INSERT INTO {table}({}) VALUES ({placeholders})", names.join(",")),
                rusqlite::params_from_iter(values.iter().cloned()),
            )
        } else {
            let sets = names
                .iter()
                .skip(1)
                .map(|n| format!("{n} = ?"))
                .collect::<Vec<_>>()
                .join(", ");
            let mut semua = values.iter().skip(1).cloned().collect::<Vec<_>>();
            semua.push(rusqlite::types::Value::Integer(local_id.unwrap_or_default()));
            tx.execute(&format!("UPDATE {table} SET {sets} WHERE id = ?"), rusqlite::params_from_iter(semua))
        };
        if hasil.is_ok() {
            applied += 1;
            if tertunda {
                if let Some(lama) = lama.as_ref() {
                    let server_at = stempel_baris(r);
                    catat_konflik(
                        &tx,
                        table,
                        local_id.unwrap_or_default(),
                        &label_baris(lama),
                        stempel_baris(lama).as_deref(),
                        server_at.as_deref(),
                    );
                }
            }
        }
    }
    tx.commit()?;
    Ok(applied)
}

/// Query PostgREST untuk menarik baris satu tabel sejak `since` (RFC3339).
/// Nilai di-encode (`urlencoding`) agar karakter khusus tidak memecah filter.
pub fn pull_query(table: &str, school_id: &str, since: &str, limit: i64, offset: i64) -> String {
    format!(
        "{table}?select=*&school_id=eq.{school}&{stamp}=gt.{sejak}&order={stamp}.asc&limit={limit}&offset={offset}",
        school = urlencoding::encode(school_id),
        sejak = urlencoding::encode(since),
        stamp = stamp_column(table),
        limit = limit.clamp(1, 1000),
        offset = offset.max(0)
    )
}

// ---- Foto ---------------------------------------------------------------

/// Mencatat foto yang sudah diunggah ke Storage agar tidak diunggah ulang.
pub fn mark_photo(c: &Connection, name: &str, bytes: i64) -> AppResult<()> {
    c.execute(
        "INSERT INTO photo_sync(name, bytes, uploaded_at) VALUES (?1,?2,?3) ON CONFLICT(name) DO UPDATE SET uploaded_at=excluded.uploaded_at",
        params![name, bytes, now_str()],
    )?;
    Ok(())
}

pub fn photo_uploaded(c: &Connection, name: &str) -> bool {
    db::int(c, "SELECT COUNT(*) FROM photo_sync WHERE name = ?1", [name]).unwrap_or(0) > 0
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn konversi_baris_lokal_ke_cloud_memakai_uuid() {
        let c = uji();
        c.execute("INSERT INTO classes(name) VALUES ('X IPA 1')", []).unwrap();
        let kelas = ensure_cloud_id(&c, "classes", 1, "school-1").unwrap().unwrap();
        c.execute(
            "INSERT INTO patients(full_name, class_id, created_at) VALUES ('Siti', 1, '2026-12-29 08:00:00')",
            [],
        )
        .unwrap();
        let pasien = ensure_cloud_id(&c, "patients", 1, "school-1").unwrap().unwrap();
        let local = row_payload(&c, "patients", 1).unwrap();
        let row = cloud_row(&c, "patients", &local, "school-1", &pasien).unwrap();

        // Identitas = UUID, bukan nomor baris lokal.
        assert_eq!(row["id"], pasien);
        assert_eq!(pasien.len(), 36);
        // Relasi dikirim sebagai UUID induk.
        assert_eq!(row["class_id"], kelas);
        // Kolom khas perangkat tidak ikut dikirim.
        assert!(row.get("local_id").is_none());
        assert!(row.get("class_local_id").is_none());
        assert_eq!(row["created_at"], "2026-12-29T08:00:00Z");
        assert_eq!(row["school_id"], "school-1");
        // `patients` tidak punya kolom updated_at lokal, tetapi Cloud memakainya
        // sebagai penanda tarik: harus tetap dikirim.
        assert!(row["updated_at"].as_str().unwrap().ends_with('Z'));
    }

    #[test]
    fn uuid_cloud_dibuat_sekali_lalu_dipakai_ulang() {
        let c = uji();
        c.execute("INSERT INTO classes(name) VALUES ('X')", []).unwrap();
        let a = ensure_cloud_id(&c, "classes", 1, "school-1").unwrap().unwrap();
        let b = ensure_cloud_id(&c, "classes", 1, "school-1").unwrap().unwrap();
        assert_eq!(a, b, "percobaan ulang harus memakai UUID yang sama");
        assert_eq!(cloud_id_of(&c, "classes", 1).as_deref(), Some(a.as_str()));
    }

    #[test]
    fn baris_tanpa_induk_ditunda_bukan_dibuang() {
        let c = uji();
        // Kelas ada (kunci asing lokal terpenuhi) tetapi belum punya `cloud_id`:
        // artinya antrean induk belum terkirim.
        c.execute("INSERT INTO classes(name) VALUES ('X')", []).unwrap();
        c.execute(
            "INSERT INTO patients(full_name, class_id, created_at) VALUES ('Siti', 1, '2026-12-29 08:00:00')",
            [],
        )
        .unwrap();
        let local = row_payload(&c, "patients", 1).unwrap();
        assert!(cloud_row(&c, "patients", &local, "school-1", &new_cloud_id()).is_none());
    }

    #[test]
    fn tarik_baris_baru_memakai_uuid_dan_relasi_lokal() {
        let mut c = uji();
        let kelas = new_cloud_id();
        let pasien = new_cloud_id();
        let kelas_row = json!({ "id": kelas, "school_id": "s", "name": "X IPA 2" });
        let pasien_row = json!({
            "id": pasien, "school_id": "s", "local_id": 4242,
            "class_id": kelas, "full_name": "Siti", "created_at": "2026-12-29T08:00:00Z"
        });
        assert_eq!(apply_rows(&mut c, "classes", &[kelas_row]).unwrap(), 1);
        assert_eq!(apply_rows(&mut c, "patients", &[pasien_row]).unwrap(), 1);

        let lk = local_id_for_cloud(&c, "classes", &kelas).unwrap();
        let lp = local_id_for_cloud(&c, "patients", &pasien).unwrap();
        let kelas_lokal: i64 = c.query_row("SELECT class_id FROM patients WHERE id = ?1", [lp], |r| r.get(0)).unwrap();
        assert_eq!(kelas_lokal, lk, "relasi harus memakai rowid lokal perangkat ini");
    }

    #[test]
    fn tarik_baris_dengan_induk_belum_ada_ditunda() {
        let mut c = uji();
        let pasien_row = json!({
            "id": new_cloud_id(), "school_id": "s",
            "class_id": new_cloud_id(), "full_name": "Siti", "created_at": "2026-12-29T08:00:00Z"
        });
        assert_eq!(apply_rows(&mut c, "patients", &[pasien_row]).unwrap(), 0);
    }

    #[test]
    fn tarik_baris_lama_mengadopsi_baris_lokal_yang_sudah_ada() {
        let mut c = uji();
        c.execute("INSERT INTO classes(name) VALUES ('X')", []).unwrap();
        let uuid = new_cloud_id();
        // Baris Cloud lama masih membawa local_id = 1 (data sebelum skema v7).
        let row = json!({ "id": uuid, "school_id": "s", "local_id": 1, "name": "X" });
        assert_eq!(apply_rows(&mut c, "classes", &[row]).unwrap(), 1);
        let jumlah: i64 = c.query_row("SELECT COUNT(*) FROM classes", [], |r| r.get(0)).unwrap();
        assert_eq!(jumlah, 1, "baris lama tidak boleh terduplikasi");
        assert_eq!(cloud_id_of(&c, "classes", 1).as_deref(), Some(uuid.as_str()));
    }

    #[test]
    fn stempel_cloud_kembali_ke_format_lokal() {
        assert_eq!(local_stamp("2026-12-29T08:00:00.123+00:00"), "2026-12-29 08:00:00");
        assert_eq!(local_stamp("2026-12-29T08:00:00Z"), "2026-12-29 08:00:00");
    }

    #[test]
    fn uuid_tabel_tanggal_deterministik() {
        let c = uji();
        c.execute("INSERT INTO duty_holidays(date, note) VALUES ('2026-12-31', 'Tahun Baru')", []).unwrap();
        let a = ensure_cloud_id(&c, "duty_holidays", 1, "school-1").unwrap().unwrap();
        // Dua perangkat (school sama, tanggal sama) harus menyimpulkan UUID yang sama.
        assert_eq!(a, deterministic_cloud_id("school-1|duty_holidays|2026-12-31"));
        assert_eq!(a.len(), 36);
        // Penanda UUID v4: versi `4` pada awal grup ketiga, varian 8/9/a/b pada awal grup keempat.
        assert_eq!(a.chars().nth(14), Some('4'));
        assert!(matches!(a.chars().nth(19), Some('8' | '9' | 'a' | 'b')));
        // School berbeda → UUID berbeda (id adalah PK global di Cloud).
        assert_ne!(a, deterministic_cloud_id("school-2|duty_holidays|2026-12-31"));
    }

    #[test]
    fn stempel_kirim_memakai_jam_server_pusat() {
        // Jam perangkat mundur 1 jam: stempel yang dikirim harus tetap memakai
        // jam Server Pusat supaya perangkat lain tidak melewatkan perubahan ini.
        set_clock_offset_ms(-3_600_000);
        let lokal = now_str();
        let dikirim = server_now_str();
        let beda = chrono::NaiveDateTime::parse_from_str(&lokal, "%Y-%m-%dT%H:%M:%S").unwrap()
            - chrono::NaiveDateTime::parse_from_str(&dikirim, "%Y-%m-%dT%H:%M:%S").unwrap();
        assert!(beda.num_minutes() >= 59 && beda.num_minutes() <= 61, "selisih {beda}");
        set_clock_offset_ms(0);
        assert_eq!(clock_offset_ms(), 0);
    }

    #[test]
    fn tombstone_hapus_baris_dan_buang_antreannya() {
        let mut c = uji();
        let uuid = new_cloud_id();
        let awal = json!({
            "id": uuid, "school_id": "s", "name": "X IPA 2",
            "updated_at": "2026-12-30T08:00:00Z"
        });
        assert_eq!(apply_rows(&mut c, "classes", &[awal]).unwrap(), 1);
        let baris = local_id_for_cloud(&c, "classes", &uuid).unwrap();
        // Baris ini sedang menunggu dikirim.
        enqueue(&c, "classes", baris, &new_request_id()).unwrap();
        assert_eq!(stats(&c), (1, 0));

        // Tombstone dari Cloud: barisnya ikut hilang + antreannya dibuang.
        let n = terapkan_hapus(
            &c,
            &[json!({ "table_name": "classes", "cloud_id": uuid, "deleted_at": "2026-12-31T00:00:00Z" })],
        )
        .unwrap();
        assert_eq!(n, 1);
        assert!(local_id_for_cloud(&c, "classes", &uuid).is_none());
        assert_eq!(stats(&c), (0, 0));

        // Tombstone untuk baris yang tidak ada: diabaikan.
        let n = terapkan_hapus(
            &c,
            &[json!({ "table_name": "classes", "cloud_id": new_cloud_id(), "deleted_at": "2026-12-31T01:00:00Z" })],
        )
        .unwrap();
        assert_eq!(n, 0);
    }

    #[test]
    fn konflik_dicatat_saat_perubahan_lokal_tertimpa() {
        let mut c = uji();
        let uuid = new_cloud_id();
        // Versi pertama dari Cloud masuk ke perangkat ini.
        let awal = json!({
            "id": uuid, "school_id": "s", "name": "X IPA 1",
            "updated_at": "2026-12-29T08:00:00Z"
        });
        assert_eq!(apply_rows(&mut c, "classes", &[awal]).unwrap(), 1);
        let baris = local_id_for_cloud(&c, "classes", &uuid).unwrap();

        // Perangkat ini mengubahnya dan perubahannya belum sempat terkirim …
        c.execute("UPDATE classes SET name = 'X IPA 9' WHERE id = ?1", [baris]).unwrap();
        enqueue(&c, "classes", baris, &new_request_id()).unwrap();
        assert_eq!(conflict_count(&c), 0);

        // … lalu perangkat lain mengirim versi yang lebih baru (menang).
        let baru = json!({
            "id": uuid, "school_id": "s", "name": "X IPA 2",
            "updated_at": "2026-12-29T09:00:00Z"
        });
        assert_eq!(apply_rows(&mut c, "classes", &[baru]).unwrap(), 1);

        assert_eq!(conflict_count(&c), 1);
        let daftar = conflicts(&c, 20);
        let satu = &daftar.as_array().unwrap()[0];
        assert_eq!(satu["tabel"], "classes");
        assert_eq!(satu["label"], "X IPA 9");
        assert_eq!(satu["server_at"], "2026-12-29T09:00:00Z");

        // Pemberitahuan bisa ditutup pengguna.
        assert_eq!(clear_conflicts(&c).unwrap(), 1);
        assert_eq!(conflict_count(&c), 0);
    }

    #[test]
    fn baris_tanpa_perubahan_tertunda_bukan_konflik() {
        let mut c = uji();
        let uuid = new_cloud_id();
        let awal = json!({ "id": uuid, "school_id": "s", "name": "X", "updated_at": "2026-12-29T08:00:00Z" });
        apply_rows(&mut c, "classes", &[awal]).unwrap();
        let baru = json!({ "id": uuid, "school_id": "s", "name": "Y", "updated_at": "2026-12-29T09:00:00Z" });
        apply_rows(&mut c, "classes", &[baru]).unwrap();
        assert_eq!(conflict_count(&c), 0);
    }

    #[test]
    fn pemulihan_mengantrekan_semua_baris_tanpa_menumpuk() {
        let c = uji();
        c.execute("INSERT INTO classes(name) VALUES ('X IPA 1'), ('X IPA 2')", []).unwrap();
        c.execute("INSERT INTO patients(full_name, class_id, created_at) VALUES ('Siti', 1, '2026-12-29 08:00:00')", []).unwrap();

        assert_eq!(enqueue_all(&c).unwrap(), 3);
        // Baris yang sudah menunggu tidak dimasukkan dua kali.
        assert_eq!(enqueue_all(&c).unwrap(), 0);
        assert_eq!(pending(&c), 3);
    }

    #[test]
    fn query_tarik_memakai_stempel_yang_benar() {
        let q = pull_query("audit_logs", "s1", "2026-01-01T00:00:00Z", 5000, 0);
        assert!(q.contains("created_at=gt."), "{q}");
        assert!(q.contains("limit=1000"), "{q}");
        let q = pull_query("patients", "s1", "2026-01-01T00:00:00Z", 10, 0);
        assert!(q.contains("updated_at=gt."), "{q}");
    }

    #[test]
    fn tabel_tak_dikenal_tidak_pernah_dikirim() {
        assert!(!mirrored("sync_queue"));
        assert!(mirrored("patients"));
    }

    /// Database uji: skema asli (migrasi v1..v6) di memori.
    fn uji() -> Connection {
        let mut c = Connection::open_in_memory().unwrap();
        db::migrate(&mut c).unwrap();
        c
    }

    /// Menyisipkan satu baris antrean dengan status tertentu.
    fn isi(c: &Connection, status: &str) -> i64 {
        c.execute(
            "INSERT INTO sync_queue(request_id, table_name, local_id, op, payload, status, created_at)
             VALUES (?1,'patients',7,'UPSERT','{}',?2,?3)",
            params![random_token(), status, now_str()],
        )
        .unwrap();
        c.last_insert_rowid()
    }

    #[test]
    fn baris_failed_tidak_pernah_diambil_ulang() {
        let c = uji();
        let gagal = isi(&c, "FAILED");
        let siap = isi(&c, "PENDING");

        // Yang terambil hanya baris PENDING; baris FAILED dilewati …
        let ambil = take(&c, 50).unwrap();
        assert_eq!(ambil.len(), 1);
        assert_eq!(ambil[0].id, siap);

        // … dan tetap dilewati pada putaran-putaran berikutnya (tidak ada
        // pengambilan ulang tanpa akhir).
        for _ in 0..5 {
            let ulang = take(&c, 50).unwrap();
            assert!(ulang.iter().all(|i| i.id != gagal), "baris FAILED terambil lagi");
        }

        // Hitungan antrean juga tidak mencampur keduanya.
        assert_eq!(pending(&c), 1);
        assert_eq!(failed(&c), 1);
        assert_eq!(stats(&c), (1, 1));

        // Kirim ulang manual mengembalikannya ke antrean.
        assert_eq!(retry_failed(&c).unwrap(), 1);
        assert_eq!(failed(&c), 0);
        assert_eq!(take(&c, 50).unwrap().len(), 2);
    }

    #[test]
    fn baris_retry_diberi_jeda_backoff_lalu_menyerah() {
        let c = uji();
        let id = isi(&c, "PENDING");

        // Percobaan pertama gagal jaringan → jeda 15s, belum boleh diambil lagi.
        mark_retry(&c, id, "Cloud tidak terjangkau").unwrap();
        assert_eq!(take(&c, 50).unwrap().len(), 0, "baris berjeda masih terambil");
        assert_eq!(pending(&c), 1, "baris berjeda tetap dihitung PENDING");

        // Percobaan berikutnya diberi jeda makin panjang.
        assert_eq!(backoff_secs(1), 15);
        assert_eq!(backoff_secs(2), 30);
        assert_eq!(backoff_secs(3), 60);
        assert_eq!(backoff_secs(4), 120);
        assert!(backoff_secs(20) <= 900, "jeda harus dibatasi");

        // Habis percobaan → FAILED permanen, tidak pernah diambil lagi.
        for _ in 0..MAX_ATTEMPTS {
            mark_retry(&c, id, "timeout").unwrap();
        }
        assert_eq!(failed(&c), 1);
        assert_eq!(pending(&c), 0);
        assert!(take(&c, 50).unwrap().is_empty());
    }

    #[test]
    fn galat_permanen_langsung_failed() {
        let c = uji();
        let id = isi(&c, "PENDING");
        mark_failed(&c, id, "ditolak aturan akses").unwrap();
        assert_eq!(failed(&c), 1);
        assert!(take(&c, 50).unwrap().is_empty());
        let sisa: i64 = c
            .query_row("SELECT COUNT(*) FROM sync_queue WHERE next_retry_at IS NOT NULL", [], |r| r.get(0))
            .unwrap();
        assert_eq!(sisa, 0);
    }
}

#[cfg(test)]
mod uji_mapping {
    use super::*;
    use crate::db;
    use serde_json::json;

    fn db_uji() -> Connection {
        let mut c = Connection::open_in_memory().unwrap();
        db::migrate(&mut c).unwrap();
        c
    }

    #[test]
    fn enqueue_baris_yang_hilang_menjadi_delete() {
        let c = db_uji();
        // Tidak ada baris id=7 di patients → payload None → op DELETE.
        enqueue(&c, "patients", 7, "req-1").unwrap();
        let ambil = take(&c, 10).unwrap();
        assert_eq!(ambil.len(), 1);
        assert_eq!(ambil[0].op, "DELETE");
        assert_eq!(ambil[0].payload, None);
        // request_id sama tidak menambah antrean (dedup idempoten).
        enqueue(&c, "patients", 7, "req-1").unwrap();
        let total: i64 = c.query_row("SELECT COUNT(*) FROM sync_queue", [], |r| r.get(0)).unwrap();
        assert_eq!(total, 1, "ON CONFLICT(request_id) DO NOTHING");
    }

    #[test]
    fn payload_pasien_memetakan_kelas_ke_uuid_cloud() {
        let mut c = db_uji();
        c.execute("INSERT INTO classes(name) VALUES ('X IPA 1')", []).unwrap();
        c.execute(
            "INSERT INTO patients(full_name, class_id, created_at) VALUES ('Siti', 1, '2026-12-30 08:00:00')",
            [],
        )
        .unwrap();
        let cloud_kelas = "aaaaaaaa-0000-0000-0000-000000000001";
        apply_rows(&mut c, "classes", &[json!({ "id": cloud_kelas, "school_id": "s", "local_id": 1, "name": "X IPA 1", "updated_at": "2026-12-30T08:00:00Z" })]).unwrap();
        let local = row_payload(&c, "patients", 1).expect("baris pasien ada");
        let p = cloud_row(&c, "patients", &local, "s", "bbbbbbbb-0000-0000-0000-000000000009").unwrap();
        assert_eq!(p["school_id"], json!("s"));
        assert_eq!(p["class_id"], json!(cloud_kelas), "rowid kelas lokal dipetakan ke UUID Cloud");
        assert!(p["updated_at"].as_str().is_some(), "updated_at diisi jam server bila kosong");
        // Tabel tak dikenal → tidak ada payload sama sekali.
        assert!(row_payload(&c, "sync_queue", 1).is_none());
    }

    #[test]
    fn apply_rows_menandai_hapus_dan_menolak_tabel_tanpa_cloud_id() {
        let mut c = db_uji();
        c.execute("INSERT INTO classes(name) VALUES ('X IPA 1')", []).unwrap();
        let uuid = "aaaaaaaa-0000-0000-0000-000000000002";
        let n = apply_rows(
            &mut c,
            "classes",
            &[
                json!({ "id": uuid, "school_id": "s", "name": "X IPA 2", "updated_at": "2026-12-30T09:00:00Z" }),
                json!({ "id": uuid, "school_id": "s", "name": "X IPA 2", "deleted_at": "2026-12-30T10:00:00Z", "updated_at": "2026-12-30T10:00:00Z" }),
            ],
        )
        .unwrap();
        assert_eq!(n, 2);
        let nama: String = c
            .query_row("SELECT name FROM classes WHERE cloud_id=?1", [uuid], |r| r.get(0))
            .unwrap();
        // Baris Cloud diterapkan (upsert + penandaan hapus diterjemahkan ke kolom lokal).
        assert_eq!(nama, "X IPA 2");
        // Tabel tanpa kolom cloud_id tidak pernah ditulis.
        assert_eq!(apply_rows(&mut c, "app_settings", &[]).unwrap(), 0);
    }

    #[test]
    fn stempel_waktu_audit_created_at_dan_lain_updated_at() {
        assert_eq!(stamp_column("audit_logs"), "created_at");
        assert_eq!(stamp_column("patients"), "updated_at");
        // Konversi format lokal ↔ RFC3339 selalu bulat penuh.
        assert_eq!(rfc3339("2026-12-30 08:00:00"), "2026-12-30T08:00:00Z");
        assert_eq!(local_stamp("2026-12-30T08:00:00Z"), "2026-12-30 08:00:00");
        assert_eq!(rfc_from_local("2026-12-30 08:00:00"), "2026-12-30T08:00:00Z");
        assert_eq!(rfc_from_local(""), "1970-01-01T00:00:00Z");
    }

    #[test]
    fn catatan_foto_upload_dan_cek_ulang() {
        let c = db_uji();
        assert!(!photo_uploaded(&c, "a.jpg"));
        mark_photo(&c, "a.jpg", 1234).unwrap();
        assert!(photo_uploaded(&c, "a.jpg"));
        // Unggah ulang (idempoten): tetap satu baris, catatan pertama dipertahankan.
        mark_photo(&c, "a.jpg", 1300).unwrap();
        let (n, bytes): (i64, i64) = c
            .query_row("SELECT COUNT(*), MAX(bytes) FROM photo_sync WHERE name='a.jpg'", [], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap();
        assert_eq!((n, bytes), (1, 1234));
    }

    #[test]
    fn daftar_antrean_berlabel_dan_status() {
        let c = db_uji();
        c.execute("INSERT INTO classes(id, name) VALUES (1, '7A')", []).unwrap();
        c.execute(
            "INSERT INTO patients(id, class_id, full_name, created_at) VALUES (1, 1, 'Budi', '2026-12-31 08:00:00')",
            [],
        )
        .unwrap();
        enqueue(&c, "patients", 1, "req-1").unwrap();
        mark_failed(&c, 1, "ditolak server").unwrap();
        let v = list_queue(&c, 10).unwrap();
        assert_eq!(v.len(), 1);
        assert_eq!(v[0]["label"], serde_json::json!("Budi"));
        assert_eq!(v[0]["table_label"], serde_json::json!("Pasien"));
        assert_eq!(v[0]["status"], serde_json::json!("FAILED"));
        // Galat kini berprefix kategori klasifikasi (pesan asli tetap utuh).
        let galat = v[0]["error"].as_str().unwrap_or_default();
        assert!(galat.starts_with('[') && galat.contains("ditolak server"), "{galat}");
        // Data belum pernah terkirim → tidak dianggap ada di Cloud.
        assert_eq!(v[0]["in_cloud"], serde_json::json!(false));
    }

    #[test]
    fn ulang_satu_dan_buang_antrean_tanpa_hilangkan_data_terkirim() {
        let c = db_uji();
        c.execute("INSERT INTO classes(id, name) VALUES (1, '7A')", []).unwrap();
        c.execute(
            "INSERT INTO patients(id, class_id, full_name, created_at) VALUES (1, 1, 'Budi', '2026-12-31 08:00:00')",
            [],
        )
        .unwrap();
        c.execute(
            "INSERT INTO patient_flags(id, patient_id, kind, created_at) VALUES (1, 1, 'ALLERGY', '2026-12-31 08:00:00')",
            [],
        )
        .unwrap();
        // Pasien sempat terkirim (ber-cloud_id); flag-nya belum.
        c.execute("UPDATE patients SET cloud_id='p-1' WHERE id=1", []).unwrap();
        enqueue(&c, "patients", 1, "req-p1").unwrap();
        enqueue(&c, "patient_flags", 1, "req-f1").unwrap();
        mark_failed(&c, 1, "ditolak").unwrap();

        // Retry satu baris: kembali PENDING & bersih dari galat.
        retry_one(&c, 1).unwrap();
        let (st, err): (String, Option<String>) = c
            .query_row("SELECT status, error FROM sync_queue WHERE id=1", [], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap();
        assert_eq!((st.as_str(), err.is_none()), ("PENDING", true));
        assert!(retry_one(&c, 99).is_err());

        // Buang entri pasien yang SUDAH terkirim: hanya antreannya dibuang.
        // Data lokal pasien + flag TETAP ADA — perbaikan laporan pengguna:
        // suntingan gagal sinkron + Hapus tidak boleh menghilangkan data.
        let ringkas = discard_one(&c, 1).unwrap();
        assert_eq!(ringkas["removed"], serde_json::json!(0));
        assert_eq!(ringkas["cloud"], serde_json::json!(0));
        let n: i64 = c.query_row("SELECT COUNT(*) FROM patients", [], |r| r.get(0)).unwrap();
        assert_eq!(n, 1);
        let n: i64 = c.query_row("SELECT COUNT(*) FROM patient_flags", [], |r| r.get(0)).unwrap();
        assert_eq!(n, 1);
        let n: i64 = c
            .query_row("SELECT COUNT(*) FROM sync_queue WHERE table_name = 'patients'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(n, 0);
        // Entri pasien sudah hilang → galat jelas, bukan diam-diam.
        assert!(discard_one(&c, 1).is_err());

        // Baris yang BELUM pernah terkirim (flag tanpa cloud_id): antrean
        // beserta datanya ikut dibuang — perilaku lama untuk data yang tak
        // pernah sampai ke Cloud tetap dipertahankan.
        let ringkas = discard_one(&c, 2).unwrap();
        assert_eq!(ringkas["removed"], serde_json::json!(1));
        let n: i64 = c.query_row("SELECT COUNT(*) FROM patient_flags", [], |r| r.get(0)).unwrap();
        assert_eq!(n, 0);
        let n: i64 = c.query_row("SELECT COUNT(*) FROM patients", [], |r| r.get(0)).unwrap();
        assert_eq!(n, 1);
    }
}
