-- Migrasi v10: tingkat sekolah sederajat + dukungan pilihan baru.
--
-- Pilihan tingkat diperluas agar sekolah Ibtidaiyah/Madrasah tercakup:
-- SD, MI (sederajat), SMP, MTS (sederajat), SMA, SMK, MA (sederajat), KULIAH.
-- CHECK lama hanya mengenal 5 nilai, dan SQLite tidak bisa mengubah CHECK
-- lewat ALTER, jadi tabel dibangun ulang (isi disalin utuh — tabel hanya
-- berisi satu baris akun sekolah).

CREATE TABLE school_account_baru (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  school_name TEXT NOT NULL,
  school_level TEXT NOT NULL CHECK (school_level IN ('SD','MI','SMP','MTS','SMA','SMK','MA','KULIAH')),
  username TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  academic_year TEXT NOT NULL,
  advisor_name TEXT,
  created_at TEXT NOT NULL
);
INSERT INTO school_account_baru
  SELECT id, school_name, school_level, username, password_hash, academic_year, advisor_name, created_at
  FROM school_account;
DROP TABLE school_account;
ALTER TABLE school_account_baru RENAME TO school_account;
