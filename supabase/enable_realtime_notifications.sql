-- =============================================================================
-- BrewFlow POS — Aktivasi Notifikasi Lintas Perangkat (Kasir <-> Owner/Manager)
-- & Perbaikan Kolom Schema (100% Idempotent, aman dijalankan ulang kapan saja)
-- =============================================================================
-- Jalankan file ini di Supabase SQL Editor untuk:
-- 1. Memastikan kolom `created_at` tersedia pada `stock_opname_schedules`
-- 2. Memastikan tabel & kolom `restock_requests` + `operational_notifications` lengkap
-- 3. Mengaktifkan Supabase Realtime agar pengajuan bahan baku dari Kasir langsung
--    bunyi/muncul di perangkat Owner, dan pesan/update Owner langsung masuk ke Kasir
-- =============================================================================

BEGIN;

-- 1. Pastikan kolom `created_at` ada di `stock_opname_schedules`
ALTER TABLE IF EXISTS public.stock_opname_schedules
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();

-- 2. Pastikan tabel `restock_requests` lengkap
CREATE TABLE IF NOT EXISTS public.restock_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  inventory_item_id uuid REFERENCES public.inventory_items(id) ON DELETE SET NULL,
  item_name text NOT NULL,
  unit text DEFAULT 'pcs',
  current_stock numeric(14,2) NOT NULL DEFAULT 0,
  requested_quantity numeric(14,2) NOT NULL DEFAULT 1,
  urgency text NOT NULL DEFAULT 'normal' CHECK (urgency IN ('normal', 'urgent')),
  notes text DEFAULT '',
  requested_by_id text DEFAULT '',
  requested_by_name text NOT NULL DEFAULT 'Kasir',
  requested_by_role text NOT NULL DEFAULT 'cashier',
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'ordered', 'completed')),
  handled_by_name text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.restock_requests ADD COLUMN IF NOT EXISTS handled_by_name text;
ALTER TABLE public.restock_requests ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.restock_requests ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

-- 3. Pastikan tabel `operational_notifications` lengkap
CREATE TABLE IF NOT EXISTS public.operational_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  type text NOT NULL DEFAULT 'owner_message',
  title text NOT NULL,
  message text NOT NULL,
  target_page text DEFAULT 'dashboard',
  target_roles jsonb NOT NULL DEFAULT '["owner","manager","cashier"]'::jsonb,
  sender_name text DEFAULT 'BrewFlow System',
  sender_role text DEFAULT 'owner',
  restock_request_id text,
  unread boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.operational_notifications ADD COLUMN IF NOT EXISTS target_page text DEFAULT 'dashboard';
ALTER TABLE public.operational_notifications ADD COLUMN IF NOT EXISTS target_roles jsonb NOT NULL DEFAULT '["owner","manager","cashier"]'::jsonb;
ALTER TABLE public.operational_notifications ADD COLUMN IF NOT EXISTS sender_name text DEFAULT 'BrewFlow System';
ALTER TABLE public.operational_notifications ADD COLUMN IF NOT EXISTS sender_role text DEFAULT 'owner';
ALTER TABLE public.operational_notifications ADD COLUMN IF NOT EXISTS restock_request_id text;
ALTER TABLE public.operational_notifications ADD COLUMN IF NOT EXISTS unread boolean NOT NULL DEFAULT true;
ALTER TABLE public.operational_notifications ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();

-- 4. Grant & RLS agar Kasir, Manager, dan Owner dapat saling mengirim & membaca notifikasi
GRANT SELECT, INSERT, UPDATE, DELETE ON public.restock_requests TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.operational_notifications TO anon, authenticated;

ALTER TABLE public.restock_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.operational_notifications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Staff read restock_requests" ON public.restock_requests;
CREATE POLICY "Staff read restock_requests"
  ON public.restock_requests FOR SELECT TO anon, authenticated
  USING (public.is_active_employee());

DROP POLICY IF EXISTS "Staff insert restock_requests" ON public.restock_requests;
CREATE POLICY "Staff insert restock_requests"
  ON public.restock_requests FOR INSERT TO anon, authenticated
  WITH CHECK (public.is_active_employee());

DROP POLICY IF EXISTS "Manager/Owner update restock_requests" ON public.restock_requests;
CREATE POLICY "Manager/Owner update restock_requests"
  ON public.restock_requests FOR UPDATE TO anon, authenticated
  USING (public.is_active_manager_or_owner())
  WITH CHECK (public.is_active_manager_or_owner());

DROP POLICY IF EXISTS "Manager/Owner delete restock_requests" ON public.restock_requests;
CREATE POLICY "Manager/Owner delete restock_requests"
  ON public.restock_requests FOR DELETE TO anon, authenticated
  USING (public.is_active_manager_or_owner());

DROP POLICY IF EXISTS "Staff read operational_notifications" ON public.operational_notifications;
CREATE POLICY "Staff read operational_notifications"
  ON public.operational_notifications FOR SELECT TO anon, authenticated
  USING (
    public.is_active_owner()
    OR (
      public.is_active_employee()
      AND (
        target_roles ? public.get_current_employee_role()
        OR target_roles ? 'all'
      )
    )
  );

DROP POLICY IF EXISTS "Staff insert operational_notifications" ON public.operational_notifications;
CREATE POLICY "Staff insert operational_notifications"
  ON public.operational_notifications FOR INSERT TO anon, authenticated
  WITH CHECK (public.is_active_employee());

DROP POLICY IF EXISTS "Staff update operational_notifications" ON public.operational_notifications;
CREATE POLICY "Staff update operational_notifications"
  ON public.operational_notifications FOR UPDATE TO anon, authenticated
  USING (public.is_active_employee())
  WITH CHECK (public.is_active_employee());

DROP POLICY IF EXISTS "Manager/Owner delete operational_notifications" ON public.operational_notifications;
DROP POLICY IF EXISTS "Staff delete operational_notifications" ON public.operational_notifications;
CREATE POLICY "Staff delete operational_notifications"
  ON public.operational_notifications FOR DELETE TO anon, authenticated
  USING (
    public.is_active_manager_or_owner()
    OR (
      public.is_active_employee()
      AND (
        target_roles ? public.get_current_employee_role()
        OR target_roles ? 'all'
      )
    )
  );

-- 5. Pastikan kolom pengaturan WhatsApp terbaru ada di `store_settings`
ALTER TABLE IF EXISTS public.store_settings ADD COLUMN IF NOT EXISTS whatsapp_gateway_provider text DEFAULT 'fonnte';
ALTER TABLE IF EXISTS public.store_settings ADD COLUMN IF NOT EXISTS whatsapp_gateway_url text DEFAULT 'https://api.fonnte.com/send';
ALTER TABLE IF EXISTS public.store_settings ADD COLUMN IF NOT EXISTS whatsapp_owner_phone text DEFAULT '';
ALTER TABLE IF EXISTS public.store_settings ADD COLUMN IF NOT EXISTS whatsapp_manager_phone text DEFAULT '';
ALTER TABLE IF EXISTS public.store_settings ADD COLUMN IF NOT EXISTS whatsapp_auto_receipt boolean DEFAULT true;
ALTER TABLE IF EXISTS public.store_settings ADD COLUMN IF NOT EXISTS whatsapp_auto_opname_reminder boolean DEFAULT true;
ALTER TABLE IF EXISTS public.store_settings ADD COLUMN IF NOT EXISTS whatsapp_auto_low_stock boolean DEFAULT true;
ALTER TABLE IF EXISTS public.store_settings ADD COLUMN IF NOT EXISTS whatsapp_auto_shift_alert boolean DEFAULT true;
ALTER TABLE IF EXISTS public.store_settings ADD COLUMN IF NOT EXISTS whatsapp_auto_restock_request boolean DEFAULT true;
ALTER TABLE IF EXISTS public.store_settings ADD COLUMN IF NOT EXISTS whatsapp_auto_periodic_recap boolean DEFAULT true;
ALTER TABLE IF EXISTS public.store_settings ADD COLUMN IF NOT EXISTS whatsapp_periodic_recap_hours integer DEFAULT 5;

-- 6. Pastikan tabel multi-perangkat Shift Kasir & Petty Cash tersedia
CREATE TABLE IF NOT EXISTS public.cashier_shifts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shift_number text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  cashier_id text NOT NULL DEFAULT '',
  cashier_name text NOT NULL DEFAULT 'Kasir',
  cashier_role text NOT NULL DEFAULT 'cashier',
  shift_label text NOT NULL DEFAULT 'Shift',
  started_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz,
  opening_cash numeric(14,2) NOT NULL DEFAULT 0,
  has_cash_sales boolean NOT NULL DEFAULT false,
  expected_cash_total numeric(14,2) NOT NULL DEFAULT 0,
  counted_cash_total numeric(14,2),
  cash_discrepancy numeric(14,2),
  cash_reconciliation_status text,
  denominations jsonb,
  notes text DEFAULT '',
  summary jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.petty_cash_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reference_number text NOT NULL UNIQUE,
  entry_type text NOT NULL DEFAULT 'expense' CHECK (entry_type IN ('expense', 'topup')),
  category text NOT NULL DEFAULT 'lainnya',
  title text NOT NULL,
  recipient text DEFAULT '',
  amount numeric(14,2) NOT NULL DEFAULT 0,
  transaction_date timestamptz NOT NULL DEFAULT now(),
  recorded_by_id text NOT NULL DEFAULT '',
  recorded_by_name text NOT NULL DEFAULT 'Kasir',
  recorded_by_role text NOT NULL DEFAULT 'cashier',
  receipt_note text DEFAULT '',
  notes text DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.petty_cash_weekly_budgets (
  week_start date PRIMARY KEY,
  week_end date NOT NULL,
  allocated_amount numeric(14,2) NOT NULL DEFAULT 0,
  opening_balance numeric(14,2) NOT NULL DEFAULT 0,
  set_by_id text NOT NULL DEFAULT '',
  set_by_name text NOT NULL DEFAULT 'Kasir',
  set_by_role text NOT NULL DEFAULT 'cashier',
  notes text DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.cashier_shifts TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.petty_cash_transactions TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.petty_cash_weekly_budgets TO anon, authenticated;

ALTER TABLE public.cashier_shifts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.petty_cash_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.petty_cash_weekly_budgets ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Staff read cashier_shifts" ON public.cashier_shifts;
CREATE POLICY "Staff read cashier_shifts"
  ON public.cashier_shifts FOR SELECT TO anon, authenticated USING (public.is_active_employee());
DROP POLICY IF EXISTS "Staff insert cashier_shifts" ON public.cashier_shifts;
CREATE POLICY "Staff insert cashier_shifts"
  ON public.cashier_shifts FOR INSERT TO anon, authenticated WITH CHECK (public.is_active_employee());
DROP POLICY IF EXISTS "Staff update cashier_shifts" ON public.cashier_shifts;
CREATE POLICY "Staff update cashier_shifts"
  ON public.cashier_shifts FOR UPDATE TO anon, authenticated USING (public.is_active_employee()) WITH CHECK (public.is_active_employee());
DROP POLICY IF EXISTS "Manager/Owner delete cashier_shifts" ON public.cashier_shifts;
CREATE POLICY "Manager/Owner delete cashier_shifts"
  ON public.cashier_shifts FOR DELETE TO anon, authenticated USING (public.is_active_manager_or_owner());

DROP POLICY IF EXISTS "Staff read petty_cash_transactions" ON public.petty_cash_transactions;
CREATE POLICY "Staff read petty_cash_transactions"
  ON public.petty_cash_transactions FOR SELECT TO anon, authenticated USING (public.is_active_employee());
DROP POLICY IF EXISTS "Staff insert petty_cash_transactions" ON public.petty_cash_transactions;
CREATE POLICY "Staff insert petty_cash_transactions"
  ON public.petty_cash_transactions FOR INSERT TO anon, authenticated WITH CHECK (public.is_active_employee());
DROP POLICY IF EXISTS "Manager/Owner update petty_cash_transactions" ON public.petty_cash_transactions;
CREATE POLICY "Manager/Owner update petty_cash_transactions"
  ON public.petty_cash_transactions FOR UPDATE TO anon, authenticated USING (public.is_active_manager_or_owner()) WITH CHECK (public.is_active_manager_or_owner());
DROP POLICY IF EXISTS "Owner or author delete petty_cash_transactions" ON public.petty_cash_transactions;
CREATE POLICY "Owner or author delete petty_cash_transactions"
  ON public.petty_cash_transactions FOR DELETE TO anon, authenticated
  USING (
    public.is_active_manager_or_owner()
    OR (
      public.is_active_employee()
      AND recorded_by_id = coalesce(public.get_current_employee_id()::text, '')
    )
  );

DROP POLICY IF EXISTS "Staff read petty_cash_weekly_budgets" ON public.petty_cash_weekly_budgets;
CREATE POLICY "Staff read petty_cash_weekly_budgets"
  ON public.petty_cash_weekly_budgets FOR SELECT TO anon, authenticated USING (public.is_active_employee());
DROP POLICY IF EXISTS "Staff insert petty_cash_weekly_budgets" ON public.petty_cash_weekly_budgets;
CREATE POLICY "Staff insert petty_cash_weekly_budgets"
  ON public.petty_cash_weekly_budgets FOR INSERT TO anon, authenticated WITH CHECK (public.is_active_employee());
DROP POLICY IF EXISTS "Staff update petty_cash_weekly_budgets" ON public.petty_cash_weekly_budgets;
CREATE POLICY "Staff update petty_cash_weekly_budgets"
  ON public.petty_cash_weekly_budgets FOR UPDATE TO anon, authenticated USING (public.is_active_employee()) WITH CHECK (public.is_active_employee());
DROP POLICY IF EXISTS "Manager/Owner delete petty_cash_weekly_budgets" ON public.petty_cash_weekly_budgets;
CREATE POLICY "Manager/Owner delete petty_cash_weekly_budgets"
  ON public.petty_cash_weekly_budgets FOR DELETE TO anon, authenticated USING (public.is_active_manager_or_owner());

-- 7. Daftarkan tabel multi-perangkat ke publikasi Supabase Realtime
DO $$
DECLARE
  rt_tbl text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    FOREACH rt_tbl IN ARRAY ARRAY[
      'operational_notifications',
      'restock_requests',
      'cashier_shifts',
      'petty_cash_transactions',
      'petty_cash_weekly_budgets'
    ]
    LOOP
      IF NOT EXISTS (
        SELECT 1 FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = rt_tbl
      ) THEN
        EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', rt_tbl);
      END IF;
    END LOOP;
  END IF;
END $$;

COMMIT;
