-- =============================================================================
-- BrewFlow POS - Izinkan Owner/Manager menghapus menu (idempotent)
-- Jalankan di Supabase Dashboard -> SQL Editor.
--
-- Kenapa perlu:
--   1. `order_items.menu_id` di database lama memakai ON DELETE NO ACTION,
--      sehingga menghapus menu menghasilkan error:
--      'update or delete on table "menus" violates foreign key constraint
--       "order_items_menu_id_fkey" on table "order_items"'.
--      Skema baru memakai ON DELETE SET NULL agar riwayat order tetap utuh.
--   2. `.delete()` dari aplikasi bisa mengenai 0 baris tanpa error ketika policy
--      RLS menolak. Aplikasi lama menganggapnya sukses, lalu polling berikutnya
--      memunculkan menu itu lagi.
-- =============================================================================

-- 1. Perbaiki foreign key order_items -> menus menjadi ON DELETE SET NULL.
--    Kolom snapshot (menu_name, unit_price, unit_hpp, subtotal) tetap tersimpan,
--    jadi laporan penjualan tidak berubah.
alter table public.order_items
  drop constraint if exists order_items_menu_id_fkey;

do $$
declare
  r record;
begin
  for r in
    select con.conname
    from pg_constraint con
    join pg_class rel on rel.oid = con.conrelid
    join pg_class frel on frel.oid = con.confrelid
    join pg_namespace n on n.oid = rel.relnamespace
    where n.nspname = 'public'
      and rel.relname = 'order_items'
      and frel.relname = 'menus'
      and con.contype = 'f'
  loop
    execute format('alter table public.order_items drop constraint %I', r.conname);
  end loop;
end $$;

alter table public.order_items
  add constraint order_items_menu_id_fkey
  foreign key (menu_id) references public.menus(id) on delete set null;

-- 2. Pastikan policy katalog untuk Owner/Manager berlaku juga untuk DELETE
drop policy if exists "Manager/Owner manage catalog" on public.menus;
create policy "Manager/Owner manage catalog"
  on public.menus
  for all
  to anon, authenticated
  using (public.is_active_manager_or_owner())
  with check (public.is_active_manager_or_owner());

-- 3. RPC hapus menu: SECURITY DEFINER + cek role, mengembalikan { ok, error }.
--    RPC ini juga memutus relasi order_items lebih dulu supaya tetap berhasil
--    pada database yang belum menjalankan perbaikan FK di langkah 1.
create or replace function public.delete_menu_atomic(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_deleted integer := 0;
begin
  if not public.is_active_manager_or_owner() then
    return jsonb_build_object(
      'ok', false,
      'error', 'Hanya Owner atau Manager aktif yang dapat menghapus menu.'
    );
  end if;

  if not exists (select 1 from public.menus where id = p_id) then
    return jsonb_build_object(
      'ok', false,
      'error', 'Menu tidak ditemukan atau sudah terhapus.'
    );
  end if;

  -- Riwayat order tetap utuh: hanya relasi menu_id yang dilepas.
  update public.order_items set menu_id = null where menu_id = p_id;
  delete from public.menu_recipes where menu_id = p_id;

  delete from public.menus where id = p_id;
  get diagnostics v_deleted = row_count;

  if v_deleted = 0 then
    return jsonb_build_object(
      'ok', false,
      'error', 'Menu tidak terhapus. Periksa policy RLS tabel menus.'
    );
  end if;

  return jsonb_build_object('ok', true);
exception
  when foreign_key_violation then
    return jsonb_build_object(
      'ok', false,
      'error', 'Menu masih dipakai data lain. Jalankan supabase/fix_menu_delete_rls.sql lalu coba lagi.'
    );
  when others then
    return jsonb_build_object('ok', false, 'error', sqlerrm);
end;
$$;

grant execute on function public.delete_menu_atomic(uuid) to anon, authenticated;

-- 4. Verifikasi
select
  (select count(*) from pg_policies
    where schemaname = 'public' and tablename = 'menus' and cmd in ('ALL', 'DELETE')) as delete_policies,
  (select count(*) from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'delete_menu_atomic') as delete_rpc_exists,
  (select confdeltype from pg_constraint
    where conname = 'order_items_menu_id_fkey') as order_items_fk_delete_rule;
