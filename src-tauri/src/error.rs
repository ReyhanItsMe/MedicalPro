use serde::{ser::SerializeStruct, Serialize, Serializer};

#[derive(Debug, thiserror::Error)]
pub enum AppError {
    /// Pelanggaran aturan bisnis/validasi; pesannya aman ditampilkan ke pengguna.
    #[error("{0}")]
    Business(String),
    /// Host tidak terjangkau; mutasi dengan error ini boleh masuk antrean.
    #[error("{0}")]
    Network(String),
    #[error("{0}")]
    Unauthorized(String),
    #[error("Kesalahan internal: {0}")]
    Internal(String),
}

pub type AppResult<T> = Result<T, AppError>;

impl AppError {
    pub fn kind(&self) -> &'static str {
        match self {
            Self::Business(_) => "business",
            Self::Network(_) => "network",
            Self::Unauthorized(_) => "unauthorized",
            Self::Internal(_) => "internal",
        }
    }
}

pub fn biz<T>(msg: impl Into<String>) -> AppResult<T> {
    Err(AppError::Business(msg.into()))
}

impl Serialize for AppError {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        let mut st = s.serialize_struct("AppError", 2)?;
        st.serialize_field("kind", self.kind())?;
        st.serialize_field("message", &self.to_string())?;
        st.end()
    }
}

macro_rules! internal_from {
    ($($t:ty),*) => {$(
        impl From<$t> for AppError {
            fn from(e: $t) -> Self { Self::Internal(e.to_string()) }
        }
    )*};
}
internal_from!(
    rusqlite::Error,
    std::io::Error,
    serde_json::Error,
    zip::result::ZipError,
    image::ImageError,
    tokio::task::JoinError
);
