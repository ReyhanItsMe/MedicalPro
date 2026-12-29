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
//! Pemetaan kolom: Cloud menyimpan kunci relasi sebagai `<nama>_local_id`
//! (`patients.class_local_id`), sedangkan SQLite memakai `<nama>_id`
//! (`patients.class_id`). Semua konversi terjadi di satu tempat ini.

use rusqlite::{params, Connection};
use serde_json::{Map, Value};

use crate::{
    db,
    error::AppResult,
    utils::{fmt, now, now_str, random_token},
};

/// Batas percobaan sebelum satu baris antrean dinyatakan gagal permanen.
pub const MAX_ATTEMPTS: i64 = 5;
/// Jeda dasar backoff (detik): 15s, 30s, 60s, 120s, lalu menyerah.
const RETRY_BASE_SECS: i64 = 15;
/// Batas atas jeda backoff agar antrean tidak "tertidur" terlalu lama (15 menit).
const RETRY_MAX_SECS: i64 = 900;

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

/// Membaca satu baris lokal sebagai JSON (hanya untuk tabel pada daftar putih).
pub fn row_payload(c: &Connection, table: &str, id: i64) -> Option<Value> {
    if !mirrored(table) {
        return None;
    }
    db::row(c, &format!("SELECT * FROM {table} WHERE id = ?1"), [id]).ok().flatten()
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
pub fn mark_failed(c: &Connection, id: i64, err: &str) -> AppResult<()> {
    c.execute(
        "UPDATE sync_queue SET status='FAILED', attempts = attempts + 1, error = ?2, next_retry_at = NULL WHERE id = ?1",
        params![id, err],
    )?;
    Ok(())
}

/// Membuang antrean yang sudah terkirim agar database tidak menggelembung.
pub fn prune(c: &Connection) -> AppResult<()> {
    c.execute("DELETE FROM sync_queue WHERE status='SENT'", [])?;
    Ok(())
}

// ---- Konversi baris lokal → baris Cloud ---------------------------------

/// Mengubah satu baris SQLite menjadi baris PostgREST:
/// * `id` (integer) → `local_id`, karena `id` di Cloud adalah UUID milik server;
/// * `class_id` → `class_local_id`, `patient_id` → `patient_local_id`, dst.;
/// * `is_deleted` → `deleted_at` (NULL bila aktif);
/// * `school_id` selalu diisi dari sesi.
pub fn cloud_row(local: &Value, school_id: &str) -> Option<Value> {
    let src = local.as_object()?;
    let mut out = Map::new();
    out.insert("school_id".into(), Value::String(school_id.to_string()));
    let deleted = src.get("is_deleted").and_then(Value::as_i64).unwrap_or(0) != 0;
    for (k, v) in src {
        match k.as_str() {
            "id" => {
                out.insert("local_id".into(), v.clone());
            }
            "is_deleted" => {
                out.insert("deleted_at".into(), if deleted { Value::String(now_str()) } else { Value::Null });
            }
            "created_at" | "updated_at" if v.is_string() => {
                let s = v.as_str().unwrap_or_default();
                out.insert(k.clone(), Value::String(rfc3339(s)));
            }
            other if other.ends_with("_id") => {
                let base = other.trim_end_matches("_id");
                out.insert(format!("{base}_local_id"), v.clone());
            }
            other => {
                out.insert(other.to_string(), v.clone());
            }
        }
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

/// Menerapkan baris Cloud ke tabel lokal dengan kunci `id = local_id`.
/// Hanya kolom yang dikenal SQLite yang dipakai, jadi perubahan skema Cloud yang
/// lebih baru tidak pernah merusak database lokal.
pub fn apply_rows(c: &mut Connection, table: &str, rows: &[Value]) -> AppResult<usize> {
    if !mirrored(table) || rows.is_empty() {
        return Ok(0);
    }
    let cols = local_columns(c, table)?;
    let has = |name: &str| cols.iter().any(|c| c == name);
    let tx = c.transaction()?;
    let mut applied = 0usize;
    for r in rows {
        let Some(obj) = r.as_object() else { continue };
        let Some(local_id) = obj.get("local_id").and_then(Value::as_i64) else { continue };
        let mut names: Vec<String> = vec!["id".into()];
        let mut values: Vec<rusqlite::types::Value> = vec![rusqlite::types::Value::Integer(local_id)];
        for (k, v) in obj {
            let key = match k.as_str() {
                "id" | "school_id" | "local_id" | "user_id" => continue,
                "deleted_at" => {
                    if has("is_deleted") {
                        names.push("is_deleted".into());
                        values.push(rusqlite::types::Value::Integer(i64::from(!v.is_null())));
                    }
                    continue;
                }
                other => other
                    .strip_suffix("_local_id")
                    .map_or_else(|| other.to_string(), |base| format!("{base}_id")),
            };
            if !has(&key) {
                continue;
            }
            let value = match (key.as_str(), v) {
                ("created_at" | "updated_at" | "check_in_at" | "check_out_at" | "sent_at", Value::String(s)) => {
                    rusqlite::types::Value::Text(local_stamp(s))
                }
                _ => to_sql(v),
            };
            names.push(key);
            values.push(value);
        }
        let placeholders = (1..=names.len()).map(|i| format!("?{i}")).collect::<Vec<_>>().join(",");
        let updates = names
            .iter()
            .skip(1)
            .map(|n| format!("{n} = excluded.{n}"))
            .collect::<Vec<_>>()
            .join(", ");
        let sql = format!(
            "INSERT INTO {table}({}) VALUES ({placeholders}) ON CONFLICT(id) DO UPDATE SET {updates}",
            names.join(",")
        );
        if tx.execute(&sql, rusqlite::params_from_iter(values)).is_ok() {
            applied += 1;
        }
    }
    tx.commit()?;
    Ok(applied)
}

/// Query PostgREST untuk menarik baris satu tabel sejak `since` (RFC3339).
pub fn pull_query(table: &str, school_id: &str, since: &str, limit: i64) -> String {
    format!(
        "{table}?select=*&school_id=eq.{school_id}&{stamp}=gt.{since}&order={stamp}.asc&limit={limit}",
        stamp = stamp_column(table),
        limit = limit.clamp(1, 1000)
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
    fn konversi_baris_lokal_ke_cloud() {
        let local = json!({
            "id": 7, "full_name": "Siti", "class_id": 3, "is_deleted": 1,
            "created_at": "2026-12-29 08:00:00", "qr_code": "P-7"
        });
        let row = cloud_row(&local, "school-1").unwrap();
        assert_eq!(row["local_id"], 7);
        assert_eq!(row["class_local_id"], 3);
        assert!(row["class_id"].is_null());
        assert_eq!(row["deleted_at"].as_str().unwrap().len(), 19);
        assert_eq!(row["created_at"], "2026-12-29T08:00:00Z");
        assert_eq!(row["school_id"], "school-1");
    }

    #[test]
    fn stempel_cloud_kembali_ke_format_lokal() {
        assert_eq!(local_stamp("2026-12-29T08:00:00.123+00:00"), "2026-12-29 08:00:00");
        assert_eq!(local_stamp("2026-12-29T08:00:00Z"), "2026-12-29 08:00:00");
    }

    #[test]
    fn query_tarik_memakai_stempel_yang_benar() {
        let q = pull_query("audit_logs", "s1", "2026-01-01T00:00:00Z", 5000);
        assert!(q.contains("created_at=gt."), "{q}");
        assert!(q.contains("limit=1000"), "{q}");
        let q = pull_query("patients", "s1", "2026-01-01T00:00:00Z", 10);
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
