# Kamus Data MedicalPro Cloud

Basis data PostgreSQL 17 di Supabase, project `MedicalPro` (`wzvdlkjeimocececclsy`, ap-southeast-1).
Total **31 tabel** di skema `public`, semuanya memakai Row Level Security.

## Inti & lisensi

### `schools`
_didefinisikan di `migrations/001_inti_sekolah.sql`_

| Kolom | Tipe |
| --- | --- |
| `id` | uuid primary key default gen_random_uuid() |
| `name` | text not null |
| `level` | text not null check (level in ('SD','SMP','SMA','SMK','KULIAH')) |
| `academic_year` | text |
| `advisor_name` | text |
| `city` | text |
| `address` | text |
| `logo_path` | text |
| `license_code` | text |
| `license_tier` | text check (license_tier in ('SCHOOL','PMR')) |
| `cloud_plan` | text not null default 'OFFLINE' check (cloud_plan in ('OFFLINE','CLOUD')) |
| `cloud_active_until` | timestamptz |
| `is_active` | boolean not null default true |
| `created_at` | timestamptz not null default now() |
| `updated_at` | timestamptz not null default now() |
| `deleted_at` | timestamptz |

### `school_members`
_didefinisikan di `migrations/001_inti_sekolah.sql`_

| Kolom | Tipe |
| --- | --- |
| `id` | uuid primary key default gen_random_uuid() |
| `school_id` | uuid not null references public.schools(id) on delete cascade |
| `user_id` | uuid not null references auth.users(id) on delete cascade |
| `role` | text not null default 'VOLUNTEER' check (role in ('OWNER','ADVISOR','VOLUNTEER')) |
| `display_name` | text |
| `is_active` | boolean not null default true |
| `created_at` | timestamptz not null default now() |
| `updated_at` | timestamptz not null default now() |

### `licenses`
_didefinisikan di `migrations/001_inti_sekolah.sql`_

| Kolom | Tipe |
| --- | --- |
| `id` | uuid primary key default gen_random_uuid() |
| `school_id` | uuid not null references public.schools(id) on delete cascade |
| `code` | text not null |
| `license_id` | text |
| `tier` | text not null check (tier in ('SCHOOL','PMR')) |
| `issued_at` | date |
| `activated_at` | timestamptz not null default now() |
| `activated_by` | uuid references auth.users(id) on delete set null |
| `is_active` | boolean not null default true |
| `created_at` | timestamptz not null default now() |
| `updated_at` | timestamptz not null default now() |

### `school_settings`
_didefinisikan di `migrations/001_inti_sekolah.sql`_

| Kolom | Tipe |
| --- | --- |
| `id` | uuid primary key default gen_random_uuid() |
| `school_id` | uuid not null references public.schools(id) on delete cascade |
| `key` | text not null |
| `value` | text |
| `updated_at` | timestamptz not null default now() |

### `devices`
_didefinisikan di `migrations/001_inti_sekolah.sql`_

| Kolom | Tipe |
| --- | --- |
| `id` | uuid primary key default gen_random_uuid() |
| `school_id` | uuid not null references public.schools(id) on delete cascade |
| `device_name` | text not null |
| `platform` | text check (platform in ('ANDROID','WINDOWS','LINUX','MACOS','WEB')) |
| `device_role` | text not null default 'CLIENT' check (device_role in ('HOST','CLIENT')) |
| `app_version` | text |
| `user_id` | uuid references auth.users(id) on delete set null |
| `last_seen_at` | timestamptz not null default now() |
| `is_revoked` | boolean not null default false |
| `created_at` | timestamptz not null default now() |
| `updated_at` | timestamptz not null default now() |
| `deleted_at` | timestamptz |

### `sync_state`
_didefinisikan di `migrations/001_inti_sekolah.sql`_

| Kolom | Tipe |
| --- | --- |
| `id` | uuid primary key default gen_random_uuid() |
| `school_id` | uuid not null references public.schools(id) on delete cascade |
| `device_id` | uuid references public.devices(id) on delete cascade |
| `table_name` | text not null |
| `last_local_id` | bigint |
| `last_synced_at` | timestamptz not null default now() |

## Kelas, pasien, kunjungan

### `classes`
_didefinisikan di `migrations/002_medis_inventaris.sql`_

| Kolom | Tipe |
| --- | --- |
| `id` | uuid primary key default gen_random_uuid() |
| `school_id` | uuid not null references public.schools(id) on delete cascade |
| `local_id` | bigint |
| `name` | text not null |
| `grade` | text |
| `is_active` | boolean not null default true |
| `created_at` | timestamptz not null default now() |
| `updated_at` | timestamptz not null default now() |
| `deleted_at` | timestamptz |

### `patients`
_didefinisikan di `migrations/002_medis_inventaris.sql`_

| Kolom | Tipe |
| --- | --- |
| `id` | uuid primary key default gen_random_uuid() |
| `school_id` | uuid not null references public.schools(id) on delete cascade |
| `local_id` | bigint |
| `class_id` | uuid references public.classes(id) on delete set null |
| `class_local_id` | bigint |
| `qr_code` | text |
| `full_name` | text not null |
| `allergies` | text |
| `emergency_contact` | text |
| `blood_type` | text |
| `medical_notes` | text |
| `created_at` | timestamptz not null default now() |
| `updated_at` | timestamptz not null default now() |
| `deleted_at` | timestamptz |

### `patient_flags`
_didefinisikan di `migrations/002_medis_inventaris.sql`_

| Kolom | Tipe |
| --- | --- |
| `id` | uuid primary key default gen_random_uuid() |
| `school_id` | uuid not null references public.schools(id) on delete cascade |
| `local_id` | bigint |
| `patient_id` | uuid references public.patients(id) on delete cascade |
| `patient_local_id` | bigint |
| `kind` | text not null check (kind in ('DOCTOR','OBSERVE','ALLERGY','OTHER')) |
| `note` | text |
| `created_at` | timestamptz not null default now() |
| `cleared_at` | timestamptz |
| `cleared_by` | text |
| `updated_at` | timestamptz not null default now() |
| `deleted_at` | timestamptz |

### `treatments`
_didefinisikan di `migrations/002_medis_inventaris.sql`_

| Kolom | Tipe |
| --- | --- |
| `id` | uuid primary key default gen_random_uuid() |
| `school_id` | uuid not null references public.schools(id) on delete cascade |
| `local_id` | bigint |
| `patient_id` | uuid references public.patients(id) on delete cascade |
| `patient_local_id` | bigint |
| `complaint` | text not null |
| `action_note` | text |
| `check_in_at` | timestamptz not null |
| `check_out_at` | timestamptz |
| `duration_minutes` | integer |
| `status` | text not null default 'RESTING' check (status in ('RESTING','DONE')) |
| `created_by_device` | text |
| `spo2` | integer |
| `systolic` | integer |
| `diastolic` | integer |
| `pulse` | integer |
| `temperature` | numeric(4,1) |
| `respiration` | integer |
| `triage` | text check (triage in ('RINGAN','SEDANG','BERAT','RUJUK')) |
| `referral` | text |
| `vitals_note` | text |
| `created_at` | timestamptz not null default now() |
| `updated_at` | timestamptz not null default now() |
| `deleted_at` | timestamptz |

### `treatment_items`
_didefinisikan di `migrations/002_medis_inventaris.sql`_

| Kolom | Tipe |
| --- | --- |
| `id` | uuid primary key default gen_random_uuid() |
| `school_id` | uuid not null references public.schools(id) on delete cascade |
| `local_id` | bigint |
| `treatment_id` | uuid references public.treatments(id) on delete cascade |
| `treatment_local_id` | bigint |
| `item_id` | uuid |
| `item_local_id` | bigint |
| `qty_used` | numeric(14,3) not null check (qty_used > 0) |
| `unit` | text |
| `updated_at` | timestamptz not null default now() |
| `deleted_at` | timestamptz |

### `treatment_handlers`
_didefinisikan di `migrations/002_medis_inventaris.sql`_

| Kolom | Tipe |
| --- | --- |
| `id` | uuid primary key default gen_random_uuid() |
| `school_id` | uuid not null references public.schools(id) on delete cascade |
| `treatment_id` | uuid references public.treatments(id) on delete cascade |
| `treatment_local_id` | bigint |
| `volunteer_id` | uuid references public.volunteers(id) on delete cascade |
| `volunteer_local_id` | bigint |
| `updated_at` | timestamptz not null default now() |

## Relawan, piket & sanksi

### `volunteers`
_didefinisikan di `migrations/002_medis_inventaris.sql`_

| Kolom | Tipe |
| --- | --- |
| `id` | uuid primary key default gen_random_uuid() |
| `school_id` | uuid not null references public.schools(id) on delete cascade |
| `local_id` | bigint |
| `patient_id` | uuid references public.patients(id) on delete set null |
| `patient_local_id` | bigint |
| `qr_code` | text |
| `full_name` | text not null |
| `whatsapp` | text |
| `photo_path` | text |
| `role_title` | text |
| `grade_level` | text |
| `is_advisor` | boolean not null default false |
| `advisor_note` | text |
| `joined_at` | date |
| `notes` | text |
| `is_active` | boolean not null default true |
| `created_at` | timestamptz not null default now() |
| `updated_at` | timestamptz not null default now() |
| `deleted_at` | timestamptz |

### `duty_schedules`
_didefinisikan di `migrations/002_medis_inventaris.sql`_

| Kolom | Tipe |
| --- | --- |
| `id` | uuid primary key default gen_random_uuid() |
| `school_id` | uuid not null references public.schools(id) on delete cascade |
| `local_id` | bigint |
| `volunteer_id` | uuid references public.volunteers(id) on delete cascade |
| `volunteer_local_id` | bigint |
| `day_of_week` | integer not null check (day_of_week between 1 and 7) |
| `start_time` | text not null |
| `end_time` | text not null |
| `created_at` | timestamptz not null default now() |
| `updated_at` | timestamptz not null default now() |
| `deleted_at` | timestamptz |

### `duty_attendances`
_didefinisikan di `migrations/002_medis_inventaris.sql`_

| Kolom | Tipe |
| --- | --- |
| `id` | uuid primary key default gen_random_uuid() |
| `school_id` | uuid not null references public.schools(id) on delete cascade |
| `local_id` | bigint |
| `volunteer_id` | uuid references public.volunteers(id) on delete cascade |
| `volunteer_local_id` | bigint |
| `date` | date not null |
| `status` | text not null check (status in ('PRESENT','LATE','EXCUSED','SWAPPED','ABSENT')) |
| `scanned_at` | timestamptz |
| `note` | text |
| `swap_with_id` | uuid references public.volunteers(id) on delete set null |
| `is_auto` | boolean not null default false |
| `cleared` | boolean not null default false |
| `updated_at` | timestamptz not null default now() |
| `deleted_at` | timestamptz |

### `duty_active_days`
_didefinisikan di `migrations/002_medis_inventaris.sql`_

| Kolom | Tipe |
| --- | --- |
| `id` | uuid primary key default gen_random_uuid() |
| `school_id` | uuid not null references public.schools(id) on delete cascade |
| `date` | date not null |
| `updated_at` | timestamptz not null default now() |

### `duty_holidays`
_didefinisikan di `migrations/002_medis_inventaris.sql`_

| Kolom | Tipe |
| --- | --- |
| `id` | uuid primary key default gen_random_uuid() |
| `school_id` | uuid not null references public.schools(id) on delete cascade |
| `date` | date not null |
| `note` | text |
| `updated_at` | timestamptz not null default now() |

### `sanction_logs`
_didefinisikan di `migrations/002_medis_inventaris.sql`_

| Kolom | Tipe |
| --- | --- |
| `id` | uuid primary key default gen_random_uuid() |
| `school_id` | uuid not null references public.schools(id) on delete cascade |
| `local_id` | bigint |
| `volunteer_id` | uuid references public.volunteers(id) on delete cascade |
| `volunteer_local_id` | bigint |
| `period_key` | text not null |
| `absence_count` | integer not null |
| `level` | text not null check (level in ('LIGHT','MEDIUM','HEAVY')) |
| `sanction_text` | text not null |
| `resolved` | boolean not null default false |
| `archived` | boolean not null default false |
| `created_at` | timestamptz not null default now() |
| `updated_at` | timestamptz not null default now() |
| `deleted_at` | timestamptz |

## Inventaris & alat medis

### `inventory_items`
_didefinisikan di `migrations/002_medis_inventaris.sql`_

| Kolom | Tipe |
| --- | --- |
| `id` | uuid primary key default gen_random_uuid() |
| `school_id` | uuid not null references public.schools(id) on delete cascade |
| `local_id` | bigint |
| `name` | text not null |
| `category` | text not null |
| `unit` | text not null |
| `conversion_note` | text |
| `unit_price` | bigint not null default 0 check (unit_price >= 0) |
| `min_stock` | numeric(14,3) not null default 0 check (min_stock >= 0) |
| `photo_path` | text |
| `notes` | text |
| `created_at` | timestamptz not null default now() |
| `updated_at` | timestamptz not null default now() |
| `deleted_at` | timestamptz |

### `inventory_batches`
_didefinisikan di `migrations/002_medis_inventaris.sql`_

| Kolom | Tipe |
| --- | --- |
| `id` | uuid primary key default gen_random_uuid() |
| `school_id` | uuid not null references public.schools(id) on delete cascade |
| `local_id` | bigint |
| `item_id` | uuid references public.inventory_items(id) on delete cascade |
| `item_local_id` | bigint |
| `batch_code` | text |
| `qty_remaining` | numeric(14,3) not null default 0 check (qty_remaining >= 0) |
| `expired_date` | date |
| `received_at` | timestamptz not null default now() |
| `updated_at` | timestamptz not null default now() |
| `deleted_at` | timestamptz |

### `stock_mutations`
_didefinisikan di `migrations/002_medis_inventaris.sql`_

| Kolom | Tipe |
| --- | --- |
| `id` | uuid primary key default gen_random_uuid() |
| `school_id` | uuid not null references public.schools(id) on delete cascade |
| `local_id` | bigint |
| `item_id` | uuid references public.inventory_items(id) on delete cascade |
| `item_local_id` | bigint |
| `batch_id` | uuid references public.inventory_batches(id) on delete set null |
| `batch_local_id` | bigint |
| `type` | text not null check (type in ('IN','OUT','ADJUST','RAB','DISPOSE')) |
| `qty` | numeric(14,3) not null |
| `ref_id` | bigint |
| `note` | text |
| `created_at` | timestamptz not null default now() |
| `updated_at` | timestamptz not null default now() |
| `deleted_at` | timestamptz |

### `medical_assets`
_didefinisikan di `migrations/002_medis_inventaris.sql`_

| Kolom | Tipe |
| --- | --- |
| `id` | uuid primary key default gen_random_uuid() |
| `school_id` | uuid not null references public.schools(id) on delete cascade |
| `local_id` | bigint |
| `name` | text not null |
| `kind` | text not null check (kind in ('OKSIGEN','ALAT','LAIN')) |
| `qty` | numeric(14,3) not null default 0 check (qty >= 0) |
| `unit` | text not null default 'unit' |
| `min_qty` | numeric(14,3) not null default 1 |
| `capacity_note` | text |
| `location` | text |
| `note` | text |
| `last_checked_at` | timestamptz |
| `is_active` | boolean not null default true |
| `created_at` | timestamptz not null default now() |
| `updated_at` | timestamptz not null default now() |
| `deleted_at` | timestamptz |

## Kas, RAB & operasional

### `rab_plans`
_didefinisikan di `migrations/003_keuangan_kontak.sql`_

| Kolom | Tipe |
| --- | --- |
| `id` | uuid primary key default gen_random_uuid() |
| `school_id` | uuid not null references public.schools(id) on delete cascade |
| `local_id` | bigint |
| `title` | text not null |
| `status` | text not null default 'DRAFT' check (status in ('DRAFT','APPROVED','REALIZED')) |
| `total_amount` | bigint not null default 0 |
| `created_at` | timestamptz not null default now() |
| `realized_at` | timestamptz |
| `updated_at` | timestamptz not null default now() |
| `deleted_at` | timestamptz |

### `rab_items`
_didefinisikan di `migrations/003_keuangan_kontak.sql`_

| Kolom | Tipe |
| --- | --- |
| `id` | uuid primary key default gen_random_uuid() |
| `school_id` | uuid not null references public.schools(id) on delete cascade |
| `local_id` | bigint |
| `rab_id` | uuid references public.rab_plans(id) on delete cascade |
| `rab_local_id` | bigint |
| `item_id` | uuid references public.inventory_items(id) on delete set null |
| `item_local_id` | bigint |
| `item_name` | text not null |
| `category` | text not null |
| `unit` | text not null |
| `qty` | numeric(14,3) not null check (qty > 0) |
| `unit_price` | bigint not null check (unit_price >= 0) |
| `subtotal` | bigint not null |
| `updated_at` | timestamptz not null default now() |
| `deleted_at` | timestamptz |

### `cash_transactions`
_didefinisikan di `migrations/003_keuangan_kontak.sql`_

| Kolom | Tipe |
| --- | --- |
| `id` | uuid primary key default gen_random_uuid() |
| `school_id` | uuid not null references public.schools(id) on delete cascade |
| `local_id` | bigint |
| `type` | text not null check (type in ('INCOME','EXPENSE')) |
| `category` | text not null |
| `amount` | bigint not null check (amount > 0) |
| `description` | text |
| `date` | date not null |
| `ref_rab_id` | uuid references public.rab_plans(id) on delete set null |
| `ref_rab_local_id` | bigint |
| `created_at` | timestamptz not null default now() |
| `updated_at` | timestamptz not null default now() |
| `deleted_at` | timestamptz |

### `emergency_contacts`
_didefinisikan di `migrations/003_keuangan_kontak.sql`_

| Kolom | Tipe |
| --- | --- |
| `id` | uuid primary key default gen_random_uuid() |
| `school_id` | uuid not null references public.schools(id) on delete cascade |
| `local_id` | bigint |
| `name` | text not null |
| `role` | text |
| `channel` | text not null check (channel in ('WA','CALL')) |
| `phone` | text not null |
| `note` | text |
| `is_active` | boolean not null default true |
| `sort_order` | integer not null default 0 |
| `created_at` | timestamptz not null default now() |
| `updated_at` | timestamptz not null default now() |
| `deleted_at` | timestamptz |

### `calendar_events`
_didefinisikan di `migrations/003_keuangan_kontak.sql`_

| Kolom | Tipe |
| --- | --- |
| `id` | uuid primary key default gen_random_uuid() |
| `school_id` | uuid not null references public.schools(id) on delete cascade |
| `local_id` | bigint |
| `date` | date not null |
| `title` | text not null |
| `kind` | text not null check (kind in ('HOLIDAY','REMINDER')) |
| `note` | text |
| `done` | boolean not null default false |
| `created_at` | timestamptz not null default now() |
| `updated_at` | timestamptz not null default now() |
| `deleted_at` | timestamptz |

### `notifications`
_didefinisikan di `migrations/003_keuangan_kontak.sql`_

| Kolom | Tipe |
| --- | --- |
| `id` | uuid primary key default gen_random_uuid() |
| `school_id` | uuid not null references public.schools(id) on delete cascade |
| `local_id` | bigint |
| `kind` | text not null check (kind in ('WARNING','INFO','SUCCESS')) |
| `title` | text not null |
| `body` | text |
| `page` | text |
| `read_at` | timestamptz |
| `dedupe_key` | text |
| `created_at` | timestamptz not null default now() |
| `updated_at` | timestamptz not null default now() |
| `deleted_at` | timestamptz |

## Audit, foto & sinkronisasi

### `audit_logs`
_didefinisikan di `migrations/003_keuangan_kontak.sql`_

| Kolom | Tipe |
| --- | --- |
| `id` | uuid primary key default gen_random_uuid() |
| `school_id` | uuid not null references public.schools(id) on delete cascade |
| `local_id` | bigint |
| `device_name` | text |
| `action` | text not null |
| `target_table` | text |
| `target_id` | bigint |
| `summary` | text |
| `user_id` | uuid references auth.users(id) on delete set null |
| `created_at` | timestamptz not null default now() |

### `photos`
_didefinisikan di `migrations/003_keuangan_kontak.sql`_

| Kolom | Tipe |
| --- | --- |
| `id` | uuid primary key default gen_random_uuid() |
| `school_id` | uuid not null references public.schools(id) on delete cascade |
| `storage_path` | text not null |
| `owner_table` | text not null |
| `owner_id` | uuid |
| `owner_local_id` | bigint |
| `mime_type` | text not null default 'image/jpeg' |
| `size_bytes` | bigint |
| `width` | integer |
| `height` | integer |
| `uploaded_by` | uuid references auth.users(id) on delete set null |
| `created_at` | timestamptz not null default now() |
| `deleted_at` | timestamptz |

### `processed_requests`
_didefinisikan di `migrations/006_idempotensi_realtime.sql`_

| Kolom | Tipe |
| --- | --- |
| `id` | uuid primary key default gen_random_uuid() |
| `school_id` | uuid not null references public.schools(id) on delete cascade |
| `request_id` | text not null |
| `device_name` | text |
| `action` | text not null |
| `status` | text not null default 'DONE' check (status in ('DONE','FAILED')) |
| `payload_hash` | text |
| `created_at` | timestamptz not null default now() |
