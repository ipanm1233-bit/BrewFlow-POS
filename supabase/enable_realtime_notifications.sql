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

-- 5. Daftarkan kedua tabel ke publikasi Supabase Realtime
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'operational_notifications'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.operational_notifications;
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'restock_requests'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.restock_requests;
    END IF;
  END IF;
END $$;

COMMIT;
