-- =============================================================================
-- BrewFlow POS - Perbaikan RPC stok kasir & policy baca karyawan (idempotent)
-- Jalankan di Supabase Dashboard -> SQL Editor.
--
-- Dua masalah yang diperbaiki:
--   1. get_pos_stock_levels() error:
--      "Returned type item_category_type does not match expected type text
--       in column 4"
--      Penyebab: kolom inventory_items.category_type bertipe enum, sedangkan
--      RETURNS TABLE mendeklarasikan text. Fungsi ini dipakai kasir sebagai
--      fallback stok karena inventory_items tidak boleh dibaca langsung.
--   2. Policy SELECT employees memakai subquery langsung ke app_sessions,
--      sehingga anon mendapat "permission denied for table app_sessions".
--      Policy diganti memakai helper SECURITY DEFINER yang resmi.
-- =============================================================================

-- 1. RPC stok aman untuk kasir: konversi enum -> text
create or replace function public.get_pos_stock_levels()
returns table (
  id uuid,
  name text,
  sku text,
  category_type text,
  expense_category text,
  unit text,
  current_stock numeric,
  min_stock_threshold numeric,
  asset_condition text,
  updated_at timestamptz
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_active_employee() then
    raise exception 'Unauthorized';
  end if;

  return query
  select
    i.id,
    i.name,
    i.sku,
    i.category_type::text,
    i.expense_category::text,
    i.unit,
    i.current_stock,
    i.min_stock_threshold,
    i.asset_condition::text,
    i.updated_at
  from public.inventory_items i
  order by i.name asc;
end;
$$;

grant execute on function public.get_pos_stock_levels() to anon, authenticated;

-- 2. Policy baca karyawan: jangan pernah query app_sessions langsung dari policy
drop policy if exists "Employees read own or owner reads all" on public.employees;
create policy "Employees read own or owner reads all"
  on public.employees
  for select
  to anon, authenticated
  using (
    id = public.get_current_employee_id()
    or public.is_active_owner()
  );

-- 3. Verifikasi
select
  (select count(*) from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'get_pos_stock_levels') as stock_rpc_exists,
  (select count(*) from pg_policies
    where schemaname = 'public' and tablename = 'employees'
      and policyname = 'Employees read own or owner reads all') as employee_read_policy_exists;
