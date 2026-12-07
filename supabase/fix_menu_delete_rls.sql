-- =============================================================================
-- BrewFlow POS - Izinkan Owner/Manager menghapus menu (idempotent)
-- Jalankan di Supabase Dashboard -> SQL Editor.
--
-- Kenapa perlu:
--   `.delete()` dari aplikasi bisa mengenai 0 baris tanpa error ketika policy
--   RLS menolak. Aplikasi lama menganggapnya sukses, lalu polling berikutnya
--   memunculkan menu itu lagi. Skrip ini memastikan policy DELETE ada dan
--   menyediakan RPC atomik dengan pesan error yang jelas.
-- =============================================================================

-- 1. Pastikan policy katalog untuk Owner/Manager berlaku juga untuk DELETE
drop policy if exists "Manager/Owner manage catalog" on public.menus;
create policy "Manager/Owner manage catalog"
  on public.menus
  for all
  to anon, authenticated
  using (public.is_active_manager_or_owner())
  with check (public.is_active_manager_or_owner());

-- 2. RPC hapus menu: SECURITY DEFINER + cek role, mengembalikan { ok, error }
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

  delete from public.menus where id = p_id;
  get diagnostics v_deleted = row_count;

  if v_deleted = 0 then
    return jsonb_build_object(
      'ok', false,
      'error', 'Menu tidak ditemukan atau sudah terhapus.'
    );
  end if;

  return jsonb_build_object('ok', true);
end;
$$;

grant execute on function public.delete_menu_atomic(uuid) to anon, authenticated;

-- 3. Verifikasi
select
  (select count(*) from pg_policies
    where schemaname = 'public' and tablename = 'menus' and cmd in ('ALL', 'DELETE')) as delete_policies,
  (select count(*) from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'delete_menu_atomic') as delete_rpc_exists;
