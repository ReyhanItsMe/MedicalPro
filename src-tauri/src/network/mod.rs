pub mod client;
pub mod server;

use crate::error::{biz, AppResult};

pub const DEFAULT_PORT: u16 = 4127;

/// Alamat pairing `IP[:PORT]@username`.
pub fn parse_address(s: &str) -> AppResult<(String, u16, String)> {
    let hint = "Tulis alamat Akun Pusat seperti ini: 192.168.43.1@ukssekolahA (boleh ditambah nomor jaringan, contoh 192.168.43.1:4127@ukssekolahA)";
    let Some((host, user)) = s.trim().split_once('@') else {
        return biz(hint);
    };
    let (ip, port) = match host.split_once(':') {
        Some((ip, p)) => match p.parse() {
            Ok(p) => (ip, p),
            Err(_) => return biz(hint),
        },
        None => (host, DEFAULT_PORT),
    };
    if ip.parse::<std::net::Ipv4Addr>().is_err() || user.trim().is_empty() {
        return biz(hint);
    }
    Ok((ip.into(), port, user.trim().into()))
}
