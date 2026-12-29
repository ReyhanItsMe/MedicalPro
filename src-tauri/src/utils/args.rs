//! Pembacaan & validasi argumen JSON dari IPC/HTTP.
use serde_json::Value;

use crate::error::{biz, AppResult};

pub trait Args {
    fn text(&self, k: &str) -> Option<String>;
    fn int(&self, k: &str) -> Option<i64>;
    fn flag(&self, k: &str) -> bool;
    fn list(&self, k: &str) -> Vec<Value>;
    fn need_text(&self, k: &str, label: &str) -> AppResult<String>;
    fn need_int(&self, k: &str, label: &str) -> AppResult<i64>;
    fn min_int(&self, k: &str, label: &str, min: i64) -> AppResult<i64>;
    /// Angka desimal (mis. 2,5 botol). Menerima JSON number maupun teks "2,5".
    fn num(&self, k: &str) -> Option<f64>;
    fn min_num(&self, k: &str, label: &str, min: f64) -> AppResult<f64>;
}

/// Angka berhingga dengan paling banyak 3 desimal (dibulatkan), supaya jumlah stok
/// tidak menyimpan artefak floating-point seperti 2.4999999999.
pub fn tidy(n: f64) -> f64 {
    (n * 1000.0).round() / 1000.0
}

impl Args for Value {
    /// Teks yang sudah di-trim; string kosong dianggap tidak ada.
    fn text(&self, k: &str) -> Option<String> {
        self.get(k)?.as_str().map(str::trim).filter(|s| !s.is_empty()).map(String::from)
    }
    fn int(&self, k: &str) -> Option<i64> {
        self.get(k)?.as_i64()
    }
    fn flag(&self, k: &str) -> bool {
        self.get(k).and_then(Value::as_bool).unwrap_or(false)
    }
    fn list(&self, k: &str) -> Vec<Value> {
        self.get(k).and_then(Value::as_array).cloned().unwrap_or_default()
    }
    fn need_text(&self, k: &str, label: &str) -> AppResult<String> {
        self.text(k).map_or_else(|| biz(format!("{label} wajib diisi")), Ok)
    }
    fn need_int(&self, k: &str, label: &str) -> AppResult<i64> {
        self.int(k).map_or_else(|| biz(format!("{label} wajib diisi")), Ok)
    }
    fn min_int(&self, k: &str, label: &str, min: i64) -> AppResult<i64> {
        let v = self.need_int(k, label)?;
        // Batas atas mencegah overflow saat qty * harga dijumlahkan.
        if !(min..=1_000_000_000_000).contains(&v) {
            return biz(format!("{label} minimal {min}"));
        }
        Ok(v)
    }
    fn num(&self, k: &str) -> Option<f64> {
        let v = self.get(k)?;
        let n = match v {
            Value::Number(n) => n.as_f64(),
            // Koma desimal diterima: pengguna Indonesia menulis "2,5".
            Value::String(t) => t.trim().replace(',', ".").parse::<f64>().ok(),
            _ => None,
        }?;
        n.is_finite().then_some(tidy(n))
    }
    fn min_num(&self, k: &str, label: &str, min: f64) -> AppResult<f64> {
        let v = self
            .num(k)
            .map_or_else(|| biz(format!("{label} wajib diisi dengan angka")), Ok)?;
        if v < min || v > 1_000_000_000_000.0 {
            return biz(format!("{label} minimal {}", tidy(min)));
        }
        Ok(v)
    }
}
