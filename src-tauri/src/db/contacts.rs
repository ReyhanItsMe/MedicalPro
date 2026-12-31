//! Kontak darurat sekolah. Dipakai di halaman Pengaturan, detail pasien, dan
//! riwayat kunjungan untuk memanggil guru/pembimbing/ambulans dengan satu ketukan.
use rusqlite::{params, Connection};
use serde_json::{json, Value};

use super::{need_row, rows};
use crate::{
    commands::Done,
    error::{biz, AppResult},
    utils::{args::Args, now_str},
};

/// Hanya nomor, spasi, tanda hubung, dan awalan `+` yang diterima.
fn clean_phone(raw: &str) -> AppResult<String> {
    let digits: String = raw
        .chars()
        .filter(|c| c.is_ascii_digit() || *c == '+' || *c == '-' || *c == ' ')
        .collect();
    let n = digits.chars().filter(char::is_ascii_digit).count();
    if !(6..=18).contains(&n) {
        return biz("Nomor telepon harus berisi 6–18 angka");
    }
    Ok(digits.trim().to_string())
}

pub fn list(c: &Connection) -> AppResult<Vec<Value>> {
    rows(
        c,
        "SELECT id, name, role, channel, phone, note, is_active, sort_order
         FROM emergency_contacts WHERE is_active = 1 ORDER BY sort_order, id",
        [],
    )
}

pub fn save(c: &Connection, a: &Value) -> AppResult<Done> {
    let name = a.need_text("name", "Nama kontak")?;
    let phone = clean_phone(&a.need_text("phone", "Nomor telepon")?)?;
    let channel = a.text("channel").unwrap_or_else(|| "CALL".into());
    if channel != "WA" && channel != "CALL" {
        return biz("Jalur kontak harus WhatsApp atau telepon");
    }
    let (role, note) = (a.text("role"), a.text("note"));
    let sort = a.int("sort_order").unwrap_or(99);
    let id = match a.int("id") {
        Some(id) => {
            need_row(c, "SELECT id FROM emergency_contacts WHERE id = ?1", [id], "Kontak")?;
            c.execute(
                "UPDATE emergency_contacts SET name=?1, role=?2, channel=?3, phone=?4, note=?5, sort_order=?6, is_active=1 WHERE id=?7",
                params![name, role, channel, phone, note, sort, id],
            )?;
            id
        }
        None => {
            c.execute(
                "INSERT INTO emergency_contacts(name, role, channel, phone, note, sort_order, created_at)
                 VALUES (?1,?2,?3,?4,?5,?6,?7)",
                params![name, role, channel, phone, note, sort, now_str()],
            )?;
            c.last_insert_rowid()
        }
    };
    Done::ok(json!({ "id": id }), "emergency_contacts", Some(id), format!("Menyimpan kontak darurat {name}"))
}

pub fn delete(c: &Connection, a: &Value) -> AppResult<Done> {
    let id = a.need_int("id", "Kontak")?;
    let row = need_row(c, "SELECT name FROM emergency_contacts WHERE id = ?1", [id], "Kontak")?;
    let _ = crate::cloud::sync::enqueue_delete(c, "emergency_contacts", id, &crate::cloud::sync::new_request_id());
    c.execute("DELETE FROM emergency_contacts WHERE id = ?1", [id])?;
    Done::ok(
        json!(null),
        "emergency_contacts",
        Some(id),
        format!("Menghapus kontak darurat {}", row["name"].as_str().unwrap_or("")),
    )
}
