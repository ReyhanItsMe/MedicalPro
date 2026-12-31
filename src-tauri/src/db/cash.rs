use rusqlite::{params, Connection};
use serde_json::{json, Value};

use super::{int, need_row, rows};
use crate::{
    commands::Done,
    error::{biz, AppResult},
    utils::{args::Args, parse_date},
};

/// Saldo berjalan dihitung atas seluruh riwayat, baru difilter periode.
pub fn list(c: &Connection, a: &Value) -> AppResult<Value> {
    let (from, to) = (a.text("from"), a.text("to"));
    let tx = rows(
        c,
        "SELECT * FROM (SELECT *, SUM(CASE type WHEN 'INCOME' THEN amount ELSE -amount END) OVER (ORDER BY date, id) AS balance
         FROM cash_transactions) WHERE (?1 IS NULL OR date >= ?1) AND (?2 IS NULL OR date <= ?2) ORDER BY date DESC, id DESC",
        params![from, to],
    )?;
    let sum = |t: &str| tx.iter().filter(|r| r["type"] == t).filter_map(|r| r["amount"].as_i64()).sum::<i64>();
    Ok(json!({ "income": sum("INCOME"), "expense": sum("EXPENSE"), "balance": balance(c)?, "transactions": tx }))
}

pub fn balance(c: &Connection) -> AppResult<i64> {
    int(c, "SELECT SUM(CASE type WHEN 'INCOME' THEN amount ELSE -amount END) FROM cash_transactions", [])
}

fn not_rab(c: &Connection, id: i64) -> AppResult<()> {
    let t = need_row(c, "SELECT ref_rab_id FROM cash_transactions WHERE id=?1", [id], "Transaksi")?;
    if t["ref_rab_id"].is_null() {
        Ok(())
    } else {
        biz("Transaksi dari realisasi RAB tidak bisa diubah karena terhubung dengan stok")
    }
}

pub fn save(c: &Connection, a: &Value) -> AppResult<Done> {
    let kind = a.need_text("type", "Jenis")?;
    if kind != "INCOME" && kind != "EXPENSE" {
        return biz("Jenis transaksi tidak valid");
    }
    let (cat, amount) = (a.need_text("category", "Kategori")?, a.min_int("amount", "Nominal", 1)?);
    let date = parse_date(&a.need_text("date", "Tanggal")?)?.to_string();
    let desc = a.text("description");
    let id = if let Some(id) = a.int("id") {
        not_rab(c, id)?;
        c.execute(
            "UPDATE cash_transactions SET type=?1, category=?2, amount=?3, description=?4, date=?5 WHERE id=?6",
            params![kind, cat, amount, desc, date, id],
        )?;
        id
    } else {
        c.execute(
            "INSERT INTO cash_transactions(type, category, amount, description, date) VALUES (?1,?2,?3,?4,?5)",
            params![kind, cat, amount, desc, date],
        )?;
        c.last_insert_rowid()
    };
    let label = if kind == "INCOME" { "pemasukan" } else { "pengeluaran" };
    Done::ok(json!({ "id": id }), "cash_transactions", Some(id), format!("Menyimpan {label} {cat} Rp{amount}"))
}

pub fn delete(c: &Connection, a: &Value) -> AppResult<Done> {
    let id = a.need_int("id", "Transaksi")?;
    not_rab(c, id)?;
    let _ = crate::cloud::sync::enqueue_delete(c, "cash_transactions", id, &crate::cloud::sync::new_request_id());
    c.execute("DELETE FROM cash_transactions WHERE id=?1", [id])?;
    Done::ok(json!(null), "cash_transactions", Some(id), "Menghapus transaksi kas")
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

    fn simpan(c: &Connection, jenis: &str, jumlah: i64, tanggal: &str) -> AppResult<Done> {
        save(c, &json!({ "type": jenis, "category": "Uji", "amount": jumlah, "date": tanggal }))
    }

    #[test]
    fn saldo_menghitung_masuk_keluar_dengan_benar() {
        let c = db_uji();
        simpan(&c, "INCOME", 500_000, "2026-12-01").unwrap();
        simpan(&c, "EXPENSE", 120_000, "2026-12-02").unwrap();
        simpan(&c, "INCOME", 50_000, "2026-12-03").unwrap();
        assert_eq!(balance(&c).unwrap(), 430_000);
    }

    #[test]
    fn jenis_nominal_dan_tanggal_divalidasi_ketat() {
        let c = db_uji();
        assert!(simpan(&c, "TRANSFER", 1000, "2026-12-01").is_err(), "jenis tak dikenal ditolak");
        assert!(simpan(&c, "INCOME", 0, "2026-12-01").is_err(), "nominal 0 ditolak");
        assert!(simpan(&c, "INCOME", -5, "2026-12-01").is_err(), "nominal negatif ditolak");
        assert!(simpan(&c, "INCOME", 1000, "besok").is_err(), "tanggal tak valid ditolak");
        assert!(save(&c, &json!({ "type": "INCOME", "category": "", "amount": 1000, "date": "2026-12-01" })).is_err());
    }

    #[test]
    fn edit_dan_hapus_mengubah_saldo_dan_transaksi_rab_dilindungi() {
        let c = db_uji();
        let id = simpan(&c, "INCOME", 100_000, "2026-12-01").unwrap().value["id"].as_i64().unwrap();
        simpan(&c, "EXPENSE", 30_000, "2026-12-02").unwrap();
        save(&c, &json!({ "id": id, "type": "INCOME", "category": "Uji", "amount": 150_000, "date": "2026-12-01" })).unwrap();
        assert_eq!(balance(&c).unwrap(), 120_000);
        delete(&c, &json!({ "id": id })).unwrap();
        assert_eq!(balance(&c).unwrap(), -30_000);
        // Transaksi realisasi RAB (ref_rab_id terisi) tidak boleh diubah.
        c.execute("INSERT INTO rab_plans(title, total_amount, created_at) VALUES ('RAB Uji', 1000, '2026-12-01')", []).unwrap();
        c.execute(
            "INSERT INTO cash_transactions(type, category, amount, date, ref_rab_id) VALUES ('INCOME','RAB',500,'2026-12-03',1)",
            [],
        )
        .unwrap();
        let id_rab: i64 = c.last_insert_rowid();
        let e = save(&c, &json!({ "id": id_rab, "type": "EXPENSE", "category": "RAB", "amount": 10, "date": "2026-12-03" }))
            .err()
            .map(|x| x.to_string())
            .unwrap();
        assert!(e.contains("RAB"), "{e}");
        let e = delete(&c, &json!({ "id": id_rab })).err().map(|x| x.to_string()).unwrap();
        assert!(e.contains("RAB"), "{e}");
    }
}
