-- Migrasi v2: detail medis tambahan pada profil siswa.
-- ALTER TABLE dipakai agar database lama (dan file backup .medpro-backup versi 1)
-- tetap bisa dipulihkan lalu dinaikkan ke versi ini tanpa kehilangan data.
ALTER TABLE patients ADD COLUMN blood_type TEXT;
ALTER TABLE patients ADD COLUMN medical_notes TEXT;
