use std::{
    env, fs,
    path::{Path, PathBuf},
    process,
};

use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use chrono::Local;
use ed25519_dalek::{Signer, SigningKey};
use rand::RngCore;
use serde::Serialize;

#[derive(Serialize)]
struct LicensePayload {
    school: String,
    tier: String,
    issued_at: String,
    id: String,
}

fn usage() -> ! {
    eprintln!(
        "MedicalPro Offline License Keygen (Ed25519)\n\n\
         Penggunaan:\n\
         \tkeygen init [--dir <folder>] [--force]\n\
         \tkeygen sign --school \"<nama>\" --tier <SCHOOL|PMR> --id \"<id>\" [--issued-at YYYY-MM-DD] [--key <private.key>]\n"
    );
    process::exit(1);
}

fn ensure_gitignore(dir: &Path) -> Result<(), String> {
    let path = dir.join(".gitignore");
    let existing = fs::read_to_string(&path).unwrap_or_default();
    if !existing.lines().any(|l| l.trim() == "*.key") {
        let mut next = existing;
        if !next.is_empty() && !next.ends_with('\n') {
            next.push('\n');
        }
        next.push_str("*.key\n");
        fs::write(&path, next).map_err(|e| format!("Gagal menulis .gitignore: {e}"))?;
    }
    Ok(())
}

fn cmd_init(args: &[String]) -> Result<(), String> {
    let mut dir = PathBuf::from(".");
    let mut force = false;
    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "--dir" => {
                i += 1;
                dir = PathBuf::from(args.get(i).ok_or("Argumen --dir butuh path")?);
            }
            "--force" => force = true,
            other => return Err(format!("Opsi tidak dikenal: {other}")),
        }
        i += 1;
    }

    fs::create_dir_all(&dir).map_err(|e| format!("Gagal membuat folder: {e}"))?;
    let priv_path = dir.join("private.key");
    let pub_path = dir.join("public.key");

    if priv_path.exists() && !force {
        return Err(format!(
            "{} sudah ada. Gunakan --force jika benar-benar ingin membuat ulang (lisensi lama akan tidak valid!).",
            priv_path.display()
        ));
    }

    let mut secret = [0u8; 32];
    rand::thread_rng().fill_bytes(&mut secret);
    let signing = SigningKey::from_bytes(&secret);
    let verifying = signing.verifying_key();
    let pub_bytes = verifying.to_bytes();

    fs::write(&priv_path, URL_SAFE_NO_PAD.encode(secret))
        .map_err(|e| format!("Gagal menyimpan private.key: {e}"))?;
    fs::write(&pub_path, URL_SAFE_NO_PAD.encode(pub_bytes))
        .map_err(|e| format!("Gagal menyimpan public.key: {e}"))?;
    ensure_gitignore(&dir)?;

    println!("Keypair Ed25519 berhasil dibuat:");
    println!("  Private key : {} (JANGAN PERNAH COMMIT/BAGIKAN!)", priv_path.display());
    println!("  Public key  : {}", pub_path.display());
    println!("\nSalin array berikut ke EMBEDDED_PUBLIC_KEY di src-tauri/src/license.rs:");
    print!("pub const EMBEDDED_PUBLIC_KEY: [u8; 32] = [");
    for (idx, b) in pub_bytes.iter().enumerate() {
        if idx % 8 == 0 {
            print!("\n    ");
        }
        print!("0x{b:02x}, ");
    }
    println!("\n];");
    Ok(())
}

fn cmd_sign(args: &[String]) -> Result<(), String> {
    let mut school: Option<String> = None;
    let mut tier: Option<String> = None;
    let mut id: Option<String> = None;
    let mut issued_at: Option<String> = None;
    let mut key_path = PathBuf::from("private.key");

    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "--school" => {
                i += 1;
                school = Some(args.get(i).ok_or("--school butuh nilai")?.trim().to_string());
            }
            "--tier" => {
                i += 1;
                tier = Some(args.get(i).ok_or("--tier butuh nilai")?.trim().to_uppercase());
            }
            "--id" => {
                i += 1;
                id = Some(args.get(i).ok_or("--id butuh nilai")?.trim().to_string());
            }
            "--issued-at" => {
                i += 1;
                issued_at = Some(args.get(i).ok_or("--issued-at butuh YYYY-MM-DD")?.trim().to_string());
            }
            "--key" => {
                i += 1;
                key_path = PathBuf::from(args.get(i).ok_or("--key butuh path")?);
            }
            other => return Err(format!("Opsi tidak dikenal: {other}")),
        }
        i += 1;
    }

    let school = school.filter(|s| !s.is_empty()).ok_or("Wajib isi --school \"<nama sekolah>\"")?;
    let tier = tier.ok_or("Wajib isi --tier <SCHOOL|PMR>")?;
    if tier != "SCHOOL" && tier != "PMR" {
        return Err("Nilai --tier hanya boleh SCHOOL atau PMR".into());
    }
    let id = id.filter(|s| !s.is_empty()).ok_or("Wajib isi --id \"<id>\"")?;
    let issued_at = issued_at.unwrap_or_else(|| Local::now().format("%Y-%m-%d").to_string());

    let raw_key = fs::read_to_string(&key_path)
        .map_err(|e| format!("Gagal membaca {}: {e}", key_path.display()))?;
    let key_bytes = URL_SAFE_NO_PAD
        .decode(raw_key.trim())
        .map_err(|e| format!("Format private.key tidak valid: {e}"))?;
    let secret: [u8; 32] = key_bytes
        .try_into()
        .map_err(|_| "Panjang private.key harus tepat 32 byte".to_string())?;

    let signing = SigningKey::from_bytes(&secret);
    let payload = LicensePayload { school, tier, issued_at, id };
    let payload_json = serde_json::to_vec(&payload).map_err(|e| format!("Gagal serialisasi JSON: {e}"))?;
    let sig = signing.sign(&payload_json);

    let token = format!(
        "MEDPRO.{}.{}",
        URL_SAFE_NO_PAD.encode(&payload_json),
        URL_SAFE_NO_PAD.encode(sig.to_bytes())
    );
    println!("{token}");
    Ok(())
}

fn main() {
    let args: Vec<String> = env::args().skip(1).collect();
    let Some(sub) = args.first().map(String::as_str) else {
        usage();
    };
    let res = match sub {
        "init" => cmd_init(&args[1..]),
        "sign" => cmd_sign(&args[1..]),
        _ => usage(),
    };
    if let Err(e) = res {
        eprintln!("Error: {e}");
        process::exit(1);
    }
}
