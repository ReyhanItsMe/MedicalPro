//! Koneksi SQLite, migrasi otomatis, dan pembantu query.
pub mod account;
pub mod assets;
pub mod calendar;
pub mod cash;
pub mod checklist;
pub mod contacts;
pub mod duty;
pub mod flags;
pub mod inventory;
pub mod letters;
pub mod notify;
pub mod patients;
pub mod rab;
pub mod report;
pub mod shopping;
pub mod settings;
pub mod stats;

use std::path::Path;

use rusqlite::{types::ValueRef, Connection, OptionalExtension, Params};
use serde_json::{Map, Value};

use crate::error::{biz, AppResult};

/// Urutan migrasi. JANGAN mengubah entri lama: tambahkan entri baru agar backup
/// versi lama tetap bisa dipulihkan lalu dinaikkan versinya.
const MIGRATIONS: &[&str] = &[
    include_str!("schema_v1.sql"),
    include_str!("schema_v2.sql"),
    include_str!("schema_v3.sql"),
    include_str!("schema_v4.sql"),
    include_str!("schema_v5.sql"),
    include_str!("schema_v6.sql"),
    include_str!("schema_v7.sql"),
    include_str!("schema_v8.sql"),
    include_str!("schema_v9.sql"),
    include_str!("schema_v10.sql"),
    include_str!("schema_v11.sql"),
    include_str!("schema_v12.sql"),
    include_str!("schema_v13.sql"),
];

pub fn open(path: &Path) -> AppResult<Connection> {
    let mut c = Connection::open(path)?;
    c.busy_timeout(std::time::Duration::from_secs(5))?;
    c.pragma_update(None, "journal_mode", "WAL")?;
    c.pragma_update(None, "foreign_keys", "ON")?;
    // Performa perangkat kelas bawah: WAL tetap aman, tanpa fsync tiap transaksi.
    // cache_size -16000 = 16 MB page cache, temp_store MEMORY = tabel sementara di RAM.
    c.pragma_update(None, "synchronous", "NORMAL")?;
    c.pragma_update(None, "temp_store", "MEMORY")?;
    c.pragma_update(None, "cache_size", -16000)?;
    migrate(&mut c)?;
    Ok(c)
}

pub fn migrate(c: &mut Connection) -> AppResult<()> {
    let v: i64 = c.pragma_query_value(None, "user_version", |r| r.get(0))?;
    let v = usize::try_from(v).unwrap_or(usize::MAX);
    if v > MIGRATIONS.len() {
        return biz("Data sekolah ini dibuat oleh versi MedicalPro yang lebih baru. Perbarui aplikasi terlebih dahulu.");
    }
    for (i, sql) in MIGRATIONS.iter().enumerate().skip(v) {
        let tx = c.transaction()?;
        tx.execute_batch(sql)?;
        tx.pragma_update(None, "user_version", (i + 1) as i64)?;
        tx.commit()?;
    }
    Ok(())
}

/// (khusus uji) Menjalankan migrasi hanya sampai versi tertentu — mensimulasikan
/// database perangkat lama tanpa menjalankan ALTER dua kali.
#[cfg(test)]
pub(crate) fn migrate_hingga(c: &mut Connection, hingga: usize) -> AppResult<()> {
    for (i, sql) in MIGRATIONS.iter().enumerate().take(hingga) {
        let tx = c.transaction()?;
        tx.execute_batch(sql)?;
        tx.pragma_update(None, "user_version", (i + 1) as i64)?;
        tx.commit()?;
    }
    Ok(())
}

/// Batas atas eksklusif untuk filter tanggal: `to` + 1 hari.
/// Dipakai agar query memakai index (`kolom >= ?1 AND kolom < ?2`) alih-alih
/// membungkus kolom dengan `date()`, yang membuat index tidak terpakai.
pub fn upper_bound(to: &str) -> String {
    chrono::NaiveDate::parse_from_str(to.trim(), "%Y-%m-%d")
        .map(|d| (d + chrono::Duration::days(1)).format("%Y-%m-%d").to_string())
        .unwrap_or_else(|_| to.trim().to_string())
}

/// Membulatkan nilai desimal agar tidak ada artefak floating-point di UI/ekspor.
///
/// `temperature` dibulatkan ke 1 desimal (suhu tubuh), nilai lain ke 6 desimal —
/// cukup untuk menghapus sisa hitungan seperti `34.5000000004` tanpa merusak
/// presisi jumlah stok.
fn tidy_decimals(row: &mut Map<String, Value>) {
    for (key, v) in row.iter_mut() {
        let Some(raw) = v.as_f64() else { continue };
        if !raw.is_finite() {
            continue;
        }
        let scale = if key == "temperature" { 10.0 } else { 1_000_000.0 };
        let rounded = (raw * scale).round() / scale;
        if (rounded - raw).abs() > f64::EPSILON {
            *v = serde_json::json!(rounded);
        }
    }
}

/// Menjalankan query dan memetakan tiap baris menjadi objek JSON sesuai nama kolom.
pub fn rows(c: &Connection, sql: &str, p: impl Params) -> AppResult<Vec<Value>> {
    let mut st = c.prepare_cached(sql)?;
    let names: Vec<String> = st.column_names().map(str::to_string).collect();
    let mut rs = st.query(p)?;
    let mut out = Vec::new();
    while let Some(r) = rs.next()? {
        let mut m = Map::new();
        for (i, n) in names.iter().enumerate() {
            let v = match r.get_ref(i)? {
                ValueRef::Integer(x) => x.into(),
                ValueRef::Real(x) => x.into(),
                ValueRef::Text(t) => String::from_utf8_lossy(t).into_owned().into(),
                ValueRef::Null | ValueRef::Blob(_) => Value::Null,
            };
            m.insert(n.clone(), v);
        }
        tidy_decimals(&mut m);
        out.push(Value::Object(m));
    }
    Ok(out)
}

pub fn row(c: &Connection, sql: &str, p: impl Params) -> AppResult<Option<Value>> {
    Ok(rows(c, sql, p)?.into_iter().next())
}

pub fn need_row(c: &Connection, sql: &str, p: impl Params, what: &str) -> AppResult<Value> {
    row(c, sql, p)?.map_or_else(|| biz(format!("{what} tidak ditemukan")), Ok)
}

pub fn int(c: &Connection, sql: &str, p: impl Params) -> AppResult<i64> {
    Ok(c.query_row(sql, p, |r| r.get::<_, Option<i64>>(0)).optional()?.flatten().unwrap_or(0))
}
