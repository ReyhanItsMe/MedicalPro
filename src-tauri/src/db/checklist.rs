//! Ceklis harian kesiapan UKS & P3K: satu baris per tanggal, diisi petugas pagi.
//! Daftar butir tetap (dibangun di kode) supaya rekap antar perangkat konsisten.
use rusqlite::{params, Connection};
use serde_json::{json, Map, Value};

use super::rows;
use crate::{
    commands::Done,
    error::AppResult,
    utils::{args::Args, now_str, today_str},
};

/// Butir ceklis harian: (kunci, label) — kunci stabil (jangan diubah), label bebas.
pub const ITEMS: &[(&str, &str)] = &[
    ("sprei", "Kebersihan sprei & kasur perawatan"),
    ("p3k_kelas", "Kotak P3K di kelas terisi lengkap"),
    ("tandu", "Tandu & ruang perawatan siap pakai"),
    ("termometer", "Termometer berfungsi normal"),
    ("tensi", "Alat tensi darah berfungsi normal"),
    ("air_hangat", "Air hangat & gelas tersedia"),
    ("obat", "Obat esensial cukup & tidak kedaluwarsa"),
    ("bersih", "Lantai, meja & tempat sampah UKS bersih"),
];

/// Ceklis hari ini: selalu mengembalikan objek (belum diisi = semua `false`).
pub fn today(c: &Connection, _a: &Value) -> AppResult<Value> {
    let d = today_str();
    let baris = rows(c, "SELECT * FROM daily_checklists WHERE date = ?1", [&d])?
        .into_iter()
        .next();
    Ok(sejikan(&d, baris))
}

pub fn list(c: &Connection, a: &Value) -> AppResult<Value> {
    let from = a.text("from").unwrap_or_else(today_str);
    let to = a.text("to").unwrap_or_else(|| from.clone());
    Ok(json!({
        "items": ITEMS.iter().map(|(k, l)| json!({ "key": k, "label": l })).collect::<Vec<_>>(),
        "entries": rows(
            c,
            "SELECT * FROM daily_checklists WHERE date BETWEEN ?1 AND ?2 ORDER BY date DESC LIMIT 120",
            params![from, to],
        )?,
    }))
}

pub fn save(c: &Connection, a: &Value) -> AppResult<Done> {
    let date = a.text("date").unwrap_or_else(today_str);
    if crate::utils::parse_date(&date).is_err() {
        return crate::error::biz("Format tanggal tidak valid");
    }
    // Normalisasi: hanya kunci dikenal yang disimpan, nilai boolean.
    let mut items: Map<String, Value> = Map::new();
    for (k, _) in ITEMS {
        items.insert((*k).into(), json!(a[k].as_bool().unwrap_or(false)));
    }
    let notes = a.text("notes").unwrap_or_default();
    let checked_by = a.text("checked_by").unwrap_or_default();
    let sudah: Option<i64> = c.query_row("SELECT id FROM daily_checklists WHERE date = ?1", [&date], |r| r.get(0)).ok();
    let terisi = items.values().filter(|v| v.as_bool() == Some(true)).count();
    let id = match sudah {
        Some(id) => {
            c.execute(
                "UPDATE daily_checklists SET items=?1, notes=?2, checked_by=?3 WHERE id=?4",
                params![Value::Object(items).to_string(), notes, checked_by, id],
            )?;
            id
        }
        None => {
            c.execute(
                "INSERT INTO daily_checklists(date, items, notes, checked_by, created_at) VALUES (?1,?2,?3,?4,?5)",
                params![date, Value::Object(items).to_string(), notes, checked_by, now_str()],
            )?;
            c.last_insert_rowid()
        }
    };
    Done::ok(
        json!({ "id": id, "date": date }),
        "daily_checklists",
        Some(id),
        format!("Ceklis harian {date}: {terisi}/{} butir siap", ITEMS.len()),
    )
}

fn sejikan(date: &str, baris: Option<Value>) -> Value {
    let mut out = json!({
        "date": date,
        "items": {},
        "notes": "",
        "checked_by": "",
        "created_at": Value::Null,
    });
    let Some(b) = baris else { return out };
    if let Ok(m) = serde_json::from_str::<Map<String, Value>>(b["items"].as_str().unwrap_or("{}")) {
        out["items"] = Value::Object(m);
    }
    out["notes"] = b["notes"].clone();
    out["checked_by"] = b["checked_by"].clone();
    out["created_at"] = b["created_at"].clone();
    out
}

#[cfg(test)]
mod uji {
    use super::*;
    use rusqlite::Connection;

    fn db() -> Connection {
        let mut c = Connection::open_in_memory().unwrap();
        crate::db::migrate(&mut c).unwrap();
        c
    }

    #[test]
    fn simpan_dan_perbarui_satu_baris_per_tanggal() {
        let c = db();
        save(&c, &json!({ "checked_by": "Rina", "sprei": true, "tandu": true })).unwrap();
        let t = today(&c, &json!({})).unwrap();
        assert_eq!(t["checked_by"], json!("Rina"));
        assert_eq!(t["items"]["sprei"], json!(true));
        assert_eq!(t["items"]["termometer"], json!(false));
        // Simpan ulang tanggal yang sama: baris tidak bertambah, nilai berubah.
        save(&c, &json!({ "termometer": true, "sprei": false })).unwrap();
        let n: i64 = c.query_row("SELECT COUNT(*) FROM daily_checklists", [], |r| r.get(0)).unwrap();
        assert_eq!(n, 1);
        let t = today(&c, &json!({})).unwrap();
        assert_eq!(t["items"]["termometer"], json!(true));
        assert_eq!(t["items"]["sprei"], json!(false));
        // Butir tak dikenal diabaikan.
        save(&c, &json!({ "ngawur": true })).unwrap();
        let raw: String = c.query_row("SELECT items FROM daily_checklists LIMIT 1", [], |r| r.get(0)).unwrap();
        assert!(!raw.contains("ngawur"));
    }
}
