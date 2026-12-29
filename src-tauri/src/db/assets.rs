//! Alat medis UKS: tabung oksigen, oximeter, tensimeter, dan alat lain yang
//! ketersediaannya perlu dipantau (bukan barang habis pakai di inventaris).
use rusqlite::{params, Connection};
use serde_json::{json, Value};

use super::{need_row, rows};
use crate::{
    commands::Done,
    error::{biz, AppResult},
    utils::{args::Args, now_str},
};

const KINDS: [&str; 3] = ["OKSIGEN", "ALAT", "LAIN"];

pub fn list(c: &Connection) -> AppResult<Vec<Value>> {
    rows(
        c,
        "SELECT id, name, kind, qty, unit, min_qty, capacity_note, location, note, last_checked_at, updated_at,
           CASE WHEN qty <= 0 THEN 2 WHEN qty < min_qty THEN 1 ELSE 0 END AS status
         FROM medical_assets WHERE is_active = 1 ORDER BY status DESC, kind, name COLLATE NOCASE",
        [],
    )
}

pub fn save(c: &Connection, a: &Value) -> AppResult<Done> {
    let name = a.need_text("name", "Nama alat")?;
    let kind = a.text("kind").unwrap_or_else(|| "ALAT".into());
    if !KINDS.contains(&kind.as_str()) {
        return biz("Jenis alat harus OKSIGEN, ALAT, atau LAIN");
    }
    let qty = a.get("qty").and_then(Value::as_f64).unwrap_or(0.0);
    if qty < 0.0 {
        return biz("Jumlah tidak boleh negatif");
    }
    let min = a.get("min_qty").and_then(Value::as_f64).unwrap_or(1.0).max(0.0);
    let unit = a.text("unit").unwrap_or_else(|| "unit".into());
    let (cap, loc, note) = (a.text("capacity_note"), a.text("location"), a.text("note"));
    let id = match a.int("id") {
        Some(id) => {
            need_row(c, "SELECT id FROM medical_assets WHERE id = ?1", [id], "Alat medis")?;
            c.execute(
                "UPDATE medical_assets SET name=?1, kind=?2, qty=?3, unit=?4, min_qty=?5, capacity_note=?6,
                   location=?7, note=?8, last_checked_at=?9, updated_at=?9 WHERE id=?10",
                params![name, kind, qty, unit, min, cap, loc, note, now_str(), id],
            )?;
            id
        }
        None => {
            c.execute(
                "INSERT INTO medical_assets(name, kind, qty, unit, min_qty, capacity_note, location, note,
                   last_checked_at, updated_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?9)",
                params![name, kind, qty, unit, min, cap, loc, note, now_str()],
            )?;
            c.last_insert_rowid()
        }
    };
    Done::ok(json!({ "id": id }), "medical_assets", Some(id), format!("Menyimpan alat medis {name}"))
}

/// Menambah/mengurangi isi alat, atau menetapkan angkanya langsung (`qty`),
/// sehingga pengguna bisa mengetik 2000 ml tanpa menekan tombol 2000 kali.
pub fn adjust(c: &Connection, a: &Value) -> AppResult<Done> {
    let id = a.need_int("id", "Alat medis")?;
    let row = need_row(c, "SELECT name, qty FROM medical_assets WHERE id = ?1", [id], "Alat medis")?;
    let before = row["qty"].as_f64().unwrap_or(0.0);
    let after = match a.get("qty").and_then(Value::as_f64) {
        Some(v) => v,
        None => {
            let delta = a.get("delta").and_then(Value::as_f64).unwrap_or(0.0);
            if delta == 0.0 {
                return biz("Jumlah perubahan tidak boleh nol");
            }
            before + delta
        }
    };
    if after < 0.0 {
        return biz("Jumlah tidak boleh negatif");
    }
    let after = (after * 1000.0).round() / 1000.0;
    c.execute(
        "UPDATE medical_assets SET qty=?1, last_checked_at=?2, updated_at=?2 WHERE id=?3",
        params![after, now_str(), id],
    )?;
    let name = row["name"].as_str().unwrap_or("");
    Done::ok(
        json!({ "qty": after }),
        "medical_assets",
        Some(id),
        format!("Mengubah isi {name}: {before} -> {after}"),
    )
}

pub fn delete(c: &Connection, a: &Value) -> AppResult<Done> {
    let id = a.need_int("id", "Alat medis")?;
    let row = need_row(c, "SELECT name FROM medical_assets WHERE id = ?1", [id], "Alat medis")?;
    c.execute("UPDATE medical_assets SET is_active = 0 WHERE id = ?1", [id])?;
    Done::ok(
        json!(null),
        "medical_assets",
        Some(id),
        format!("Menghapus alat medis {}", row["name"].as_str().unwrap_or("")),
    )
}
