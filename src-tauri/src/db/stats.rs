use chrono::{Datelike, Duration};
use rusqlite::{params, Connection};
use serde_json::{json, Value};

use super::{account, cash, int, inventory, rab, rows, settings};
use crate::{
    error::AppResult,
    utils::{args::Args, now, today_str},
};

fn range(a: &Value) -> (String, String) {
    let t = now().date();
    (
        a.text("from").unwrap_or_else(|| (t - Duration::days(29)).to_string()),
        a.text("to").unwrap_or_else(|| t.to_string()),
    )
}

pub fn summary(c: &Connection, a: &Value) -> AppResult<Value> {
    let (from, to) = range(a);
    let t = now().date();
    let week = (t - Duration::days(i64::from(t.weekday().num_days_from_monday()))).to_string();
    let month = t.format("%Y-%m-01").to_string();
    let visits = |since: &str| {
        let upper = super::upper_bound(&today_str());
        int(c, "SELECT COUNT(*) FROM treatments WHERE check_in_at >= ?1 AND check_in_at < ?2", params![since, upper])
    };
    let items = inventory::list(c)?;
    let pick = |f: &dyn Fn(&Value) -> bool| items.iter().filter(|i| f(i)).cloned().collect::<Vec<_>>();
    let value: i64 = items.iter().map(|i| i["stock"].as_i64().unwrap_or(0) * i["unit_price"].as_i64().unwrap_or(0)).sum();
    let mut money = cash::list(c, &json!({ "from": from, "to": to }))?;
    if let Some(m) = money.as_object_mut() {
        m.remove("transactions");
    }
    let upper = super::upper_bound(&to);
    let p = params![from, upper];
    let capacity = settings::get_int(c, "uks_capacity")?.max(1);
    let resting_now = int(c, "SELECT COUNT(*) FROM treatments WHERE status='RESTING'", [])?;
    let cap_ratio = resting_now as f64 / capacity as f64;
    let cap_level = if cap_ratio > 1.0 { "HIGH" } else if cap_ratio >= 0.8 { "MEDIUM" } else { "OK" };
    Ok(json!({
        "from": from, "to": to,
        "capacity": { "limit": capacity, "occupied": resting_now, "level": cap_level },
        "visits": {
            "today": visits(&today_str())?, "week": visits(&week)?, "month": visits(&month)?,
            "resting": int(c, "SELECT COUNT(*) FROM treatments WHERE status='RESTING'", [])?,
        },
        "visit_series": rows(c, "SELECT date(check_in_at) AS date, COUNT(*) AS count FROM treatments
            WHERE check_in_at >= ?1 AND check_in_at < ?2 GROUP BY 1 ORDER BY 1", p)?,
        "top_complaints": rows(c, "SELECT MIN(trim(complaint)) AS name, COUNT(*) AS count FROM treatments
            WHERE check_in_at >= ?1 AND check_in_at < ?2 GROUP BY lower(trim(complaint)) ORDER BY count DESC, name LIMIT 5", p)?,
        "top_classes": rows(c, "SELECT k.name, COUNT(*) AS count FROM treatments t JOIN patients p ON p.id=t.patient_id
            JOIN classes k ON k.id=p.class_id WHERE t.check_in_at >= ?1 AND t.check_in_at < ?2 GROUP BY k.id ORDER BY count DESC, k.name LIMIT 5", p)?,
        "top_items": rows(c, "SELECT i.name, i.unit, SUM(ti.qty_used) AS count FROM treatment_items ti JOIN treatments t ON t.id=ti.treatment_id
            JOIN inventory_items i ON i.id=ti.item_id WHERE t.check_in_at >= ?1 AND t.check_in_at < ?2 GROUP BY i.id ORDER BY count DESC, i.name LIMIT 5", p)?,
        "inventory": {
            "total": inventory::count_active(c)?, "asset_value": value,
            "low": pick(&|i| i["is_low"] == true),
            "expiring": pick(&|i| i["expiring_qty"].as_f64().is_some_and(|v| v > 0.0)),
            "expired": pick(&|i| i["expired_qty"].as_f64().is_some_and(|v| v > 0.0)),
        },
        "duty": {
            "by_status": rows(c, "SELECT status, COUNT(*) AS count FROM duty_attendances WHERE date >= ?1 AND date < ?2 GROUP BY status", p)?,
            "active_sanctions": int(c, "SELECT COUNT(*) FROM sanction_logs WHERE resolved=0 AND archived=0", [])?,
        },
        "cash": money,
    }))
}

/// Statistik lengkap & transparan: semua kunjungan, triage, tanda vital, relawan
/// penanganan, pemakaian obat, kapasitas UKS, dan siswa yang sering kembali.
pub fn full(c: &Connection, a: &Value) -> AppResult<Value> {
    let (from, to) = range(a);
    let upper = super::upper_bound(&to);
    let p = params![from, upper];
    let capacity = settings::get_int(c, "uks_capacity")?.max(1);
    let resting = int(c, "SELECT COUNT(*) FROM treatments WHERE status='RESTING'", [])?;
    let ratio = resting as f64 / capacity as f64;
    // Peringatan: SEDANG saat ruang hampir penuh (>=80%), TINGGI saat melebihi kapasitas.
    let level = if ratio > 1.0 { "HIGH" } else if ratio >= 0.8 { "MEDIUM" } else { "OK" };

    Ok(json!({
        "from": from, "to": to,
        "capacity": { "limit": capacity, "occupied": resting, "level": level },
        "totals": {
            "visits": int(c, "SELECT COUNT(*) FROM treatments WHERE check_in_at >= ?1 AND check_in_at < ?2", p)?,
            "patients_served": int(c, "SELECT COUNT(DISTINCT patient_id) FROM treatments WHERE check_in_at >= ?1 AND check_in_at < ?2", p)?,
            "patients_total": int(c, "SELECT COUNT(*) FROM patients WHERE is_deleted=0", [])?,
            "resting": resting,
            "rest_done": int(c, "SELECT COUNT(*) FROM treatments WHERE status='DONE' AND check_in_at >= ?1 AND check_in_at < ?2", p)?,
            "avg_rest_minutes": int(c, "SELECT CAST(COALESCE(AVG(duration_minutes),0) AS INTEGER) FROM treatments
                WHERE duration_minutes IS NOT NULL AND check_in_at >= ?1 AND check_in_at < ?2", p)?,
            "longest_rest": int(c, "SELECT COALESCE(MAX(duration_minutes),0) FROM treatments WHERE check_in_at >= ?1 AND check_in_at < ?2", p)?,
            "flagged": int(c, "SELECT COUNT(*) FROM patient_flags WHERE cleared_at IS NULL", [])?,
        },
        // Kunjungan per kelas — semua kelas tampil walau nol, supaya transparan.
        "by_class": rows(c, "SELECT k.name, COUNT(t.id) AS count,
                (SELECT COUNT(*) FROM patients p2 WHERE p2.class_id=k.id AND p2.is_deleted=0) AS students
            FROM classes k LEFT JOIN patients p ON p.class_id=k.id AND p.is_deleted=0
            LEFT JOIN treatments t ON t.patient_id=p.id AND t.check_in_at >= ?1 AND t.check_in_at < ?2
            GROUP BY k.id ORDER BY count DESC, k.name", p)?,
        "by_hour": rows(c, "SELECT strftime('%H', check_in_at) AS hour, COUNT(*) AS count FROM treatments
            WHERE check_in_at >= ?1 AND check_in_at < ?2 GROUP BY 1 ORDER BY 1", p)?,
        "by_weekday": rows(c, "SELECT strftime('%w', check_in_at) AS dow, COUNT(*) AS count FROM treatments
            WHERE check_in_at >= ?1 AND check_in_at < ?2 GROUP BY 1 ORDER BY 1", p)?,
        "by_complaint": rows(c, "SELECT MIN(trim(complaint)) AS name, COUNT(*) AS count FROM treatments
            WHERE check_in_at >= ?1 AND check_in_at < ?2 GROUP BY lower(trim(complaint)) ORDER BY count DESC, name LIMIT 40", p)?,
        "by_triage": rows(c, "SELECT COALESCE(triage,'BELUM') AS triage, COUNT(*) AS count FROM treatments
            WHERE check_in_at >= ?1 AND check_in_at < ?2 GROUP BY 1 ORDER BY count DESC", p)?,
        "vitals": {
            "measured": int(c, "SELECT COUNT(*) FROM treatments WHERE check_in_at >= ?1 AND check_in_at < ?2
                AND (spo2 IS NOT NULL OR systolic IS NOT NULL OR temperature IS NOT NULL OR pulse IS NOT NULL)", p)?,
            "spo2_low": int(c, "SELECT COUNT(*) FROM treatments WHERE spo2 IS NOT NULL AND spo2 < 94 AND check_in_at >= ?1 AND check_in_at < ?2", p)?,
            "fever": int(c, "SELECT COUNT(*) FROM treatments WHERE temperature >= 37.5 AND check_in_at >= ?1 AND check_in_at < ?2", p)?,
            "hypertension": int(c, "SELECT COUNT(*) FROM treatments WHERE systolic >= 140 AND check_in_at >= ?1 AND check_in_at < ?2", p)?,
            "series": rows(c, "SELECT date(check_in_at) AS date, ROUND(AVG(spo2),1) AS spo2_avg, ROUND(AVG(temperature),1) AS temp_avg,
                ROUND(AVG(pulse),0) AS pulse_avg FROM treatments
                WHERE check_in_at >= ?1 AND check_in_at < ?2 AND (spo2 IS NOT NULL OR temperature IS NOT NULL OR pulse IS NOT NULL)
                GROUP BY 1 ORDER BY 1", p)?,
        },
        "referrals": rows(c, "SELECT t.id, date(t.check_in_at) AS date, p.full_name, k.name AS class_name, t.complaint,
                t.referral, t.triage FROM treatments t JOIN patients p ON p.id=t.patient_id JOIN classes k ON k.id=p.class_id
            WHERE t.referral IS NOT NULL AND trim(t.referral) <> '' AND t.check_in_at >= ?1 AND t.check_in_at < ?2
            ORDER BY t.check_in_at DESC LIMIT 50", p)?,
        "handlers": rows(c, "SELECT v.full_name, COALESCE(v.role_title,'Relawan') AS role_title, COUNT(th.treatment_id) AS count
            FROM treatment_handlers th JOIN volunteers v ON v.id=th.volunteer_id
            JOIN treatments t ON t.id=th.treatment_id WHERE t.check_in_at >= ?1 AND t.check_in_at < ?2
            GROUP BY v.id ORDER BY count DESC, v.full_name", p)?,
        "medicines": rows(c, "SELECT i.name, i.unit, SUM(ti.qty_used) AS count FROM treatment_items ti
            JOIN treatments t ON t.id=ti.treatment_id JOIN inventory_items i ON i.id=ti.item_id
            WHERE t.check_in_at >= ?1 AND t.check_in_at < ?2 GROUP BY i.id ORDER BY count DESC, i.name LIMIT 40", p)?,
        // Siswa yang sering kembali ke UKS dalam periode — dasar tindak lanjut dokter.
        "frequent": rows(c, "SELECT p.id AS patient_id, p.full_name, k.name AS class_name, COUNT(t.id) AS visits,
                GROUP_CONCAT(DISTINCT trim(t.complaint)) AS complaints,
                MAX(t.check_in_at) AS last_visit,
                (SELECT f.id FROM patient_flags f WHERE f.patient_id=p.id AND f.cleared_at IS NULL AND f.kind='DOCTOR') AS flag_id
            FROM treatments t JOIN patients p ON p.id=t.patient_id JOIN classes k ON k.id=p.class_id
            WHERE t.check_in_at >= ?1 AND t.check_in_at < ?2
            GROUP BY p.id HAVING COUNT(t.id) >= 2 ORDER BY visits DESC, p.full_name LIMIT 40", p)?,
        "duty": {
            "by_status": rows(c, "SELECT status, COUNT(*) AS count FROM duty_attendances WHERE date >= ?1 AND date < ?2 GROUP BY status", p)?,
            "active_sanctions": int(c, "SELECT COUNT(*) FROM sanction_logs WHERE resolved=0 AND archived=0", [])?,
        },
        // Tabel transparansi: seluruh kunjungan lengkap dengan tanda vital & penangan.
        "treatments": rows(c, "SELECT t.id, t.check_in_at, t.check_out_at, t.duration_minutes, t.status, t.complaint,
                t.action_note, t.triage, t.spo2, t.systolic, t.diastolic, t.pulse, t.temperature, t.respiration,
                t.referral, t.vitals_note, p.full_name, k.name AS class_name, p.allergies,
                (SELECT GROUP_CONCAT(i2.name || ' x' || ti.qty_used, ', ') FROM treatment_items ti JOIN inventory_items i2 ON i2.id=ti.item_id
                 WHERE ti.treatment_id=t.id) AS items_text,
                (SELECT GROUP_CONCAT(v.full_name, ', ') FROM treatment_handlers th JOIN volunteers v ON v.id=th.volunteer_id
                 WHERE th.treatment_id=t.id) AS handlers_text
            FROM treatments t JOIN patients p ON p.id=t.patient_id JOIN classes k ON k.id=p.class_id
            WHERE t.check_in_at >= ?1 AND t.check_in_at < ?2 ORDER BY t.check_in_at DESC LIMIT 500", p)?,
    }))
}

/// Data lengkap untuk ekspor Excel/PDF/CSV/JSON.
pub fn report(c: &Connection, a: &Value) -> AppResult<Value> {
    let (from, to) = range(a);
    let upper = super::upper_bound(&to);
    let p = params![from, upper];
    Ok(json!({
        "from": from, "to": to,
        "account": account::get(c)?,
        "patients": rows(c, "SELECT p.full_name, k.name AS class_name, p.qr_code, p.allergies, p.emergency_contact
            FROM patients p JOIN classes k ON k.id=p.class_id WHERE p.is_deleted=0 ORDER BY k.name, p.full_name", [])?,
        "treatments": rows(c, "SELECT t.check_in_at, t.check_out_at, t.duration_minutes, t.status, p.full_name, k.name AS class_name, t.complaint, t.action_note,
            t.triage, t.spo2, t.systolic, t.diastolic, t.pulse, t.temperature, t.respiration, t.referral, t.vitals_note,
            (SELECT GROUP_CONCAT(v.full_name, ', ') FROM treatment_handlers th JOIN volunteers v ON v.id=th.volunteer_id WHERE th.treatment_id=t.id) AS handlers_text,
            (SELECT GROUP_CONCAT(i.name || ' x' || ti.qty_used, ', ') FROM treatment_items ti JOIN inventory_items i ON i.id=ti.item_id WHERE ti.treatment_id=t.id) AS items_text
            FROM treatments t JOIN patients p ON p.id=t.patient_id JOIN classes k ON k.id=p.class_id
            WHERE t.check_in_at >= ?1 AND t.check_in_at < ?2 ORDER BY t.check_in_at", p)?,
        "items": inventory::list(c)?,
        "mutations": rows(c, "SELECT m.created_at, i.name AS item_name, m.type, m.qty, i.unit, b.batch_code, b.expired_date, m.note
            FROM stock_mutations m JOIN inventory_items i ON i.id=m.item_id LEFT JOIN inventory_batches b ON b.id=m.batch_id
            WHERE m.created_at >= ?1 AND m.created_at < ?2 ORDER BY m.id", p)?,
        "attendances": rows(c, "SELECT a.date, v.full_name, a.status, a.scanned_at, a.note, w.full_name AS swap_with_name
            FROM duty_attendances a JOIN volunteers v ON v.id=a.volunteer_id LEFT JOIN volunteers w ON w.id=a.swap_with_id
            WHERE a.date >= ?1 AND a.date < ?2 ORDER BY a.date, v.full_name", p)?,
        "sanctions": rows(c, "SELECT s.created_at, v.full_name, s.period_key, s.absence_count, s.level, s.sanction_text, s.resolved
            FROM sanction_logs s JOIN volunteers v ON v.id=s.volunteer_id WHERE s.created_at >= ?1 AND s.created_at < ?2 ORDER BY s.id", p)?,
        "cash": cash::list(c, &json!({ "from": from, "to": to }))?,
        "rabs": rab::list(c)?,
    }))
}
