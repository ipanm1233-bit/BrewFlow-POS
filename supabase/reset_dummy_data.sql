-- =============================================================================
-- BrewFlow POS — Bersihkan Semua Data Dummy (Persiapan Serah Terima Client)
-- =============================================================================
-- Jalankan SEKALI di Supabase Dashboard -> SQL Editor sebelum menginput/import
-- data pesanan, keuangan, inventori, dan menu nyata milik client.
--
-- Yang DIPERTAHANKAN:
--   1. Akun Owner aktif di tabel `public.employees` (role = 'owner') agar tidak terkunci.
--   2. Kategori dasar menu di tabel `public.categories`.
--   3. Konfigurasi dasar toko di `public.store_settings` (nomor/alamat dummy dibersihkan).
-- =============================================================================

BEGIN;

-- 1. Bersihkan seluruh tabel operasional & data contoh secara aman (skip jika tabel belum ada)
DO $$
DECLARE
  v_tables text[] := ARRAY[
    'order_items',
    'orders',
    'daily_order_counters',
    'purchase_items',
    'purchases',
    'menu_recipes',
    'menus',
    'stock_opname_details',
    'stock_opname_logs',
    'stock_opname_schedules',
    'member_redemption_logs',
    'customers',
    'vouchers',
    'vendors',
    'restock_requests',
    'operational_notifications',
    'whatsapp_logs',
    'store_videos',
    'inventory_items'
  ];
  v_existing text[] := ARRAY[]::text[];
  v_tbl text;
BEGIN
  FOREACH v_tbl IN ARRAY v_tables LOOP
    IF to_regclass(format('public.%I', v_tbl)) IS NOT NULL THEN
      v_existing := array_append(v_existing, format('public.%I', v_tbl));
    END IF;
  END LOOP;

  IF array_length(v_existing, 1) IS NOT NULL THEN
    EXECUTE 'TRUNCATE TABLE ' || array_to_string(v_existing, ', ') || ' RESTART IDENTITY CASCADE';
  END IF;
END $$;

-- 2. Hapus karyawan dummy bawaan (pertahankan seluruh akun Owner & karyawan nyata lainnya)
DO $$
BEGIN
  IF to_regclass('public.employees') IS NOT NULL THEN
    DELETE FROM public.employees
    WHERE lower(email) IN (
      'manager@brewflow.id',
      'kasir@brewflow.id',
      'nadia@brewflow.id',
      'farhan@brewflow.id'
    );
  END IF;
END $$;

-- 3. Bersihkan kontak dummy pada pengaturan toko
DO $$
BEGIN
  IF to_regclass('public.store_settings') IS NOT NULL THEN
    UPDATE public.store_settings
    SET
      address = CASE WHEN address = 'Jl. Kemang Raya No. 42, Jakarta Selatan' THEN '' ELSE address END,
      phone = CASE WHEN phone = '021-7192-4410' THEN '' ELSE phone END,
      customer_service_contact = CASE WHEN customer_service_contact LIKE '%0812-8800-1101%' THEN '' ELSE customer_service_contact END,
      whatsapp_owner_phone = CASE WHEN whatsapp_owner_phone = '0812-8800-1101' THEN '' ELSE whatsapp_owner_phone END,
      whatsapp_manager_phone = CASE WHEN whatsapp_manager_phone = '0813-7721-4402' THEN '' ELSE whatsapp_manager_phone END,
      updated_at = now()
    WHERE id = 'default';
  END IF;
END $$;

-- 4. Bersihkan reward & promo dummy pada JSONB `config` di membership_program_settings
DO $$
BEGIN
  IF to_regclass('public.membership_program_settings') IS NOT NULL THEN
    UPDATE public.membership_program_settings
    SET
      config = jsonb_set(
        jsonb_set(
          CASE
            WHEN jsonb_typeof(config -> 'limits') = 'object' THEN
              jsonb_set(
                jsonb_set(
                  config,
                  '{limits,new_member_promo_enabled}',
                  'false'::jsonb,
                  true
                ),
                '{limits,new_member_claimed_count}',
                '0'::jsonb,
                true
              )
            ELSE config
          END,
          '{rewards}',
          '[]'::jsonb,
          true
        ),
        '{promos}',
        '[]'::jsonb,
        true
      ),
      updated_at = now()
    WHERE id = 'default';
  END IF;
END $$;

COMMIT;
