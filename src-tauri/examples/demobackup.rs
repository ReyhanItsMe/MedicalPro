//! Pembuat **data demo** MedicalPro (`demo.medpro-backup`).
//!
//! Menghasilkan berkas backup berisi sekolah fiktif lengkap supaya bisa dipakai
//! untuk screenshot, demo, dan uji performa tanpa menyentuh data siswa asli.
//!
//! Pemakaian:
//!   cargo run --no-default-features --example demobackup -- <keluaran.zip> [username] [password]
//!
//! Password akun demo **tidak pernah ditulis di kode**: ambil dari argumen ke-3
//! atau variabel lingkungan `MEDPRO_DEMO_PASSWORD`. Di CI nilainya berasal dari
//! GitHub Secrets. Tanpa keduanya, generator menolak jalan (supaya tidak ada
//! backup demo dengan password bawaan yang bisa ditebak).
//!
//! Isi data: 6 kelas, 30 siswa, 1 relawan per kelas + pengurus, ~120 kunjungan
//! dengan tanda vital (SpO₂, tekanan darah, suhu), obat hampir habis & kedaluwarsa,
//! jadwal jaga, presensi (hadir/terlambat/alpha), sanksi, kas masuk/keluar, dan
//! aset medis.

use std::fs;

use rusqlite::{params, Connection};

use medicalpro_lib::{backup, db};

const VOCAB: &[&str] = &[
    "Rani", "Bagas", "Citra", "Dimas", "Elsa", "Fajar", "Gita", "Hendra", "Indah", "Joko", "Kartika",
    "Lukman", "Maya", "Nanda", "Oki", "Putri", "Rizal", "Sari", "Teguh", "Umi", "Vino", "Wulan",
    "Yoga", "Zahra", "Bayu", "Dewi", "Farhan", "Hana", "Irfan", "Kirana",
];
const COMPLAINTS: &[&str] = &[
    "Pusing", "Nyeri perut", "Demam", "Mual", "Luka ringan", "Pingsan saat upacara", "Sesak napas",
    "Kram haid", "Sakit kepala berulang", "Gatal alergi",
];
const ITEMS: &[(&str, &str, &str, i64, i64)] = &[
    ("Paracetamol 500 mg", "Obat", "tablet", 500, 40),
    ("Amoxicillin 500 mg", "Obat", "kapsul", 1200, 30),
    ("Oralit", "Obat", "sachet", 1500, 20),
    ("Antasida", "Obat", "tablet", 400, 20),
    ("Kasa steril", "Habis Pakai", "pack", 8000, 10),
    ("Alkohol 70%", "Habis Pakai", "botol", 15000, 5),
    ("Plester luka", "Habis Pakai", "box", 12000, 8),
    ("Betadine", "Obat", "botol", 22000, 4),
    ("Minyak kayu putih", "Obat", "botol", 9000, 6),
    ("Masker medis", "Habis Pakai", "box", 25000, 12),
];
const CLASSES: &[(&str, &str)] = &[
    ("X RPL 1", "X"),
    ("X RPL 2", "X"),
    ("XI TKJ 1", "XI"),
    ("XI TKJ 2", "XI"),
    ("XII AKL 1", "XII"),
    ("XII MM 1", "XII"),
];

/// Identitas sekolah contoh untuk backup demo.
const DEMO_SCHOOL: &str = "SMK Almarwah Pamengpeuk";
const DEMO_USERNAME: &str = "demouks";

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let out = std::env::args().nth(1).unwrap_or_else(|| "demo.medpro-backup.zip".into());
    let username = std::env::args().nth(2).unwrap_or_else(|| DEMO_USERNAME.to_string());
    let password = std::env::args()
        .nth(3)
        .or_else(|| std::env::var("MEDPRO_DEMO_PASSWORD").ok())
        .unwrap_or_default();
    if password.chars().count() < 6 {
        eprintln!(
            "Password akun demo belum diisi. Jalankan dengan:\n  \
             MEDPRO_DEMO_PASSWORD='<password>' cargo run --no-default-features --example demobackup -- <keluaran.zip>"
        );
        std::process::exit(2);
    }
    let dir = std::env::temp_dir().join(format!("medpro-demo-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(dir.join("photos"))?;
    let db_path = dir.join(backup::DB_NAME);
    let mut c = db::open(&db_path)?;
    seed(&mut c, &username, &password)?;
    let bytes = backup::create(&c, &dir.join("photos"), &dir.join("snapshot.tmp"))?;
    fs::write(&out, &bytes)?;
    println!("demo backup: {out} ({} byte) — sekolah demo {DEMO_SCHOOL}, akun {username}", bytes.len());
    let _ = fs::remove_dir_all(&dir);
    Ok(())
}

/// Cap waktu demo memakai format internal aplikasi (`YYYY-MM-DDTHH:MM:SS`)
/// supaya check-out/edit data demo tidak gagal karena beda pemisah tanggal.
fn stamp(day_offset: i64, hour: u32) -> String {
    let now = chrono::Local::now().naive_local() + chrono::Duration::days(day_offset);
    format!("{}T{:02}:{:02}:00", now.format("%Y-%m-%d"), hour, (hour * 7) % 60)
}

fn seed(c: &mut Connection, username: &str, password: &str) -> Result<(), Box<dyn std::error::Error>> {
    // Akun pusat demo: password di-hash Argon2 seperti akun sungguhan sehingga
    // backup demo benar-benar bisa dipakai masuk ke aplikasi.
    let hash = medicalpro_lib::utils::hash_password(password)?;
    c.execute(
        "INSERT INTO school_account(id, school_name, school_level, username, password_hash, academic_year, advisor_name, created_at)
         VALUES (1,?1,'SMK',?2,?3,'2026/2027','Bu Ratna Prameswari',?4)",
        params![DEMO_SCHOOL, username, hash, stamp(-200, 8)],
    )?;

    for (name, grade) in CLASSES {
        c.execute("INSERT INTO classes(name, grade, is_active) VALUES (?1,?2,1)", params![name, grade])?;
    }

    let mut item_ids = Vec::new();
    for (i, (name, category, unit, price, min)) in ITEMS.iter().enumerate() {
        c.execute(
            "INSERT INTO inventory_items(name, category, unit, unit_price, min_stock, notes, updated_at)
             VALUES (?1,?2,?3,?4,?5,?6,?7)",
            params![name, category, unit, price, min, "Data demo", stamp(-120, 9)],
        )?;
        let id = c.last_insert_rowid();
        item_ids.push(id);
        // Setengah barang sengaja stoknya di bawah minimum (untuk uji "obat hampir habis").
        let qty: i64 = if i % 2 == 0 { min.saturating_sub(1).max(0) } else { min * 4 };
        let expired = if i % 3 == 0 { Some(stamp(-10, 12)) } else { Some(stamp(300, 12)) };
        c.execute(
            "INSERT INTO inventory_batches(item_id, batch_code, qty_remaining, expired_date, received_at)
             VALUES (?1,?2,?3,?4,?5)",
            params![id, format!("B-{:03}", i + 1), qty, expired, stamp(-100, 10)],
        )?;
        let batch = c.last_insert_rowid();
        c.execute(
            "INSERT INTO stock_mutations(item_id, batch_id, type, qty, note, created_at) VALUES (?1,?2,'IN',?3,'Stok awal demo',?4)",
            params![id, batch, qty, stamp(-100, 10)],
        )?;
    }

    for (i, name) in VOCAB.iter().enumerate() {
        let class_id = (i % CLASSES.len()) as i64 + 1;
        c.execute(
            "INSERT INTO patients(qr_code, full_name, class_id, allergies, emergency_contact, blood_type, medical_notes, is_deleted, created_at)
             VALUES (?1,?2,?3,?4,?5,?6,?7,0,?8)",
            params![
                format!("S-{:04}", i + 1),
                name,
                class_id,
                if i % 5 == 0 { Some("Debu") } else { None },
                "0812-0000-0000",
                ["A", "B", "O", "AB"][i % 4],
                if i % 7 == 0 { Some("Riwayat asma") } else { None },
                stamp(-150, 7)
            ],
        )?;
    }

    // Relawan: 8 orang (1 ketua, 1 pembina), sebagian terhubung ke siswa.
    for i in 0..8i64 {
        c.execute(
            "INSERT INTO volunteers(patient_id, qr_code, full_name, is_active, role_title, grade_level, is_advisor, joined_at, created_at)
             VALUES (?1,?2,?3,1,?4,?5,?6,?7,?7)",
            params![
                if i < 6 { Some(i + 1) } else { None },
                format!("V-{:03}", i + 1),
                format!("Relawan {}", VOCAB[(i as usize + 10) % VOCAB.len()]),
                if i == 0 { "Ketua UKS" } else { "Anggota" },
                if i == 7 { "Guru" } else { "XI" },
                i64::from(i == 7),
                stamp(-90, 8)
            ],
        )?;
    }

    for v in 1..=8i64 {
        for day in 1..=6i64 {
            if (v + day) % 3 == 0 {
                continue;
            }
            c.execute(
                "INSERT INTO duty_schedules(volunteer_id, day_of_week, start_time, end_time, created_at)
                 VALUES (?1,?2,'07:00','12:00',?3)",
                params![v, day, stamp(-60, 8)],
            )?;
        }
    }

    // Presensi 21 hari terakhir untuk 8 relawan.
    for d in 0..21i64 {
        for v in 1..=8i64 {
            let status = match (d + v) % 7 {
                0 => "ABSENT",
                1 => "LATE",
                2 => "EXCUSED",
                _ => "PRESENT",
            };
            let day = stamp(-d, 7);
            c.execute(
                "INSERT OR IGNORE INTO duty_attendances(volunteer_id, date, status, scanned_at, is_auto)
                 VALUES (?1,?2,?3,?4,?5)",
                params![
                    v,
                    day[..10].to_string(),
                    status,
                    if status == "PRESENT" { Some(day.clone()) } else { None },
                    i64::from(status == "ABSENT")
                ],
            )?;
        }
    }

    c.execute(
        "INSERT INTO sanction_logs(volunteer_id, period_key, absence_count, level, sanction_text, resolved, archived, created_at)
         VALUES (3,?1,3,'MEDIUM','Surat peringatan dan tambahan satu jadwal jaga',0,0,?2)",
        params![chrono::Utc::now().format("%Y-%m").to_string(), stamp(-5, 9)],
    )?;

    // ~120 kunjungan dengan tanda vital, sebagian masih beristirahat.
    for i in 0..120i64 {
        let patient = (i % 30) + 1;
        let day = -((i * 7) % 60);
        let hour = 7 + (i % 6) as u32;
        let check_in = stamp(day, hour);
        let resting = i % 11 == 0;
        let spo2 = if i % 9 == 0 { 92 } else { 96 + (i % 3) };
        c.execute(
            "INSERT INTO treatments(patient_id, complaint, action_note, check_in_at, check_out_at, duration_minutes, status,
                created_by_device, spo2, systolic, diastolic, pulse, temperature, respiration, triage, referral, vitals_note)
             VALUES (?1,?2,?3,?4,?5,?6,?7,'UKS Demo',?8,?9,?10,?11,?12,?13,?14,?15,?16)",
            params![
                patient,
                COMPLAINTS[(i as usize) % COMPLAINTS.len()],
                "Diberi pertolongan pertama dan istirahat di UKS",
                check_in,
                if resting { None } else { Some(stamp(day, hour + 1)) },
                if resting { None } else { Some(45) },
                if resting { "RESTING" } else { "DONE" },
                spo2,
                110 + (i % 5) * 5,
                70 + (i % 4) * 5,
                78 + (i % 12),
                36.2 + f64::from((i % 8) as i32) / 10.0,
                16 + (i % 4),
                ["MERAH", "KUNING", "HIJAU"][(i as usize) % 3],
                if i % 17 == 0 { Some("Dirujuk ke puskesmas") } else { None },
                if spo2 < 94 { Some("SpO₂ rendah, dipantau ketat") } else { None }
            ],
        )?;
        let treatment = c.last_insert_rowid();
        let item = item_ids[(i as usize) % item_ids.len()];
        c.execute(
            "INSERT INTO treatment_items(treatment_id, item_id, qty_used) VALUES (?1,?2,?3)",
            params![treatment, item, 1 + i % 3],
        )?;
        let handler = (i % 8) + 1;
        c.execute(
            "INSERT OR IGNORE INTO treatment_handlers(treatment_id, volunteer_id) VALUES (?1,?2)",
            params![treatment, handler],
        )?;
    }

    for i in 0..12i64 {
        c.execute(
            "INSERT INTO cash_transactions(type, category, amount, description, date, ref_rab_id)
             VALUES (?1,?2,?3,?4,?5,NULL)",
            params![
                if i % 3 == 0 { "INCOME" } else { "EXPENSE" },
                if i % 3 == 0 { "Donasi" } else { "Pembelian Obat" },
                50_000 + i * 25_000,
                "Data demo kas UKS",
                stamp(-i * 5, 10)
            ],
        )?;
    }

    for (i, name) in ["Tabung Oksigen 1 m³", "Oximeter", "Tandu Lipat", "Termometer Infrared"].iter().enumerate() {
        c.execute(
            "INSERT INTO medical_assets(name, kind, qty, unit, min_qty, capacity_note, location, note, last_checked_at, updated_at, is_active)
             VALUES (?1,?2,?3,'unit',1,?4,'Ruang UKS','Data demo',?5,?5,1)",
            params![
                name,
                if i == 0 { "OKSIGEN" } else { "ALAT" },
                if i == 0 { 2 } else { 1 },
                if i == 0 { Some("Isi penuh") } else { None },
                stamp(-15, 9)
            ],
        )?;
    }

    c.execute(
        "INSERT INTO calendar_events(title, date, kind, note, created_at) VALUES ('Pemeriksaan berkala siswa (DEMO)', ?1, 'REMINDER', 'Data demo', ?2)",
        params![stamp(5, 8)[..10].to_string(), stamp(-2, 8)],
    )?;
    Ok(())
}
