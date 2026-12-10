-- ============================================================================
-- P2 FINANCE INCOMES
-- ============================================================================
-- Jalankan manual di Supabase Dashboard -> SQL Editor (JANGAN `supabase db push`).
-- Aman dijalankan berulang (idempotent).
--
-- Sebelum perbaikan ini, pemasukan non-penjualan (investor, modal, penjualan
-- non-POS, dll) hanya tersimpan di localStorage perangkat. Akibatnya data hilang
-- saat cache dibersihkan dan tidak terlihat di perangkat lain. Tabel ini
-- memindahkannya ke Supabase.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.finance_incomes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category text NOT NULL,
  source_name text NOT NULL,
  reference_number text NOT NULL,
  amount numeric NOT NULL DEFAULT 0 CHECK (amount >= 0),
  payment_method text NOT NULL DEFAULT 'transfer',
  notes text,
  recorded_by_name text NOT NULL DEFAULT '',
  income_date timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS finance_incomes_income_date_idx
  ON public.finance_incomes (income_date DESC);

CREATE UNIQUE INDEX IF NOT EXISTS finance_incomes_reference_number_unique
  ON public.finance_incomes (upper(btrim(reference_number)));

-- Penting: tabel yang dibuat lewat SQL Editor tidak otomatis mendapat izin untuk
-- role anon/authenticated. Tanpa GRANT ini aplikasi akan gagal dengan
-- "permission denied for table finance_incomes" (kode 42501).
GRANT SELECT, INSERT, UPDATE, DELETE ON public.finance_incomes TO anon, authenticated;

ALTER TABLE public.finance_incomes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Staff read finance_incomes" ON public.finance_incomes;
CREATE POLICY "Staff read finance_incomes"
  ON public.finance_incomes FOR SELECT TO anon, authenticated
  USING (public.is_active_employee());

DROP POLICY IF EXISTS "Owner insert finance_incomes" ON public.finance_incomes;
CREATE POLICY "Owner insert finance_incomes"
  ON public.finance_incomes FOR INSERT TO anon, authenticated
  WITH CHECK (public.is_active_owner());

DROP POLICY IF EXISTS "Owner update finance_incomes" ON public.finance_incomes;
CREATE POLICY "Owner update finance_incomes"
  ON public.finance_incomes FOR UPDATE TO anon, authenticated
  USING (public.is_active_owner()) WITH CHECK (public.is_active_owner());

DROP POLICY IF EXISTS "Owner delete finance_incomes" ON public.finance_incomes;
CREATE POLICY "Owner delete finance_incomes"
  ON public.finance_incomes FOR DELETE TO anon, authenticated
  USING (public.is_active_owner());

-- ----------------------------------------------------------------------------
-- Verifikasi (jalankan manual, tidak otomatis)
-- ----------------------------------------------------------------------------
-- SELECT count(*) FROM public.finance_incomes;
