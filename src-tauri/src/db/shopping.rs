//! Draf belanja otomatis dari stok menipis & obat mendekati kedaluwarsa.
//! Satu daftar flat (`shopping_items`) dengan status `done`; bisa dibesarkan
//! jadi RAB (`shopping.to_rab`) tanpa mengetik ulang.
use rusqlite::{params, Connection};
use serde_json::{json, Value};

use super::{inventory, need_row};
use crate::{
    commands::Done,
    error::{biz, AppResult},
    utils::{args::Args, now_str},
};

pub fn list(c: &Connection, _a: &Value) -> AppResult<Value> {
    let items = rows_(c)?;
    let total: f64 = items.iter().filter(|i| i["done"].as_i64() != Some(1)).map(|i| i["qty"].as_f64().unwrap_or(0.0) * i["est_price"].as_f64().unwrap_or(0.0)).sum();
    Ok(json!({ "items": items, "est_total": total as i64 }))
}

fn rows_(c: &Connection) -> AppResult<Vec<Value>> {
    super::rows(
        c,
        "SELECT s.*, i.unit_price AS ref_price FROM shopping_items s
         LEFT JOIN inventory_items i ON i.id = s.inventory_item_id
         ORDER BY s.done, s.id DESC",
        [],
    )
}

/// Isi draf dari stok menipis & kedaluwarsa (sumber yang sama dengan statistik).
/// Barang yang sudah ada di draf (belum selesai) tidak diduplikasi.
pub fn generate(c: &Connection, _a: &Value) -> AppResult<Done> {
    let ada: Vec<String> = rows_(c)?
        .into_iter()
        .filter(|i| i["done"].as_i64() != Some(1))
        .filter_map(|i| i["name"].as_str().map(str::to_string))
        .collect();
    let items = inventory::list(c)?;
    let mut n = 0usize;
    let mut catatan = Vec::new();
    for i in &items {
        let name = i["name"].as_str().unwrap_or_default().to_string();
        let (source, qty, note) = if i["expiring_qty"].as_f64().is_some_and(|v| v > 0.0) {
            ("expiry", i["expiring_qty"].as_f64().unwrap_or(1.0), "Penggantian stok mendekati kedaluwarsa")
        } else if i["is_low"] == json!(true) {
            let kurang = (i["min_stock"].as_i64().unwrap_or(1) as f64 - i["stock"].as_f64().unwrap_or(0.0)).max(1.0);
            ("low_stock", kurang, "Stok di bawah batas minimum")
        } else {
            continue;
        };
        if ada.iter().any(|x| x.eq_ignore_ascii_case(&name)) {
            continue;
        }
        c.execute(
            "INSERT INTO shopping_items(inventory_item_id, source, name, qty, unit, est_price, note, created_at)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8)",
            params![
                i["id"].as_i64(),
                source,
                name,
                qty,
                i["unit"].as_str().unwrap_or(""),
                i["unit_price"].as_i64().unwrap_or(0),
                note,
                now_str()
            ],
        )?;
        let _ = crate::cloud::sync::enqueue(c, "shopping_items", c.last_insert_rowid(), &crate::cloud::sync::new_request_id());
        catatan.push(name);
        n += 1;
    }
    let ringkas = if catatan.is_empty() { "tidak ada tambahan baru".to_string() } else { catatan.join(", ") };
    let id_terakhir: Option<i64> = c.query_row("SELECT id FROM shopping_items ORDER BY id DESC LIMIT 1", [], |r| r.get(0)).ok();
    Done::ok(
        json!({ "added": n }),
        "shopping_items",
        id_terakhir,
        format!("Draf belanja diperbarui (+{n}): {ringkas}"),
    )
}

pub fn save(c: &Connection, a: &Value) -> AppResult<Done> {
    let name = a.need_text("name", "Nama barang")?;
    let qty = a.min_num("qty", "Jumlah", 0.001)?;
    let ambil = |k: &str| a.text(k).unwrap_or_default();
    let est_price = a.int("est_price").unwrap_or(0).clamp(0, 1_000_000_000_000);
    let id = match a.int("id") {
        Some(id) => {
            need_row(c, "SELECT id FROM shopping_items WHERE id = ?1", [id], "Barang")?;
            c.execute(
                "UPDATE shopping_items SET name=?1, qty=?2, unit=?3, est_price=?4, note=?5 WHERE id=?6",
                params![name, qty, ambil("unit"), est_price, ambil("note"), id],
            )?;
            id
        }
        None => {
            c.execute(
                "INSERT INTO shopping_items(inventory_item_id, source, name, qty, unit, est_price, note, created_at)
                 VALUES (?1,'manual',?2,?3,?4,?5,?6,?7)",
                params![a.int("inventory_item_id"), name, qty, ambil("unit"), est_price, ambil("note"), now_str()],
            )?;
            c.last_insert_rowid()
        }
    };
    Done::ok(json!({ "id": id }), "shopping_items", Some(id), format!("Draf belanja: {name}"))
}

pub fn done(c: &Connection, a: &Value) -> AppResult<Done> {
    let id = a.need_int("id", "Barang")?;
    c.execute("UPDATE shopping_items SET done = 1 - done WHERE id = ?1", [id])?;
    Done::ok(json!(null), "shopping_items", Some(id), "Mengubah status barang draf belanja")
}

pub fn remove(c: &Connection, a: &Value) -> AppResult<Done> {
    let id = a.need_int("id", "Barang")?;
    let s = need_row(c, "SELECT name FROM shopping_items WHERE id = ?1", [id], "Barang")?;
    let _ = crate::cloud::sync::enqueue_delete(c, "shopping_items", id, &crate::cloud::sync::new_request_id());
    c.execute("DELETE FROM shopping_items WHERE id = ?1", [id])?;
    Done::ok(json!(null), "shopping_items", Some(id), format!("Menghapus {} dari draf belanja", s["name"].as_str().unwrap_or("")))
}

pub fn clear_done(c: &Connection, _a: &Value) -> AppResult<Done> {
    let n = super::int(c, "SELECT COUNT(*) FROM shopping_items WHERE done = 1", [])?;
    for r in super::rows(c, "SELECT id FROM shopping_items WHERE done = 1", [])? {
        if let Some(id) = r["id"].as_i64() {
            let _ = crate::cloud::sync::enqueue_delete(c, "shopping_items", id, &crate::cloud::sync::new_request_id());
        }
    }
    c.execute("DELETE FROM shopping_items WHERE done = 1", [])?;
    Done::ok(json!({ "removed": n }), "shopping_items", None, format!("Membersihkan {n} barang selesai dari draf belanja"))
}

/// Jadikan draf (yang belum selesai) RAB baru berstatus DRAFT.
pub fn to_rab(c: &Connection, a: &Value) -> AppResult<Done> {
    let title = a.text("title").unwrap_or_else(|| format!("Belanja UKS {}", &now_str()[..10]));
    let items: Vec<Value> = rows_(c)?
        .into_iter()
        .filter(|i| i["done"].as_i64() != Some(1))
        .collect();
    if items.is_empty() {
        return biz("Draf belanja kosong — tidak ada yang bisa dijadikan RAB");
    }
    let mut total: i64 = 0;
    let mut payload = Vec::new();
    for i in &items {
        let qty = i["qty"].as_f64().unwrap_or(1.0).ceil() as i64;
        let price = i["est_price"].as_i64().unwrap_or(0);
        let Some(sub) = qty.checked_mul(price) else {
            return biz("Total belanja terlalu besar");
        };
        let Some(jumlah) = total.checked_add(sub) else {
            return biz("Total belanja terlalu besar");
        };
        total = jumlah;
        payload.push(json!({
            "item_id": i["inventory_item_id"],
            "item_name": i["name"],
            "category": "Belanja UKS",
            "unit": i["unit"],
            "qty": qty.max(1),
            "unit_price": price,
        }));
    }
    let res = super::rab::save(c, &json!({ "title": title, "items": payload }))?;
    // Tandai barang draf selesai (sudah masuk RAB).
    for i in &items {
        if let Some(id) = i["id"].as_i64() {
            c.execute("UPDATE shopping_items SET done = 1 WHERE id = ?1", [id])?;
            let _ = crate::cloud::sync::enqueue(c, "shopping_items", id, &crate::cloud::sync::new_request_id());
        }
    }
    Done::ok(
        json!({ "rab_id": res.value["id"].clone(), "total": total }),
        "shopping_items",
        None,
        format!("Draf belanja menjadi RAB \"{title}\" senilai Rp{total}"),
    )
}

#[cfg(test)]
mod uji {
    use super::*;
    use rusqlite::Connection;

    fn db() -> Connection {
        let mut c = Connection::open_in_memory().unwrap();
        crate::db::migrate(&mut c).unwrap();
        c
    }

    #[test]
    fn manual_generate_dan_to_rab() {
        let c = db();
        // Barang manual.
        save(&c, &json!({ "name": "Minyak Kayu Putih", "qty": 2.0, "unit": "botol", "est_price": 15000 })).unwrap();
        // Generate: tanpa stok → tidak menambah apa pun.
        let g = generate(&c, &json!({})).unwrap();
        assert_eq!(g.value["added"], json!(0));
        // Item stok rendah.
        super::super::inventory::save(&c, std::path::Path::new("/tmp"), &json!({
            "name": "Paracetamol", "category": "Obat", "unit": "tablet", "unit_price": 500, "min_stock": 10
        })).unwrap();
        let g = generate(&c, &json!({})).unwrap();
        assert_eq!(g.value["added"], json!(1), "stok 0 < min 10 → masuk draf");
        // Generate ulang tidak menduplikasi.
        let g = generate(&c, &json!({})).unwrap();
        assert_eq!(g.value["added"], json!(0));
        let l = list(&c, &json!({})).unwrap();
        let n: i64 = c.query_row("SELECT COUNT(*) FROM shopping_items", [], |r| r.get(0)).unwrap();
        assert_eq!(n, 2);
        assert!(l["est_total"].as_i64().unwrap() > 0);
        // Jadikan RAB → semua item done + RAB tersimpan.
        let r = to_rab(&c, &json!({})).unwrap();
        assert!(r.value["rab_id"].as_i64().is_some());
        let sisa: i64 = c.query_row("SELECT COUNT(*) FROM shopping_items WHERE done = 0", [], |r| r.get(0)).unwrap();
        assert_eq!(sisa, 0);
        let rab: i64 = c.query_row("SELECT COUNT(*) FROM rab_items", [], |r| r.get(0)).unwrap();
        assert_eq!(rab, 2);
        // Hapus manual mengantre sinkron.
        let id: i64 = c.query_row("SELECT id FROM shopping_items LIMIT 1", [], |r| r.get(0)).unwrap();
        remove(&c, &json!({ "id": id })).unwrap();
        let n: i64 = c.query_row("SELECT COUNT(*) FROM shopping_items", [], |r| r.get(0)).unwrap();
        assert_eq!(n, 1);
    }
}
