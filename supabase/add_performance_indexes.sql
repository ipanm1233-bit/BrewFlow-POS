-- =============================================================================
-- BrewFlow POS - Index performa untuk polling & laporan (idempotent)
-- Jalankan di Supabase Dashboard -> SQL Editor.
--
-- Tujuan:
--   Mengurangi full table scan saat aplikasi polling katalog/operasional dan
--   saat membuka riwayat order. Pada Supabase Free, query tanpa index yang
--   menumpuk dari beberapa perangkat dapat menghabiskan connection pool dan
--   memicu DbConnectionTimeout / HTTP 544.
-- =============================================================================

-- Katalog & resep
create index if not exists menus_category_id_idx on public.menus (category_id);
create index if not exists menus_name_idx on public.menus (name);
create index if not exists menu_recipes_menu_id_idx on public.menu_recipes (menu_id);
create index if not exists menu_recipes_inventory_item_id_idx on public.menu_recipes (inventory_item_id);

-- Transaksi POS
create index if not exists orders_created_at_idx on public.orders (created_at desc);
create index if not exists order_items_order_id_idx on public.order_items (order_id);
create index if not exists order_items_menu_id_idx on public.order_items (menu_id);

-- Operasional multi-perangkat
create index if not exists operational_notifications_created_at_idx
  on public.operational_notifications (created_at desc);
create index if not exists restock_requests_created_at_idx
  on public.restock_requests (created_at desc);
create index if not exists customers_created_at_idx on public.customers (created_at desc);

-- Pembelian & stock opname
create index if not exists purchases_purchase_date_idx on public.purchases (purchase_date desc);
create index if not exists stock_opname_logs_completed_at_idx
  on public.stock_opname_logs (completed_at desc);
create index if not exists stock_opname_details_opname_log_id_idx
  on public.stock_opname_details (opname_log_id);

-- Audit login
create index if not exists login_audit_logs_logged_in_at_idx
  on public.login_audit_logs (logged_in_at desc);

-- Segarkan statistik planner
analyze public.menus;
analyze public.menu_recipes;
analyze public.orders;
analyze public.order_items;
analyze public.operational_notifications;
analyze public.restock_requests;
analyze public.customers;
analyze public.purchases;
analyze public.stock_opname_logs;
analyze public.stock_opname_details;
analyze public.login_audit_logs;

-- Verifikasi: daftar index yang dibuat
select schemaname, tablename, indexname
from pg_indexes
where schemaname = 'public'
  and indexname in (
    'menus_category_id_idx',
    'menus_name_idx',
    'menu_recipes_menu_id_idx',
    'menu_recipes_inventory_item_id_idx',
    'orders_created_at_idx',
    'order_items_order_id_idx',
    'order_items_menu_id_idx',
    'operational_notifications_created_at_idx',
    'restock_requests_created_at_idx',
    'customers_created_at_idx',
    'purchases_purchase_date_idx',
    'stock_opname_logs_completed_at_idx',
    'stock_opname_details_opname_log_id_idx',
    'login_audit_logs_logged_in_at_idx'
  )
order by tablename, indexname;
