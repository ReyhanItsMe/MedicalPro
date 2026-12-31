use rusqlite::{params, Connection};
use serde_json::{json, Value};

use super::{inventory, need_row, rows};
use crate::{
    commands::Done,
    error::{biz, AppResult},
    utils::{args::Args, now_str, today_str},
};

fn items(c: &Connection, id: i64) -> AppResult<Vec<Value>> {
    rows(c, "SELECT * FROM rab_items WHERE rab_id=?1 ORDER BY category, id", [id])
}

pub fn list(c: &Connection) -> AppResult<Vec<Value>> {
    let mut plans = rows(c, "SELECT * FROM rab_plans ORDER BY id DESC", [])?;
    for p in &mut plans {
        p["items"] = items(c, p["id"].as_i64().unwrap_or(0))?.into();
    }
    Ok(plans)
}

fn plan(c: &Connection, a: &Value) -> AppResult<(i64, Value)> {
    let id = a.need_int("id", "RAB")?;
    Ok((id, need_row(c, "SELECT * FROM rab_plans WHERE id=?1", [id], "RAB")?))
}

pub fn save(c: &Connection, a: &Value) -> AppResult<Done> {
    let title = a.need_text("title", "Judul RAB")?;
    let list = a.list("items");
    if list.is_empty() {
        return biz("Tambahkan minimal satu barang ke RAB");
    }
    let id = if a.int("id").is_some() {
        let (id, p) = plan(c, a)?;
        if p["status"] != "DRAFT" {
            return biz("Hanya RAB berstatus draft yang bisa diubah");
        }
        c.execute("UPDATE rab_plans SET title=?1 WHERE id=?2", params![title, id])?;
        for r in crate::db::rows(c, "SELECT id FROM rab_items WHERE rab_id=?1", [id])? {
            if let Some(iid) = r["id"].as_i64() {
                let _ = crate::cloud::sync::enqueue_delete(c, "rab_items", iid, &crate::cloud::sync::new_request_id());
                c.execute("DELETE FROM rab_items WHERE id=?1", [iid])?;
            }
        }
        id
    } else {
        c.execute("INSERT INTO rab_plans(title, created_at) VALUES (?1,?2)", params![title, now_str()])?;
        c.last_insert_rowid()
    };
    let mut total: i64 = 0;
    for i in list {
        let (qty, price) = (i.min_int("qty", "Jumlah", 1)?, i.min_int("unit_price", "Harga satuan", 0)?);
        let Some((sub, sum)) = qty.checked_mul(price).and_then(|s| Some((s, total.checked_add(s)?))) else {
            return biz("Total RAB terlalu besar");
        };
        total = sum;
        c.execute(
            "INSERT INTO rab_items(rab_id, item_id, item_name, category, unit, qty, unit_price, subtotal) VALUES (?1,?2,?3,?4,?5,?6,?7,?8)",
            params![id, i.int("item_id"), i.need_text("item_name", "Nama barang")?, i.need_text("category", "Kategori")?,
                    i.need_text("unit", "Satuan")?, qty, price, sub],
        )?;
        let _ = crate::cloud::sync::enqueue(c, "rab_items", c.last_insert_rowid(), &crate::cloud::sync::new_request_id());
    }
    c.execute("UPDATE rab_plans SET total_amount=?1 WHERE id=?2", params![total, id])?;
    Done::ok(json!({ "id": id }), "rab_plans", Some(id), format!("Menyimpan RAB {title} senilai Rp{total}"))
}

pub fn set_status(c: &Connection, a: &Value) -> AppResult<Done> {
    let (id, p) = plan(c, a)?;
    let to = a.need_text("status", "Status")?;
    match (p["status"].as_str(), to.as_str()) {
        (Some("DRAFT"), "APPROVED") | (Some("APPROVED"), "DRAFT") => {}
        _ => return biz("Perubahan status RAB tidak diizinkan"),
    }
    c.execute("UPDATE rab_plans SET status=?1 WHERE id=?2", params![to, id])?;
    let verb = if to == "APPROVED" { "Menyetujui" } else { "Mengembalikan ke draft" };
    Done::ok(json!(null), "rab_plans", Some(id), format!("{verb} RAB {}", p["title"].as_str().unwrap_or("")))
}

pub fn delete(c: &Connection, a: &Value) -> AppResult<Done> {
    let (id, p) = plan(c, a)?;
    if p["status"] == "REALIZED" {
        return biz("RAB yang sudah direalisasi tidak bisa dihapus");
    }
    for r in crate::db::rows(c, "SELECT id FROM rab_items WHERE rab_id=?1", [id])? {
        if let Some(iid) = r["id"].as_i64() {
            let _ = crate::cloud::sync::enqueue_delete(c, "rab_items", iid, &crate::cloud::sync::new_request_id());
            c.execute("DELETE FROM rab_items WHERE id=?1", [iid])?;
        }
    }
    let _ = crate::cloud::sync::enqueue_delete(c, "rab_plans", id, &crate::cloud::sync::new_request_id());
    c.execute("DELETE FROM rab_plans WHERE id=?1", [id])?;
    Done::ok(json!(null), "rab_plans", Some(id), format!("Menghapus RAB {}", p["title"].as_str().unwrap_or("")))
}

/// Realisasi: stok bertambah dan kas berkurang dalam satu transaksi (dibuka oleh dispatcher).
/// `batches`: [{ rab_item_id, batch_code?, expired_date? }]
pub fn realize(c: &Connection, a: &Value) -> AppResult<Done> {
    let (id, p) = plan(c, a)?;
    match p["status"].as_str() {
        Some("APPROVED") => {}
        Some("REALIZED") => return biz("RAB sudah direalisasi"),
        _ => return biz("RAB harus disetujui sebelum direalisasi"),
    }
    let title = p["title"].as_str().unwrap_or("");
    let batches = a.list("batches");
    for i in items(c, id)? {
        let rid = i["id"].as_i64();
        let (name, price) = (i["item_name"].as_str().unwrap_or(""), i["unit_price"].as_i64().unwrap_or(0));
        let known = match i["item_id"].as_i64() {
            Some(x) => super::int(c, "SELECT id FROM inventory_items WHERE id=?1 AND is_deleted=0", [x])?,
            // Barang baru dengan nama & satuan sama tidak digandakan.
            None => super::int(
                c,
                "SELECT id FROM inventory_items WHERE name=?1 COLLATE NOCASE AND unit=?2 COLLATE NOCASE AND is_deleted=0",
                params![name, i["unit"].as_str()],
            )?,
        };
        let item = if known > 0 {
            c.execute("UPDATE inventory_items SET unit_price=?1, updated_at=?2 WHERE id=?3", params![price, now_str(), known])?;
            let _ = crate::cloud::sync::enqueue(c, "inventory_items", known, &crate::cloud::sync::new_request_id());
            known
        } else {
            c.execute(
                "INSERT INTO inventory_items(name, category, unit, unit_price, updated_at) VALUES (?1,?2,?3,?4,?5)",
                params![name, i["category"].as_str(), i["unit"].as_str(), price, now_str()],
            )?;
            let nid = c.last_insert_rowid();
            let _ = crate::cloud::sync::enqueue(c, "inventory_items", nid, &crate::cloud::sync::new_request_id());
            nid
        };
        c.execute("UPDATE rab_items SET item_id=?1 WHERE id=?2", params![item, rid])?;
        if let Some(ridv) = rid {
            let _ = crate::cloud::sync::enqueue(c, "rab_items", ridv, &crate::cloud::sync::new_request_id());
        }
        let b = batches.iter().find(|b| b["rab_item_id"].as_i64() == rid).cloned().unwrap_or(Value::Null);
        inventory::receive(c, inventory::Incoming {
            item,
            qty: inventory::qty_of(&i["qty"]),
            batch_code: b.text("batch_code"),
            expired: b.text("expired_date"),
            kind: "RAB",
            ref_id: Some(id),
            note: Some(title),
        })?;
    }
    let total = p["total_amount"].as_i64().unwrap_or(0);
    if total > 0 {
        c.execute(
            "INSERT INTO cash_transactions(type, category, amount, description, date, ref_rab_id) VALUES ('EXPENSE','Realisasi RAB',?1,?2,?3,?4)",
            params![total, title, today_str(), id],
        )?;
        let _ = crate::cloud::sync::enqueue(c, "cash_transactions", c.last_insert_rowid(), &crate::cloud::sync::new_request_id());
    }
    c.execute("UPDATE rab_plans SET status='REALIZED', realized_at=?1 WHERE id=?2", params![now_str(), id])?;
    Done::ok(json!(null), "rab_plans", Some(id), format!("Merealisasikan RAB {title} senilai Rp{total}"))
}
