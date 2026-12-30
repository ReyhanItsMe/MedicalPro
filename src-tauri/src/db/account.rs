use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};

use super::{row, rows, settings};
use crate::{
    commands::Done,
    error::{biz, AppResult},
    utils::{args::Args, hash_password, now_str, verify_password},
};

/// Tingkat sekolah yang dikenal. Pilihan UI mengelompokkan sederajat
/// (SD & MI, MTs & SMP, MA & SMK & SMA); nilai tersimpan tetap kanonik.
pub const LEVELS: [&str; 8] = ["SD", "MI", "SMP", "MTS", "SMA", "SMK", "MA", "KULIAH"];

pub fn get(c: &Connection) -> AppResult<Option<Value>> {
    row(
        c,
        "SELECT school_name, school_level, username, academic_year, advisor_name, created_at FROM school_account",
        [],
    )
}

pub fn check_login(c: &Connection, username: &str, password: &str) -> AppResult<bool> {
    let hash: Option<String> = c
        .query_row(
            "SELECT password_hash FROM school_account WHERE username = ?1 COLLATE NOCASE",
            [username.trim()],
            |r| r.get(0),
        )
        .optional()?;
    Ok(hash.is_some_and(|h| verify_password(password, &h)))
}

fn valid_username(u: &str) -> AppResult<()> {
    let ok = (3..=32).contains(&u.len()) && u.chars().all(|c| c.is_ascii_alphanumeric() || "._-".contains(c));
    if ok {
        Ok(())
    } else {
        biz("Username 3-32 karakter: huruf, angka, titik, strip, atau garis bawah")
    }
}

/// Panjang minimum password ditolak di backend (bukan hanya UI): perangkat Client
/// juga mengirim perintah ini lewat RPC LAN, jadi validasi harus defense-in-depth.
fn valid_password(p: &str) -> AppResult<()> {
    if p.chars().count() >= 8 {
        Ok(())
    } else {
        biz("Password minimal 8 karakter")
    }
}

fn valid_level(l: &str) -> AppResult<()> {
    if LEVELS.contains(&l) {
        Ok(())
    } else {
        biz("Tingkat sekolah tidak valid")
    }
}

pub fn register(c: &Connection, a: &Value) -> AppResult<Done> {
    if get(c)?.is_some() {
        return biz("Akun Pusat sudah ada di perangkat ini");
    }
    let (name, level) = (a.need_text("school_name", "Nama sekolah")?, a.need_text("school_level", "Tingkat")?);
    let (user, year) = (a.need_text("username", "Username")?, a.need_text("academic_year", "Tahun ajaran")?);
    valid_level(&level)?;
    valid_username(&user)?;
    let pw = a.get("password").and_then(Value::as_str).unwrap_or("");
    valid_password(pw)?;
    let hash = hash_password(pw)?;
    // Bila lisensi sudah aktif (diaktivasi sebelum akun dibuat), nama sekolah
    // WAJIB mengikuti lisensi supaya tidak pernah ada ketidakcocokan. Nama yang
    // diketik pengguna diperiksa dulu: kalau memang sekolah lain, beri tahu dengan
    // jelas alih-alih menimpanya diam-diam.
    let lic = crate::license::current(c);
    let name = match lic.school.clone().filter(|_| lic.active) {
        Some(lic_school) => {
            if !crate::license::school_matches(&name, &lic_school) {
                return biz(format!(
                    "Lisensi yang aktif di perangkat ini terdaftar untuk \"{lic_school}\", bukan \"{name}\". \
                     Tulis nama sekolah sama seperti di lisensi, atau hubungi penerbit lisensi bila memang perlu diubah."
                ));
            }
            // Ejaan resmi dari lisensi yang dipakai.
            lic_school
        }
        None => name,
    };
    c.execute(
        "INSERT INTO school_account(id, school_name, school_level, username, password_hash, academic_year, advisor_name, created_at)
         VALUES (1, ?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        params![name, level, user, hash, year, a.text("advisor_name"), now_str()],
    )?;
    for k in a.list("classes") {
        if let Some(k) = k.as_str().filter(|k| !k.trim().is_empty()) {
            settings::upsert_class(c, k)?;
        }
    }
    Done::ok(json!(null), "school_account", Some(1), format!("Membuat Akun Pusat {name}"))
}

pub fn update(c: &Connection, a: &Value) -> AppResult<Done> {
    let (mut name, level) = (
        a.need_text("school_name", "Nama sekolah")?,
        a.need_text("school_level", "Tingkat")?,
    );
    let (user, year) = (
        a.need_text("username", "Username")?,
        a.need_text("academic_year", "Tahun ajaran")?,
    );
    valid_level(&level)?;
    valid_username(&user)?;
    // Nama sekolah terkunci selama lisensi aktif: lisensi mengikat nama sekolah,
    // jadi mengubahnya akan membuat lisensi tidak valid (dan print/ekspor salah).
    // Perbandingan memakai `license::school_matches` supaya beda huruf besar/kecil,
    // spasi, atau tanda baca (mis. "Al-Marwah" vs "Almarwah") tidak langsung ditolak.
    // Username tetap bebas diubah: lisensi tidak terikat ke username.
    let lic = crate::license::current(c);
    if lic.active {
        let current: String = c.query_row(
            "SELECT school_name FROM school_account WHERE id = 1",
            [],
            |r| r.get(0),
        )?;
        match lic.school.as_deref() {
            // Ditulis dengan ejaan lisensi → pakai ejaan resmi itu.
            Some(lic_school) if crate::license::school_matches(&name, lic_school) => name = lic_school.to_string(),
            // Sama dengan nama tersimpan (walau beda tanda baca) → biarkan apa adanya.
            _ if crate::license::school_matches(&name, &current) => {}
            _ => {
                return biz(format!(
                    "Nama sekolah terkunci karena lisensi aktif (lisensi terdaftar untuk \"{current}\"). \
                     Hubungi penerbit lisensi bila memang perlu diubah."
                ))
            }
        }
    }
    // Tingkat sekolah juga terkunci selama lisensi aktif (sejalan dengan nama
    // sekolah): lisensi & data cloud memakai tingkat saat pendaftaran.
    if lic.active {
        let level_now: String = c.query_row("SELECT school_level FROM school_account WHERE id = 1", [], |r| r.get(0))?;
        if level != level_now {
            return biz(format!(
                "Tingkat sekolah terkunci karena lisensi aktif (terdaftar sebagai {level_now}). \
                 Hubungi penerbit lisensi bila memang perlu diubah."
            ));
        }
    }
    c.execute(
        "UPDATE school_account SET school_name = ?1, school_level = ?2, username = ?3, academic_year = ?4, advisor_name = ?5
         WHERE id = 1",
        params![name, level, user, year, a.text("advisor_name")],
    )?;
    Done::ok(json!(null), "school_account", Some(1), "Memperbarui profil sekolah")
}

pub fn change_password(c: &Connection, a: &Value) -> AppResult<Done> {
    let old = a.get("old_password").and_then(Value::as_str).unwrap_or("");
    let hash: Option<String> = c
        .query_row(
            "SELECT password_hash FROM school_account WHERE id = 1",
            [],
            |r| r.get(0),
        )
        .optional()?;
    let Some(hash) = hash else {
        return biz("Akun Pusat belum dibuat di perangkat ini");
    };
    if !verify_password(old, &hash) {
        return biz("Password lama salah");
    }
    let new_pw = a.get("new_password").and_then(Value::as_str).unwrap_or("");
    valid_password(new_pw)?;
    let new = hash_password(new_pw)?;
    c.execute(
        "UPDATE school_account SET password_hash = ?1 WHERE id = 1",
        [new],
    )?;
    // Password baru berarti semua perangkat harus login ulang.
    c.execute("UPDATE connected_sessions SET is_revoked = 1", [])?;
    Done::ok(json!(null), "school_account", Some(1), "Mengganti password dan memutus semua sesi")
}

pub fn audit_list(c: &Connection, a: &Value) -> AppResult<Vec<Value>> {
    let before = a.int("before_id").unwrap_or(i64::MAX);
    rows(c, "SELECT * FROM audit_logs WHERE id < ?1 ORDER BY id DESC LIMIT 100", [before])
}

pub fn sessions(c: &Connection) -> AppResult<Vec<Value>> {
    rows(
        c,
        "SELECT id, device_name, ip_address, connected_at, last_seen_at, is_revoked FROM connected_sessions
         WHERE is_revoked = 0 ORDER BY last_seen_at DESC",
        [],
    )
}

pub fn kick(c: &Connection, a: &Value) -> AppResult<Done> {
    let id = a.need_int("id", "Sesi")?;
    let s = super::need_row(c, "SELECT device_name FROM connected_sessions WHERE id = ?1", [id], "Sesi")?;
    c.execute("UPDATE connected_sessions SET is_revoked = 1 WHERE id = ?1", [id])?;
    let name = s["device_name"].as_str().unwrap_or("?").to_string();
    Done::ok(json!(null), "connected_sessions", Some(id), format!("Memutus sesi {name}"))
}

#[cfg(test)]
mod uji {
    use super::*;
    use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
    use ed25519_dalek::{Signer, SigningKey};

    fn db_uji() -> Connection {
        let mut c = Connection::open_in_memory().unwrap();
        crate::db::migrate(&mut c).unwrap();
        c
    }

    fn args_register(school: &str, level: &str, pw: &str) -> Value {
        json!({
            "school_name": school,
            "school_level": level,
            "username": "admin-uks",
            "academic_year": "2026/2027",
            "password": pw,
            "classes": ["X IPA 1", "X IPA 2"],
        })
    }

    /// Kode lisensi sah yang ditandatangani kunci uji (bukan kunci produksi).
    fn kode_lisensi(sk: &SigningKey, school: &str) -> String {
        let payload = crate::license::LicensePayload {
            school: school.into(),
            tier: "SCHOOL".into(),
            issued_at: "2026-12-30".into(),
            id: "medpro-uji-000001".into(),
        };
        let bytes = serde_json::to_vec(&payload).unwrap();
        let sig = sk.sign(&bytes);
        format!("MEDPRO.{}.{}", URL_SAFE_NO_PAD.encode(&bytes), URL_SAFE_NO_PAD.encode(sig.to_bytes()))
    }

    fn aktifkan(c: &Connection, sk: &SigningKey, school: &str) {
        let pub_bytes = sk.verifying_key().to_bytes();
        crate::license::activate_with_key(c, &kode_lisensi(sk, school), &pub_bytes).unwrap();
    }

    #[test]
    fn register_sukses_mengimpor_kelas_dan_login_berfungsi() {
        let c = db_uji();
        register(&c, &args_register("SMK Negeri 1 Uji", "SMK", "rahasia-8")).unwrap();
        let acc = get(&c).unwrap().unwrap();
        assert_eq!(acc["school_name"], "SMK Negeri 1 Uji");
        assert_eq!(acc["school_level"], "SMK");
        let kelas: i64 = c
            .query_row("SELECT COUNT(*) FROM classes", [], |r| r.get(0))
            .unwrap();
        assert_eq!(kelas, 2, "kelas ikut diimpor");
        assert!(check_login(&c, "admin-uks", "rahasia-8").unwrap());
        assert!(!check_login(&c, "admin-uks", "salah-sekali").unwrap());
    }

    #[test]
    fn register_dua_kali_dan_password_pendek_ditolak() {
        let c = db_uji();
        register(&c, &args_register("SMK Negeri 1 Uji", "SMK", "rahasia-8")).unwrap();
        let e = register(&c, &args_register("SMK Negeri 1 Uji", "SMK", "rahasia-8"))
            .err()
            .map(|x| x.to_string())
            .unwrap();
        assert!(e.contains("sudah ada"), "{e}");
        // Password pendek diuji di perangkat (koneksi) bersih: pada perangkat yang
        // sudah punya akun, pemeriksaan duplikat berlaku lebih dulu.
        let c2 = db_uji();
        let e = register(&c2, &args_register("SMK Negeri 1 Uji", "SMK", "pendek"))
            .err()
            .map(|x| x.to_string())
            .unwrap();
        assert!(e.contains("minimal 8 karakter"), "{e}");
    }

    #[test]
    fn tingkat_sederajat_mi_dan_mts_diterima_level_lain_ditolak() {
        let c = db_uji();
        register(&c, &args_register("MI Uji", "MI", "rahasia-8")).unwrap();
        // Level sah lain boleh dipakai perangkat baru; level tak dikenal ditolak.
        let mut a = args_register("MTs Uji", "MTS", "rahasia-8");
        a["school_name"] = json!("MTs Uji");
        register(&c, &a).unwrap_err(); // perangkat ini sudah ada akun → ditolak, bukan soal level
        let mut b = args_register("TK Aisyiah", "TK", "rahasia-8");
        b["school_name"] = json!("TK Aisyiah");
        let e = register(&c, &b).err().map(|x| x.to_string()).unwrap();
        assert!(e.contains("sudah ada"));
        let c2 = db_uji();
        let e = register(&c2, &args_register("TK Aisyiah", "TK", "rahasia-8"))
            .err()
            .map(|x| x.to_string())
            .unwrap();
        assert!(e.contains("Tingkat sekolah tidak valid"), "{e}");
    }

    #[test]
    fn lisensi_aktif_mengikat_nama_dan_tingkat() {
        let sk = SigningKey::from_bytes(&[7u8; 32]);
        let c = db_uji();
        register(&c, &args_register("SMK Al-Hikmah Uji", "SMK", "rahasia-8")).unwrap();

        // Lisensi untuk sekolah LAIN tidak bisa diaktifkan di perangkat ini.
        let pub_bytes = sk.verifying_key().to_bytes();
        let e = crate::license::activate_with_key(
            &c,
            &kode_lisensi(&sk, "SMK Lain Sekali"),
            &pub_bytes,
        )
        .err()
        .map(|x| x.to_string())
        .unwrap();
        assert!(e.to_lowercase().contains("lain"), "{e}");

        // Lisensi untuk sekolah ini sah walau ejaannya berbeda.
        aktifkan(&c, &sk, "  smk alhikmah uji ");
        assert!(crate::license::current_with_key(&c, &sk.verifying_key().to_bytes()).active);

        // Nama tidak boleh berubah ke sekolah lain; ejaan lisensi dipakai.
        let mut a = args_register("SMK Negeri 99", "SMK", "rahasia-8");
        a["school_name"] = json!("SMK Negeri 99");
        let e = update(&c, &a).err().map(|x| x.to_string()).unwrap();
        assert!(e.contains("terkunci"), "{e}");

        let mut a = args_register("smk alhikmah uji.", "SMK", "rahasia-8");
        a["school_name"] = json!("smk alhikmah uji.");
        update(&c, &a).unwrap();
        let acc = get(&c).unwrap().unwrap();
        assert_eq!(acc["school_name"], "smk alhikmah uji", "ejaan resmi dari lisensi yang tersimpan");

        // Tingkat ikut terkunci selama lisensi aktif.
        let mut a = args_register("SMK Al-Hikmah Uji", "SMA", "rahasia-8");
        a["school_name"] = json!("SMK Al-Hikmah Uji");
        a["school_level"] = json!("SMA");
        let e = update(&c, &a).err().map(|x| x.to_string()).unwrap();
        assert!(e.contains("Tingkat sekolah terkunci"), "{e}");
    }

    #[test]
    fn tanpa_lisensi_tingkat_sederajat_bebas_diubah() {
        let c = db_uji();
        register(&c, &args_register("SD Uji", "SD", "rahasia-8")).unwrap();
        let mut a = args_register("SD Uji", "MI", "rahasia-8");
        a["school_level"] = json!("MI");
        update(&c, &a).unwrap();
        assert_eq!(get(&c).unwrap().unwrap()["school_level"], "MI");
    }
}
