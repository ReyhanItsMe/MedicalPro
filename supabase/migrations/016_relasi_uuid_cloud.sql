-- Migrasi 016: relasi cermin Cloud memakai UUID (identitas Jalur 1).
--
-- Sejak aplikasi 1.16.0 identitas baris di Cloud adalah kolom `id` (UUID) yang
-- dibuat di perangkat, dan kolom relasi (`patients.class_id`, `treatments.patient_id`,
-- dst.) berisi UUID induk. `local_id` / `*_local_id` tidak lagi dipakai sebagai
-- kunci, sehingga beberapa perangkat (Akun Pusat + HP relawan) boleh menulis
-- bersamaan tanpa saling menimpa.
--
-- Data lama hanya punya `*_local_id`, jadi migrasi ini mengisi kolom UUID-nya
-- dengan cara mencocokkan `(school_id, local_id)` ke tabel induk. Aman dijalankan
-- berulang: hanya baris yang kolom UUID-nya masih kosong yang disentuh.

do $$
declare
  pasangan text[][] := array[
    ['patients',           'class_id',      'classes',          'class_local_id'],
    ['volunteers',         'patient_id',    'patients',         'patient_local_id'],
    ['patient_flags',      'patient_id',    'patients',         'patient_local_id'],
    ['inventory_batches',  'item_id',       'inventory_items',  'item_local_id'],
    ['stock_mutations',    'item_id',       'inventory_items',  'item_local_id'],
    ['stock_mutations',    'batch_id',      'inventory_batches','batch_local_id'],
    ['treatments',         'patient_id',    'patients',         'patient_local_id'],
    ['treatment_items',    'treatment_id',  'treatments',       'treatment_local_id'],
    ['treatment_items',    'item_id',       'inventory_items',  'item_local_id'],
    ['duty_schedules',     'volunteer_id',  'volunteers',       'volunteer_local_id'],
    ['duty_attendances',   'volunteer_id',  'volunteers',       'volunteer_local_id'],
    ['duty_attendances',   'swap_with_id',  'duty_attendances', 'swap_with_local_id'],
    ['sanction_logs',      'volunteer_id',  'volunteers',       'volunteer_local_id'],
    ['cash_transactions',  'ref_rab_id',    'rab_plans',        'ref_rab_local_id'],
    ['rab_items',          'rab_id',        'rab_plans',        'rab_local_id'],
    ['rab_items',          'item_id',       'inventory_items',  'item_local_id']
  ];
  p text[];
  n bigint;
begin
  foreach p slice 1 in array pasangan loop
    -- Kolom `*_local_id` yang tidak dipakai aplikasi baru bisa saja belum ada.
    if not exists (
      select 1 from information_schema.columns
       where table_schema = 'public' and table_name = p[1] and column_name = p[4]
    ) then
      continue;
    end if;
    execute format(
      'update public.%I t set %I = i.id
         from public.%I i
        where t.school_id = i.school_id
          and t.%I = i.local_id
          and t.%I is null',
      p[1], p[2], p[3], p[4], p[2]
    );
    get diagnostics n = row_count;
    if n > 0 then
      raise notice 'relasi % . % diisi untuk % baris', p[1], p[2], n;
    end if;
  end loop;
end $$;

-- Kunci unik lama tidak dipakai lagi sebagai kunci upsert (`on_conflict=id`).
-- Dibiarkan ada hanya sebagai pengaman agar tidak ada baris kembar dari versi lama.
comment on column public.patients.local_id is
  'Warisan: nomor baris SQLite perangkat asal. Sejak 1.16.0 identitas baris memakai id (UUID).';
