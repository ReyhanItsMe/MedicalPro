-- Migrasi v7: identitas baris Cloud (UUID) pada setiap tabel cermin.
--
-- Sebelumnya identitas baris di Cloud memakai `(school_id, local_id)`, dengan
-- `local_id` = rowid SQLite perangkat. Begitu lebih dari satu perangkat menulis
-- (Akun Pusat + HP relawan), dua perangkat bisa menghasilkan angka yang sama dan
-- upsert `merge-duplicates` akan saling menimpa data.
--
-- Kolom `cloud_id` menyimpan UUID baris di Supabase. Sejak migrasi ini:
--   * push  : `id` = `cloud_id` (dibuat lokal bila belum ada), konflik di `id`;
--   * pull  : baris dicocokkan lewat `cloud_id`, bukan angka rowid;
--   * relasi: memakai kolom `*_id` berisi UUID induk, bukan `*_local_id`.
--
-- `local_id` di Cloud tidak lagi dipakai sebagai kunci, sehingga penomoran tiap
-- perangkat bebas tanpa pernah bertabrakan.

ALTER TABLE classes ADD COLUMN cloud_id TEXT;
ALTER TABLE patients ADD COLUMN cloud_id TEXT;
ALTER TABLE volunteers ADD COLUMN cloud_id TEXT;
ALTER TABLE patient_flags ADD COLUMN cloud_id TEXT;
ALTER TABLE emergency_contacts ADD COLUMN cloud_id TEXT;
ALTER TABLE inventory_items ADD COLUMN cloud_id TEXT;
ALTER TABLE inventory_batches ADD COLUMN cloud_id TEXT;
ALTER TABLE stock_mutations ADD COLUMN cloud_id TEXT;
ALTER TABLE treatments ADD COLUMN cloud_id TEXT;
ALTER TABLE treatment_items ADD COLUMN cloud_id TEXT;
ALTER TABLE duty_schedules ADD COLUMN cloud_id TEXT;
ALTER TABLE duty_attendances ADD COLUMN cloud_id TEXT;
ALTER TABLE sanction_logs ADD COLUMN cloud_id TEXT;
ALTER TABLE cash_transactions ADD COLUMN cloud_id TEXT;
ALTER TABLE rab_plans ADD COLUMN cloud_id TEXT;
ALTER TABLE rab_items ADD COLUMN cloud_id TEXT;
ALTER TABLE medical_assets ADD COLUMN cloud_id TEXT;
ALTER TABLE calendar_events ADD COLUMN cloud_id TEXT;
ALTER TABLE notifications ADD COLUMN cloud_id TEXT;
ALTER TABLE audit_logs ADD COLUMN cloud_id TEXT;

-- Satu UUID Cloud hanya boleh menunjuk satu baris lokal.
CREATE UNIQUE INDEX IF NOT EXISTS uq_classes_cloud ON classes(cloud_id) WHERE cloud_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_patients_cloud ON patients(cloud_id) WHERE cloud_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_volunteers_cloud ON volunteers(cloud_id) WHERE cloud_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_patient_flags_cloud ON patient_flags(cloud_id) WHERE cloud_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_emergency_contacts_cloud ON emergency_contacts(cloud_id) WHERE cloud_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_inventory_items_cloud ON inventory_items(cloud_id) WHERE cloud_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_inventory_batches_cloud ON inventory_batches(cloud_id) WHERE cloud_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_stock_mutations_cloud ON stock_mutations(cloud_id) WHERE cloud_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_treatments_cloud ON treatments(cloud_id) WHERE cloud_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_treatment_items_cloud ON treatment_items(cloud_id) WHERE cloud_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_duty_schedules_cloud ON duty_schedules(cloud_id) WHERE cloud_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_duty_attendances_cloud ON duty_attendances(cloud_id) WHERE cloud_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_sanction_logs_cloud ON sanction_logs(cloud_id) WHERE cloud_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_cash_transactions_cloud ON cash_transactions(cloud_id) WHERE cloud_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_rab_plans_cloud ON rab_plans(cloud_id) WHERE cloud_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_rab_items_cloud ON rab_items(cloud_id) WHERE cloud_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_medical_assets_cloud ON medical_assets(cloud_id) WHERE cloud_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_calendar_events_cloud ON calendar_events(cloud_id) WHERE cloud_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_notifications_cloud ON notifications(cloud_id) WHERE cloud_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_audit_logs_cloud ON audit_logs(cloud_id) WHERE cloud_id IS NOT NULL;
