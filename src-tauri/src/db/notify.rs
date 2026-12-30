//! Notifikasi dalam aplikasi + pemicu notifikasi native OS.
//! `sync` memeriksa kondisi penting (kapasitas UKS, stok menipis, obat kedaluwarsa,
//! siswa bertanda dokter, agenda hari ini) lalu menyimpan notifikasi baru sekali
//! per kondisi per hari sehingga tidak menumpuk.
use rusqlite::{params, Connection};
use serde_json::{json, Value};

use super::{int, rows, settings};
use crate::{
    commands::Done,
    error::{biz, AppResult},
    utils::{args::Args, now_str, today_str},
};

const KINDS: [&str; 3] = ["WARNING", "INFO", "SUCCESS"];
/// Batas jam pasien boleh berstatus RESTING sebelum diingatkan.
pub const LONG_REST_HOURS: i64 = 7;

pub fn list(c: &Connection) -> AppResult<Value> {
    Ok(json!({
        "unread": int(c, "SELECT COUNT(*) FROM notifications WHERE read_at IS NULL", [])?,
        "items": rows(c,
            "SELECT id, kind, title, body, page, read_at, created_at FROM notifications
             ORDER BY (read_at IS NOT NULL), created_at DESC, id DESC LIMIT 100", [])?,
    }))
}

fn push_with(c: &Connection, dedupe: &str, kind: &str, title: &str, body: &str, page: Option<&str>) -> AppResult<bool> {
    let exists = int(c, "SELECT COUNT(*) FROM notifications WHERE dedupe_key = ?1", [dedupe])? > 0;
    if exists {
        return Ok(false);
    }
    c.execute(
        "INSERT INTO notifications(kind, title, body, page, dedupe_key, created_at) VALUES (?1,?2,?3,?4,?5,?6)",
        params![kind, title, body, page, dedupe, now_str()],
    )?;
    Ok(true)
}

/// Sekali per kondisi per hari (dipakai notifikasi harian seperti stok/agenda).
fn push(c: &Connection, key: &str, kind: &str, title: &str, body: &str, page: Option<&str>) -> AppResult<bool> {
    push_with(c, &format!("{key}:{}", today_str()), kind, title, body, page)
}

/// Memeriksa kondisi dan membuat notifikasi baru. Mengembalikan daftar yang baru dibuat.
pub fn sync(c: &Connection) -> AppResult<Done> {
    let mut created: Vec<Value> = Vec::new();
    let capacity = settings::get_int(c, "uks_capacity")?.max(1);
    let occupied = int(c, "SELECT COUNT(*) FROM treatments WHERE status = 'RESTING'", [])?;
    if occupied as f64 > capacity as f64 {
        if push(
            c,
            "capacity-high",
            "WARNING",
            &format!("Kapasitas UKS terlampaui ({occupied}/{capacity})"),
            "Pasien tetap bisa dicatat. Siapkan rujukan dan hubungi kontak darurat bila perlu.",
            Some("patients"),
        )? {
            created.push(json!({ "title": "Kapasitas UKS terlampaui", "body": format!("{occupied} pasien dari kapasitas {capacity}") }));
        }
    } else if occupied as f64 >= capacity as f64 * 0.8
        && push(
            c,
            "capacity-medium",
            "WARNING",
            &format!("Ruang UKS hampir penuh ({occupied}/{capacity})"),
            "Pulangkan pasien yang sudah membaik agar ruang tetap tersedia.",
            Some("patients"),
        )?
    {
        created.push(json!({ "title": "Ruang UKS hampir penuh", "body": format!("{occupied} pasien dari kapasitas {capacity}") }));
    }

    // Pasien berstatus istirahat terlalu lama: khawatir tertinggal di UKS / lupa
    // di-check-out. Dideduplikasi per kunjungan (bukan per hari) agar tidak spam.
    for v in rows(
        c,
        "SELECT t.id, t.check_in_at, p.full_name FROM treatments t
           JOIN patients p ON p.id = t.patient_id WHERE t.status = 'RESTING'
           ORDER BY t.check_in_at LIMIT 20",
        [],
    )? {
        let (Some(id), Some(name)) = (v["id"].as_i64(), v["full_name"].as_str()) else { continue };
        let Some(check_in) = v["check_in_at"].as_str() else { continue };
        let Ok(start) = crate::utils::parse_dt(check_in) else { continue };
        let minutes = (crate::utils::now() - start).num_minutes();
        if minutes < LONG_REST_HOURS * 60 {
            continue;
        }
        let hours = minutes / 60;
        let title = format!("{name} sudah {hours} jam istirahat di UKS");
        // `HH:MM` aman diambil: hanya bila string cukup panjang (format ISO/spasi).
        let clock_in = if check_in.len() >= 16 { &check_in[11..16] } else { check_in };
        let body = format!("Masuk pukul {clock_in}. Cek kondisi siswa lalu check-out bila sudah pulih.");
        if push_with(c, &format!("resting-long-{id}"), "WARNING", &title, &body, Some("patients"))? {
            created.push(json!({ "title": title, "body": body }));
        }
    }

    let low = rows(
        c,
        "SELECT i.name FROM inventory_items i WHERE i.is_deleted = 0 AND i.min_stock > 0
           AND (SELECT COALESCE(SUM(b.qty_remaining),0) FROM inventory_batches b WHERE b.item_id = i.id) < i.min_stock",
        [],
    )?;
    if !low.is_empty() {
        let names: Vec<String> = low.iter().filter_map(|v| v["name"].as_str().map(String::from)).collect();
        if push(
            c,
            "stock-low",
            "WARNING",
            &format!("{} obat/alat stok menipis", names.len()),
            &names.join(", "),
            Some("inventory"),
        )? {
            created.push(json!({ "title": "Stok menipis", "body": names.join(", ") }));
        }
    }

    let warn_days = settings::get_int(c, "expiry_warning_days")?;
    let near = int(
        c,
        "SELECT COUNT(*) FROM inventory_batches WHERE qty_remaining > 0 AND expired_date IS NOT NULL AND expired_date <> ''
           AND expired_date <= date(?1, '+' || ?2 || ' day')",
        params![today_str(), warn_days],
    )?;
    if near > 0
        && push(
            c,
            "expiring",
            "INFO",
            &format!("{near} batch obat mendekati kedaluwarsa"),
            "Periksa inventaris; stok akan dibuang otomatis setelah lewat tanggal.",
            Some("inventory"),
        )?
    {
        created.push(json!({ "title": "Obat mendekati kedaluwarsa", "body": format!("{near} batch") }));
    }

    let flagged = int(c, "SELECT COUNT(*) FROM patient_flags WHERE cleared_at IS NULL", [])?;
    if flagged > 0
        && push(
            c,
            "flag-doctor",
            "INFO",
            &format!("{flagged} siswa perlu tindak lanjut dokter"),
            "Buka Statistik → Tanda Vital & Tindak Lanjut untuk detail.",
            Some("stats"),
        )?
    {
        created.push(json!({ "title": "Tindak lanjut dokter", "body": format!("{flagged} siswa bertanda") }));
    }

    let agenda = rows(
        c,
        "SELECT title FROM calendar_events WHERE date = ?1 AND kind = 'REMINDER' AND done = 0 ORDER BY id LIMIT 5",
        [today_str()],
    )?;
    if !agenda.is_empty() {
        let titles: Vec<String> = agenda.iter().filter_map(|v| v["title"].as_str().map(String::from)).collect();
        if push(
            c,
            "agenda-today",
            "INFO",
            &format!("{} pengingat hari ini", titles.len()),
            &titles.join(", "),
            Some("calendar"),
        )? {
            created.push(json!({ "title": "Pengingat hari ini", "body": titles.join(", ") }));
        }
    }

    // Lisensi cloud: pengingat H-7 & H-3 sebelum berakhir, lalu masa tenggang/berakhir.
    // Sumber data adalah salinan status terakhir yang ditulis lapisan cloud Rust.
    if let Ok(raw) = settings::get(c, "cloud_subscription") {
        if let Ok(v) = serde_json::from_str::<serde_json::Value>(&raw) {
            let expires = v["expires_at"].as_str().unwrap_or("");
            if let Ok(dt) = chrono::DateTime::parse_from_rfc3339(expires) {
                use chrono::Utc;
                let days = (dt.with_timezone(&Utc) - Utc::now()).num_days();
                let hit = if (-7..0).contains(&days) {
                    Some((
                        "cloud-grace",
                        "WARNING",
                        format!("Langganan Cloud dalam masa tenggang ({}) hari", -days),
                        "Penulisan data ke Cloud ditolak. Backup & ekspor masih bisa dilakukan; perpanjang lisensi cloud di Profil Sekolah.".to_string(),
                    ))
                } else if days < -7 {
                    Some((
                        "cloud-expired",
                        "WARNING",
                        "Langganan Cloud berakhir".to_string(),
                        "Akses Cloud dikunci dan aplikasi kembali ke mode Lokal/LAN. Perpanjang lisensi cloud untuk mengaktifkan lagi.".to_string(),
                    ))
                } else if (0..=3).contains(&days) {
                    Some((
                        "cloud-h3",
                        "WARNING",
                        format!("Langganan Cloud berakhir dalam {days} hari"),
                        "Perpanjang lisensi cloud sekarang agar relawan tetap bisa mengakses data dari mana saja.".to_string(),
                    ))
                } else if (4..=7).contains(&days) {
                    Some((
                        "cloud-h7",
                        "INFO",
                        format!("Langganan Cloud tersisa {days} hari"),
                        "Siapkan kode lisensi cloud baru untuk memperpanjang tanpa menghapus data sekolah.".to_string(),
                    ))
                } else {
                    None
                };
                if let Some((key, kind, title, body)) = hit {
                    if push(c, key, kind, &title, &body, Some("settings"))? {
                        created.push(json!({ "title": title, "body": body }));
                    }
                }
            }
        }
    }

    let mut out = list(c)?;
    out["created"] = json!(created);
    Done::ok(out, "notifications", None, format!("Sinkronisasi notifikasi ({} baru)", created.len()))
}

/// Menandai satu atau semua notifikasi sebagai sudah dibaca.
pub fn read(c: &Connection, a: &Value) -> AppResult<Done> {
    match a.int("id") {
        Some(id) => {
            c.execute("UPDATE notifications SET read_at = ?1 WHERE id = ?2 AND read_at IS NULL", params![now_str(), id])?;
        }
        None => {
            c.execute("UPDATE notifications SET read_at = ?1 WHERE read_at IS NULL", [now_str()])?;
        }
    }
    Done::ok(json!(null), "notifications", None, "Menandai notifikasi dibaca")
}

/// Menyimpan notifikasi manual (dipakai tombol uji & modul lain).
pub fn save(c: &Connection, a: &Value) -> AppResult<Done> {
    let title = a.need_text("title", "Judul notifikasi")?;
    let kind = a.text("kind").unwrap_or_else(|| "INFO".into());
    if !KINDS.contains(&kind.as_str()) {
        return biz("Jenis notifikasi tidak dikenal");
    }
    c.execute(
        "INSERT INTO notifications(kind, title, body, page, created_at) VALUES (?1,?2,?3,?4,?5)",
        params![kind, title, a.text("body"), a.text("page"), now_str()],
    )?;
    let id = c.last_insert_rowid();
    Done::ok(json!({ "id": id }), "notifications", Some(id), format!("Membuat notifikasi {title}"))
}

#[cfg(test)]
mod uji {
    use super::*;
    use crate::utils;
use crate::utils::{now_str, today_str};

    fn db_uji() -> Connection {
        let mut c = Connection::open_in_memory().unwrap();
        crate::db::migrate(&mut c).unwrap();
        c
    }

    fn pasien_istirahat(c: &Connection, jam_lalu: i64) -> i64 {
        c.execute("INSERT OR IGNORE INTO classes(name) VALUES ('X IPA 1')", []).unwrap();
        c.execute(
            "INSERT INTO patients(full_name, class_id, created_at) VALUES ('Siti', 1, ?1)",
            [now_str()],
        )
        .unwrap();
        c.execute(
            "INSERT INTO treatments(patient_id, complaint, check_in_at, status, created_by_device) VALUES (1,'Demam',?1,'RESTING',?2)",
            params![utils::fmt(utils::now() - chrono::Duration::hours(jam_lalu)), "Uji"],
        )
        .unwrap();
        c.last_insert_rowid()
    }

    #[test]
    fn stok_menipis_diberi_tahu_sekali_lalu_dedup() {
        let mut c = db_uji();
        c.execute(
            "INSERT INTO inventory_items(name, category, unit, min_stock, updated_at) VALUES ('Paracetamol','Obat','tablet',10,?1)",
            [now_str()],
            [],
        )
        .unwrap();
        c.execute(
            "INSERT INTO inventory_batches(item_id, qty_remaining, received_at) VALUES (1, 2, ?1)",
            [now_str()],
        )
        .unwrap();
        let d1 = sync(&mut c).unwrap();
        let baru1 = d1.value["created"].as_array().unwrap().len();
        assert!(baru1 >= 1, "stok menipis harus membuat notifikasi");
        assert!(
            d1.value["created"].as_array().unwrap().iter().any(|x| x["title"] == "Stok menipis"),
            "{d1:?}"
        );
        // Sinkron kedua di hari yang sama tidak mengulang (dedup per hari).
        let d2 = sync(&mut c).unwrap();
        assert_eq!(d2.value["created"].as_array().unwrap().len(), 0, "dedup gagal");
    }

    #[test]
    fn kapasitas_uks_hampir_penuh_dan_terlampaui() {
        let mut c = db_uji();
        settings::put(&c, "uks_capacity", "1").unwrap();
        pasien_istirahat(&c, 0);
        let d = sync(&mut c).unwrap();
        let a = d.value["created"].as_array().unwrap();
        assert!(a.iter().any(|x| x["title"].as_str().unwrap_or("").contains("hampir penuh")), "{d:?}");
        pasien_istirahat(&c, 0);
        let d = sync(&mut c).unwrap();
        assert!(
            d.value["created"].as_array().unwrap().iter().any(|x| x["title"].as_str().unwrap_or("").contains("terlampaui")),
            "{d:?}"
        );
    }

    #[test]
    fn istirahat_lebih_dari_batas_jam_diberi_tahu_per_kunjungan() {
        let mut c = db_uji();
        pasien_istirahat(&c, 8);
        pasien_istirahat(&c, 1); // baru 1 jam: belum perlu
        let d = sync(&mut c).unwrap();
        let a = d.value["created"].as_array().unwrap();
        assert_eq!(a.iter().filter(|x| x["title"].as_str().unwrap_or("").contains("jam istirahat")).count(), 1);
        // Dedup per kunjungan: sinkron ulang tetap tenang.
        let d = sync(&mut c).unwrap();
        assert!(d.value["created"].as_array().unwrap().iter().all(|x| !x["title"]
            .as_str()
            .unwrap_or("")
            .contains("jam istirahat")));
    }

    #[test]
    fn kedaluwarsa_mendekati_mengikuti_pengaturan_peringatan() {
        let mut c = db_uji();
        let dekat = (utils::now() + chrono::Duration::days(3)).date().to_string();
        let jauh = (utils::now() + chrono::Duration::days(40)).date().to_string();
        c.execute(
            "INSERT INTO inventory_items(name, category, unit, updated_at) VALUES ('Sirup','Obat','botol',?1)",
            [now_str()],
        )
        .unwrap();
        c.execute(
            "INSERT INTO inventory_batches(item_id, qty_remaining, expired_date, received_at) VALUES (1, 5, ?1, ?2)",
            params![dekat, now_str()],
        )
        .unwrap();
        let d = sync(&mut c).unwrap();
        assert!(
            d.value["created"].as_array().unwrap().iter().any(|x| x["title"].as_str().unwrap_or("").contains("kedaluwarsa")),
            "{d:?}"
        );
        // Batch kedua masih jauh: setelah dedup harian, tidak ada notif baru.
        c.execute(
            "INSERT INTO inventory_batches(item_id, qty_remaining, expired_date, received_at) VALUES (1, 5, ?1, ?2)",
            params![jauh, now_str()],
        )
        .unwrap();
        let d = sync(&mut c).unwrap();
        assert!(d.value["created"].as_array().unwrap().iter().all(|x| !x["title"]
            .as_str()
            .unwrap_or("")
            .contains("kedaluwarsa")));
    }

    #[test]
    fn agenda_dan_tindak_lanjut_dokter_diberi_tahu() {
        let mut c = db_uji();
        c.execute(
            "INSERT INTO calendar_events(date, title, kind, created_at) VALUES (?1,'Rapat UKS','REMINDER',?2)",
            params![today_str(), now_str()],
        )
        .unwrap();
        c.execute("INSERT OR IGNORE INTO classes(name) VALUES ('X IPA 1')", []).unwrap();
        c.execute(
            "INSERT INTO patients(full_name, class_id, created_at) VALUES ('Budi', 1, ?1)",
            [now_str()],
        )
        .unwrap();
        c.execute(
            "INSERT INTO patient_flags(patient_id, kind, created_at) VALUES (1,'DOCTOR',?1)",
            [now_str()],
        )
        .unwrap();
        let d = sync(&mut c).unwrap();
        let a = d.value["created"].as_array().unwrap();
        assert!(a.iter().any(|x| x["title"].as_str().unwrap_or("").to_lowercase().contains("pengingat hari ini")), "{d:?}");
        assert!(a.iter().any(|x| x["title"].as_str().unwrap_or("").to_lowercase().contains("tindak lanjut dokter")), "{d:?}");
    }

    #[test]
    fn tandai_dibaca_menurunkan_jumlah_belum_dibaca() {
        let mut c = db_uji();
        c.execute("INSERT OR IGNORE INTO classes(name) VALUES ('X IPA 1')", []).unwrap();
        c.execute(
            "INSERT INTO patients(full_name, class_id, created_at) VALUES ('Siti', 1, ?1)",
            [now_str()],
        )
        .unwrap();
        c.execute(
            "INSERT INTO treatments(patient_id, complaint, check_in_at, status, created_by_device) VALUES (1,'Demam',?1,'RESTING','Uji')",
            [utils::fmt(utils::now() - chrono::Duration::hours(9))],
        )
        .unwrap();
        sync(&mut c).unwrap();
        let v = list(&c).unwrap();
        assert!(v["unread"].as_i64().unwrap() >= 1);
        let id = v["items"][0]["id"].as_i64().unwrap();
        read(&c, &json!({ "id": id })).unwrap();
        // Dibaca dua kali: UPDATE hanya menyentuh read_at IS NULL (aman, tanpa error).
        read(&c, &json!({ "id": id })).unwrap();
        let v = list(&c).unwrap();
        assert_eq!(v["unread"].as_i64().unwrap(), 0, "satu-satunya notifikasi sudah dibaca");
    }
}
