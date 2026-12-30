-- Migrasi v9: hari libur jaga & hari aktif UKS ikut disinkronkan ke Cloud.
--
-- Sebelumnya kedua tabel berkunci `date` tanpa rowid bernama, sehingga mesin
-- sinkron (yang memakai rowid lokal + kolom `cloud_id`) tidak bisa memirror-nya:
-- libur jaga dan penanda hari aktif hanya hidup di satu perangkat, dan hitungan
-- presensi otomatis/sanksi bisa berbeda antar perangkat.
--
-- Kedua tabel dibangun ulang dengan `id` (rowid) + `cloud_id`; isinya disalin
-- utuh sehingga backup lama tetap bisa dipulihkan (migrasi ini dijalankan
-- otomatis saat database lama dibuka). UUID Cloud kedua tabel bersifat
-- DETERMINISTIK (disimpulkan dari school_id + tanggal, lihat
-- `sync::ensure_cloud_id`) agar dua perangkat tidak menabrakkan unik
-- `(school_id, date)` milik Cloud dengan UUID berbeda untuk tanggal yang sama.

CREATE TABLE duty_holidays_baru (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL UNIQUE,
  note TEXT,
  cloud_id TEXT
);
INSERT INTO duty_holidays_baru(date, note) SELECT date, note FROM duty_holidays;
DROP TABLE duty_holidays;
ALTER TABLE duty_holidays_baru RENAME TO duty_holidays;

CREATE TABLE duty_active_days_baru (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL UNIQUE,
  cloud_id TEXT
);
INSERT INTO duty_active_days_baru(date) SELECT date FROM duty_active_days;
DROP TABLE duty_active_days;
ALTER TABLE duty_active_days_baru RENAME TO duty_active_days;

CREATE UNIQUE INDEX uq_duty_holidays_cloud ON duty_holidays(cloud_id) WHERE cloud_id IS NOT NULL;
CREATE UNIQUE INDEX uq_duty_active_days_cloud ON duty_active_days(cloud_id) WHERE cloud_id IS NOT NULL;
