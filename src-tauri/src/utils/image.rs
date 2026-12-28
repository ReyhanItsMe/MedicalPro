use std::path::Path;

use base64::{engine::general_purpose::STANDARD as B64, Engine};
use image::{codecs::jpeg::JpegEncoder, imageops::FilterType, GenericImageView};

use crate::error::{biz, AppError, AppResult};

pub const MAX_WIDTH: u32 = 1024;

/// Menyimpan foto (data URL/base64) sebagai JPEG maksimal 1024px. Mengembalikan nama file.
pub fn save_photo(dir: &Path, data: &str) -> AppResult<String> {
    let raw = data.rsplit("base64,").next().unwrap_or(data);
    let bytes = B64.decode(raw).map_err(|_| AppError::Business("Data foto rusak".into()))?;
    if bytes.len() > 15_000_000 {
        return biz("Ukuran foto terlalu besar");
    }
    let mut img = image::load_from_memory(&bytes)
        .map_err(|_| AppError::Business("Format foto tidak didukung (gunakan JPG, PNG, atau WebP)".into()))?;
    let (w, h) = img.dimensions();
    if w > MAX_WIDTH {
        let nh = (u64::from(h) * u64::from(MAX_WIDTH) / u64::from(w)).max(1) as u32;
        img = img.resize_exact(MAX_WIDTH, nh, FilterType::Triangle);
    }
    let mut out = Vec::new();
    JpegEncoder::new_with_quality(&mut out, 80).encode_image(&img.to_rgb8())?;
    std::fs::create_dir_all(dir)?;
    let name = format!("{}.jpg", &super::random_token()[..24]);
    std::fs::write(dir.join(&name), out)?;
    Ok(name)
}

/// Nama foto selalu buatan kita sendiri; tolak apa pun yang menyerupai path.
pub fn is_safe_name(name: &str) -> bool {
    !name.is_empty()
        && !name.starts_with('.')
        && name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
}

pub fn read_photo(dir: &Path, name: &str) -> AppResult<String> {
    if !is_safe_name(name) {
        return biz("Nama foto tidak valid");
    }
    let bytes = std::fs::read(dir.join(name)).map_err(|_| AppError::Business("Foto tidak ditemukan".into()))?;
    Ok(format!("data:image/jpeg;base64,{}", B64.encode(bytes)))
}
