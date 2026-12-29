-- 012: hak akses service_role untuk tabel admin_state (dipakai Vercel Functions admin).
-- Tanpa grant ini REST service role ditolak "permission denied for table admin_state".
grant select, insert, update, delete on public.admin_state to service_role;
alter table public.admin_state force row level security;
revoke all on public.admin_state from public, anon, authenticated;
