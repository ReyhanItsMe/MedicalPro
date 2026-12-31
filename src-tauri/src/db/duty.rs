//! Jadwal jaga, presensi QR, dan sanksi bertingkat.
use std::path::Path;

use chrono::{Datelike, Duration, NaiveDate, NaiveDateTime, NaiveTime};
use rusqlite::{params, Connection};
use serde_json::{json, Value};

use super::{int, need_row, row, rows, settings};
use crate::{
    commands::Done,
    error::{biz, AppResult},
    utils::{args::Args, fmt, image, now, now_str, parse_date, parse_dt, today_str},
};

/// Relawan yang wajib hadir pada ?1 (tanggal) / ?2 (hari 1-7): jadwal rutin + pengganti tukar shift.
const ROSTER: &str = "
SELECT v.id AS volunteer_id, v.full_name, v.qr_code, r.start_time, r.end_time, r.created_at, r.replaces,
       a.status, a.scanned_at, a.note, a.is_auto, a.swap_with_id, w.full_name AS swap_with_name
FROM (
  SELECT s.volunteer_id, s.start_time, s.end_time, s.created_at, NULL AS replaces
  FROM duty_schedules s WHERE s.day_of_week = ?2
  UNION ALL
  SELECT x.swap_with_id, s.start_time, s.end_time, s.created_at, o.full_name
  FROM duty_attendances x
  JOIN duty_schedules s ON s.volunteer_id = x.volunteer_id AND s.day_of_week = ?2
  JOIN volunteers o ON o.id = x.volunteer_id
  WHERE x.date = ?1 AND x.status = 'SWAPPED' AND x.swap_with_id IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM duty_schedules d WHERE d.volunteer_id = x.swap_with_id AND d.day_of_week = ?2)
) r
JOIN volunteers v ON v.id = r.volunteer_id AND v.is_active = 1
LEFT JOIN duty_attendances a ON a.volunteer_id = v.id AND a.date = ?1
LEFT JOIN volunteers w ON w.id = a.swap_with_id
GROUP BY v.id ORDER BY r.start_time, v.full_name";

fn roster(c: &Connection, d: NaiveDate) -> AppResult<Vec<Value>> {
    rows(c, ROSTER, params![d.to_string(), d.weekday().number_from_monday()])
}

fn time(s: &str) -> AppResult<NaiveTime> {
    NaiveTime::parse_from_str(s, "%H:%M").or_else(|_| biz(format!("Format jam tidak valid: {s}")))
}

/// (kunci periode, tanggal awal, tanggal akhir) sesuai aturan reset di Pengaturan.
fn period(c: &Connection, d: NaiveDate) -> AppResult<(String, String, String)> {
    let y = d.year();
    Ok(match settings::get(c, "sanction_reset_period")?.as_str() {
        "semester" if d.month() >= 7 => (format!("{y}-ganjil"), format!("{y}-07-01"), format!("{y}-12-31")),
        "semester" => (format!("{y}-genap"), format!("{y}-01-01"), format!("{y}-06-30")),
        "manual" => ("manual".into(), "0000-01-01".into(), "9999-12-31".into()),
        _ => {
            let m = format!("{y}-{:02}", d.month());
            (m.clone(), format!("{m}-01"), format!("{m}-31"))
        }
    })
}

/// Menyelaraskan sanksi dengan jumlah ABSENT pada periode tanggal `d`. Izin dan tukar
/// shift tidak dihitung; sanksi berlebih dihapus bila absen dikoreksi.
fn recompute(c: &Connection, vol: i64, d: NaiveDate) -> AppResult<()> {
    let (key, from, to) = period(c, d)?;
    let n = int(
        c,
        "SELECT COUNT(*) FROM duty_attendances WHERE volunteer_id=?1 AND status='ABSENT' AND cleared=0 AND date BETWEEN ?2 AND ?3",
        params![vol, from, to],
    )?;
    for r in crate::db::rows(c, "SELECT id FROM sanction_logs WHERE volunteer_id=?1 AND period_key=?2 AND archived=0 AND absence_count > ?3", params![vol, key, n])? {
        if let Some(sid) = r["id"].as_i64() {
            let _ = crate::cloud::sync::enqueue_delete(c, "sanction_logs", sid, &crate::cloud::sync::new_request_id());
        }
    }
    c.execute(
        "DELETE FROM sanction_logs WHERE volunteer_id=?1 AND period_key=?2 AND archived=0 AND absence_count > ?3",
        params![vol, key, n],
    )?;
    let have = int(
        c,
        "SELECT COALESCE(MAX(absence_count),0) FROM sanction_logs WHERE volunteer_id=?1 AND period_key=?2 AND archived=0",
        params![vol, key],
    )?;
    for i in have + 1..=n {
        let (level, k) = match i {
            1 => ("LIGHT", "sanction_light_text"),
            2 => ("MEDIUM", "sanction_medium_text"),
            _ => ("HEAVY", "sanction_heavy_text"),
        };
        c.execute(
            "INSERT INTO sanction_logs(volunteer_id, period_key, absence_count, level, sanction_text, created_at) VALUES (?1,?2,?3,?4,?5,?6)",
            params![vol, key, i, level, settings::get(c, k)?, now_str()],
        )?;
        let _ = crate::cloud::sync::enqueue(c, "sanction_logs", c.last_insert_rowid(), &crate::cloud::sync::new_request_id());
    }
    Ok(())
}

/// Dipakai saat periode reset diganti: sanksi periode lama diarsipkan lalu dihitung ulang.
pub fn recompute_all(c: &Connection) -> AppResult<()> {
    let today = now().date();
    let (key, ..) = period(c, today)?;
    c.execute("UPDATE sanction_logs SET archived=1, resolved=1 WHERE archived=0 AND period_key <> ?1", [key])?;
    for v in rows(c, "SELECT id FROM volunteers", [])? {
        recompute(c, v["id"].as_i64().unwrap_or(0), today)?;
    }
    Ok(())
}

fn is_holiday(c: &Connection, d: &str) -> AppResult<bool> {
    Ok(int(c, "SELECT COUNT(*) FROM duty_holidays WHERE date=?1", [d])? > 0)
}

/// Menandai ABSENT otomatis setelah batas waktu lewat. Hanya hari ketika aplikasi Host
/// pernah aktif yang dinilai, supaya libur panjang tidak menjatuhkan sanksi massal.
/// Mengembalikan jumlah absen baru.
pub fn evaluate(c: &Connection, at: NaiveDateTime) -> AppResult<usize> {
    let today = at.date();
    let hari_baru = c.execute("INSERT OR IGNORE INTO duty_active_days(date) VALUES (?1)", [today.to_string()])?;
    // Tabel ini kini cermin Cloud (v9). Timer latar belakang tidak lewat dispatcher
    // `Done`, jadi baris hari aktif yang baru diantrekan manual di sini.
    if hari_baru > 0 {
        if let Ok(aid) = c.query_row("SELECT id FROM duty_active_days WHERE date = ?1", [today.to_string()], |r| r.get::<_, i64>(0)) {
            let _ = crate::cloud::sync::enqueue(c, "duty_active_days", aid, &crate::cloud::sync::new_request_id());
        }
    }
    let limit = settings::get_int(c, "absent_after_minutes")?;
    let since = (today - Duration::days(14)).to_string();
    let days = rows(
        c,
        "SELECT date FROM duty_active_days WHERE date BETWEEN ?1 AND ?2 AND date NOT IN (SELECT date FROM duty_holidays) ORDER BY date",
        params![since, today.to_string()],
    )?;
    let mut added = 0;
    for day in days {
        let d = parse_date(day["date"].as_str().unwrap_or(""))?;
        for r in roster(c, d)? {
            if !r["status"].is_null() {
                continue;
            }
            let start = d.and_time(time(r["start_time"].as_str().unwrap_or(""))?);
            // Jadwal yang baru dibuat setelah jam mulai tidak berlaku surut.
            let created = parse_dt(r["created_at"].as_str().unwrap_or(""))?;
            if created > start || at <= start + Duration::minutes(limit) {
                continue;
            }
            let vol = r["volunteer_id"].as_i64().unwrap_or(0);
            c.execute(
                "INSERT INTO duty_attendances(volunteer_id, date, status, is_auto, note) VALUES (?1,?2,'ABSENT',1,'Tidak scan sampai batas waktu')",
                params![vol, d.to_string()],
            )?;
            recompute(c, vol, d)?;
            added += 1;
        }
    }
    Ok(added)
}

pub fn day(c: &Connection, a: &Value) -> AppResult<Value> {
    let d = a.text("date").map_or_else(|| Ok(now().date()), |s| parse_date(&s))?;
    let (key, from, to) = period(c, d)?;
    let mut list = roster(c, d)?;
    for r in &mut list {
        r["absence_count"] = json!(int(
            c,
            "SELECT COUNT(*) FROM duty_attendances WHERE volunteer_id=?1 AND status='ABSENT' AND cleared=0 AND date BETWEEN ?2 AND ?3",
            params![r["volunteer_id"].as_i64(), from, to],
        )?);
    }
    Ok(json!({
        "date": d.to_string(),
        "day_of_week": d.weekday().number_from_monday(),
        "is_holiday": is_holiday(c, &d.to_string())?,
        "period_key": key,
        "roster": list,
    }))
}

pub fn volunteers(c: &Connection) -> AppResult<Vec<Value>> {
    let mut list = rows(
        c,
        "SELECT v.*, c.name AS class_name FROM volunteers v LEFT JOIN patients p ON p.id = v.patient_id
         LEFT JOIN classes c ON c.id = p.class_id WHERE v.is_active = 1 ORDER BY v.full_name COLLATE NOCASE",
        [],
    )?;
    for v in &mut list {
        let id = v["id"].as_i64();
        v["schedules"] = rows(
            c,
            "SELECT day_of_week, start_time, end_time FROM duty_schedules WHERE volunteer_id=?1 ORDER BY day_of_week",
            [id],
        )?
        .into();
    }
    Ok(list)
}

/// Profil relawan lengkap + statistik kehadiran dan penanganan yang pernah diisi.
pub fn volunteer_detail(c: &Connection, a: &Value) -> AppResult<Value> {
    let id = a.need_int("id", "Relawan")?;
    let v = need_row(
        c,
        "SELECT v.*, c.name AS class_name FROM volunteers v LEFT JOIN patients p ON p.id = v.patient_id
         LEFT JOIN classes c ON c.id = p.class_id WHERE v.id = ?1",
        [id],
        "Relawan",
    )?;
    Ok(json!({
        "volunteer": v,
        "schedules": rows(c, "SELECT day_of_week, start_time, end_time FROM duty_schedules WHERE volunteer_id=?1 ORDER BY day_of_week", [id])?,
        "attendance": rows(
            c,
            "SELECT status, COUNT(*) AS count FROM duty_attendances WHERE volunteer_id=?1 GROUP BY status",
            [id],
        )?,
        "handled": rows(
            c,
            "SELECT t.id, t.check_in_at, t.complaint, p.full_name, p.id AS patient_id FROM treatment_handlers th
             JOIN treatments t ON t.id = th.treatment_id JOIN patients p ON p.id = t.patient_id
             WHERE th.volunteer_id = ?1 ORDER BY t.check_in_at DESC LIMIT 20",
            [id],
        )?,
    }))
}

pub fn save_volunteer(c: &Connection, photos: &Path, a: &Value) -> AppResult<Done> {
    let pid = a.int("patient_id");
    let (name, qr) = match pid {
        Some(p) => {
            let p = need_row(c, "SELECT full_name, qr_code FROM patients WHERE id=?1 AND is_deleted=0", [p], "Profil siswa")?;
            (p["full_name"].as_str().unwrap_or("").to_string(), p["qr_code"].as_str().map(String::from))
        }
        None => (a.need_text("full_name", "Nama relawan")?, a.text("qr_code")),
    };
    // Kartu/profil yang sama menghidupkan kembali relawan lama beserta riwayatnya.
    let existing = row(
        c,
        "SELECT id, is_active, full_name FROM volunteers WHERE (?1 IS NOT NULL AND qr_code=?1) OR (?2 IS NOT NULL AND patient_id=?2)",
        params![qr, pid],
    )?;
    let id = match (a.int("id"), existing) {
        (id, Some(e)) if id != e["id"].as_i64() && (id.is_some() || e["is_active"] == 1) => {
            return biz(format!("Kartu ini sudah terdaftar sebagai relawan: {}", e["full_name"].as_str().unwrap_or("")));
        }
        (None, Some(e)) => e["id"].as_i64(),
        (id, _) => id,
    };
    // Profil tambahan (opsional): kontak WhatsApp, jabatan, tingkatan, pembimbing.
    let wa = match a.text("whatsapp") {
        Some(w) => {
            let digits: String = w.chars().filter(|c| c.is_ascii_digit() || *c == '+').collect();
            if !digits.is_empty() && !(8..=18).contains(&digits.chars().filter(char::is_ascii_digit).count()) {
                return biz("Nomor WhatsApp harus berisi 8–18 angka");
            }
            Some(digits).filter(|d| !d.is_empty())
        }
        None => None,
    };
    let (role_title, grade_level) = (a.text("role_title"), a.text("grade_level"));
    let advisor = a.flag("is_advisor");
    let (advisor_note, joined_at, notes) = (a.text("advisor_note"), a.text("joined_at"), a.text("notes"));
    let photo = a.text("photo_data").map(|d| image::save_photo(photos, &d)).transpose()?;
    let remove_photo = a.flag("remove_photo");
    let id = match id {
        Some(id) => {
            c.execute(
                "UPDATE volunteers SET full_name=?1, qr_code=?2, patient_id=?3, is_active=1, whatsapp=?4,
                   role_title=?5, grade_level=?6, is_advisor=?7, advisor_note=?8, joined_at=?9, notes=?10,
                   photo_path = CASE WHEN ?11 IS NOT NULL THEN ?11 WHEN ?12 THEN NULL ELSE photo_path END
                 WHERE id=?13",
                params![name, qr, pid, wa, role_title, grade_level, advisor, advisor_note, joined_at, notes, photo, remove_photo, id],
            )?;
            id
        }
        None => {
            c.execute(
                "INSERT INTO volunteers(patient_id, qr_code, full_name, whatsapp, role_title, grade_level,
                   is_advisor, advisor_note, joined_at, notes, photo_path, created_at)
                 VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12)",
                params![pid, qr, name, wa, role_title, grade_level, advisor, advisor_note, joined_at, notes, photo, now_str()],
            )?;
            c.last_insert_rowid()
        }
    };
    let mut keep = Vec::new();
    for s in a.list("schedules") {
        let d = s.need_int("day_of_week", "Hari")?;
        let (st, en) = (s.need_text("start_time", "Jam mulai")?, s.need_text("end_time", "Jam selesai")?);
        if !(1..=7).contains(&d) {
            return biz("Hari tidak valid");
        }
        if time(&en)? <= time(&st)? {
            return biz("Jam selesai harus setelah jam mulai");
        }
        c.execute(
            "INSERT INTO duty_schedules(volunteer_id, day_of_week, start_time, end_time, created_at) VALUES (?1,?2,?3,?4,?5)
             ON CONFLICT(volunteer_id, day_of_week) DO UPDATE SET
               created_at = CASE WHEN start_time <> excluded.start_time THEN excluded.created_at ELSE created_at END,
               start_time = excluded.start_time, end_time = excluded.end_time",
            params![id, d, st, en, now_str()],
        )?;
        keep.push(d.to_string());
    }
    for r in crate::db::rows(c, "SELECT id, day_of_week FROM duty_schedules WHERE volunteer_id=?1", [id])? {
        let hari = r["day_of_week"].as_i64().unwrap_or(0).to_string();
        if !keep.contains(&hari) {
            if let Some(sid) = r["id"].as_i64() {
                let _ = crate::cloud::sync::enqueue_delete(c, "duty_schedules", sid, &crate::cloud::sync::new_request_id());
            }
        }
    }
    c.execute(
        &format!("DELETE FROM duty_schedules WHERE volunteer_id=?1 AND day_of_week NOT IN ({})", if keep.is_empty() { "0".into() } else { keep.join(",") }),
        [id],
    )?;
    for r in crate::db::rows(c, "SELECT id FROM duty_schedules WHERE volunteer_id=?1", [id])? {
        if let Some(sid) = r["id"].as_i64() {
            let _ = crate::cloud::sync::enqueue(c, "duty_schedules", sid, &crate::cloud::sync::new_request_id());
        }
    }
    Done::ok(json!({ "id": id }), "volunteers", Some(id), format!("Menyimpan relawan {name}"))
}

pub fn delete_volunteer(c: &Connection, a: &Value) -> AppResult<Done> {
    let id = a.need_int("id", "Relawan")?;
    let v = need_row(c, "SELECT full_name FROM volunteers WHERE id=?1", [id], "Relawan")?;
    c.execute("UPDATE volunteers SET is_active=0 WHERE id=?1", [id])?;
    for r in crate::db::rows(c, "SELECT id FROM duty_schedules WHERE volunteer_id=?1", [id])? {
        if let Some(sid) = r["id"].as_i64() {
            let _ = crate::cloud::sync::enqueue_delete(c, "duty_schedules", sid, &crate::cloud::sync::new_request_id());
        }
    }
    c.execute("DELETE FROM duty_schedules WHERE volunteer_id=?1", [id])?;
    Done::ok(json!(null), "volunteers", Some(id), format!("Menonaktifkan relawan {}", v["full_name"].as_str().unwrap_or("")))
}

pub fn scan(c: &Connection, a: &Value) -> AppResult<Done> {
    let qr = a.need_text("qr", "Kode QR")?;
    let at = a.text("at").map_or_else(|| Ok(now()), |s| parse_dt(&s))?;
    let d = at.date();
    let Some(v) = row(c, "SELECT id, full_name FROM volunteers WHERE qr_code=?1 AND is_active=1", [qr])? else {
        return biz("QR tidak terdaftar sebagai relawan jaga");
    };
    let (id, name) = (v["id"].as_i64().unwrap_or(0), v["full_name"].as_str().unwrap_or("").to_string());
    let Some(slot) = roster(c, d)?.into_iter().find(|r| r["volunteer_id"] == v["id"]) else {
        return biz(format!("{name} tidak dijadwalkan jaga hari ini"));
    };
    match slot["status"].as_str() {
        Some("PRESENT" | "LATE") => return biz(format!("{name} sudah presensi hari ini")),
        Some("SWAPPED") => return biz(format!("Shift {name} hari ini sudah ditukar")),
        _ => {}
    }
    let start = d.and_time(time(slot["start_time"].as_str().unwrap_or(""))?);
    let window = settings::get_int(c, "late_after_minutes")?;
    // Jendela presensi: `window` menit SEBELUM dan SESUDAH jam masuk tetap
    // dihitung tepat waktu (mis. jadwal 07:00 -> 06:40-07:20 aman). Sebelum
    // jendela dibuka scan ditolak supaya tidak ada presensi dari shift lama.
    let buka = start - Duration::minutes(window);
    if at < buka {
        return biz(format!(
            "Presensi dibuka {} menit sebelum jam masuk (pukul {}). Coba lagi mendekati jadwal.",
            window,
            buka.format("%H:%M")
        ));
    }
    let late = at > start + Duration::minutes(window);
    let status = if late { "LATE" } else { "PRESENT" };
    put_status(c, id, &d.to_string(), status, Some(&fmt(at)), None, None)?;
    recompute(c, id, d)?;
    let label = if late { "terlambat" } else { "hadir" };
    Done::ok(json!({ "full_name": name, "status": status }), "duty_attendances", None, format!("Presensi {name}: {label}"))
}

fn put_status(c: &Connection, vol: i64, date: &str, status: &str, at: Option<&str>, note: Option<&str>, swap: Option<i64>) -> AppResult<()> {
    c.execute(
        "INSERT INTO duty_attendances(volunteer_id, date, status, scanned_at, note, swap_with_id) VALUES (?1,?2,?3,?4,?5,?6)
         ON CONFLICT(volunteer_id, date) DO UPDATE SET status=excluded.status, scanned_at=excluded.scanned_at,
           note=excluded.note, swap_with_id=excluded.swap_with_id, is_auto=0, cleared=0",
        params![vol, date, status, at, note, swap],
    )?;
    // Antrekan baris kehadiran yang benar (bukan volunteer_id).
    let aid: i64 = c
        .query_row("SELECT id FROM duty_attendances WHERE volunteer_id=?1 AND date=?2", params![vol, date], |r| r.get(0))
        .unwrap_or(0);
    if aid > 0 {
        let _ = crate::cloud::sync::enqueue(c, "duty_attendances", aid, &crate::cloud::sync::new_request_id());
    }
    Ok(())
}

pub fn mark(c: &Connection, a: &Value) -> AppResult<Done> {
    let vol = a.need_int("volunteer_id", "Relawan")?;
    let d = parse_date(&a.need_text("date", "Tanggal")?)?;
    let status = a.need_text("status", "Status")?;
    let swap = a.int("swap_with_id").filter(|_| status == "SWAPPED");
    if !["PRESENT", "LATE", "EXCUSED", "SWAPPED", "ABSENT"].contains(&status.as_str()) {
        return biz("Status presensi tidak valid");
    }
    if !roster(c, d)?.iter().any(|r| r["volunteer_id"].as_i64() == Some(vol)) {
        return biz("Relawan tidak dijadwalkan pada tanggal tersebut");
    }
    if swap == Some(vol) {
        return biz("Pengganti harus relawan lain");
    }
    if let Some(s) = swap {
        need_row(c, "SELECT id FROM volunteers WHERE id=?1 AND is_active=1", [s], "Relawan pengganti")?;
    }
    let v = need_row(c, "SELECT full_name FROM volunteers WHERE id=?1", [vol], "Relawan")?;
    put_status(c, vol, &d.to_string(), &status, None, a.text("note").as_deref(), swap)?;
    recompute(c, vol, d)?;
    Done::ok(json!(null), "duty_attendances", None, format!("Menandai {} sebagai {status} pada {d}", v["full_name"].as_str().unwrap_or("")))
}

pub fn holiday(c: &Connection, a: &Value) -> AppResult<Done> {
    let d = parse_date(&a.need_text("date", "Tanggal")?)?;
    let ds = d.to_string();
    if a.flag("on") {
        // ON CONFLICT (bukan REPLACE) supaya rowid + cloud_id baris lama tidak hilang
        // (REPLACE menghapus baris lama; cermin Cloud jadi duplikat).
        c.execute(
            "INSERT INTO duty_holidays(date, note) VALUES (?1,?2) ON CONFLICT(date) DO UPDATE SET note = excluded.note",
            params![ds, a.text("note")],
        )?;
        let hid: i64 = c.query_row("SELECT id FROM duty_holidays WHERE date = ?1", [&ds], |r| r.get(0))?;
        let _ = crate::cloud::sync::enqueue(c, "duty_holidays", hid, &crate::cloud::sync::new_request_id());
        let hit = rows(c, "SELECT volunteer_id FROM duty_attendances WHERE date=?1 AND is_auto=1", [&ds])?;
        c.execute("DELETE FROM duty_attendances WHERE date=?1 AND is_auto=1", [&ds])?;
        for h in hit {
            recompute(c, h["volunteer_id"].as_i64().unwrap_or(0), d)?;
        }
    } else {
        // Catat hapus SEBELUM menghapus: UUID Cloud ikut disimpan di payload antrean
        // (setelah baris hilang, `cloud_id_of` tidak bisa menemukannya lagi).
        let hid: Option<i64> = c.query_row("SELECT id FROM duty_holidays WHERE date = ?1", [&ds], |r| r.get(0)).ok();
        if let Some(hid) = hid {
            let _ = crate::cloud::sync::enqueue_delete(c, "duty_holidays", hid, &crate::cloud::sync::new_request_id());
        }
        c.execute("DELETE FROM duty_holidays WHERE date=?1", [&ds])?;
    }
    Done::ok(json!(null), "duty_holidays", None, format!("{} libur jaga {ds}", if a.flag("on") { "Menandai" } else { "Membatalkan" }))
}

pub fn sanctions(c: &Connection) -> AppResult<Vec<Value>> {
    rows(
        c,
        "SELECT s.*, v.full_name FROM sanction_logs s JOIN volunteers v ON v.id=s.volunteer_id
         WHERE s.archived=0 ORDER BY s.resolved, s.id DESC LIMIT 200",
        [],
    )
}

pub fn resolve(c: &Connection, a: &Value) -> AppResult<Done> {
    let id = a.need_int("id", "Sanksi")?;
    need_row(c, "SELECT id FROM sanction_logs WHERE id=?1", [id], "Sanksi")?;
    c.execute("UPDATE sanction_logs SET resolved=1 WHERE id=?1", [id])?;
    Done::ok(json!(null), "sanction_logs", Some(id), "Menandai sanksi selesai")
}

/// Reset manual: hitungan pelanggaran kembali ke nol, riwayat presensi tetap ada.
pub fn reset(c: &Connection, a: &Value) -> AppResult<Done> {
    let vol = a.int("volunteer_id");
    c.execute("UPDATE duty_attendances SET cleared=1 WHERE status='ABSENT' AND (?1 IS NULL OR volunteer_id=?1)", [vol])?;
    c.execute("UPDATE sanction_logs SET archived=1, resolved=1 WHERE ?1 IS NULL OR volunteer_id=?1", [vol])?;
    for r in crate::db::rows(c, "SELECT id FROM duty_attendances WHERE status='ABSENT' AND cleared=1 AND (?1 IS NULL OR volunteer_id=?1)", [vol])? {
        if let Some(aid) = r["id"].as_i64() {
            let _ = crate::cloud::sync::enqueue(c, "duty_attendances", aid, &crate::cloud::sync::new_request_id());
        }
    }
    for r in crate::db::rows(c, "SELECT id FROM sanction_logs WHERE archived=1 AND (?1 IS NULL OR volunteer_id=?1)", [vol])? {
        if let Some(sid) = r["id"].as_i64() {
            let _ = crate::cloud::sync::enqueue(c, "sanction_logs", sid, &crate::cloud::sync::new_request_id());
        }
    }
    Done::ok(json!(null), "sanction_logs", vol, format!("Mereset hitungan pelanggaran per {}", today_str()))
}

/// Rekap keaktifan relawan untuk bahan sertifikat PMR & LPJ (duty.rekap).
///
/// Aturan tetap: hadir penuh = 2 poin, menggantikan shift teman = 2 poin,
/// telat = 1 poin; digantikan/ijin/alfa tidak mendapat poin. Jam jaga dihitung
/// dari durasi jadwal shift yang benar-benar dijaga (termasuk shift yang
/// digantikan). Semua relawan aktif ikut tampil walau nol, supaya rekap
/// sertifikat tidak melewatkan siapa pun.
pub fn rekap_rows(c: &Connection, from: &str, to: &str) -> AppResult<Vec<Value>> {
    let upper = super::upper_bound(to);
    let p = params![from, upper];

    // Durasi jadwal (menit) per (relawan, hari 1-7).
    let mut durasi: std::collections::HashMap<(i64, u32), i64> = std::collections::HashMap::new();
    for s in rows(c, "SELECT volunteer_id, day_of_week, start_time, end_time FROM duty_schedules", [])? {
        let kunci = (s["volunteer_id"].as_i64().unwrap_or(0), s["day_of_week"].as_i64().unwrap_or(0) as u32);
        let menit = jadwal_menit(s["start_time"].as_str().unwrap_or("07:00"), s["end_time"].as_str().unwrap_or("07:00"));
        *durasi.entry(kunci).or_default() += menit;
    }

    let mut rekap: std::collections::HashMap<i64, Value> = std::collections::HashMap::new();
    for v in rows(c, "SELECT id, full_name, grade_level FROM volunteers WHERE is_active = 1", [])? {
        let id = v["id"].as_i64().unwrap_or(0);
        rekap.insert(
            id,
            json!({
                "id": id,
                "full_name": v["full_name"],
                "grade_level": v["grade_level"],
                "hadir": 0, "pengganti": 0, "telat": 0, "digantikan": 0, "ijin": 0, "alfa": 0,
                "menit": 0, "jam": 0.0, "poin": 0,
            }),
        );
    }
    let nilai = |r: &mut Value, k: &str, n: i64| {
        r[k] = json!(r[k].as_i64().unwrap_or(0) + n);
    };
    for a in rows(
        c,
        "SELECT volunteer_id, swap_with_id, status, date FROM duty_attendances WHERE date >= ?1 AND date < ?2",
        p,
    )? {
        let dow = parse_date(a["date"].as_str().unwrap_or(""))
            .map(|d| d.weekday().number_from_monday())
            .unwrap_or(0);
        let menit_shift = |shift_owner: i64| durasi.get(&(shift_owner, dow)).copied().unwrap_or(0);
        let vid = a["volunteer_id"].as_i64().unwrap_or(0);
        if let Some(r) = rekap.get_mut(&vid) {
            match a["status"].as_str().unwrap_or("") {
                "PRESENT" => {
                    nilai(r, "hadir", 1);
                    r["menit"] = json!(r["menit"].as_i64().unwrap_or(0) + menit_shift(vid));
                }
                "LATE" => {
                    nilai(r, "telat", 1);
                    r["menit"] = json!(r["menit"].as_i64().unwrap_or(0) + menit_shift(vid));
                }
                "SWAPPED" => {
                    nilai(r, "digantikan", 1);
                    // Pengganti menempati shift milik relawan asal (vid).
                    if let Some(w) = a["swap_with_id"].as_i64() {
                        if let Some(g) = rekap.get_mut(&w) {
                            nilai(g, "pengganti", 1);
                            g["menit"] = json!(g["menit"].as_i64().unwrap_or(0) + menit_shift(vid));
                        }
                    }
                }
                "EXCUSED" => nilai(r, "ijin", 1),
                "ABSENT" => nilai(r, "alfa", 1),
                _ => {}
            }
        }
    }
    let mut out: Vec<Value> = rekap.into_values().collect();
    for r in &mut out {
        let poin = r["hadir"].as_i64().unwrap_or(0) * 2 + r["pengganti"].as_i64().unwrap_or(0) * 2 + r["telat"].as_i64().unwrap_or(0);
        r["poin"] = json!(poin);
        r["jam"] = json!((r["menit"].as_i64().unwrap_or(0) as f64 / 60.0 * 10.0).round() / 10.0);
        if let Some(obj) = r.as_object_mut() {
            obj.remove("menit");
        }
    }
    // Poin tertinggi dulu, lalu nama — urutan siap cetak sertifikat.
    out.sort_by(|a, b| {
        b["poin"].as_i64().unwrap_or(0).cmp(&a["poin"].as_i64().unwrap_or(0)).then_with(|| {
            a["full_name"].as_str().unwrap_or("").cmp(b["full_name"].as_str().unwrap_or(""))
        })
    });
    Ok(out)
}

/// Durasi shift dalam menit dari dua jam "HH:MM"; salah format dianggap 0.
fn jadwal_menit(start: &str, end: &str) -> i64 {
    match (time(start), time(end)) {
        (Ok(s), Ok(e)) => (e - s).num_minutes().max(0),
        _ => 0,
    }
}

/// Pintu perintah `duty.rekap`.
pub fn rekap(c: &Connection, a: &Value) -> AppResult<Value> {
    let from = a.text("from").unwrap_or_else(today_str);
    let to = a.text("to").unwrap_or_else(|| from.clone());
    Ok(Value::Array(rekap_rows(c, &from, &to)?))
}

#[cfg(test)]
mod uji {
    use super::*;
    use crate::utils;
    use chrono::{Datelike, Duration};

    fn db_uji() -> Connection {
        let mut c = Connection::open_in_memory().unwrap();
        crate::db::migrate(&mut c).unwrap();
        c
    }

    fn tmp_photos() -> std::path::PathBuf {
        let d = std::env::temp_dir().join(format!("medpro-duty-{}", crate::utils::random_token()));
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    /// Relawan + jadwal rutin pada tanggal `d` mulai 07:00 (created sebelum mulai).
    fn relawan_terjadwal(c: &Connection, d: NaiveDate, nama: &str, qr: &str) -> i64 {
        let p = tmp_photos();
        save_volunteer(
            c,
            &p,
            &json!({ "full_name": nama, "qr_code": qr, "role_title": "Anggota", "grade_level": "XI" }),
        )
        .unwrap();
        let vol: i64 = c.query_row("SELECT id FROM volunteers WHERE qr_code=?1", [qr], |r| r.get(0)).unwrap();
        let dow = d.weekday().number_from_monday();
        c.execute(
            "INSERT INTO duty_schedules(volunteer_id, day_of_week, start_time, end_time, created_at) VALUES (?1,?2,'07:00','13:00',?3)",
            params![vol, dow, utils::fmt(d.and_hms_opt(6, 0, 0).unwrap())],
        )
        .unwrap();
        vol
    }

    #[test]
    fn save_volunteer_kartu_sama_menghidupkan_data_lama() {
        let c = db_uji();
        let p = tmp_photos();
        save_volunteer(&c, &p, &json!({ "full_name": "Rina", "qr_code": "QR-001" })).unwrap();
        let id1: i64 = c.query_row("SELECT id FROM volunteers WHERE qr_code='QR-001'", [], |r| r.get(0)).unwrap();
        // Kartu yang sama didaftarkan lagi tanpa id saat relawan masih aktif → ditolak.
        let e = save_volunteer(&c, &p, &json!({ "full_name": "Rina Kusuma", "qr_code": "QR-001" }))
            .err()
            .map(|x| x.to_string())
            .unwrap();
        assert!(e.contains("sudah terdaftar"), "{e}");
        // Setelah relawan dinonaktifkan, kartu yang sama menghidupkan data lama (revive).
        c.execute("UPDATE volunteers SET is_active = 0 WHERE qr_code = 'QR-001'", []).unwrap();
        save_volunteer(&c, &p, &json!({ "full_name": "Rina Kusuma", "qr_code": "QR-001" })).unwrap();
        let (jumlah, nama): (i64, String) = c
            .query_row("SELECT COUNT(*), MAX(full_name) FROM volunteers WHERE qr_code='QR-001'", [], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap();
        assert_eq!(jumlah, 1, "tidak boleh ada baris ganda untuk kartu yang sama");
        assert_eq!(nama, "Rina Kusuma");
        let aktif: i64 = c.query_row("SELECT is_active FROM volunteers WHERE qr_code='QR-001'", [], |r| r.get(0)).unwrap();
        assert_eq!(aktif, 1, "revive menghidupkan kembali relawan");
        // Mendaftarkan kartu yang sama ATAS NAMA id berbeda → ditolak.
        let e = save_volunteer(&c, &p, &json!({ "full_name": "Sari", "qr_code": "QR-001", "id": 99 }))
            .err()
            .map(|x| x.to_string())
            .unwrap();
        assert!(e.contains("sudah terdaftar"), "{e}");
        let _ = id1;
    }

    #[test]
    fn scan_hadir_tepat_waktu_dan_terlambat_sesuai_batas() {
        let c = db_uji();
        let d = utils::now().date();
        let vol = relawan_terjadwal(&c, d, "Rina", "QR-001");
        // Tepat waktu (07:05, batas telat 15 menit).
        scan(&c, &json!({ "qr": "QR-001", "at": utils::fmt(d.and_hms_opt(7, 5, 0).unwrap()) })).unwrap();
        let status: String = c
            .query_row("SELECT status FROM duty_attendances WHERE volunteer_id=?1", [vol], |r| r.get(0))
            .unwrap();
        assert_eq!(status, "PRESENT");
        // Scan kedua ditolak.
        let e = scan(&c, &json!({ "qr": "QR-001", "at": utils::fmt(d.and_hms_opt(7, 6, 0).unwrap()) }))
            .err()
            .map(|x| x.to_string())
            .unwrap();
        assert!(e.contains("sudah presensi"), "{e}");
    }

    #[test]
    fn scan_jendela_tepat_waktu_awal_dan_telat() {
        let c = db_uji();
        let d = utils::now().date();
        let v1 = relawan_terjadwal(&c, d, "Rina", "QR-001");
        let v2 = relawan_terjadwal(&c, d, "Sari", "QR-002");
        let v3 = relawan_terjadwal(&c, d, "Tono", "QR-003");
        // 19 menit sebelum jadwal 07:00 (batas bawaan 20) -> PRESENT.
        scan(&c, &json!({ "qr": "QR-001", "at": utils::fmt(d.and_hms_opt(6, 41, 0).unwrap()) })).unwrap();
        let s1: String = c.query_row("SELECT status FROM duty_attendances WHERE volunteer_id=?1", [v1], |r| r.get(0)).unwrap();
        assert_eq!(s1, "PRESENT", "lebih awal <= window tetap tepat waktu");
        // 21 menit sebelum jadwal -> ditolak (jendela belum dibuka).
        let e = scan(&c, &json!({ "qr": "QR-002", "at": utils::fmt(d.and_hms_opt(6, 39, 0).unwrap()) }))
            .err()
            .map(|x| x.to_string())
            .unwrap();
        assert!(e.contains("dibuka"), "{e}");
        // 21 menit setelah jadwal -> LATE.
        scan(&c, &json!({ "qr": "QR-003", "at": utils::fmt(d.and_hms_opt(7, 21, 0).unwrap()) })).unwrap();
        let s3: String = c.query_row("SELECT status FROM duty_attendances WHERE volunteer_id=?1", [v3], |r| r.get(0)).unwrap();
        assert_eq!(s3, "LATE");
        let _ = v2;
    }

    #[test]
    fn scan_di_luar_jadwal_dan_qr_asing_ditolak() {
        let c = db_uji();
        let d = utils::now().date();
        let _vol = relawan_terjadwal(&c, d, "Rina", "QR-001");
        let e = scan(&c, &json!({ "qr": "QR-TAK-ADA" })).err().map(|x| x.to_string()).unwrap();
        assert!(e.contains("tidak terdaftar"), "{e}");
        // Relawan terdaftar tapi tidak jaga hari ini → tolak. QR-001 berjadwal hari
        // `d`; pakai tanggal lain (besok) supaya roster kosong untuk QR-001.
        let besok = d + Duration::days(1);
        let e = scan(&c, &json!({ "qr": "QR-001", "at": utils::fmt(besok.and_hms_opt(7, 0, 0).unwrap()) }))
            .err()
            .map(|x| x.to_string())
            .unwrap();
        assert!(e.contains("tidak dijadwalkan"), "{e}");
    }

    #[test]
    fn evaluate_otomatis_alfa_setelah_batas_dan_hormati_hari_libur() {
        let c = db_uji();
        // Hari jaga: 3 hari lalu (hari kerja apapun). settings: alfa setelah 60 menit.
        let d = utils::now().date() - Duration::days(3);
        crate::db::settings::put(&c, "absent_after_minutes", "60").unwrap();
        let vol = relawan_terjadwal(&c, d, "Rina", "QR-001");
        let n = evaluate(&c, d.and_hms_opt(8, 5, 0).unwrap()).unwrap();
        assert_eq!(n, 1, "lewat batas 60 menit dari 07:00 → alfa otomatis");
        let (status, is_auto): (String, i64) = c
            .query_row("SELECT status, is_auto FROM duty_attendances WHERE volunteer_id=?1", [vol], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap();
        assert_eq!((status.as_str(), is_auto), ("ABSENT", 1));

        // Sebelum batas: tidak ada alfa.
        let d2 = utils::now().date() - Duration::days(4);
        let _ = relawan_terjadwal(&c, d2, "Sari", "QR-002");
        let n = evaluate(&c, d2.and_hms_opt(7, 30, 0).unwrap()).unwrap();
        assert_eq!(n, 0, "07:30 masih dalam batas 60 menit");

        // Tandai libur → alfa otomatis hari itu dihapus.
        holiday(&c, &json!({ "date": d.to_string(), "on": true })).unwrap();
        let sisa: i64 = c
            .query_row("SELECT COUNT(*) FROM duty_attendances WHERE date=?1 AND is_auto=1", [d.to_string()], |r| r.get(0))
            .unwrap();
        assert_eq!(sisa, 0, "libur jaga menghapus alfa otomatis");
    }

    #[test]
    fn jadwal_yang_dibuat_setelah_jam_mulai_tidak_berlaku_surut() {
        let c = db_uji();
        let d = utils::now().date() - Duration::days(3);
        crate::db::settings::put(&c, "absent_after_minutes", "60").unwrap();
        let vol = relawan_terjadwal(&c, d, "Rina", "QR-001");
        // created_at jadwal dibuat SETELAH jam mulai (07:00) → tidak boleh dialfa.
        c.execute(
            "UPDATE duty_schedules SET created_at = ?1 WHERE volunteer_id = ?2",
            params![utils::fmt(d.and_hms_opt(9, 0, 0).unwrap()), vol],
        )
        .unwrap();
        let n = evaluate(&c, d.and_hms_opt(10, 0, 0).unwrap()).unwrap();
        assert_eq!(n, 0, "jadwal baru tidak berlaku surut");
    }

    #[test]
    fn mark_manual_validasi_status_roster_dan_swap() {
        let c = db_uji();
        let d = utils::now().date();
        let vol = relawan_terjadwal(&c, d, "Rina", "QR-001");
        let vol2 = relawan_terjadwal(&c, d, "Sari", "QR-002");
        let tanggal = d.to_string();
        assert!(mark(&c, &json!({ "volunteer_id": vol, "date": tanggal, "status": "NGAWUR" })).is_err());
        // Sari hanya berjadwal pada dow(d); tandai Rina EXCUSED ok.
        mark(&c, &json!({ "volunteer_id": vol, "date": tanggal, "status": "EXCUSED", "note": "sakit" })).unwrap();
        let status: String = c
            .query_row("SELECT status FROM duty_attendances WHERE volunteer_id=?1 AND date=?2", params![vol, tanggal], |r| r.get(0))
            .unwrap();
        assert_eq!(status, "EXCUSED");
        // Swap ke diri sendiri ditolak; swap ke relawan yang tidak jaga hari itu ditolak.
        let e = mark(&c, &json!({ "volunteer_id": vol, "date": tanggal, "status": "SWAPPED", "swap_with_id": vol }))
            .err()
            .map(|x| x.to_string())
            .unwrap();
        assert!(e.contains("relawan lain"), "{e}");
        // Tanggal ketika vol2 tidak terjadwal → mark vol2 ditolak.
        let lain = (d + Duration::days(1)).to_string();
        let e = mark(&c, &json!({ "volunteer_id": vol2, "date": lain, "status": "PRESENT" }))
            .err()
            .map(|x| x.to_string())
            .unwrap();
        assert!(e.contains("tidak dijadwalkan"), "{e}");
    }

    #[test]
    fn rekap_keaktifan_menghitung_jam_dan_poin() {
        let c = db_uji();
        let d = utils::now().date();
        let vol = relawan_terjadwal(&c, d, "Rina", "QR-001");
        let vol2 = relawan_terjadwal(&c, d, "Sari", "QR-002");
        let tanggal = d.to_string();
        // Rina hadir tepat waktu (jadwal 07:00-13:00 = 6 jam).
        scan(&c, &json!({ "qr": "QR-001", "at": utils::fmt(d.and_hms_opt(7, 0, 0).unwrap()) })).unwrap();
        // Sari tukar shift, digantikan Rina: Rina dapat "pengganti".
        mark(&c, &json!({ "volunteer_id": vol2, "date": tanggal, "status": "SWAPPED", "swap_with_id": vol })).unwrap();
        let r = rekap(&c, &json!({ "from": tanggal, "to": tanggal })).unwrap();
        let baris = |nama: &str| {
            r.as_array()
                .unwrap()
                .iter()
                .find(|x| x["full_name"] == json!(nama))
                .unwrap()
                .clone()
        };
        let rina = baris("Rina");
        assert_eq!(rina["hadir"], json!(1));
        assert_eq!(rina["pengganti"], json!(1), "menggantikan Sari");
        assert_eq!(rina["jam"], json!(12.0), "6 jam shift sendiri + 6 jam menggantikan");
        assert_eq!(rina["poin"], json!(4), "hadir 2 + pengganti 2");
        let sari = baris("Sari");
        assert_eq!(sari["digantikan"], json!(1));
        assert_eq!(sari["poin"], json!(0), "digantikan tidak dapat poin");
        let _ = (vol, vol2);
    }
}
