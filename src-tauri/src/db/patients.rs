use rusqlite::{params, Connection};
use serde_json::{json, Value};

use super::{int, inventory, need_row, row, rows};
use crate::{
    commands::Done,
    error::{biz, AppResult},
    utils::{args::Args, fmt, now, now_str, parse_dt},
};

const PATIENT: &str = "SELECT p.id, p.qr_code, p.full_name, p.class_id, c.name AS class_name, p.allergies, p.emergency_contact, p.wali_phone, p.blood_type, p.medical_notes, p.created_at,
  (SELECT id FROM volunteers v WHERE v.patient_id = p.id AND v.is_active = 1) AS volunteer_id
  FROM patients p JOIN classes c ON c.id = p.class_id WHERE p.is_deleted = 0";

const TREATMENT: &str = "SELECT t.*, p.full_name, p.allergies, p.emergency_contact, p.wali_phone, p.blood_type, c.name AS class_name,
  (SELECT GROUP_CONCAT(i.name || ' ×' || ti.qty_used, ', ') FROM treatment_items ti
   JOIN inventory_items i ON i.id = ti.item_id WHERE ti.treatment_id = t.id) AS items_text,
  (SELECT GROUP_CONCAT(v.full_name, ', ') FROM treatment_handlers th
   JOIN volunteers v ON v.id = th.volunteer_id WHERE th.treatment_id = t.id) AS handlers_text,
  (SELECT GROUP_CONCAT(th.volunteer_id) FROM treatment_handlers th WHERE th.treatment_id = t.id) AS handler_ids
  FROM treatments t JOIN patients p ON p.id = t.patient_id JOIN classes c ON c.id = p.class_id";

/// `%` dan `_` dari pengguna dicari apa adanya.
fn like(s: &str) -> String {
    let e = s.replace('\\', "\\\\").replace('%', "\\%").replace('_', "\\_");
    format!("%{e}%")
}

pub fn list(c: &Connection, a: &Value) -> AppResult<Vec<Value>> {
    let q = a.text("search").unwrap_or_default();
    rows(
        c,
        &format!("{PATIENT} AND (?1 = '' OR p.full_name LIKE ?2 ESCAPE '\\' OR c.name LIKE ?2 ESCAPE '\\' OR p.qr_code = ?1)
                  AND (?3 IS NULL OR p.class_id = ?3) ORDER BY p.full_name COLLATE NOCASE LIMIT 300"),
        params![q, like(&q), a.int("class_id")],
    )
}

/// QR dicocokkan mentah apa adanya (NIS, URL, angka, atau teks).
pub fn by_qr(c: &Connection, a: &Value) -> AppResult<Value> {
    let qr = a.need_text("qr", "Kode QR")?;
    Ok(row(c, &format!("{PATIENT} AND p.qr_code = ?1"), [qr])?.unwrap_or(Value::Null))
}

pub fn detail(c: &Connection, a: &Value) -> AppResult<Value> {
    let id = a.need_int("id", "Pasien")?;
    Ok(json!({
        "patient": need_row(c, &format!("{PATIENT} AND p.id = ?1"), [id], "Pasien")?,
        "treatments": rows(c, &format!("{TREATMENT} WHERE t.patient_id = ?1 ORDER BY t.check_in_at DESC LIMIT 100"), [id])?,
    }))
}

fn upsert(c: &Connection, a: &Value) -> AppResult<(i64, String)> {
    let name = a.need_text("full_name", "Nama lengkap")?;
    let class = a.need_int("class_id", "Kelas")?;
    if int(c, "SELECT COUNT(*) FROM classes WHERE id = ?1 AND is_active = 1", [class])? == 0 {
        return biz("Kelas harus dipilih dari Master Daftar Kelas");
    }
    let (id, qr) = (a.int("id"), a.text("qr_code"));
    if let Some(q) = &qr {
        let owner = row(c, "SELECT full_name FROM patients WHERE qr_code = ?1 AND id <> ?2", params![q, id.unwrap_or(0)])?;
        if let Some(o) = owner {
            return biz(format!("Kode QR sudah terdaftar atas nama {}", o["full_name"].as_str().unwrap_or("pasien lain")));
        }
    }
    let (al, em, wa) = (a.text("allergies"), a.text("emergency_contact"), a.text("wali_phone").unwrap_or_default());
    let (bt, mn) = (a.text("blood_type"), a.text("medical_notes"));
    let id = match id {
        Some(id) => {
            need_row(c, "SELECT id FROM patients WHERE id = ?1 AND is_deleted = 0", [id], "Pasien")?;
            c.execute(
                "UPDATE patients SET full_name=?1, class_id=?2, qr_code=?3, allergies=?4, emergency_contact=?5, wali_phone=?6, blood_type=?7, medical_notes=?8 WHERE id=?9",
                params![name, class, qr, al, em, wa, bt, mn, id],
            )?;
            // Relawan tertaut memakai QR & nama yang sama dengan profil siswa.
            c.execute("UPDATE volunteers SET full_name = ?1, qr_code = ?2 WHERE patient_id = ?3", params![name, qr, id])?;
            id
        }
        None => {
            c.execute(
                "INSERT INTO patients(full_name, class_id, qr_code, allergies, emergency_contact, wali_phone, blood_type, medical_notes, created_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9)",
                params![name, class, qr, al, em, wa, bt, mn, now_str()],
            )?;
            c.last_insert_rowid()
        }
    };
    Ok((id, name))
}

pub fn save(c: &Connection, a: &Value) -> AppResult<Done> {
    let (id, name) = upsert(c, a)?;
    Done::ok(json!({ "id": id }), "patients", Some(id), format!("Menyimpan pasien {name}"))
}

pub fn delete(c: &Connection, a: &Value) -> AppResult<Done> {
    let id = a.need_int("id", "Pasien")?;
    let p = need_row(c, "SELECT full_name FROM patients WHERE id = ?1 AND is_deleted = 0", [id], "Pasien")?;
    if int(c, "SELECT COUNT(*) FROM treatments WHERE patient_id = ?1 AND status = 'RESTING'", [id])? > 0 {
        return biz("Pasien masih beristirahat di UKS. Lakukan check-out terlebih dahulu.");
    }
    // QR dilepas agar kartunya bisa didaftarkan ulang.
    c.execute("UPDATE patients SET is_deleted = 1, qr_code = NULL WHERE id = ?1", [id])?;
    Done::ok(json!(null), "patients", Some(id), format!("Menghapus pasien {}", p["full_name"].as_str().unwrap_or("")))
}

pub fn treatments(c: &Connection, a: &Value) -> AppResult<Vec<Value>> {
    let q = a.text("search").unwrap_or_default();
    rows(
        c,
        &format!("{TREATMENT} WHERE (?1 IS NULL OR t.status = ?1) AND (?2 IS NULL OR t.check_in_at >= ?2)
                  AND (?3 IS NULL OR t.check_in_at < ?3)
                  AND (?4 = '' OR p.full_name LIKE ?5 ESCAPE '\\' OR t.complaint LIKE ?5 ESCAPE '\\')
                  ORDER BY t.check_in_at DESC LIMIT ?6"),
        params![
            a.text("status"),
            a.text("from"),
            a.text("to").map(|t| super::upper_bound(&t)),
            q,
            like(&q),
            a.int("limit").unwrap_or(300)
        ],
    )
}

fn use_items(c: &Connection, treatment: i64, items: &[Value]) -> AppResult<()> {
    for it in items {
        let item = it.need_int("item_id", "Barang")?;
        // Jumlah pemakaian boleh desimal (mis. 0,5 tablet) dengan pesan galat jelas.
        let qty = it.min_num("qty", "Jumlah pemakaian", 0.01)?;
        inventory::consume(c, item, qty, treatment, "Pemakaian pasien")?;
        c.execute("INSERT INTO treatment_items(treatment_id, item_id, qty_used) VALUES (?1,?2,?3)", params![treatment, item, qty])?;
        let _ = crate::cloud::sync::enqueue(c, "treatment_items", c.last_insert_rowid(), &crate::cloud::sync::new_request_id());
    }
    Ok(())
}

/// Tanda vital opsional: SpO₂, tekanan darah, nadi, suhu, dan napas.
struct Vitals {
    spo2: Option<i64>,
    systolic: Option<i64>,
    diastolic: Option<i64>,
    pulse: Option<i64>,
    temperature: Option<f64>,
    respiration: Option<i64>,
    triage: Option<String>,
    referral: Option<String>,
    note: Option<String>,
}

fn range_of(a: &Value, key: &str, label: &str, lo: i64, hi: i64) -> AppResult<Option<i64>> {
    let Some(v) = a.int(key) else { return Ok(None) };
    if !(lo..=hi).contains(&v) {
        return biz(format!("{label} harus antara {lo}–{hi}"));
    }
    Ok(Some(v))
}

fn vitals(a: &Value) -> AppResult<Vitals> {
    let temperature = match a.get("temperature").and_then(Value::as_f64) {
        Some(t) if (30.0..=45.0).contains(&t) => Some((t * 10.0).round() / 10.0),
        Some(_) => return biz("Suhu tubuh harus antara 30–45 °C"),
        None => None,
    };
    let triage = a.text("triage");
    if let Some(t) = &triage {
        if !["RINGAN", "SEDANG", "BERAT"].contains(&t.as_str()) {
            return biz("Tingkat kegawatan tidak dikenal");
        }
    }
    Ok(Vitals {
        spo2: range_of(a, "spo2", "SpO₂", 50, 100)?,
        systolic: range_of(a, "systolic", "Tekanan sistolik", 50, 260)?,
        diastolic: range_of(a, "diastolic", "Tekanan diastolik", 30, 180)?,
        pulse: range_of(a, "pulse", "Denyut nadi", 20, 250)?,
        respiration: range_of(a, "respiration", "Laju napas", 4, 80)?,
        temperature,
        triage,
        referral: a.text("referral"),
        note: a.text("vitals_note"),
    })
}

/// Relawan yang menangani (boleh lebih dari satu karena pergantian shift).
fn use_handlers(c: &Connection, treatment: i64, ids: &[Value]) -> AppResult<()> {
    for r in crate::db::rows(c, "SELECT id FROM treatment_handlers WHERE treatment_id = ?1", [treatment])? {
        if let Some(hid) = r["id"].as_i64() {
            let _ = crate::cloud::sync::enqueue_delete(c, "treatment_handlers", hid, &crate::cloud::sync::new_request_id());
        }
    }
    c.execute("DELETE FROM treatment_handlers WHERE treatment_id = ?1", [treatment])?;
    for id in ids {
        let Some(v) = id.as_i64() else { continue };
        if int(c, "SELECT COUNT(*) FROM volunteers WHERE id = ?1 AND is_active = 1", [v])? == 0 {
            return biz("Relawan penanganan tidak ditemukan atau sudah nonaktif");
        }
        c.execute(
            "INSERT OR IGNORE INTO treatment_handlers(treatment_id, volunteer_id) VALUES (?1,?2)",
            params![treatment, v],
        )?;
        if let Ok(hid) = c.query_row(
            "SELECT id FROM treatment_handlers WHERE treatment_id=?1 AND volunteer_id=?2",
            params![treatment, v],
            |r| r.get::<_, i64>(0),
        ) {
            let _ = crate::cloud::sync::enqueue(c, "treatment_handlers", hid, &crate::cloud::sync::new_request_id());
        }
    }
    Ok(())
}

/// Mengembalikan (check_out, durasi). Durasi manual lebih diutamakan daripada jam keluar.
fn checkout_times(check_in: &str, a: &Value) -> AppResult<(String, i64)> {
    let start = parse_dt(check_in)?;
    if let Some(m) = a.int("duration_minutes") {
        if !(0..=10_080).contains(&m) {
            return biz("Durasi istirahat tidak valid");
        }
        return Ok((fmt(start + chrono::Duration::minutes(m)), m));
    }
    let end = a.text("check_out_at").map_or_else(|| Ok(now()), |s| parse_dt(&s))?;
    if end < start {
        return biz("Jam keluar tidak boleh sebelum jam masuk");
    }
    Ok((fmt(end), (end - start).num_minutes()))
}

pub fn create_treatment(c: &Connection, device: &str, a: &Value) -> AppResult<Done> {
    // `patient` memungkinkan daftar pasien + kunjungan sekaligus (juga saat offline).
    let pid = match a.get("patient").filter(|p| p.is_object()) {
        Some(p) => {
            let (pid, _) = upsert(c, p)?;
            let _ = crate::cloud::sync::enqueue(c, "patients", pid, &crate::cloud::sync::new_request_id());
            pid
        }
        None => a.need_int("patient_id", "Pasien")?,
    };
    let p = need_row(c, "SELECT full_name FROM patients WHERE id = ?1 AND is_deleted = 0", [pid], "Pasien")?;
    let name = p["full_name"].as_str().unwrap_or("");
    let complaint = a.need_text("complaint", "Keluhan")?;
    let check_in = fmt(a.text("check_in_at").map_or_else(|| Ok(now()), |s| parse_dt(&s))?);
    let rest = a.flag("rest");
    if rest && int(c, "SELECT COUNT(*) FROM treatments WHERE patient_id = ?1 AND status = 'RESTING'", [pid])? > 0 {
        return biz(format!("{name} masih tercatat beristirahat di UKS"));
    }
    let (out, dur) = if rest { (None, None) } else { (Some(check_in.clone()), Some(0)) };
    let v = vitals(a)?;
    c.execute(
        "INSERT INTO treatments(patient_id, complaint, action_note, check_in_at, check_out_at, duration_minutes, status, created_by_device,
           spo2, systolic, diastolic, pulse, temperature, respiration, triage, referral, vitals_note)
         VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17)",
        params![pid, complaint, a.text("action_note"), check_in, out, dur, if rest { "RESTING" } else { "DONE" }, device,
            v.spo2, v.systolic, v.diastolic, v.pulse, v.temperature, v.respiration, v.triage, v.referral, v.note],
    )?;
    let id = c.last_insert_rowid();
    use_items(c, id, &a.list("items"))?;
    use_handlers(c, id, &a.list("handlers"))?;
    Done::ok(json!({ "id": id, "patient_id": pid }), "treatments", Some(id), format!("Mencatat kunjungan {name}: {complaint}"))
}

pub fn update_treatment(c: &Connection, a: &Value) -> AppResult<Done> {
    let id = a.need_int("id", "Kunjungan")?;
    let t = need_row(c, "SELECT * FROM treatments WHERE id = ?1", [id], "Kunjungan")?;
    let complaint = a.need_text("complaint", "Keluhan")?;
    let check_in = match a.text("check_in_at") {
        Some(s) => fmt(parse_dt(&s)?),
        None => t["check_in_at"].as_str().unwrap_or("").to_string(),
    };
    let v = vitals(a)?;
    c.execute(
        "UPDATE treatments SET complaint=?1, action_note=?2, check_in_at=?3,
           spo2=?5, systolic=?6, diastolic=?7, pulse=?8, temperature=?9, respiration=?10,
           triage=?11, referral=?12, vitals_note=?13
         WHERE id=?4",
        params![complaint, a.text("action_note"), check_in, id,
            v.spo2, v.systolic, v.diastolic, v.pulse, v.temperature, v.respiration, v.triage, v.referral, v.note],
    )?;
    if t["status"] == "DONE" {
        let mut times = a.clone();
        if a.int("duration_minutes").is_none() && a.text("check_out_at").is_none() {
            times["check_out_at"] = t["check_out_at"].clone();
        }
        let (out, dur) = checkout_times(&check_in, &times)?;
        c.execute("UPDATE treatments SET check_out_at=?1, duration_minutes=?2 WHERE id=?3", params![out, dur, id])?;
    }
    use_items(c, id, &a.list("items"))?;
    use_handlers(c, id, &a.list("handlers"))?;
    Done::ok(json!(null), "treatments", Some(id), "Mengubah catatan kunjungan")
}

pub fn checkout(c: &Connection, a: &Value) -> AppResult<Done> {
    let id = a.need_int("id", "Kunjungan")?;
    let t = need_row(
        c,
        "SELECT t.check_in_at, t.status, p.full_name FROM treatments t JOIN patients p ON p.id = t.patient_id WHERE t.id = ?1",
        [id],
        "Kunjungan",
    )?;
    if t["status"] == "DONE" {
        return biz("Pasien sudah check-out");
    }
    let (out, dur) = checkout_times(t["check_in_at"].as_str().unwrap_or(""), a)?;
    c.execute("UPDATE treatments SET status='DONE', check_out_at=?1, duration_minutes=?2 WHERE id=?3", params![out, dur, id])?;
    Done::ok(
        json!({ "duration_minutes": dur }),
        "treatments",
        Some(id),
        format!("Check-out {} setelah {dur} menit", t["full_name"].as_str().unwrap_or("")),
    )
}

pub fn delete_treatment(c: &Connection, a: &Value) -> AppResult<Done> {
    let id = a.need_int("id", "Kunjungan")?;
    need_row(c, "SELECT id FROM treatments WHERE id = ?1", [id], "Kunjungan")?;
    inventory::restore_for_treatment(c, id)?;
    // Antrekan penghapusan ke Cloud SEBELUM baris lokal hilang, termasuk anak
    // dan batch yang stoknya dikembalikan (FK Cloud cascade anak otomatis).
    for tabel in ["treatment_items", "treatment_handlers"] {
        let anak = crate::db::rows(c, &format!("SELECT id FROM {tabel} WHERE treatment_id = ?1"), [id])?;
        for r in anak {
            let Some(cid) = r["id"].as_i64() else { continue };
            let _ = crate::cloud::sync::enqueue_delete(c, tabel, cid, &crate::cloud::sync::new_request_id());
            c.execute(&format!("DELETE FROM {tabel} WHERE id = ?1"), [cid])?;
        }
    }
    for r in crate::db::rows(
        c,
        "SELECT DISTINCT batch_id FROM stock_mutations WHERE ref_id = ?1 AND type = 'OUT' AND batch_id IS NOT NULL",
        [id],
    )? {
        if let Some(bid) = r["batch_id"].as_i64() {
            let _ = crate::cloud::sync::enqueue(c, "inventory_batches", bid, &crate::cloud::sync::new_request_id());
        }
    }
    let _ = crate::cloud::sync::enqueue_delete(c, "treatments", id, &crate::cloud::sync::new_request_id());
    c.execute("DELETE FROM treatments WHERE id = ?1", [id])?;
    Done::ok(json!(null), "treatments", Some(id), "Menghapus kunjungan dan mengembalikan stok")
}

#[cfg(test)]
mod uji {
    use super::*;
    use crate::db;
    use crate::utils;

    fn db_uji() -> Connection {
        let mut c = Connection::open_in_memory().unwrap();
        db::migrate(&mut c).unwrap();
        c.execute("INSERT INTO classes(name) VALUES ('X IPA 1')", []).unwrap();
        c
    }

    fn simpan(c: &Connection, nama: &str, qr: &str) -> AppResult<Done> {
        save(c, &json!({ "full_name": nama, "class_id": 1, "qr_code": qr }))
    }

    #[test]
    fn simpan_by_qr_detail_dan_hapus_melepas_qr() {
        let c = db_uji();
        simpan(&c, "Siti", "NIS-001").unwrap();
        simpan(&c, "Budi", "NIS-002").unwrap();
        let v = by_qr(&c, &json!({ "qr": "NIS-001" })).unwrap();
        assert_eq!(v["full_name"], "Siti");
        assert_eq!(v["class_name"], "X IPA 1");
        let id = v["id"].as_i64().unwrap();
        let d = detail(&c, &json!({ "id": id })).unwrap();
        assert_eq!(d["patient"]["full_name"], "Siti");

        // QR milik orang lain tidak bisa dipakai.
        let e = simpan(&c, "Sari", "NIS-001").err().map(|x| x.to_string()).unwrap();
        assert!(e.contains("sudah terdaftar"), "{e}");

        delete(&c, &json!({ "id": id })).unwrap();
        assert!(by_qr(&c, &json!({ "qr": "NIS-001" })).unwrap().is_null());
        // QR lama bebas dipakai pasien baru.
        simpan(&c, "Sari", "NIS-001").unwrap();
    }

    #[test]
    fn pasien_masih_istirahat_tidak_bisa_dihapus() {
        let c = db_uji();
        simpan(&c, "Siti", "NIS-001").unwrap();
        let id = by_qr(&c, &json!({ "qr": "NIS-001" })).unwrap()["id"].as_i64().unwrap();
        c.execute(
            "INSERT INTO treatments(patient_id, complaint, check_in_at, status, created_by_device) VALUES (?1,'Demam',?2,'RESTING','uji')",
            params![id, utils::fmt(utils::now())],
        )
        .unwrap();
        let e = delete(&c, &json!({ "id": id })).err().map(|x| x.to_string()).unwrap();
        assert!(e.contains("masih beristirahat"), "{e}");
        // Setelah check-out, hapus boleh.
        c.execute("UPDATE treatments SET status='DONE', check_out_at=?1 WHERE patient_id=?2", params![utils::fmt(utils::now()), id]).unwrap();
        delete(&c, &json!({ "id": id })).unwrap();
    }

    #[test]
    fn kelas_harus_ada_dan_aktif() {
        let c = db_uji();
        let e = save(&c, &json!({ "full_name": "Zaki", "class_id": 99 })).err().map(|x| x.to_string()).unwrap();
        assert!(e.contains("Master Daftar Kelas"), "{e}");
        c.execute("UPDATE classes SET is_active = 0 WHERE id = 1", []).unwrap();
        let e = save(&c, &json!({ "full_name": "Zaki", "class_id": 1 })).err().map(|x| x.to_string()).unwrap();
        assert!(e.contains("Master Daftar Kelas"), "{e}");
    }

    #[test]
    fn daftar_pencarian_aman_dari_wildcard_sql() {
        let c = db_uji();
        simpan(&c, "Siti%A", "NIS-001").unwrap();
        simpan(&c, "SitiB", "NIS-002").unwrap();
        let semua = list(&c, &json!({ "search": "Siti%" })).unwrap();
        assert_eq!(semua.len(), 1, "% dari pengguna dicari apa adanya, bukan sebagai wildcard");
    }
}
