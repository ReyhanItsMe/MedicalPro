use chrono::{Datelike, Duration};
use rusqlite::{params, Connection};
use serde_json::{json, Value};

use super::{account, cash, int, inventory, rab, rows};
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
    let visits = |since: &str| int(c, "SELECT COUNT(*) FROM treatments WHERE date(check_in_at) BETWEEN ?1 AND ?2", params![since, today_str()]);
    let items = inventory::list(c)?;
    let pick = |f: &dyn Fn(&Value) -> bool| items.iter().filter(|i| f(i)).cloned().collect::<Vec<_>>();
    let value: i64 = items.iter().map(|i| i["stock"].as_i64().unwrap_or(0) * i["unit_price"].as_i64().unwrap_or(0)).sum();
    let mut money = cash::list(c, &json!({ "from": from, "to": to }))?;
    if let Some(m) = money.as_object_mut() {
        m.remove("transactions");
    }
    let p = params![from, to];
    Ok(json!({
        "from": from, "to": to,
        "visits": {
            "today": visits(&today_str())?, "week": visits(&week)?, "month": visits(&month)?,
            "resting": int(c, "SELECT COUNT(*) FROM treatments WHERE status='RESTING'", [])?,
        },
        "visit_series": rows(c, "SELECT date(check_in_at) AS date, COUNT(*) AS count FROM treatments
            WHERE date(check_in_at) BETWEEN ?1 AND ?2 GROUP BY 1 ORDER BY 1", p)?,
        "top_complaints": rows(c, "SELECT MIN(trim(complaint)) AS name, COUNT(*) AS count FROM treatments
            WHERE date(check_in_at) BETWEEN ?1 AND ?2 GROUP BY lower(trim(complaint)) ORDER BY count DESC, name LIMIT 5", p)?,
        "top_classes": rows(c, "SELECT k.name, COUNT(*) AS count FROM treatments t JOIN patients p ON p.id=t.patient_id
            JOIN classes k ON k.id=p.class_id WHERE date(t.check_in_at) BETWEEN ?1 AND ?2 GROUP BY k.id ORDER BY count DESC, k.name LIMIT 5", p)?,
        "top_items": rows(c, "SELECT i.name, i.unit, SUM(ti.qty_used) AS count FROM treatment_items ti JOIN treatments t ON t.id=ti.treatment_id
            JOIN inventory_items i ON i.id=ti.item_id WHERE date(t.check_in_at) BETWEEN ?1 AND ?2 GROUP BY i.id ORDER BY count DESC, i.name LIMIT 5", p)?,
        "inventory": {
            "total": inventory::count_active(c)?, "asset_value": value,
            "low": pick(&|i| i["is_low"] == true),
            "expiring": pick(&|i| i["expiring_qty"].as_i64() > Some(0)),
            "expired": pick(&|i| i["expired_qty"].as_i64() > Some(0)),
        },
        "duty": {
            "by_status": rows(c, "SELECT status, COUNT(*) AS count FROM duty_attendances WHERE date BETWEEN ?1 AND ?2 GROUP BY status", p)?,
            "active_sanctions": int(c, "SELECT COUNT(*) FROM sanction_logs WHERE resolved=0 AND archived=0", [])?,
        },
        "cash": money,
    }))
}

/// Data lengkap untuk ekspor Excel/PDF/CSV/JSON.
pub fn report(c: &Connection, a: &Value) -> AppResult<Value> {
    let (from, to) = range(a);
    let p = params![from, to];
    Ok(json!({
        "from": from, "to": to,
        "account": account::get(c)?,
        "patients": rows(c, "SELECT p.full_name, k.name AS class_name, p.qr_code, p.allergies, p.emergency_contact
            FROM patients p JOIN classes k ON k.id=p.class_id WHERE p.is_deleted=0 ORDER BY k.name, p.full_name", [])?,
        "treatments": rows(c, "SELECT t.check_in_at, t.check_out_at, t.duration_minutes, t.status, p.full_name, k.name AS class_name, t.complaint, t.action_note,
            (SELECT GROUP_CONCAT(i.name || ' x' || ti.qty_used, ', ') FROM treatment_items ti JOIN inventory_items i ON i.id=ti.item_id WHERE ti.treatment_id=t.id) AS items_text
            FROM treatments t JOIN patients p ON p.id=t.patient_id JOIN classes k ON k.id=p.class_id
            WHERE date(t.check_in_at) BETWEEN ?1 AND ?2 ORDER BY t.check_in_at", p)?,
        "items": inventory::list(c)?,
        "mutations": rows(c, "SELECT m.created_at, i.name AS item_name, m.type, m.qty, i.unit, b.batch_code, b.expired_date, m.note
            FROM stock_mutations m JOIN inventory_items i ON i.id=m.item_id LEFT JOIN inventory_batches b ON b.id=m.batch_id
            WHERE date(m.created_at) BETWEEN ?1 AND ?2 ORDER BY m.id", p)?,
        "attendances": rows(c, "SELECT a.date, v.full_name, a.status, a.scanned_at, a.note, w.full_name AS swap_with_name
            FROM duty_attendances a JOIN volunteers v ON v.id=a.volunteer_id LEFT JOIN volunteers w ON w.id=a.swap_with_id
            WHERE a.date BETWEEN ?1 AND ?2 ORDER BY a.date, v.full_name", p)?,
        "sanctions": rows(c, "SELECT s.created_at, v.full_name, s.period_key, s.absence_count, s.level, s.sanction_text, s.resolved
            FROM sanction_logs s JOIN volunteers v ON v.id=s.volunteer_id WHERE date(s.created_at) BETWEEN ?1 AND ?2 ORDER BY s.id", p)?,
        "cash": cash::list(c, &json!({ "from": from, "to": to }))?,
        "rabs": rab::list(c)?,
    }))
}
