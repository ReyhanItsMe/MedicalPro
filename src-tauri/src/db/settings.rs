use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Map, Value};

use super::rows;
use crate::{
    commands::Done,
    error::{biz, AppResult},
    utils::args::Args,
};

/// (kunci, nilai awal, batas angka). Batas `None` berarti teks.
type Setting = (&'static str, &'static str, Option<(i64, i64)>);

const DEFAULTS: &[Setting] = &[
    ("sanction_light_text", "Teguran lisan dan membersihkan ruang UKS", None),
    ("sanction_medium_text", "Surat peringatan dan tambahan satu jadwal jaga", None),
    ("sanction_heavy_text", "Pemanggilan oleh pembina UKS dan evaluasi keanggotaan", None),
    ("sanction_reset_period", "monthly", None),
    ("expiry_warning_days", "30", Some((1, 365))),
    ("rest_limit_minutes", "120", Some((5, 1440))),
    ("uks_capacity", "8", Some((1, 200))),
    ("late_after_minutes", "20", Some((0, 720))),
    ("absent_after_minutes", "60", Some((1, 1440))),
    ("backup_interval_days", "7", Some((1, 365))),
    ("network_mode", "WIFI", None),
    ("host_port", "4127", Some((1024, 65535))),
    ("last_backup_at", "", None),
    // Musik latar (daftar berkas JSON, on/off, volume %).
    ("bgm_paths", "", None),
    ("bgm_enabled", "0", Some((0, 1))),
    ("bgm_volume", "60", Some((0, 100))),
];

pub fn get(c: &Connection, key: &str) -> AppResult<String> {
    let v: Option<String> =
        c.query_row("SELECT value FROM app_settings WHERE key = ?1", [key], |r| r.get(0)).optional()?;
    Ok(v.unwrap_or_else(|| {
        DEFAULTS.iter().find(|d| d.0 == key).map(|d| d.1.to_string()).unwrap_or_default()
    }))
}

pub fn get_int(c: &Connection, key: &str) -> AppResult<i64> {
    // Nilai tersimpan yang tak valid TIDAK boleh diam-diam menjadi 0 (mis.
    // `host_port` → 0 lalu server gagal tanpa pesan jelas): kembali ke nilai
    // bawaan resmi. 0 hanya dipakai bila kunci memang tidak punya bawaan.
    let raw = get(c, key)?;
    if let Ok(n) = raw.parse::<i64>() {
        return Ok(n);
    }
    Ok(DEFAULTS.iter().find(|d| d.0 == key).and_then(|d| d.1.parse::<i64>().ok()).unwrap_or(0))
}

pub fn put(c: &Connection, key: &str, value: &str) -> AppResult<()> {
    c.execute(
        "INSERT INTO app_settings(key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![key, value],
    )?;
    Ok(())
}

pub fn all(c: &Connection) -> AppResult<Value> {
    let mut m = Map::new();
    for (k, _, bounds) in DEFAULTS {
        let v = get(c, k)?;
        m.insert(
            (*k).into(),
            if bounds.is_some() { json!(v.parse::<i64>().unwrap_or(0)) } else { json!(v) },
        );
    }
    Ok(Value::Object(m))
}

pub fn set(c: &Connection, a: &Value) -> AppResult<Done> {
    let Some(values) = a.get("values").and_then(Value::as_object) else {
        return biz("Pengaturan tidak valid");
    };
    // Fase 1 — validasi SEMUA nilai dulu tanpa menulis apa pun. Sebelumnya nilai
    // ditulis satu per satu di dalam loop dan validasi silang baru dijalankan
    // setelahnya: bila gagal, nilai yang ditulis lebih dulu sudah tertanam
    // (tulis parsial tanpa transaksi).
    let mut siap: Vec<(&str, String)> = Vec::new();
    for (k, v) in values {
        let Some((_, _, bounds)) = DEFAULTS.iter().find(|d| d.0 == k && k != "last_backup_at") else {
            return biz(format!("Pengaturan '{k}' tidak dikenal"));
        };
        let text = match (bounds, v) {
            (Some((lo, hi)), v) => match v.as_i64() {
                Some(n) if (*lo..=*hi).contains(&n) => n.to_string(),
                _ => return biz(format!("Nilai harus antara {lo} dan {hi}")),
            },
            // `bgm_paths` (daftar lagu) boleh kosong: berarti playlist dibersihkan.
            (None, Value::String(s)) if !s.trim().is_empty() || k == "bgm_paths" => s.to_string(),
            _ => return biz("Teks pengaturan tidak boleh kosong"),
        };
        let allowed: &[&str] = match k.as_str() {
            "sanction_reset_period" => &["monthly", "semester", "manual"],
            "network_mode" => &["LAN", "HOTSPOT", "WIFI", "CLOUD"],
            _ => &[],
        };
        if !allowed.is_empty() && !allowed.contains(&text.as_str()) {
            return biz(format!("Pilihan '{text}' tidak valid"));
        }
        siap.push((k.as_str(), text));
    }
    // Validasi silang memakai nilai FINAL: kandidat baru menimpa nilai lama, jadi
    // `{ late: 30, absent: 20 }` ditolak walau di DB lama angkanya sudah benar.
    let nilai_akhir = |key: &str| -> AppResult<i64> {
        if let Some((_, t)) = siap.iter().find(|(k, _)| *k == key) {
            return Ok(t.parse().unwrap_or(0));
        }
        get_int(c, key)
    };
    if nilai_akhir("absent_after_minutes")? <= nilai_akhir("late_after_minutes")? {
        return biz("Batas tidak hadir harus lebih besar dari batas terlambat");
    }
    // Fase 2 — semuanya lolos: barulah tulis.
    for (k, text) in &siap {
        put(c, k, text)?;
    }
    if values.contains_key("sanction_reset_period") {
        super::duty::recompute_all(c)?;
    }
    let keys: Vec<&str> = siap.iter().map(|(k, _)| *k).collect();
    Done::ok(json!(null), "app_settings", None, format!("Mengubah pengaturan: {}", keys.join(", ")))
}

/// Status musik latar untuk engine frontend (`src/lib/bgm.ts`).
pub fn bgm_state(c: &Connection) -> AppResult<Value> {
    let raw = get(c, "bgm_paths").unwrap_or_default();
    let paths: Vec<Value> = serde_json::from_str(&raw).unwrap_or_default();
    Ok(json!({
        "paths": paths,
        "enabled": get_int(c, "bgm_enabled")? == 1,
        "volume": get_int(c, "bgm_volume")?,
    }))
}

pub fn list_classes(c: &Connection) -> AppResult<Vec<Value>> {
    rows(
        c,
        "SELECT c.*, (SELECT COUNT(*) FROM patients p WHERE p.class_id = c.id AND p.is_deleted = 0) AS patient_count
         FROM classes c WHERE c.is_active = 1 ORDER BY c.grade, c.name",
        [],
    )
}

/// Tingkat diambil dari kata pertama nama kelas, mis. "X RPL 1" -> "X".
fn grade_of(name: &str) -> String {
    name.split_whitespace().next().unwrap_or("").to_uppercase()
}

pub fn upsert_class(c: &Connection, name: &str) -> AppResult<i64> {
    let name = name.split_whitespace().collect::<Vec<_>>().join(" ");
    if name.is_empty() {
        return biz("Nama kelas wajib diisi");
    }
    // Kelas yang pernah dinonaktifkan dihidupkan lagi, bukan digandakan.
    c.execute(
        "INSERT INTO classes(name, grade) VALUES (?1, ?2) ON CONFLICT(name) DO UPDATE SET is_active = 1",
        params![name, grade_of(&name)],
    )?;
    super::int(c, "SELECT id FROM classes WHERE name = ?1", [name])
}

pub fn save_class(c: &Connection, a: &Value) -> AppResult<Done> {
    let name = a.need_text("name", "Nama kelas")?;
    let id = match a.int("id") {
        Some(id) => {
            if super::int(c, "SELECT COUNT(*) FROM classes WHERE name = ?1 AND id <> ?2", params![name, id])? > 0 {
                return biz("Nama kelas sudah dipakai");
            }
            c.execute("UPDATE classes SET name = ?1, grade = ?2 WHERE id = ?3", params![name, grade_of(&name), id])?;
            id
        }
        None => upsert_class(c, &name)?,
    };
    Done::ok(json!({ "id": id }), "classes", Some(id), format!("Menyimpan kelas {name}"))
}

pub fn import_classes(c: &Connection, a: &Value) -> AppResult<Done> {
    let mut n = 0;
    for v in a.list("names") {
        if let Some(s) = v.as_str().filter(|s| !s.trim().is_empty()) {
            upsert_class(c, s)?;
            n += 1;
        }
    }
    if n == 0 {
        return biz("Tidak ada nama kelas untuk diimpor");
    }
    Done::ok(json!({ "count": n }), "classes", None, format!("Mengimpor {n} kelas"))
}

pub fn delete_class(c: &Connection, a: &Value) -> AppResult<Done> {
    let id = a.need_int("id", "Kelas")?;
    let used = super::int(c, "SELECT COUNT(*) FROM patients WHERE class_id = ?1 AND is_deleted = 0", [id])?;
    if used > 0 {
        return biz(format!("Kelas masih dipakai {used} pasien. Pindahkan pasien terlebih dahulu."));
    }
    c.execute("UPDATE classes SET is_active = 0 WHERE id = ?1", [id])?;
    Done::ok(json!(null), "classes", Some(id), "Menghapus kelas")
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

    #[test]
    fn nilai_bawaan_terbaca_dengan_tipe_yang_benar() {
        let c = db_uji();
        let m = all(&c).unwrap();
        assert_eq!(m["network_mode"], json!("WIFI"));
        assert_eq!(m["uks_capacity"], json!(8), "berbatas angka dikembalikan sebagai angka");
        assert_eq!(m["bgm_volume"], json!(60));
        assert_eq!(m["bgm_enabled"], json!(0));
        assert_eq!(m["bgm_paths"], json!(""));
        assert_eq!(m["sanction_reset_period"], json!("monthly"), "teks tanpa batas dikembalikan apa adanya");
    }

    #[test]
    fn set_menolak_kunci_tak_kenal_nilai_di_luar_batas_dan_pilihan_lain() {
        let c = db_uji();
        let err = |r: AppResult<Done>| r.err().map(|e| e.to_string());
        assert!(err(set(&c, &json!({"values": {"kunci_misterius": "x"}}))).unwrap().contains("tidak dikenal"));
        assert!(err(set(&c, &json!({"values": {"bgm_volume": 150}}))).unwrap().contains("antara 0 dan 100"));
        assert!(err(set(&c, &json!({"values": {"bgm_enabled": 2}}))).unwrap().contains("antara 0 dan 1"));
        assert!(err(set(&c, &json!({"values": {"host_port": 80}}))).unwrap().contains("antara 1024 dan 65535"));
        assert!(err(set(&c, &json!({"values": {"network_mode": "NGAWUR"}}))).unwrap().contains("tidak valid"));
        // Yang benar lolos semua.
        set(&c, &json!({"values": {"bgm_volume": 85, "bgm_enabled": 1, "network_mode": "HOTSPOT"}})).unwrap();
        let m = all(&c).unwrap();
        assert_eq!(m["bgm_volume"], json!(85));
        assert_eq!(m["network_mode"], json!("HOTSPOT"));
    }

    #[test]
    fn teks_wajib_diisi_kecuali_bgm_paths_yang_boleh_kosong() {
        let c = db_uji();
        assert!(set(&c, &json!({"values": {"sanction_light_text": "   "}})).is_err(), "teks kosong ditolak");
        set(&c, &json!({"values": {"bgm_paths": ""}})).unwrap(); // playlist dibersihkan = boleh kosong
        set(&c, &json!({"values": {"bgm_paths": "[\"a.mp3\"]"}})).unwrap();
    }

    #[test]
    fn validasi_silang_gagal_tidak_menulis_setengah() {
        let c = db_uji();
        set(&c, &json!({"values": {"late_after_minutes": 10, "absent_after_minutes": 30}})).unwrap();
        // Gagalan validasi silang TIDAK boleh menyisakan nilai baru tertulis.
        let e = set(&c, &json!({"values": {"late_after_minutes": 50, "absent_after_minutes": 20}}))
            .err()
            .map(|x| x.to_string())
            .unwrap();
        assert!(e.contains("lebih besar"), "{e}");
        assert_eq!(get_int(&c, "late_after_minutes").unwrap(), 10, "nilai lama tetap");
        assert_eq!(get_int(&c, "absent_after_minutes").unwrap(), 30, "nilai lama tetap");
    }

    #[test]
    fn bgm_state_bentuk_json_sesuai_engine_frontend() {
        let c = db_uji();
        set(&c, &json!({"values": {"bgm_paths": "[\"a.mp3\",\"b.ogg\"]", "bgm_enabled": 1, "bgm_volume": 80}})).unwrap();
        let s = bgm_state(&c).unwrap();
        assert_eq!(s["paths"], json!(["a.mp3", "b.ogg"]));
        assert_eq!(s["enabled"], json!(true));
        assert_eq!(s["volume"], json!(80));
    }

    #[test]
    fn migrasi_v11_menaikkan_toleransi_15_ke_20() {
        // Instalasi baru: bawaan langsung 20.
        let mut baru = Connection::open_in_memory().unwrap();
        crate::db::migrate(&mut baru).unwrap();
        assert_eq!(get_int(&baru, "late_after_minutes").unwrap(), 20);

        // Perangkat lama (versi 10, nilai masih bawaan 15) → naik ke 20 sekali.
        let mut lama = Connection::open_in_memory().unwrap();
        crate::db::migrate(&mut lama).unwrap();
        put(&lama, "late_after_minutes", "15").unwrap();
        lama.pragma_update(None, "user_version", 10i64).unwrap();
        crate::db::migrate(&mut lama).unwrap();
        assert_eq!(get_int(&lama, "late_after_minutes").unwrap(), 20, "bawaan lama dinaikkan");

        // Kustomisasi pengguna tidak disentuh, dan migrasi tidak berulang.
        put(&lama, "late_after_minutes", "15").unwrap();
        crate::db::migrate(&mut lama).unwrap();
        assert_eq!(get_int(&lama, "late_after_minutes").unwrap(), 15, "kustomisasi aman");
    }

    #[test]
    fn put_get_roundtrip_dan_bawaan_untuk_kunci_baru() {
        let c = db_uji();
        put(&c, "cloud_synced_at", "2026-12-30 10:00:00").unwrap();
        assert_eq!(get(&c, "cloud_synced_at").unwrap(), "2026-12-30 10:00:00");
        // Kunci yang belum pernah ditulis: bawaan bila terdaftar, kosong bila tidak.
        assert_eq!(get(&c, "network_mode").unwrap(), "WIFI");
        assert_eq!(get(&c, "kunci_tidak_ada").unwrap(), "");
    }
}
