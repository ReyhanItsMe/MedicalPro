-- Migrasi 010: kunci upsert sinkronisasi Cloud.
-- Setiap tabel cermin dengan kolom local_id mendapat UNIQUE (school_id, local_id)
-- yang tidak parsial, karena PostgREST on_conflict=school_id,local_id hanya mau
-- memakai index penuh. Baris tanpa local_id tetap boleh banyak (NULL dianggap beda).
do $$
declare t text;
begin
  for t in
    select table_name from information_schema.columns
     where table_schema = 'public' and column_name = 'local_id' and table_name <> 'schools'
  loop
    begin
      execute format('create unique index if not exists %I on public.%I (school_id, local_id)',
                     'uq_' || t || '_sync', t);
    exception when unique_violation then
      raise notice 'lewati % karena ada duplikat (school_id, local_id)', t;
    end;
  end loop;
end $$;
