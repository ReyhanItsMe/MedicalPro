use std::path::Path;

use rusqlite::{params, Connection};
use serde_json::{json, Value};

use super::{int, need_row, rows, settings};
use crate::{
    commands::Done,
    error::{biz, AppResult},
    utils::{args::Args, image, now, now_str, parse_date, today_str},
};

/// Membaca kolom jumlah (INTEGER dari data lama maupun REAL untuk stok desimal).
pub fn qty_of(v: &Value) -> f64 {
    v.as_f64().unwrap_or(0.0)
}

/// Jumlah untuk teks: `3` → "3", `2.5` → "2,5" (gaya Indonesia).
pub fn qty_text(n: f64) -> String {
    if (n - n.round()).abs() < 0.000_5 {
        (n.round() as i64).to_string()
    } else {
        format!("{n:.3}")
            .trim_end_matches('0')
            .trim_end_matches('.')
            .replace('.', ",")
    }
}

/// `usable` = stok yang belum kedaluwarsa; hanya stok ini yang boleh dipakai pasien.
/// Parameter: ?1 = hari ini, ?2 = batas tanggal peringatan kedaluwarsa.
const OVERVIEW: &str = "
SELECT i.id, i.name, i.category, i.unit, i.conversion_note, i.unit_price, i.min_stock, i.photo_path, i.notes, i.updated_at,
  COALESCE(SUM(b.qty_remaining), 0) AS stock,
  COALESCE(SUM(CASE WHEN b.expired_date IS NULL OR b.expired_date >= ?1 THEN b.qty_remaining END), 0) AS usable,
  COALESCE(SUM(CASE WHEN b.expired_date < ?1 THEN b.qty_remaining END), 0) AS expired_qty,
  COALESCE(SUM(CASE WHEN b.expired_date >= ?1 AND b.expired_date <= ?2 THEN b.qty_remaining END), 0) AS expiring_qty,
  MIN(CASE WHEN b.qty_remaining > 0 THEN b.expired_date END) AS nearest_expiry
FROM inventory_items i LEFT JOIN inventory_batches b ON b.item_id = i.id
WHERE i.is_deleted = 0";

pub fn list(c: &Connection) -> AppResult<Vec<Value>> {
    let warn = now().date() + chrono::Days::new(settings::get_int(c, "expiry_warning_days")? as u64);
    let mut items = rows(
        c,
        &format!("{OVERVIEW} GROUP BY i.id ORDER BY i.name COLLATE NOCASE"),
        params![today_str(), warn.to_string()],
    )?;
    for i in &mut items {
        i["is_low"] = json!(qty_of(&i["usable"]) <= qty_of(&i["min_stock"]));
    }
    Ok(items)
}

pub fn detail(c: &Connection, a: &Value) -> AppResult<Value> {
    let id = a.need_int("id", "Barang")?;
    Ok(json!({
        "batches": rows(c, "SELECT * FROM inventory_batches WHERE item_id = ?1 AND qty_remaining > 0
                            ORDER BY expired_date IS NULL, expired_date, id", [id])?,
        "mutations": rows(c, "SELECT m.*, b.batch_code FROM stock_mutations m LEFT JOIN inventory_batches b ON b.id = m.batch_id
                              WHERE m.item_id = ?1 ORDER BY m.id DESC LIMIT 200", [id])?,
    }))
}

pub fn mutate(
    c: &Connection,
    item: i64,
    batch: Option<i64>,
    kind: &str,
    qty: f64,
    r: Option<i64>,
    note: Option<&str>,
) -> AppResult<()> {
    c.execute(
        "INSERT INTO stock_mutations(item_id, batch_id, type, qty, ref_id, note, created_at) VALUES (?1,?2,?3,?4,?5,?6,?7)",
        params![item, batch, kind, qty, r, note, now_str()],
    )?;
    let _ = crate::cloud::sync::enqueue(c, "stock_mutations", c.last_insert_rowid(), &crate::cloud::sync::new_request_id());
    Ok(())
}

pub struct Incoming<'a> {
    pub item: i64,
    /// Jumlah boleh desimal (mis. 2,5 botol sirup).
    pub qty: f64,
    pub batch_code: Option<String>,
    pub expired: Option<String>,
    pub kind: &'a str,
    pub ref_id: Option<i64>,
    pub note: Option<&'a str>,
}

pub fn receive(c: &Connection, i: Incoming) -> AppResult<i64> {
    if let Some(d) = &i.expired {
        parse_date(d)?;
    }
    c.execute(
        "INSERT INTO inventory_batches(item_id, batch_code, qty_remaining, expired_date, received_at) VALUES (?1,?2,?3,?4,?5)",
        params![i.item, i.batch_code, i.qty, i.expired, now_str()],
    )?;
    let batch = c.last_insert_rowid();
    let _ = crate::cloud::sync::enqueue(c, "inventory_batches", batch, &crate::cloud::sync::new_request_id());
    mutate(c, i.item, Some(batch), i.kind, i.qty, i.ref_id, i.note)?;
    Ok(batch)
}

/// Memotong stok FEFO: batch yang paling cepat kedaluwarsa dipakai dulu, batch yang
/// sudah kedaluwarsa dilewati. Pemanggil wajib berada di dalam transaksi.
pub fn consume(c: &Connection, item: i64, qty: f64, ref_id: i64, note: &str) -> AppResult<()> {
    let it = need_row(
        c,
        "SELECT name, unit FROM inventory_items WHERE id = ?1 AND is_deleted = 0",
        [item],
        "Barang",
    )?;
    let batches = rows(
        c,
        "SELECT id, qty_remaining FROM inventory_batches
         WHERE item_id = ?1 AND qty_remaining > 0 AND (expired_date IS NULL OR expired_date >= ?2)
         ORDER BY expired_date IS NULL, expired_date, id",
        params![item, today_str()],
    )?;
    let have: f64 = batches.iter().map(|b| qty_of(&b["qty_remaining"])).sum();
    if have + 0.000_5 < qty {
        return biz(format!(
            "Stok {} tidak cukup: diminta {}, tersedia {} {} yang belum kedaluwarsa",
            it["name"].as_str().unwrap_or("barang"),
            qty_text(qty),
            qty_text(have),
            it["unit"].as_str().unwrap_or("")
        ));
    }
    let mut left = qty;
    for b in batches {
        let (id, rem) = (b["id"].as_i64().unwrap_or(0), qty_of(&b["qty_remaining"]));
        let take = if left < rem { left } else { rem };
        c.execute(
            "UPDATE inventory_batches SET qty_remaining = qty_remaining - ?1 WHERE id = ?2",
            params![take, id],
        )?;
        let _ = crate::cloud::sync::enqueue(c, "inventory_batches", id, &crate::cloud::sync::new_request_id());
        mutate(c, item, Some(id), "OUT", -take, Some(ref_id), Some(note))?;
        left -= take;
        if left.abs() < 0.000_5 {
            break;
        }
    }
    Ok(())
}

pub fn save(c: &Connection, photos: &Path, a: &Value) -> AppResult<Done> {
    let name = a.need_text("name", "Nama barang")?;
    let category = a.need_text("category", "Kategori")?;
    let unit = a.need_text("unit", "Satuan")?;
    let price = a.min_int("unit_price", "Harga satuan", 0)?;
    let min = a.min_int("min_stock", "Stok minimum", 0)?;
    // photo_data: foto baru; remove_photo: hapus; selain itu foto lama dipertahankan.
    let photo = a.text("photo_data").map(|d| image::save_photo(photos, &d)).transpose()?;
    let (conv, notes) = (a.text("conversion_note"), a.text("notes"));
    let id = if let Some(id) = a.int("id") {
        need_row(c, "SELECT id FROM inventory_items WHERE id = ?1 AND is_deleted = 0", [id], "Barang")?;
        c.execute(
            "UPDATE inventory_items SET name=?1, category=?2, unit=?3, unit_price=?4, min_stock=?5, conversion_note=?6, notes=?7,
             photo_path = CASE WHEN ?8 IS NOT NULL THEN ?8 WHEN ?9 THEN NULL ELSE photo_path END, updated_at=?10 WHERE id=?11",
            params![name, category, unit, price, min, conv, notes, photo, a.flag("remove_photo"), now_str(), id],
        )?;
        id
    } else {
        c.execute(
            "INSERT INTO inventory_items(name, category, unit, unit_price, min_stock, conversion_note, notes, photo_path, updated_at)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9)",
            params![name, category, unit, price, min, conv, notes, photo, now_str()],
        )?;
        let id = c.last_insert_rowid();
        let qty = a.num("initial_stock").unwrap_or(0.0);
        if qty > 0.0 {
            receive(
                c,
                Incoming {
                    item: id,
                    qty,
                    batch_code: a.text("batch_code"),
                    expired: a.text("expired_date"),
                    kind: "IN",
                    ref_id: None,
                    note: Some("Stok awal"),
                },
            )?;
        }
        id
    };
    Done::ok(json!({ "id": id }), "inventory_items", Some(id), format!("Menyimpan barang {name}"))
}

pub fn delete(c: &Connection, a: &Value) -> AppResult<Done> {
    let id = a.need_int("id", "Barang")?;
    let i = need_row(c, "SELECT name FROM inventory_items WHERE id = ?1 AND is_deleted = 0", [id], "Barang")?;
    // Hapus lunak: riwayat berobat & mutasi tetap merujuk ke barang ini.
    c.execute("UPDATE inventory_items SET is_deleted = 1, updated_at = ?1 WHERE id = ?2", params![now_str(), id])?;
    Done::ok(json!(null), "inventory_items", Some(id), format!("Menghapus barang {}", i["name"].as_str().unwrap_or("")))
}

pub fn stock_in(c: &Connection, a: &Value) -> AppResult<Done> {
    let id = a.need_int("item_id", "Barang")?;
    // Jumlah boleh desimal (2,5 botol); batas bawah 0,001 supaya tidak nol.
    let qty = a.min_num("qty", "Jumlah", 0.001)?;
    let i = need_row(
        c,
        "SELECT name FROM inventory_items WHERE id = ?1 AND is_deleted = 0",
        [id],
        "Barang",
    )?;
    let note = a.text("note");
    receive(
        c,
        Incoming {
            item: id,
            qty,
            batch_code: a.text("batch_code"),
            expired: a.text("expired_date"),
            kind: "IN",
            ref_id: None,
            note: note.as_deref(),
        },
    )?;
    Done::ok(
        json!(null),
        "inventory_batches",
        None,
        format!(
            "Stok masuk {} {}",
            qty_text(qty),
            i["name"].as_str().unwrap_or("")
        ),
    )
}

/// Opname (`new_qty`) atau pembuangan (`dispose_qty`) pada satu batch.
pub fn adjust(c: &Connection, a: &Value) -> AppResult<Done> {
    let id = a.need_int("batch_id", "Batch")?;
    let b = need_row(
        c,
        "SELECT b.item_id, b.qty_remaining, i.name FROM inventory_batches b JOIN inventory_items i ON i.id = b.item_id WHERE b.id = ?1",
        [id],
        "Batch",
    )?;
    let have = qty_of(&b["qty_remaining"]);
    let (kind, next) = match a.num("dispose_qty") {
        // Tidak boleh negatif/nol dan tidak boleh melebihi stok batch.
        Some(q) if q > 0.0 && q <= have + 0.000_5 => ("DISPOSE", (have - q).max(0.0)),
        Some(q) if q <= 0.0 => return biz("Jumlah dibuang harus lebih dari 0"),
        Some(_) => {
            return biz(format!(
                "Jumlah dibuang tidak boleh melebihi stok batch ({})",
                qty_text(have)
            ))
        }
        // Opname: hitungan fisik tidak boleh negatif.
        None => ("ADJUST", a.min_num("new_qty", "Jumlah hasil opname", 0.0)?),
    };
    if (next - have).abs() < 0.000_5 {
        return biz(format!(
            "Jumlah stok tidak berubah (masih {})",
            qty_text(have)
        ));
    }
    c.execute("UPDATE inventory_batches SET qty_remaining = ?1 WHERE id = ?2", params![next, id])?;
    let _ = crate::cloud::sync::enqueue(c, "inventory_batches", id, &crate::cloud::sync::new_request_id());
    let note = a.text("note");
    mutate(
        c,
        b["item_id"].as_i64().unwrap_or(0),
        Some(id),
        kind,
        next - have,
        None,
        note.as_deref(),
    )?;
    let verb = if kind == "DISPOSE" {
        "Membuang"
    } else {
        "Opname"
    };
    Done::ok(
        json!(null),
        "inventory_batches",
        None,
        format!(
            "{verb} {}: {} menjadi {}",
            b["name"].as_str().unwrap_or(""),
            qty_text(have),
            qty_text(next)
        ),
    )
}

/// Mengembalikan stok ke batch asal saat kunjungan dihapus.
pub fn restore_for_treatment(c: &Connection, treatment: i64) -> AppResult<()> {
    let used = rows(
        c,
        "SELECT item_id, batch_id, SUM(qty) AS qty FROM stock_mutations
         WHERE ref_id = ?1 AND type = 'OUT' GROUP BY item_id, batch_id",
        [treatment],
    )?;
    for m in used {
        let (item, batch, qty) = (
            m["item_id"].as_i64().unwrap_or(0),
            m["batch_id"].as_i64(),
            -qty_of(&m["qty"]),
        );
        c.execute(
            "UPDATE inventory_batches SET qty_remaining = qty_remaining + ?1 WHERE id = ?2",
            params![qty, batch],
        )?;
        if let Some(bid) = batch {
            let _ = crate::cloud::sync::enqueue(c, "inventory_batches", bid, &crate::cloud::sync::new_request_id());
        }
        mutate(
            c,
            item,
            batch,
            "ADJUST",
            qty,
            Some(treatment),
            Some("Kunjungan dihapus, stok dikembalikan"),
        )?;
    }
    Ok(())
}

pub fn categories(c: &Connection) -> AppResult<Vec<String>> {
    let mut out: Vec<String> =
        ["Obat Minum", "Obat Luar", "Alat P3K", "Bahan Habis Pakai"].iter().map(|s| (*s).into()).collect();
    for r in rows(c, "SELECT DISTINCT category FROM inventory_items WHERE is_deleted = 0 ORDER BY category", [])? {
        let s = r["category"].as_str().unwrap_or("").to_string();
        if !out.iter().any(|o| o.eq_ignore_ascii_case(&s)) {
            out.push(s);
        }
    }
    Ok(out)
}

pub fn count_active(c: &Connection) -> AppResult<i64> {
    int(c, "SELECT COUNT(*) FROM inventory_items WHERE is_deleted = 0", [])
}

#[cfg(test)]
mod uji {
    use super::*;
    use crate::db;

    fn db_uji() -> Connection {
        let mut c = Connection::open_in_memory().unwrap();
        db::migrate(&mut c).unwrap();
        c
    }

    fn item(c: &Connection, min_stock: i64) -> i64 {
        c.execute(
            "INSERT INTO inventory_items(name, category, unit, min_stock, updated_at) VALUES ('Paracetamol','Obat','tablet',?1,?2)",
            params![min_stock, crate::utils::now_str()],
        )
        .unwrap();
        c.last_insert_rowid()
    }

    #[test]
    fn qty_text_format_indonesia() {
        assert_eq!(qty_text(3.0), "3");
        assert_eq!(qty_text(2.5), "2,5");
        assert_eq!(qty_text(0.0), "0");
        assert_eq!(qty_text(1.25), "1,25");
    }

    #[test]
    fn receive_dan_overview_stok_usable_dan_is_low() {
        let c = db_uji();
        let id = item(&c, 10);
        receive(&c, Incoming { item: id, qty: 8.0, batch_code: None, expired: None, kind: "IN", ref_id: None, note: Some("awal") }).unwrap();
        let items = list(&c).unwrap();
        assert_eq!(items.len(), 1);
        assert_eq!(qty_of(&items[0]["stock"]), 8.0);
        assert_eq!(items[0]["is_low"], json!(true), "8 <= min_stock 10");
        receive(&c, Incoming { item: id, qty: 5.0, batch_code: None, expired: None, kind: "IN", ref_id: None, note: None }).unwrap();
        let items = list(&c).unwrap();
        assert_eq!(items[0]["is_low"], json!(false), "13 > 10");
    }

    #[test]
    fn receive_tanggal_kadaluarsa_tak_valid_ditolak() {
        let c = db_uji();
        let id = item(&c, 0);
        let e = receive(&c, Incoming { item: id, qty: 1.0, batch_code: None, expired: Some("30/12/2026".into()), kind: "IN", ref_id: None, note: None })
            .err()
            .map(|x| x.to_string())
            .unwrap();
        assert!(e.to_lowercase().contains("tanggal"), "{e}");
    }

    #[test]
    fn consume_fefo_mengambil_batch_terdekat_kedaluwarsa_dulu() {
        let c = db_uji();
        let id = item(&c, 0);
        let lama = receive(&c, Incoming { item: id, qty: 5.0, batch_code: Some("LAMA".into()), expired: Some("2027-03-01".into()), kind: "IN", ref_id: None, note: None }).unwrap();
        let baru = receive(&c, Incoming { item: id, qty: 5.0, batch_code: Some("BARU".into()), expired: Some("2027-09-01".into()), kind: "IN", ref_id: None, note: None }).unwrap();
        consume(&c, id, 6.0, 0, "uji").unwrap();
        let sisa = |b: i64| -> f64 {
            qty_of(&db::row(&c, "SELECT qty_remaining FROM inventory_batches WHERE id=?1", [b]).unwrap().unwrap()["qty_remaining"])
        };
        assert_eq!(sisa(lama), 0.0, "batch lebih cepat kedaluwarsa habis duluan");
        assert_eq!(sisa(baru), 4.0);
        // Mutasi OUT tercatat negatif.
        let out = db::rows(&c, "SELECT qty FROM stock_mutations WHERE type='OUT' ORDER BY id", []).unwrap();
        assert_eq!(out.len(), 2);
        assert_eq!(qty_of(&out[0]["qty"]), -5.0);
    }

    #[test]
    fn consume_batch_kedaluwarsa_dilewati_dan_stok_kurang_ditolak() {
        let c = db_uji();
        let id = item(&c, 0);
        receive(&c, Incoming { item: id, qty: 5.0, batch_code: None, expired: Some("2020-01-01".into()), kind: "IN", ref_id: None, note: None }).unwrap();
        receive(&c, Incoming { item: id, qty: 2.0, batch_code: None, expired: Some("2027-06-01".into()), kind: "IN", ref_id: None, note: None }).unwrap();
        // Yang usable hanya 2 (batch 2020 sudah kedaluwarsa): minta 3 → ditolak.
        let e = consume(&c, id, 3.0, 0, "uji").err().map(|x| x.to_string()).unwrap();
        assert!(e.contains("tidak cukup"), "{e}");
        // Minta 2 → ok, dan hanya batch segar yang berkurang.
        consume(&c, id, 2.0, 0, "uji").unwrap();
        let usable = db::rows(
            &c,
            "SELECT qty_remaining FROM inventory_batches WHERE qty_remaining > 0
              AND (expired_date IS NULL OR expired_date >= ?1)",
            [crate::utils::today_str()],
        )
        .unwrap();
        assert!(usable.is_empty(), "batch segar habis terpakai; batch kedaluwarsa tidak disentuh");
    }

    #[test]
    fn consume_di_dalam_transaksi_yang_di_rollback_tidak_mengubah_stok() {
        let c = db_uji();
        let id = item(&c, 0);
        receive(&c, Incoming { item: id, qty: 5.0, batch_code: None, expired: None, kind: "IN", ref_id: None, note: None }).unwrap();
        let tx = c.unchecked_transaction().unwrap();
        consume(&tx, id, 5.0, 0, "uji").unwrap();
        drop(tx); // rollback
        let sisa = db::rows(&c, "SELECT qty_remaining FROM inventory_batches", []).unwrap();
        assert_eq!(qty_of(&sisa[0]["qty_remaining"]), 5.0, "atomicity: pembatalan transaksi mengembalikan stok");
    }

    #[test]
    fn restore_for_treatment_mengembalikan_stok_dengan_mutasi_in() {
        let mut c = db_uji();
        let id = item(&c, 0);
        receive(&c, Incoming { item: id, qty: 5.0, batch_code: None, expired: None, kind: "IN", ref_id: None, note: None }).unwrap();
        let tx = c.transaction().unwrap();
        tx.execute("INSERT INTO classes(name) VALUES ('X IPA 1')", []).unwrap();
        tx.execute("INSERT INTO patients(full_name, class_id, created_at) VALUES ('Siti', 1, '2026-12-30 07:00:00')", []).unwrap();
        tx.execute("INSERT INTO treatments(patient_id, complaint, check_in_at, status, created_by_device) VALUES (1,'x','2026-12-30 08:00:00','DONE','uji')", []).unwrap();
        let t = tx.last_insert_rowid();
        tx.execute("INSERT INTO treatment_items(treatment_id, item_id, qty_used) VALUES (?1,?2,3)", params![t, id]).unwrap();
        tx.commit().unwrap();
        // Simulasikan pemakaian lalu pemulihan.
        consume(&c, id, 3.0, t, "obat jalan").unwrap();
        restore_for_treatment(&c, t).unwrap();
        let sisa = db::rows(&c, "SELECT qty_remaining FROM inventory_batches", []).unwrap();
        assert_eq!(qty_of(&sisa[0]["qty_remaining"]), 5.0, "pemulihan mengembalikan stok penuh");
    }
}
