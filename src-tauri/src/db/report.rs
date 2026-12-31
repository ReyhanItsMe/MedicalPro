//! Laporan LPJ (laporan pertanggungjawaban) & rekap semesteran UKS.
//!
//! `lpj` menyusun agregat dari semua modul (kunjungan, obat, kas, relawan,
//! ceklis, surat) menjadi satu JSON; `lpj_pdf`/`lpj_xlsx` merender PDF siap
//! cetak dan Excel siap lampir. Rekap keaktifan relawan dipakai bersama oleh
//! halaman Jaga (duty.rekap) dan LPJ.
use chrono::Datelike;
use rusqlite::{params, Connection};
use serde_json::{json, Value};

use super::{account, duty, int, rows, upper_bound};
use crate::{
    error::AppResult,
    utils::{args::Args, b64_encode, parse_dt, pdf::{A4_H, A4_W, Font, Pdf}},
};

pub fn lpj(c: &Connection, a: &Value) -> AppResult<Value> {
    let (from, to) = (a.text("from"), a.text("to"));
    let mut o = json!({ "from": from, "to": to });
    let (from, to) = (from.unwrap_or_default(), to.unwrap_or_default());
    let upper = upper_bound(&to);
    let p = params![from, upper];

    o["sekolah"] = account::get(c)?.unwrap_or(json!({}));
    o["kunjungan"] = json!({
        "total": int(c, "SELECT COUNT(*) FROM treatments WHERE check_in_at >= ?1 AND check_in_at < ?2", p)?,
        "siswa_unik": int(c, "SELECT COUNT(DISTINCT patient_id) FROM treatments WHERE check_in_at >= ?1 AND check_in_at < ?2", p)?,
        "pulang_cepat": int(c, "SELECT COUNT(*) FROM treatments t WHERE t.check_in_at >= ?1 AND t.check_in_at < ?2 AND t.duration_minutes IS NOT NULL AND t.duration_minutes < 10", p)?,
        "per_kelas": rows(c, "SELECT k.name, COUNT(t.id) AS count FROM treatments t JOIN patients q ON q.id=t.patient_id
            JOIN classes k ON k.id=q.class_id WHERE t.check_in_at >= ?1 AND t.check_in_at < ?2 GROUP BY k.id ORDER BY count DESC", p)?,
        "keluhan_top": rows(c, "SELECT MIN(trim(complaint)) AS name, COUNT(*) AS count FROM treatments
            WHERE check_in_at >= ?1 AND check_in_at < ?2 GROUP BY lower(trim(complaint)) ORDER BY count DESC LIMIT 8", p)?,
    });
    o["obat"] = json!({
        "terpakai": rows(c, "SELECT i.name, i.unit, SUM(ti.qty_used) AS qty FROM treatment_items ti
            JOIN treatments t ON t.id = ti.treatment_id JOIN inventory_items i ON i.id = ti.item_id
            WHERE t.check_in_at >= ?1 AND t.check_in_at < ?2 GROUP BY i.id ORDER BY qty DESC", p)?,
        "stok_menipis": rows(c, "SELECT name, unit, min_stock FROM inventory_items WHERE is_deleted=0 AND min_stock > 0
            AND (SELECT COALESCE(SUM(qty_remaining),0) FROM inventory_batches b WHERE b.item_id = inventory_items.id) <= min_stock ORDER BY name", [])?,
        "kedaluwarsa_dekat": rows(c, "SELECT i.name, b.expired_date, b.qty_remaining FROM inventory_batches b
            JOIN inventory_items i ON i.id = b.item_id WHERE b.qty_remaining > 0 AND b.expired_date IS NOT NULL
            AND b.expired_date <> '' AND b.expired_date <= date('now', '+30 day') ORDER BY b.expired_date LIMIT 40", [])?,
    });
    o["kas"] = json!({
        "income": int(c, "SELECT COALESCE(SUM(amount),0) FROM cash_transactions WHERE type='INCOME' AND date >= ?1 AND date < ?2", p)?,
        "expense": int(c, "SELECT COALESCE(SUM(amount),0) FROM cash_transactions WHERE type='EXPENSE' AND date >= ?1 AND date < ?2", p)?,
        "saldo": super::cash::balance(c)?,
        "transaksi": rows(c, "SELECT date, type, amount, description FROM cash_transactions
            WHERE date >= ?1 AND date < ?2 ORDER BY date, id", p)?,
    });
    o["relawan"] = Value::Array(duty::rekap_rows(c, &from, &to)?);
    let hari_aktif = int(c, "SELECT COUNT(*) FROM duty_active_days WHERE date >= ?1 AND date < ?2", p)?;
    let ceklis = int(c, "SELECT COUNT(*) FROM daily_checklists WHERE date >= ?1 AND date < ?2", p)?;
    o["ceklis"] = json!({ "hari_aktif": hari_aktif, "terisi": ceklis });
    o["surat"] = json!({
        "izin": int(c, "SELECT COUNT(*) FROM letters WHERE kind='IZIN_PULANG' AND created_at >= ?1 AND created_at < ?2", p)?,
        "rujukan": int(c, "SELECT COUNT(*) FROM letters WHERE kind='RUJUKAN' AND created_at >= ?1 AND created_at < ?2", p)?,
    });
    Ok(o)
}

// ---- Perender PDF --------------------------------------------------------

fn rp(v: f64) -> String {
    let n = v as i64;
    let s = n.abs().to_string();
    let mut ribuan = String::new();
    for (i, c) in s.chars().rev().enumerate() {
        if i > 0 && i % 3 == 0 {
            ribuan.push('.');
        }
        ribuan.push(c);
    }
    format!("Rp{}{}", if n < 0 { "-" } else { "" }, ribuan.chars().rev().collect::<String>())
}

fn periode(from: &str, to: &str) -> String {
    const BULAN: [&str; 12] = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
    let tampil = |s: &str| -> String {
        parse_dt(s)
            .map(|d| format!("{} {} {}", d.day(), BULAN[d.month0() as usize], d.year()))
            .unwrap_or_else(|_| s.to_string())
    };
    format!("{} s.d. {}", tampil(from), tampil(to))
}

/// Tabel sederhana dengan pemotongan teks per lebar kolom; mengembalikan y baru.
fn tabel(p: &mut Pdf, y: f64, kolom: &[(&str, f64)], baris: &[Vec<String>]) -> f64 {
    let x0 = 56.0;
    let mut ys = y;
    // Kepala.
    let mut x = x0;
    for (nama, w) in kolom {
        p.text(x + 4.0, ys, 9.5, Font::Bold, nama);
        x += w;
    }
    ys += 6.0;
    p.line(x0, ys, x0 + kolom.iter().map(|(_, w)| w).sum::<f64>(), ys);
    ys += 13.0;
    for (i, b) in baris.iter().enumerate() {
        let tinggi = 13.0;
        let mut x = x0;
        for (j, (_, w)) in kolom.iter().enumerate() {
            let isi = b.get(j).map(String::as_str).unwrap_or("");
            // Potong kalau melebihi lebar kolom (perkiraan 1 pt ≈ 0.5 karakter).
            let maks = (*w - 8.0) / (9.5 * 0.52);
            let potong: String = if isi.chars().count() > maks as usize {
                format!("{}…", isi.chars().take(maks as usize - 1).collect::<String>())
            } else {
                isi.to_string()
            };
            p.text(x + 4.0, ys, 9.5, Font::Normal, &potong);
            x += w;
        }
        if i % 2 == 1 {
            p.line(x0, ys + 3.0, x0 + kolom.iter().map(|(_, w)| w).sum::<f64>(), ys + 3.0);
        }
        ys += tinggi;
    }
    ys
}

fn judul_bagian(p: &mut Pdf, y: &mut f64, teks: &str) {
    p.text(56.0, *y, 12.0, Font::Bold, teks);
    p.line(56.0, *y + 4.0, A4_W - 56.0, *y + 4.0);
    *y += 20.0;
}

/// PDF LPJ multi-halaman siap cetak.
pub fn lpj_pdf(c: &Connection, a: &Value) -> AppResult<Value> {
    let l = lpj(c, a)?;
    let sekolah = l["sekolah"]["school_name"].as_str().unwrap_or("SEKOLAH").to_uppercase();
    let tahun = l["sekolah"]["academic_year"].as_str().unwrap_or("");
    let periode_s = periode(l["from"].as_str().unwrap_or(""), l["to"].as_str().unwrap_or(""));
    let mut p = Pdf::new();
    let mut y = 46.0;
    let cx = A4_W / 2.0;

    p.text_center(cx, y, 15.0, Font::Bold, &sekolah);
    p.text_center(cx, y + 18.0, 10.0, Font::Normal, &format!("Unit UKS — Tahun Pelajaran {tahun}"));
    p.line(56.0, y + 28.0, A4_W - 56.0, y + 28.0);
    p.line(56.0, y + 31.0, A4_W - 56.0, y + 31.0);
    y += 54.0;
    p.text_center(cx, y, 13.0, Font::Bold, "LAPORAN PERTANGGUNGJAWABAN (LPJ) UKS");
    p.text_center(cx, y + 16.0, 10.5, Font::Normal, &format!("Periode: {periode_s}"));
    y += 40.0;

    // Ringkasan.
    judul_bagian(&mut p, &mut y, "A. Ringkasan Kunjungan");
    let k = &l["kunjungan"];
    let ringkas: Vec<String> = vec![
        format!("Total kunjungan siswa: {}", k["total"]),
        format!("Siswa berbeda yang dilayani: {}", k["siswa_unik"]),
        format!("Istirahat singkat (< 10 menit): {}", k["pulang_cepat"]),
    ];
    for s in &ringkas {
        p.text(64.0, y, 10.5, Font::Normal, s);
        y += 15.0;
    }
    y += 8.0;
    let per_kelas: Vec<Vec<String>> = k["per_kelas"]
        .as_array()
        .map(|v| v.iter().map(|r| vec![r["name"].as_str().unwrap_or("").into(), r["count"].to_string()]).collect())
        .unwrap_or_default();
    y = tabel(&mut p, y, &[("Kelas", 300.0), ("Kunjungan", 180.0)], &per_kelas);
    y += 12.0;
    let keluhan: Vec<Vec<String>> = k["keluhan_top"]
        .as_array()
        .map(|v| v.iter().map(|r| vec![r["name"].as_str().unwrap_or("").into(), r["count"].to_string()]).collect())
        .unwrap_or_default();
    if y > A4_H - 160.0 {
        p.new_page();
        y = 50.0;
    }
    judul_bagian(&mut p, &mut y, "B. Keluhan Terbanyak");
    y = tabel(&mut p, y, &[("Keluhan", 380.0), ("Jumlah", 100.0)], &keluhan);
    y += 12.0;

    // Obat.
    if y > A4_H - 160.0 {
        p.new_page();
        y = 50.0;
    }
    judul_bagian(&mut p, &mut y, "C. Pemakaian Obat & Bahan Habis Pakai");
    let obat: Vec<Vec<String>> = l["obat"]["terpakai"]
        .as_array()
        .map(|v| v.iter().map(|r| vec![r["name"].as_str().unwrap_or("").into(), r["qty"].to_string(), r["unit"].as_str().unwrap_or("").into()]).collect())
        .unwrap_or_default();
    y = tabel(&mut p, y, &[("Barang", 300.0), ("Terpakai", 100.0), ("Satuan", 80.0)], &obat);
    y += 12.0;
    let menipis: Vec<Vec<String>> = l["obat"]["stok_menipis"]
        .as_array()
        .map(|v| v.iter().map(|r| vec![r["name"].as_str().unwrap_or("").into(), format!("min {}", r["min_stock"])]).collect())
        .unwrap_or_default();
    if !menipis.is_empty() {
        p.text(56.0, y, 9.5, Font::Bold, "Perlu pengadaan (stok <= minimum):");
        y += 14.0;
        y = tabel(&mut p, y, &[("Barang", 300.0), ("Keterangan", 180.0)], &menipis);
    }
    y += 12.0;

    // Kas.
    if y > A4_H - 160.0 {
        p.new_page();
        y = 50.0;
    }
    judul_bagian(&mut p, &mut y, "D. Kas UKS");
    let kas = &l["kas"];
    p.text(64.0, y, 10.5, Font::Normal, &format!("Pemasukan periode: {}", rp(kas["income"].as_f64().unwrap_or(0.0))));
    p.text(64.0, y + 15.0, 10.5, Font::Normal, &format!("Pengeluaran periode: {}", rp(kas["expense"].as_f64().unwrap_or(0.0))));
    p.text(64.0, y + 30.0, 10.5, Font::Bold, &format!("Saldo akhir kas UKS: {}", rp(kas["saldo"].as_f64().unwrap_or(0.0))));
    y += 52.0;

    // Relawan.
    judul_bagian(&mut p, &mut y, "E. Keaktifan Relawan (bahan sertifikat PMR)");
    let rel: Vec<Vec<String>> = l["relawan"]
        .as_array()
        .map(|v| {
            v.iter()
                .map(|r| {
                    vec![
                        r["full_name"].as_str().unwrap_or("").into(),
                        r["grade_level"].as_str().unwrap_or("").into(),
                        r["hadir"].to_string(),
                        r["pengganti"].to_string(),
                        r["telat"].to_string(),
                        r["jam"].to_string(),
                        r["poin"].to_string(),
                    ]
                })
                .collect()
        })
        .unwrap_or_default();
    y = tabel(&mut p, y, &[("Nama", 160.0), ("Kelas", 60.0), ("Hadir", 60.0), ("Ganti", 60.0), ("Telat", 60.0), ("Jam", 60.0), ("Poin", 60.0)], &rel);
    y += 12.0;

    // Ceklis & surat + tanda tangan.
    if y > A4_H - 220.0 {
        p.new_page();
        y = 50.0;
    }
    judul_bagian(&mut p, &mut y, "F. Catatan Pelengkap");
    p.text(64.0, y, 10.5, Font::Normal, &format!("Ceklis harian terisi: {} dari {} hari UKS aktif", l["ceklis"]["terisi"], l["ceklis"]["hari_aktif"]));
    p.text(64.0, y + 15.0, 10.5, Font::Normal, &format!("Surat izin pulang: {} — Surat rujukan: {}", l["surat"]["izin"], l["surat"]["rujukan"]));
    y += 56.0;
    p.text(64.0, y, 10.5, Font::Normal, &format!("{}, {}", kota_ttd(&sekolah), periode_s));
    p.line(64.0, y + 56.0, 240.0, y + 56.0);
    p.text(64.0, y + 70.0, 11.0, Font::Bold, l["sekolah"]["advisor_name"].as_str().unwrap_or("(Pembina UKS)"));
    p.text(64.0, y + 30.0, 11.0, Font::Normal, "Pembina / Petugas UKS");
    p.text(56.0, A4_H - 34.0, 8.0, Font::Normal, "Dicetak dari MedicalPro — Laporan Pertanggungjawaban UKS.");

    let data = b64_encode(&p.finish());
    Ok(json!({
        "name": format!("lpj-uks-{}-{}.pdf", slug(&l["from"].as_str().unwrap_or("awal")), slug(&l["to"].as_str().unwrap_or("akhir"))),
        "data": data,
    }))
}

fn kota_ttd(nama_sekolah: &str) -> String {
    nama_sekolah.split_whitespace().last().unwrap_or("").to_string()
}

fn slug(s: &str) -> String {
    s.chars().filter(|c| c.is_ascii_alphanumeric()).take(10).collect::<String>().to_lowercase()
}

/// Excel LPJ: satu lembar berbagi-bagian (Ringkasan → Kas → Relawan).
pub fn lpj_xlsx(c: &Connection, a: &Value) -> AppResult<Value> {
    let l = lpj(c, a)?;
    let mut s = crate::utils::xlsx::Sheet::new("LPJ UKS");
    let sekolah = l["sekolah"]["school_name"].as_str().unwrap_or("SEKOLAH");
    s.row(vec![
        crate::utils::xlsx::Cell::s(format!("LPJ UKS — {}", sekolah)),
        crate::utils::xlsx::Cell::s(""),
    ]);
    s.row(vec![
        crate::utils::xlsx::Cell::s("Periode"),
        crate::utils::xlsx::Cell::s(periode(l["from"].as_str().unwrap_or(""), l["to"].as_str().unwrap_or(""))),
    ]);
    s.row(vec![]);
    s.row(vec![crate::utils::xlsx::Cell::s("A. RINGKASAN KUNJUNGAN"), crate::utils::xlsx::Cell::s("")]);
    s.row(vec![crate::utils::xlsx::Cell::s("Total kunjungan"), crate::utils::xlsx::Cell::n(l["kunjungan"]["total"].as_i64().unwrap_or(0) as f64)]);
    s.row(vec![crate::utils::xlsx::Cell::s("Siswa berbeda"), crate::utils::xlsx::Cell::n(l["kunjungan"]["siswa_unik"].as_i64().unwrap_or(0) as f64)]);
    s.row(vec![crate::utils::xlsx::Cell::s("Kelas"), crate::utils::xlsx::Cell::s("Kunjungan")]);
    for r in l["kunjungan"]["per_kelas"].as_array().unwrap_or(&vec![]) {
        s.row(vec![
            crate::utils::xlsx::Cell::s(r["name"].as_str().unwrap_or("")),
            crate::utils::xlsx::Cell::n(r["count"].as_i64().unwrap_or(0) as f64),
        ]);
    }
    s.row(vec![]);
    s.row(vec![crate::utils::xlsx::Cell::s("B. PEMAKAIAN OBAT"), crate::utils::xlsx::Cell::s("")]);
    s.row(vec![crate::utils::xlsx::Cell::s("Barang"), crate::utils::xlsx::Cell::s("Terpakai"), crate::utils::xlsx::Cell::s("Satuan")]);
    for r in l["obat"]["terpakai"].as_array().unwrap_or(&vec![]) {
        s.row(vec![
            crate::utils::xlsx::Cell::s(r["name"].as_str().unwrap_or("")),
            crate::utils::xlsx::Cell::n(r["qty"].as_f64().unwrap_or(0.0)),
            crate::utils::xlsx::Cell::s(r["unit"].as_str().unwrap_or("")),
        ]);
    }
    s.row(vec![]);
    s.row(vec![crate::utils::xlsx::Cell::s("C. KAS UKS"), crate::utils::xlsx::Cell::s("")]);
    s.row(vec![crate::utils::xlsx::Cell::s("Pemasukan"), crate::utils::xlsx::Cell::n(l["kas"]["income"].as_i64().unwrap_or(0) as f64)]);
    s.row(vec![crate::utils::xlsx::Cell::s("Pengeluaran"), crate::utils::xlsx::Cell::n(l["kas"]["expense"].as_i64().unwrap_or(0) as f64)]);
    s.row(vec![crate::utils::xlsx::Cell::s("Saldo akhir"), crate::utils::xlsx::Cell::n(l["kas"]["saldo"].as_i64().unwrap_or(0) as f64)]);
    s.row(vec![crate::utils::xlsx::Cell::s("Tanggal"), crate::utils::xlsx::Cell::s("Jenis"), crate::utils::xlsx::Cell::s("Jumlah"), crate::utils::xlsx::Cell::s("Keterangan")]);
    for r in l["kas"]["transaksi"].as_array().unwrap_or(&vec![]) {
        s.row(vec![
            crate::utils::xlsx::Cell::s(r["date"].as_str().unwrap_or("")),
            crate::utils::xlsx::Cell::s(r["type"].as_str().unwrap_or("")),
            crate::utils::xlsx::Cell::n(r["amount"].as_i64().unwrap_or(0) as f64),
            crate::utils::xlsx::Cell::s(r["description"].as_str().unwrap_or("")),
        ]);
    }
    s.row(vec![]);
    s.row(vec![crate::utils::xlsx::Cell::s("D. KEAKTIFAN RELAWAN"), crate::utils::xlsx::Cell::s("")]);
    s.row(vec![
        crate::utils::xlsx::Cell::s("Nama"),
        crate::utils::xlsx::Cell::s("Kelas"),
        crate::utils::xlsx::Cell::s("Hadir"),
        crate::utils::xlsx::Cell::s("Pengganti"),
        crate::utils::xlsx::Cell::s("Telat"),
        crate::utils::xlsx::Cell::s("Jam"),
        crate::utils::xlsx::Cell::s("Poin"),
    ]);
    for r in l["relawan"].as_array().unwrap_or(&vec![]) {
        s.row(vec![
            crate::utils::xlsx::Cell::s(r["full_name"].as_str().unwrap_or("")),
            crate::utils::xlsx::Cell::s(r["grade_level"].as_str().unwrap_or("")),
            crate::utils::xlsx::Cell::n(r["hadir"].as_i64().unwrap_or(0) as f64),
            crate::utils::xlsx::Cell::n(r["pengganti"].as_i64().unwrap_or(0) as f64),
            crate::utils::xlsx::Cell::n(r["telat"].as_i64().unwrap_or(0) as f64),
            crate::utils::xlsx::Cell::n(r["jam"].as_f64().unwrap_or(0.0)),
            crate::utils::xlsx::Cell::n(r["poin"].as_i64().unwrap_or(0) as f64),
        ]);
    }
    s.row(vec![]);
    s.row(vec![crate::utils::xlsx::Cell::s("E. CATATAN"), crate::utils::xlsx::Cell::s("")]);
    s.row(vec![
        crate::utils::xlsx::Cell::s("Ceklis harian terisi"),
        crate::utils::xlsx::Cell::n(l["ceklis"]["terisi"].as_i64().unwrap_or(0) as f64),
        crate::utils::xlsx::Cell::s(format!("dari {} hari UKS aktif", l["ceklis"]["hari_aktif"].as_i64().unwrap_or(0))),
    ]);
    s.row(vec![
        crate::utils::xlsx::Cell::s("Surat izin / rujukan"),
        crate::utils::xlsx::Cell::n(l["surat"]["izin"].as_i64().unwrap_or(0) as f64),
        crate::utils::xlsx::Cell::n(l["surat"]["rujukan"].as_i64().unwrap_or(0) as f64),
    ]);
    let data = b64_encode(&crate::utils::xlsx::build(&[s]));
    Ok(json!({
        "name": format!("lpj-uks-{}-{}.xlsx", slug(&l["from"].as_str().unwrap_or("awal")), slug(&l["to"].as_str().unwrap_or("akhir"))),
        "data": data,
    }))
}

#[cfg(test)]
mod uji {
    use super::*;
    use rusqlite::{params, Connection};

    fn db() -> Connection {
        let mut c = Connection::open_in_memory().unwrap();
        crate::db::migrate(&mut c).unwrap();
        c
    }

    #[test]
    fn lpj_terisi_dan_pdf_xlsx_dihasilkan() {
        let c = db();
        // Akun sekolah (kop surat).
        c.execute("INSERT INTO school_account(school_name, school_level, username, password_hash, academic_year, advisor_name, created_at)
                  VALUES ('SMK Al-Marwah Pamengpeuk', 'SMK', 'uks', 'x', '2026/2027', 'Bu Rina', '2026-01-01T00:00:00')", []).unwrap();
        // Kelas + siswa + kunjungan + obat.
        let kelas: i64 = c.query_row("INSERT INTO classes(name, grade) VALUES ('X-1', 'X') RETURNING id", [], |r| r.get(0)).unwrap();
        let siswa: i64 = c.query_row(
            "INSERT INTO patients(full_name, class_id, created_at) VALUES ('Budi', ?1, '2026-01-01T07:00:00') RETURNING id",
            params![kelas],
            |r| r.get(0),
        ).unwrap();
        c.execute(
            "INSERT INTO treatments(patient_id, complaint, action_note, check_in_at, status, created_by_device)
             VALUES (?1, 'Demam', 'Kompres, istirahat', '2026-12-28 07:30:00', 'DONE', 'Pusat')",
            params![siswa],
        ).unwrap();
        let t: i64 = c.last_insert_rowid();
        let item: i64 = c.query_row(
            "INSERT INTO inventory_items(name, category, unit, unit_price, min_stock, updated_at) VALUES ('Paracetamol','Obat','tablet',500,10,'2026-01-01T00:00:00') RETURNING id",
            [],
            |r| r.get(0),
        ).unwrap();
        c.execute("INSERT INTO treatment_items(treatment_id, item_id, qty_used) VALUES (?1, ?2, 2)", params![t, item]).unwrap();
        c.execute("INSERT INTO cash_transactions(type, amount, description, date, created_at) VALUES ('INCOME', 100000, 'Kas masuk', '2026-12-28', '2026-12-28T08:00:00')", []).unwrap();

        let l = lpj(&c, &json!({ "from": "2026-12-01", "to": "2026-12-31" })).unwrap();
        assert_eq!(l["kunjungan"]["total"], json!(1));
        assert_eq!(l["kunjungan"]["per_kelas"][0]["name"], json!("X-1"));
        assert_eq!(l["obat"]["terpakai"][0]["qty"], json!(2.0));
        assert_eq!(l["kas"]["income"], json!(100000));
        assert_eq!(l["sekolah"]["school_name"], json!("SMK Al-Marwah Pamengpeuk"));

        let pdf = lpj_pdf(&c, &json!({ "from": "2026-12-01", "to": "2026-12-31" })).unwrap();
        assert!(pdf["name"].as_str().unwrap().ends_with(".pdf"));
        let bytes = crate::utils::b64_decode(pdf["data"].as_str().unwrap());
        assert!(bytes.starts_with(b"%PDF"));
        let xlsx = lpj_xlsx(&c, &json!({ "from": "2026-12-01", "to": "2026-12-31" })).unwrap();
        let bytes = crate::utils::b64_decode(xlsx["data"].as_str().unwrap());
        assert!(bytes.starts_with(b"PK"));
    }
}
