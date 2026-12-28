//! Penanda tindak lanjut pasien, mis. "wajib periksa ke dokter" untuk siswa yang
//! terlalu sering kembali ke UKS. Tanda bisa dihapus setelah ditindaklanjuti.
use rusqlite::{params, Connection};
use serde_json::{json, Value};

use super::{need_row, row, rows};
use crate::{
    commands::Done,
    error::{biz, AppResult},
    utils::{args::Args, now_str},
};

const KINDS: [&str; 4] = ["DOCTOR", "OBSERVE", "ALLERGY", "OTHER"];

pub fn list(c: &Connection, a: &Value) -> AppResult<Vec<Value>> {
    let patient = a.int("patient_id");
    rows(
        c,
        "SELECT f.id, f.patient_id, f.kind, f.note, f.created_at, f.cleared_at, p.full_name, k.name AS class_name
         FROM patient_flags f JOIN patients p ON p.id = f.patient_id JOIN classes k ON k.id = p.class_id
         WHERE f.cleared_at IS NULL AND (?1 IS NULL OR f.patient_id = ?1)
         ORDER BY f.created_at DESC LIMIT 200",
        [patient],
    )
}

pub fn save(c: &Connection, a: &Value) -> AppResult<Done> {
    let patient = a.need_int("patient_id", "Pasien")?;
    let kind = a.text("kind").unwrap_or_else(|| "DOCTOR".into());
    if !KINDS.contains(&kind.as_str()) {
        return biz("Jenis penanda tidak dikenal");
    }
    let p = need_row(c, "SELECT full_name FROM patients WHERE id = ?1 AND is_deleted = 0", [patient], "Pasien")?;
    let name = p["full_name"].as_str().unwrap_or("").to_string();
    // Satu penanda aktif per pasien per jenis supaya tidak menumpuk.
    let existing = row(
        c,
        "SELECT id FROM patient_flags WHERE patient_id = ?1 AND kind = ?2 AND cleared_at IS NULL",
        params![patient, kind],
    )?
    .and_then(|v| v["id"].as_i64());
    let id = match existing {
        Some(id) => {
            c.execute("UPDATE patient_flags SET note = ?1 WHERE id = ?2", params![a.text("note"), id])?;
            id
        }
        None => {
            c.execute(
                "INSERT INTO patient_flags(patient_id, kind, note, created_at) VALUES (?1,?2,?3,?4)",
                params![patient, kind, a.text("note"), now_str()],
            )?;
            c.last_insert_rowid()
        }
    };
    let label = if kind == "DOCTOR" { "wajib periksa dokter" } else { "tindak lanjut" };
    Done::ok(json!({ "id": id }), "patient_flags", Some(id), format!("Menandai {name}: {label}"))
}

pub fn clear(c: &Connection, a: &Value) -> AppResult<Done> {
    let id = a.need_int("id", "Penanda")?;
    let f = need_row(
        c,
        "SELECT f.id, p.full_name FROM patient_flags f JOIN patients p ON p.id = f.patient_id WHERE f.id = ?1",
        [id],
        "Penanda",
    )?;
    c.execute(
        "UPDATE patient_flags SET cleared_at = ?1, cleared_by = ?2 WHERE id = ?3",
        params![now_str(), a.text("by"), id],
    )?;
    Done::ok(
        json!(null),
        "patient_flags",
        Some(id),
        format!("Menghapus tanda tindak lanjut {}", f["full_name"].as_str().unwrap_or("")),
    )
}
