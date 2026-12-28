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
    c.execute("DELETE FROM cash_transactions WHERE id=?1", [id])?;
    Done::ok(json!(null), "cash_transactions", Some(id), "Menghapus transaksi kas")
}
