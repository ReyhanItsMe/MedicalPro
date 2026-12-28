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
}
