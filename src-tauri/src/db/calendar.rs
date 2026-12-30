//! Kalender UKS: pengingat (kedaluwarsa obat, cek alat, kegiatan) dan hari libur.
//! Hari libur ikut dipakai modul jaga sehingga presensi tidak dihitung pada hari itu.
use rusqlite::{params, Connection};
use serde_json::{json, Value};

use super::{need_row, rows, settings};
use crate::{
    commands::Done,
    error::{biz, AppResult},
    utils::{args::Args, now_str, today_str},
};

pub fn list(c: &Connection, a: &Value) -> AppResult<Value> {
    let from = a.text("from").unwrap_or_else(today_str);
    let to = a.text("to").unwrap_or_else(|| from.clone());
    let warn_days = settings::get_int(c, "expiry_warning_days")?;
    Ok(json!({
        "from": from, "to": to,
        "events": rows(c,
            "SELECT id, date, title, kind, note, done FROM calendar_events
             WHERE date BETWEEN ?1 AND ?2 ORDER BY date, id", params![from, to])?,
        // Pengingat otomatis dari stok: obat mendekati kedaluwarsa.
        "expiring": rows(c,
            "SELECT i.name, b.expired_date, b.qty_remaining, i.unit FROM inventory_batches b
             JOIN inventory_items i ON i.id = b.item_id
             WHERE b.qty_remaining > 0 AND b.expired_date IS NOT NULL AND b.expired_date <> ''
               AND b.expired_date <= date(?1, '+' || ?2 || ' day')
             ORDER BY b.expired_date LIMIT 30", params![today_str(), warn_days])?,
        "holidays": rows(c, "SELECT date, note FROM duty_holidays ORDER BY date", [])?,
        "today": today_str(),
    }))
}

pub fn save(c: &Connection, a: &Value) -> AppResult<Done> {
    let date = a.need_text("date", "Tanggal")?;
    let title = a.need_text("title", "Judul")?;
    let kind = a.text("kind").unwrap_or_else(|| "REMINDER".into());
    if kind != "HOLIDAY" && kind != "REMINDER" {
        return biz("Jenis kalender harus pengingat atau hari libur");
    }
    let note = a.text("note");
    let id = match a.int("id") {
        Some(id) => {
            need_row(c, "SELECT id FROM calendar_events WHERE id = ?1", [id], "Agenda")?;
            c.execute(
                "UPDATE calendar_events SET date=?1, title=?2, kind=?3, note=?4 WHERE id=?5",
                params![date, title, kind, note, id],
            )?;
            id
        }
        None => {
            c.execute(
                "INSERT INTO calendar_events(date, title, kind, note, created_at) VALUES (?1,?2,?3,?4,?5)",
                params![date, title, kind, note, now_str()],
            )?;
            c.last_insert_rowid()
        }
    };
    // Hari libur juga menonaktifkan presensi jaga pada tanggal tersebut.
    // Cermin duty_holidays (v9) ikut dikawal: catat hapus lama dulu, tulis baru,
    // lalu antrekan — kalau tidak, libur hanya berubah di perangkat ini.
    let hid_lama: Option<i64> = c.query_row("SELECT id FROM duty_holidays WHERE date = ?1", [&date], |r| r.get(0)).ok();
    if let Some(hid) = hid_lama {
        let _ = crate::cloud::sync::enqueue_delete(c, "duty_holidays", hid, &crate::cloud::sync::new_request_id());
    }
    c.execute("DELETE FROM duty_holidays WHERE date = ?1", [&date])?;
    if kind == "HOLIDAY" {
        c.execute(
            "INSERT INTO duty_holidays(date, note) VALUES (?1, ?2) ON CONFLICT(date) DO UPDATE SET note = excluded.note",
            params![date, title],
        )?;
    } else {
        let still = rows(c, "SELECT id FROM calendar_events WHERE date = ?1 AND kind = 'HOLIDAY' AND id <> ?2", params![date, id])?;
        if !still.is_empty() {
            c.execute(
                "INSERT INTO duty_holidays(date, note) VALUES (?1, ?2) ON CONFLICT(date) DO UPDATE SET note = excluded.note",
                params![date, title],
            )?;
        }
    }
    if let Some(hid) = c.query_row("SELECT id FROM duty_holidays WHERE date = ?1", [&date], |r| r.get(0)).ok() {
        let _ = crate::cloud::sync::enqueue(c, "duty_holidays", hid, &crate::cloud::sync::new_request_id());
    }
    Done::ok(json!({ "id": id }), "calendar_events", Some(id), format!("Menyimpan agenda {title}"))
}

pub fn toggle(c: &Connection, a: &Value) -> AppResult<Done> {
    let id = a.need_int("id", "Agenda")?;
    need_row(c, "SELECT id FROM calendar_events WHERE id = ?1", [id], "Agenda")?;
    c.execute("UPDATE calendar_events SET done = 1 - done WHERE id = ?1", [id])?;
    Done::ok(json!(null), "calendar_events", Some(id), "Mengubah status agenda")
}

pub fn delete(c: &Connection, a: &Value) -> AppResult<Done> {
    let id = a.need_int("id", "Agenda")?;
    let ev = need_row(c, "SELECT date, title, kind FROM calendar_events WHERE id = ?1", [id], "Agenda")?;
    // Hapus keras kini dicatat ke antrean SEBELUM barisnya hilang (payload membawa
    // UUID Cloud); sebelumnya baris Cloud tidak pernah ikut terhapus dan agenda
    // yang dihapus "bangkit kembali" saat tarikan berikutnya.
    let _ = crate::cloud::sync::enqueue_delete(c, "calendar_events", id, &crate::cloud::sync::new_request_id());
    c.execute("DELETE FROM calendar_events WHERE id = ?1", [id])?;
    if ev["kind"] == "HOLIDAY" {
        let date = ev["date"].as_str().unwrap_or("");
        let left = rows(c, "SELECT id FROM calendar_events WHERE date = ?1 AND kind = 'HOLIDAY'", [date])?;
        if left.is_empty() {
            let hid: Option<i64> = c.query_row("SELECT id FROM duty_holidays WHERE date = ?1", [date], |r| r.get(0)).ok();
            if let Some(hid) = hid {
                let _ = crate::cloud::sync::enqueue_delete(c, "duty_holidays", hid, &crate::cloud::sync::new_request_id());
            }
            c.execute("DELETE FROM duty_holidays WHERE date = ?1", [date])?;
        }
    }
    Done::ok(
        json!(null),
        "calendar_events",
        Some(id),
        format!("Menghapus agenda {}", ev["title"].as_str().unwrap_or("")),
    )
}
