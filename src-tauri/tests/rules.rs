//! Aturan bisnis inti: stok FEFO atomik, sanksi, RAB, idempotensi, migrasi.
use std::path::PathBuf;

use chrono::{Duration, NaiveDateTime};
use medicalpro_lib::{
    commands::{execute, Ctx},
    db,
    error::{AppError, AppResult},
    utils::{fmt, now},
};
use rusqlite::Connection;
use serde_json::{json, Value};

struct T {
    c: Connection,
    dir: PathBuf,
}

impl Drop for T {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

impl T {
    fn new() -> Self {
        let dir = std::env::temp_dir().join(format!("medpro-{}", medicalpro_lib::utils::random_token()));
        std::fs::create_dir_all(&dir).unwrap();
        let mut t = Self { c: db::open(&dir.join("t.db")).unwrap(), dir };
        t.ok("class.save", json!({ "name": "X RPL 1" }));
        t
    }
    fn call(&mut self, cmd: &str, a: Value, rid: Option<&str>, remote: bool) -> AppResult<Value> {
        let ctx = Ctx { device: "uji".into(), photos: self.dir.join("photos"), request_id: rid.map(String::from), remote };
        execute(&mut self.c, &ctx, cmd, &a).map(|r| r.0)
    }
    fn ok(&mut self, cmd: &str, a: Value) -> Value {
        self.call(cmd, a, None, false).unwrap_or_else(|e| panic!("{cmd}: {e}"))
    }
    fn err(&mut self, cmd: &str, a: Value) -> String {
        match self.call(cmd, a, None, false) {
            Err(AppError::Business(m)) => m,
            r => panic!("{cmd} seharusnya ditolak: {r:?}"),
        }
    }
    fn n(&self, sql: &str) -> i64 {
        db::int(&self.c, sql, []).unwrap()
    }
    fn item(&mut self, name: &str) -> i64 {
        self.ok("item.save", json!({ "name": name, "category": "Obat Minum", "unit": "tablet", "unit_price": 500, "min_stock": 5 }))["id"]
            .as_i64()
            .unwrap()
    }
    fn patient(&mut self, name: &str, qr: &str) -> i64 {
        self.ok("patient.save", json!({ "full_name": name, "class_id": 1, "qr_code": qr }))["id"].as_i64().unwrap()
    }
    fn stock(&mut self, item: i64, qty: i64, days: Option<i64>) {
        let exp = days.map(|d| (now().date() + Duration::days(d)).to_string());
        self.ok("stock.in", json!({ "item_id": item, "qty": qty, "expired_date": exp }));
    }
    fn remaining(&self, item: i64) -> Vec<i64> {
        db::rows(&self.c, "SELECT qty_remaining q FROM inventory_batches WHERE item_id=?1 ORDER BY id", [item])
            .unwrap()
            .iter()
            .map(|r| r["q"].as_i64().unwrap())
            .collect()
    }
}

#[test]
fn fefo_uses_nearest_expiry_and_skips_expired() {
    let mut t = T::new();
    let i = t.item("Paracetamol");
    let p = t.patient("Budi", "1001");
    t.stock(i, 10, None);
    t.stock(i, 10, Some(90));
    t.stock(i, 4, Some(10));
    t.stock(i, 50, Some(-1));
    t.ok("treatment.create", json!({ "patient_id": p, "complaint": "Pusing", "items": [{ "item_id": i, "qty": 6 }] }));
    assert_eq!(t.remaining(i), [10, 8, 0, 50]);
    assert_eq!(t.n("SELECT SUM(qty) FROM stock_mutations WHERE type='OUT'"), -6);
}

#[test]
fn failed_treatment_rolls_back_everything() {
    let mut t = T::new();
    let (a, b) = (t.item("Antasida"), t.item("Perban"));
    let p = t.patient("Sari", "1002");
    t.stock(a, 10, Some(60));
    t.stock(b, 1, None);
    let audits = t.n("SELECT COUNT(*) FROM audit_logs");
    let m = t.err("treatment.create", json!({ "patient_id": p, "complaint": "Mual",
        "items": [{ "item_id": a, "qty": 2 }, { "item_id": b, "qty": 5 }] }));
    assert!(m.contains("Perban"), "{m}");
    assert_eq!((t.remaining(a), t.remaining(b)), (vec![10], vec![1]));
    assert_eq!(t.n("SELECT COUNT(*) FROM treatments"), 0);
    assert_eq!(t.n("SELECT COUNT(*) FROM stock_mutations WHERE type='OUT'"), 0);
    assert_eq!(t.n("SELECT COUNT(*) FROM audit_logs"), audits);
}

#[test]
fn deleting_treatment_restores_original_batches() {
    let mut t = T::new();
    let i = t.item("Oralit");
    let p = t.patient("Ali", "1003");
    t.stock(i, 3, Some(20));
    t.stock(i, 5, Some(40));
    let id = t.ok("treatment.create", json!({ "patient_id": p, "complaint": "Diare", "items": [{ "item_id": i, "qty": 4 }] }))["id"].clone();
    assert_eq!(t.remaining(i), [0, 4]);
    t.ok("treatment.delete", json!({ "id": id }));
    assert_eq!(t.remaining(i), [3, 5]);
}

#[test]
fn repeated_request_id_is_applied_once() {
    let mut t = T::new();
    let i = t.item("Betadine");
    let a = json!({ "item_id": i, "qty": 7 });
    t.call("stock.in", a.clone(), Some("r1"), true).unwrap();
    t.call("stock.in", a, Some("r1"), true).unwrap();
    assert_eq!(t.remaining(i), [7]);
}

#[test]
fn rest_timer_and_manual_correction() {
    let mut t = T::new();
    let p = t.patient("Rina", "1004");
    let start = fmt(now() - Duration::minutes(95));
    let id = t.ok("treatment.create", json!({ "patient_id": p, "complaint": "Demam", "rest": true, "check_in_at": start }))["id"].clone();
    assert!(t.err("treatment.create", json!({ "patient_id": p, "complaint": "Lagi", "rest": true })).contains("masih"));
    assert_eq!(t.ok("treatment.checkout", json!({ "id": id }))["duration_minutes"], 95);
    t.ok("treatment.update", json!({ "id": id, "complaint": "Demam", "duration_minutes": 40 }));
    assert_eq!(t.n("SELECT duration_minutes FROM treatments"), 40);
    let early = fmt(now() - Duration::days(1));
    t.err("treatment.update", json!({ "id": id, "complaint": "Demam", "check_out_at": early }));
}

#[test]
fn class_must_come_from_master_and_qr_is_unique() {
    let mut t = T::new();
    assert!(t.err("patient.save", json!({ "full_name": "X", "class_id": 99 })).contains("Master"));
    t.patient("Dewi", "https://sekolah.id/s/77?x=1");
    assert_eq!(t.ok("patient.by_qr", json!({ "qr": "https://sekolah.id/s/77?x=1" }))["full_name"], "Dewi");
    assert!(t.err("patient.save", json!({ "full_name": "Y", "class_id": 1, "qr_code": "https://sekolah.id/s/77?x=1" })).contains("Dewi"));
    assert!(t.err("class.delete", json!({ "id": 1 })).contains("dipakai"));
}

/// Relawan dengan jadwal 08:00-10:00 setiap hari, dibuat 30 hari lalu.
fn volunteer(t: &mut T, name: &str, qr: &str) -> i64 {
    let days: Vec<Value> = (1..=7).map(|d| json!({ "day_of_week": d, "start_time": "08:00", "end_time": "10:00" })).collect();
    let id = t.ok("volunteer.save", json!({ "full_name": name, "qr_code": qr, "schedules": days }))["id"].as_i64().unwrap();
    t.c.execute("UPDATE duty_schedules SET created_at='2020-01-01T00:00:00'", []).unwrap();
    id
}

/// Periode jauh di depan supaya penilaian otomatis "hari ini" tidak ikut terhitung.
fn at(day: u32, h: u32, m: u32) -> NaiveDateTime {
    chrono::NaiveDate::from_ymd_opt(2031, 3, day).unwrap().and_hms_opt(h, m, 0).unwrap()
}

#[test]
fn absences_escalate_and_excuses_do_not_count() {
    let mut t = T::new();
    let v = volunteer(&mut t, "Tono", "2001");
    // evaluate() memakai tanggal yang diberikan; kunci periode mengikuti tanggal presensi.
    assert_eq!(db::duty::evaluate(&t.c, at(14, 8, 59)).unwrap(), 0);
    for d in 14..=16 {
        assert_eq!(db::duty::evaluate(&t.c, at(d, 9, 1)).unwrap(), 1);
        assert_eq!(db::duty::evaluate(&t.c, at(d, 9, 5)).unwrap(), 0);
    }
    let levels = |t: &T| -> Vec<String> {
        db::rows(&t.c, "SELECT level FROM sanction_logs WHERE archived=0 AND period_key='2031-03' ORDER BY absence_count", [])
            .unwrap()
            .iter()
            .map(|r| r["level"].as_str().unwrap().into())
            .collect()
    };
    assert_eq!(levels(&t), ["LIGHT", "MEDIUM", "HEAVY"]);
    t.ok("duty.mark", json!({ "volunteer_id": v, "date": "2031-03-15", "status": "EXCUSED", "note": "Sakit" }));
    assert_eq!(levels(&t), ["LIGHT", "MEDIUM"]);
    t.ok("duty.mark", json!({ "volunteer_id": v, "date": "2031-03-16", "status": "SWAPPED" }));
    assert_eq!(levels(&t), ["LIGHT"]);
    t.ok("sanction.reset", json!({ "volunteer_id": v }));
    assert!(levels(&t).is_empty());
    db::duty::evaluate(&t.c, at(17, 9, 1)).unwrap();
    assert_eq!(levels(&t), ["LIGHT"]);
}

#[test]
fn sanction_text_follows_settings_and_holiday_clears_absence() {
    let mut t = T::new();
    volunteer(&mut t, "Tini", "2002");
    t.ok("settings.set", json!({ "values": { "sanction_light_text": "Menyapu UKS" } }));
    db::duty::evaluate(&t.c, at(14, 12, 0)).unwrap();
    let s = db::row(&t.c, "SELECT sanction_text s FROM sanction_logs WHERE period_key='2031-03'", []).unwrap().unwrap();
    assert_eq!(s["s"], "Menyapu UKS");
    t.ok("duty.holiday", json!({ "date": "2031-03-14", "on": true }));
    assert_eq!(t.n("SELECT COUNT(*) FROM sanction_logs WHERE period_key='2031-03'"), 0);
    assert_eq!(db::duty::evaluate(&t.c, at(14, 13, 0)).unwrap(), 0);
}

#[test]
fn duty_scan_statuses_and_substitute() {
    let mut t = T::new();
    let a = volunteer(&mut t, "Ani", "3001");
    let b = t.ok("volunteer.save", json!({ "full_name": "Beni", "qr_code": "3002", "schedules": [] }))["id"].as_i64().unwrap();
    assert!(t.err("duty.scan", json!({ "qr": "3002", "at": "2031-03-15T08:00:00" })).contains("tidak dijadwalkan"));
    assert_eq!(t.ok("duty.scan", json!({ "qr": "3001", "at": "2031-03-14T08:10:00" }))["status"], "PRESENT");
    assert!(t.err("duty.scan", json!({ "qr": "3001", "at": "2031-03-14T08:11:00" })).contains("sudah"));
    t.ok("duty.mark", json!({ "volunteer_id": a, "date": "2031-03-15", "status": "SWAPPED", "swap_with_id": b }));
    assert_eq!(t.ok("duty.scan", json!({ "qr": "3002", "at": "2031-03-15T08:30:00" }))["status"], "LATE");
    assert!(t.err("duty.scan", json!({ "qr": "tak-dikenal" })).contains("tidak terdaftar"));
}

#[test]
fn rab_realization_is_atomic_and_single_use() {
    let mut t = T::new();
    let known = t.item("Kasa");
    t.ok("cash.save", json!({ "type": "INCOME", "category": "Dana sekolah", "amount": 100_000, "date": "2026-12-01" }));
    let id = t.ok("rab.save", json!({ "title": "RAB Januari", "items": [
        { "item_id": known, "item_name": "Kasa", "category": "Alat P3K", "unit": "tablet", "qty": 10, "unit_price": 2000 },
        { "item_name": "Minyak Angin", "category": "Obat Luar", "unit": "botol", "qty": 3, "unit_price": 15000 }] }))["id"].clone();
    assert_eq!(t.n("SELECT total_amount FROM rab_plans"), 65_000);
    assert!(t.err("rab.realize", json!({ "id": id })).contains("disetujui"));
    t.ok("rab.status", json!({ "id": id, "status": "APPROVED" }));
    // Tanggal rusak pada barang kedua harus membatalkan barang pertama juga.
    let second = t.n("SELECT id FROM rab_items WHERE item_name='Minyak Angin'");
    t.err("rab.realize", json!({ "id": id, "batches": [{ "rab_item_id": second, "expired_date": "bukan-tanggal" }] }));
    assert_eq!(t.n("SELECT COUNT(*) FROM inventory_batches"), 0);
    assert_eq!(t.ok("cash.list", json!({}))["balance"], 100_000);
    t.ok("rab.realize", json!({ "id": id, "batches": [{ "rab_item_id": second, "expired_date": "2028-01-01", "batch_code": "B1" }] }));
    assert_eq!(t.ok("cash.list", json!({}))["balance"], 35_000);
    assert_eq!(t.n("SELECT SUM(qty_remaining) FROM inventory_batches"), 13);
    assert!(t.err("rab.realize", json!({ "id": id })).contains("sudah"));
    let tx = t.n("SELECT id FROM cash_transactions WHERE ref_rab_id IS NOT NULL");
    assert!(t.err("cash.delete", json!({ "id": tx })).contains("RAB"));
}

#[test]
fn client_cannot_use_host_only_commands() {
    let mut t = T::new();
    for cmd in ["audit.list", "session.kick", "account.change_password", "account.update", "session.list"] {
        assert!(matches!(t.call(cmd, json!({}), None, true), Err(AppError::Business(_))), "{cmd}");
    }
}

#[test]
fn stats_and_report_run_on_data() {
    let mut t = T::new();
    let i = t.item("Promag");
    let p = t.patient("Eka", "1");
    t.stock(i, 6, Some(5));
    t.ok("treatment.create", json!({ "patient_id": p, "complaint": "Maag ", "items": [{ "item_id": i, "qty": 2 }] }));
    t.ok("treatment.create", json!({ "patient_id": p, "complaint": "maag" }));
    let s = t.ok("stats.summary", json!({}));
    assert_eq!(s["visits"]["today"], 2);
    assert_eq!(s["top_complaints"][0]["count"], 2);
    assert_eq!(s["top_items"][0]["count"], 2);
    assert_eq!(s["inventory"]["asset_value"], 2000);
    assert_eq!(s["inventory"]["low"].as_array().unwrap().len(), 1);
    assert_eq!(s["inventory"]["expiring"].as_array().unwrap().len(), 1);
    let r = t.ok("stats.report", json!({}));
    assert_eq!(r["mutations"].as_array().unwrap().len(), 2);
}

#[test]
fn search_stays_fast_with_thousands_of_records() {
    let mut t = T::new();
    let tx = t.c.transaction().unwrap();
    for i in 0..5000 {
        tx.execute("INSERT INTO patients(full_name, class_id, qr_code, created_at) VALUES (?1, 1, ?2, '2026-01-01T00:00:00')",
            rusqlite::params![format!("Siswa {i}"), format!("QR{i}")]).unwrap();
        tx.execute("INSERT INTO treatments(patient_id, complaint, check_in_at, status, created_by_device) VALUES (?1,'Pusing',?2,'DONE','x')",
            rusqlite::params![i + 1, fmt(now() - Duration::hours(i))]).unwrap();
    }
    tx.commit().unwrap();
    for (cmd, a) in [("patient.list", json!({ "search": "4999" })), ("patient.by_qr", json!({ "qr": "QR4321" })), ("stats.summary", json!({}))] {
        let s = std::time::Instant::now();
        t.ok(cmd, a);
        assert!(s.elapsed().as_millis() < 300, "{cmd} {:?}", s.elapsed());
    }
}
