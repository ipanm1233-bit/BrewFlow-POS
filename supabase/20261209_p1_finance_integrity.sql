-- ============================================================================
-- P1 FINANCE INTEGRITY
-- ============================================================================
-- Jalankan manual di Supabase Dashboard -> SQL Editor (JANGAN `supabase db push`).
-- Aman dijalankan berulang (idempotent).
--
-- Isi:
--   1. Unique index nomor nota pembelian, supaya satu nota tidak bisa tercatat
--      dua kali (laporan pengeluaran dobel & aksi hapus bisa mengenai >1 baris).
--   2. Guard keranjang kosong pada RPC `checkout_order_atomic`, supaya payload
--      tanpa item tidak bisa membuat order "completed" senilai Rp 0.
--
-- Tidak mengubah data yang sudah ada. Kalau ada nomor nota duplikat, script
-- akan berhenti dengan pesan yang menyebutkan nomor mana yang harus dirapikan.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Nomor nota pembelian harus unik (case-insensitive, spasi tepi diabaikan)
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_dupes text;
BEGIN
  SELECT string_agg(invoice_number || ' (' || cnt || 'x)', ', ' ORDER BY invoice_number)
  INTO v_dupes
  FROM (
    SELECT upper(btrim(invoice_number)) AS invoice_number, count(*) AS cnt
    FROM public.purchases
    GROUP BY 1
    HAVING count(*) > 1
  ) d;

  IF v_dupes IS NOT NULL THEN
    RAISE EXCEPTION
      'Tidak bisa membuat unique index: nomor nota duplikat -> %. Rapikan dulu, lalu jalankan ulang script ini.',
      v_dupes;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS purchases_invoice_number_unique
  ON public.purchases (upper(btrim(invoice_number)));

-- ----------------------------------------------------------------------------
-- 2. Guard keranjang kosong pada checkout_order_atomic
-- ----------------------------------------------------------------------------
-- Implementasi asli dipertahankan (rename ke `_impl`) lalu dibungkus dengan
-- validasi. Ini menghindari penyalinan ulang seluruh body fungsi yang panjang.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'checkout_order_atomic'
  ) AND NOT EXISTS (
    SELECT 1
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'checkout_order_atomic_impl'
  ) THEN
    ALTER FUNCTION public.checkout_order_atomic(jsonb) RENAME TO checkout_order_atomic_impl;
  END IF;
END $$;

-- Implementasi tidak boleh dipanggil langsung (kalau tidak, guard bisa dilewati).
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'checkout_order_atomic_impl'
  ) THEN
    REVOKE ALL ON FUNCTION public.checkout_order_atomic_impl(jsonb) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.checkout_order_atomic_impl(jsonb) FROM anon;
    REVOKE ALL ON FUNCTION public.checkout_order_atomic_impl(jsonb) FROM authenticated;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.checkout_order_atomic(p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF coalesce(jsonb_typeof(p_payload->'items'), 'null') <> 'array'
     OR jsonb_array_length(coalesce(p_payload->'items', '[]'::jsonb)) = 0 THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error', 'Keranjang kosong: pesanan harus memiliki minimal satu item.'
    );
  END IF;

  RETURN public.checkout_order_atomic_impl(p_payload);
END;
$$;

REVOKE ALL ON FUNCTION public.checkout_order_atomic(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.checkout_order_atomic(jsonb) TO anon, authenticated;

-- ----------------------------------------------------------------------------
-- Verifikasi (jalankan manual, tidak otomatis)
-- ----------------------------------------------------------------------------
-- Cek tidak ada duplikat:
--   SELECT upper(btrim(invoice_number)) AS nota, count(*)
--   FROM public.purchases GROUP BY 1 HAVING count(*) > 1;
--
-- Cek guard aktif (harus mengembalikan ok=false, bukan membuat order):
--   SELECT public.checkout_order_atomic('{"items": []}'::jsonb);
