-- ============================================================================
-- P3 INVENTORY PREP COMPONENTS
-- ============================================================================
-- Jalankan manual di Supabase Dashboard -> SQL Editor (JANGAN `supabase db push`).
-- Aman dijalankan berulang (idempotent). Tidak menghapus data apa pun.
--
-- Masalah: item prep (mis. "Freebach Espresso (Prep 1:3)", "Simple Syrup (Prep)")
-- disimpan sebagai item inventori terpisah. Saat stok prep habis, alert
-- "Stok Habis" dan kunci menu muncul walaupun biji/gula bahan pembuatnya masih
-- banyak. Tabel ini menyimpan relasi prep -> bahan induk sehingga stok efektif
-- prep dapat dihitung dari bahan induknya.
--
-- Semantik: 1 satuan `prep_item` membutuhkan `quantity_per_unit` satuan
-- `component_item`. Contoh: 1 ml Freebach Espresso (Prep 1:3) butuh 0.5 gr biji.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.inventory_prep_components (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  prep_item_id uuid NOT NULL REFERENCES public.inventory_items(id) ON DELETE CASCADE,
  component_item_id uuid NOT NULL REFERENCES public.inventory_items(id) ON DELETE CASCADE,
  quantity_per_unit numeric(14, 4) NOT NULL CHECK (quantity_per_unit > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS inventory_prep_components_unique
  ON public.inventory_prep_components (prep_item_id, component_item_id);

CREATE INDEX IF NOT EXISTS inventory_prep_components_prep_idx
  ON public.inventory_prep_components (prep_item_id);

CREATE INDEX IF NOT EXISTS inventory_prep_components_component_idx
  ON public.inventory_prep_components (component_item_id);

-- Tabel baru via SQL Editor tidak otomatis mendapat izin anon/authenticated.
GRANT SELECT, INSERT, UPDATE, DELETE ON public.inventory_prep_components TO anon, authenticated;

ALTER TABLE public.inventory_prep_components ENABLE ROW LEVEL SECURITY;

-- Semua staf (termasuk kasir) boleh membaca agar ketersediaan menu di POS akurat.
DROP POLICY IF EXISTS "Staff read inventory_prep_components" ON public.inventory_prep_components;
CREATE POLICY "Staff read inventory_prep_components"
  ON public.inventory_prep_components FOR SELECT TO anon, authenticated
  USING (public.is_active_employee());

-- Hanya Owner/Manager yang boleh mengubah relasi prep.
DROP POLICY IF EXISTS "Manager/Owner manage inventory_prep_components" ON public.inventory_prep_components;
CREATE POLICY "Manager/Owner manage inventory_prep_components"
  ON public.inventory_prep_components FOR ALL TO anon, authenticated
  USING (public.is_active_manager_or_owner())
  WITH CHECK (public.is_active_manager_or_owner());

-- ----------------------------------------------------------------------------
-- Verifikasi (jalankan manual, tidak otomatis)
-- ----------------------------------------------------------------------------
-- SELECT count(*) FROM public.inventory_prep_components;
-- SELECT p.name AS prep, c.name AS bahan, l.quantity_per_unit
--   FROM public.inventory_prep_components l
--   JOIN public.inventory_items p ON p.id = l.prep_item_id
--   JOIN public.inventory_items c ON c.id = l.component_item_id
--   ORDER BY p.name, c.name;
