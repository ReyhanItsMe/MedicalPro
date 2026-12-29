-- MedicalPro Cloud — bagian 6: idempotensi sinkronisasi + realtime multi-perangkat.

-- processed_requests: kunci idempoten agar satu kiriman sync tidak diproses dua kali
-- saat perangkat online/offline bergantian (mirror tabel lokal processed_requests).
create table if not exists public.processed_requests (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  request_id text not null,
  device_name text,
  action text not null,
  status text not null default 'DONE' check (status in ('DONE','FAILED')),
  payload_hash text,
  created_at timestamptz not null default now()
);
create unique index if not exists uq_processed_request on public.processed_requests(school_id, request_id);
create index if not exists idx_processed_created on public.processed_requests(school_id, created_at desc);
alter table public.processed_requests enable row level security;
drop policy if exists processed_baca on public.processed_requests;
drop policy if exists processed_tambah on public.processed_requests;
create policy processed_baca on public.processed_requests
  for select to authenticated using (public.is_school_member(school_id));
create policy processed_tambah on public.processed_requests
  for insert to authenticated with check (public.is_school_member(school_id));

-- Realtime: perubahan langsung tersiar ke perangkat lain dalam satu sekolah.
do $$
declare
  t text;
begin
  foreach t in array array[
    'treatments','patients','duty_attendances','inventory_batches','stock_mutations',
    'cash_transactions','notifications','medical_assets','volunteers'
  ]
  loop
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception when duplicate_object then null;
              when others then null;
    end;
  end loop;
end $$;
