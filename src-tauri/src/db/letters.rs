//! Surat izin pulang & surat rujukan: dibuat sekali klik dari data kunjungan,
//! disimpan sebagai riwayat, dan bisa dicetak ulang menjadi PDF.
//!
//! PDF dibangun `utils::pdf` (Helvetica A4) dengan kop sekolah, isi kunjungan,
//! dan dua kolom tanda tangan. Semua mode (Host/Client LAN/Client Cloud) bisa
//! membuat surat; tabel `letters` ikut disinkronkan ke Cloud.
use chrono::Datelike;
use rusqlite::{params, Connection};
use serde_json::{json, Value};

use super::{account, need_row, rows};
use crate::{
    commands::Done,
    error::{biz, AppResult},
    utils::{args::Args, b64_encode, now_str, pdf::{A4_H, A4_W, Font, Pdf}, parse_dt},
};

pub const KIND: &[(&str, &str)] = &[("IZIN_PULANG", "Surat Izin Pulang"), ("RUJUKAN", "Surat Rujukan")];

fn kind_label(kind: &str) -> &'static str {
    KIND.iter().find(|k| k.0 == kind).map(|(_, l)| *l).unwrap_or("Surat")
}

/// Draf surat dari data kunjungan: nama/kelas/keluhan/tindakan/jam diisi otomatis.
pub fn compose(c: &Connection, a: &Value) -> AppResult<Value> {
    let tid = a.need_int("treatment_id", "Kunjungan")?;
    let t = need_row(
        c,
        "SELECT t.check_in_at, t.check_out_at, t.complaint, t.action_note, p.full_name, c.name AS class_name
         FROM treatments t JOIN patients p ON p.id = t.patient_id JOIN classes c ON c.id = p.class_id
         WHERE t.id = ?1",
        [tid],
        "Kunjungan",
    )?;
    let acc = account::get(c)?.unwrap_or(json!({}));
    let jam = |s: &Value| -> String {
        s.as_str().and_then(|s| parse_dt(s).ok()).map(|d| d.format("%d/%m/%Y %H:%M").to_string()).unwrap_or_default()
    };
    Ok(json!({
        "treatment_id": tid,
        "kind": a.text("kind").unwrap_or_else(|| "IZIN_PULANG".into()),
        "student_name": t["full_name"],
        "class_name": t["class_name"],
        "complaint": t["complaint"],
        "action_note": t["action_note"],
        "entered_at": jam(&t["check_in_at"]),
        "exited_at": jam(&t["check_out_at"]),
        "officer_name": acc["advisor_name"],
        "advisor_name": acc["advisor_name"],
        "school_name": acc["school_name"],
        "academic_year": acc["academic_year"],
    }))
}

pub fn save(c: &Connection, a: &Value) -> AppResult<Done> {
    let kind = a.need_text("kind", "Jenis surat")?;
    if !KIND.iter().any(|k| k.0 == kind) {
        return biz("Jenis surat harus Izin Pulang atau Rujukan");
    }
    let student = a.need_text("student_name", "Nama siswa")?;
    let ambil = |k: &str| a.text(k).unwrap_or_default();
    let tid = a.int("treatment_id").filter(|_| true);
    let id = match a.int("id") {
        Some(id) => {
            need_row(c, "SELECT id FROM letters WHERE id = ?1", [id], "Surat")?;
            c.execute(
                "UPDATE letters SET treatment_id=?1, kind=?2, student_name=?3, class_name=?4, complaint=?5,
                 action_note=?6, entered_at=?7, exited_at=?8, destination=?9, officer_name=?10, advisor_name=?11,
                 notes=?12 WHERE id=?13",
                params![
                    tid, kind, student, ambil("class_name"), ambil("complaint"), ambil("action_note"),
                    ambil("entered_at"), ambil("exited_at"), ambil("destination"), ambil("officer_name"),
                    ambil("advisor_name"), ambil("notes"), id
                ],
            )?;
            id
        }
        None => {
            c.execute(
                "INSERT INTO letters(treatment_id, kind, student_name, class_name, complaint, action_note,
                 entered_at, exited_at, destination, officer_name, advisor_name, notes, created_at)
                 VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13)",
                params![
                    tid, kind, student, ambil("class_name"), ambil("complaint"), ambil("action_note"),
                    ambil("entered_at"), ambil("exited_at"), ambil("destination"), ambil("officer_name"),
                    ambil("advisor_name"), ambil("notes"), now_str()
                ],
            )?;
            c.last_insert_rowid()
        }
    };
    Done::ok(json!({ "id": id }), "letters", Some(id), format!("Membuat {} untuk {student}", kind_label(&kind)))
}

pub fn list(c: &Connection, a: &Value) -> AppResult<Vec<Value>> {
    let limit = a.int("limit").unwrap_or(100).clamp(1, 500);
    rows(
        c,
        "SELECT * FROM letters ORDER BY id DESC LIMIT ?1",
        params![limit],
    )
}

pub fn delete(c: &Connection, a: &Value) -> AppResult<Done> {
    let id = a.need_int("id", "Surat")?;
    let l = need_row(c, "SELECT student_name FROM letters WHERE id = ?1", [id], "Surat")?;
    let _ = crate::cloud::sync::enqueue_delete(c, "letters", id, &crate::cloud::sync::new_request_id());
    c.execute("DELETE FROM letters WHERE id = ?1", [id])?;
    Done::ok(
        json!(null),
        "letters",
        Some(id),
        format!("Menghapus surat {}", l["student_name"].as_str().unwrap_or("")),
    )
}

/// PDF surat siap simpan: `{ name, data }` (data base64).
pub fn pdf(c: &Connection, a: &Value) -> AppResult<Value> {
    let id = a.need_int("id", "Surat")?;
    let l = need_row(c, "SELECT * FROM letters WHERE id = ?1", [id], "Surat")?;
    let acc = account::get(c)?.unwrap_or(json!({}));
    let kind = l["kind"].as_str().unwrap_or("IZIN_PULANG");
    let judul = kind_label(kind);
    let nama_sekolah = acc["school_name"].as_str().unwrap_or("SEKOLAH");
    let tahun = acc["academic_year"].as_str().unwrap_or("");

    let mut p = Pdf::new();
    let cx = A4_W / 2.0;
    // Kop sekolah.
    p.text_center(cx, 46.0, 15.0, Font::Bold, &nama_sekolah.to_uppercase());
    p.text_center(cx, 64.0, 10.0, Font::Normal, &format!("Unit UKS — Tahun Pelajaran {tahun}"));
    p.line(56.0, 74.0, A4_W - 56.0, 74.0);
    p.line(56.0, 77.0, A4_W - 56.0, 77.0);

    p.text_center(cx, 106.0, 13.0, Font::Bold, &judul.to_uppercase());
    p.text_center(cx, 122.0, 9.5, Font::Normal, &format!("Nomor: {:03}/UKS/{} — {}", id % 1000, tahun.replace('/', ""), l["created_at"].as_str().unwrap_or("")));

    let field = |p: &mut Pdf, y: f64, k: &str, v: &str| {
        p.text(70.0, y, 11.0, Font::Normal, k);
        p.text(210.0, y, 11.0, Font::Normal, &format!(": {v}"));
    };
    let mut y = 158.0;
    p.text(70.0, y, 11.0, Font::Normal, match kind {
        "RUJUKAN" => "Dengan ini petugas UKS menerangkan bahwa siswa berikut perlu dirujuk ke fasilitas kesehatan:",
        _ => "Dengan ini petugas UKS menerangkan bahwa siswa berikut diperbolehkan pulang dari UKS:",
    });
    y += 26.0;
    field(&mut p, y, "Nama Siswa", l["student_name"].as_str().unwrap_or("-"));
    field(&mut p, y + 18.0, "Kelas", l["class_name"].as_str().unwrap_or("-"));
    field(&mut p, y + 36.0, "Jam Masuk UKS", l["entered_at"].as_str().unwrap_or("-"));
    field(&mut p, y + 54.0, "Jam Keluar / Dijemput", l["exited_at"].as_str().unwrap_or("-"));
    field(&mut p, y + 72.0, "Keluhan", l["complaint"].as_str().unwrap_or("-"));
    field(&mut p, y + 90.0, "Tindakan UKS", l["action_note"].as_str().unwrap_or("-"));
    if kind == "RUJUKAN" {
        field(&mut p, y + 108.0, "Dirujuk ke", l["destination"].as_str().unwrap_or("-"));
    }
    let mut y = y + 132.0;
    if let Some(notes) = l["notes"].as_str().filter(|s| !s.trim().is_empty()) {
        p.text(70.0, y, 10.5, Font::Normal, &format!("Catatan: {notes}"));
        y += 20.0;
    }
    y += 8.0;
    p.text(70.0, y, 10.5, Font::Normal, "Demikian surat ini dibuat untuk dipergunakan sebagaimana mestinya.");

    // Dua kolom tanda tangan: petugas UKS & pembina / kepala sekolah.
    let tgl = l["created_at"].as_str().unwrap_or("");
    p.text(A4_W - 250.0, y + 30.0, 11.0, Font::Normal, &format!("{}, {}", kota(&nama_sekolah), tampil_tanggal(tgl)));
    let kol = |p: &mut Pdf, x: f64, peran: &str, nama: &str| {
        p.text(x, y + 48.0, 11.0, Font::Normal, peran);
        p.line(x, y + 108.0, x + 150.0, y + 108.0);
        let label = if nama.trim().is_empty() { "( .............................. )" } else { nama };
        p.text(x, y + 122.0, 11.0, Font::Bold, label);
    };
    kol(&mut p, 70.0, "Petugas / Pembina UKS", l["officer_name"].as_str().unwrap_or(""));
    kol(&mut p, A4_W - 220.0, "Mengetahui Pembina / Kepala Sekolah", l["advisor_name"].as_str().unwrap_or(""));
    p.text(70.0, A4_H - 34.0, 8.0, Font::Normal, "Dicetak dari MedicalPro — data kunjungan UKS.");

    let data = crate::utils::b64_encode(&p.finish());
    Ok(json!({
        "name": format!("{}-{}-{}.pdf", kind.to_lowercase(), slug(&l["student_name"].as_str().unwrap_or("siswa")), slug(tgl)),
        "data": data,
    }))
}

fn kota(nama_sekolah: &str) -> String {
    // Ambil kata terakhir dari nama sekolah sebagai kota ttd (mis. "SMK Al-Marwah Pamengpeuk").
    nama_sekolah.split_whitespace().last().unwrap_or("").to_string()
}

fn tampil_tanggal(s: &str) -> String {
    const BULAN: [&str; 12] = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
    parse_dt(s)
        .map(|d| format!("{} {} {}", d.day(), BULAN[d.month0() as usize], d.year()))
        .unwrap_or_default()
}

fn slug(s: &str) -> String {
    s.chars().filter(|c| c.is_ascii_alphanumeric()).take(24).collect::<String>().to_lowercase()
}
