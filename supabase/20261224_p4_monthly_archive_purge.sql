-- ============================================================================
-- P4 MONTHLY ARCHIVE PURGE (ARSIP BULANAN GOOGLE SHEETS)
-- ============================================================================
-- Jalankan manual di Supabase Dashboard -> SQL Editor (JANGAN `supabase db push`).
-- Aman dijalankan berulang (idempotent). Tidak menghapus data saat script ini
-- dijalankan; hanya membuat/memperbarui fungsi RPC purge.
--
-- Tujuan:
--   Menghapus data transaksional bulan-bulan sebelumnya SETELAH Apps Script
--   (scripts/google-apps-script/BrewFlowBackup.gs) selesai membuat backup
--   Google Sheets tanpa error.
--
-- Pengaman berlapis:
--   1. Hanya bisa dipanggil oleh karyawan aktif dengan role `owner`.
--   2. Hanya mengizinkan eksekusi pada tanggal 1 atau 2 (WIB / Asia/Jakarta).
--   3. Wajib p_confirm = true.
--   4. Cutoff selalu awal bulan berjalan (WIB); tidak menerima tanggal dari client.
--   5. Shift kasir yang masih `open` tidak pernah dihapus.
--   6. Tabel master/pengaturan (menu, resep, inventori, karyawan, pelanggan,
--      voucher, vendor, pengaturan toko, jadwal opname) TIDAK dihapus.
--   7. Memasang `app.allow_order_archive = 'on'` hanya selama penghapusan
--      orders, lalu mengembalikannya, agar trigger anti-hapus order tetap aman.
--
-- Panggilan dari Apps Script:
--   POST /rest/v1/rpc/purge_archived_monthly_data
--   body: {"p_confirm": true}
--   header x-client-info: brewflow-backup; bf-sess=<session_token owner>
-- ============================================================================

CREATE OR REPLACE FUNCTION public.purge_archived_monthly_data(
  p_confirm boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role text;
  v_today date;
  v_month_start_date date;
  v_cutoff timestamptz;
  v_deleted jsonb := '{}'::jsonb;
  v_count integer := 0;
  v_total bigint := 0;
BEGIN
  -- 1. Hanya Owner aktif yang boleh memanggil
  v_role := public.get_current_employee_role();
  IF v_role IS DISTINCT FROM 'owner' THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error', 'Hanya Owner aktif yang dapat menjalankan purge arsip bulanan.'
    );
  END IF;

  -- 2. Konfirmasi eksplisit
  IF p_confirm IS NOT TRUE THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error', 'Konfirmasi purge diperlukan (p_confirm: true).'
    );
  END IF;

  -- 3. Jendela tanggal 1-2 WIB
  v_today := (now() AT TIME ZONE 'Asia/Jakarta')::date;
  IF EXTRACT(DAY FROM v_today)::integer NOT IN (1, 2) THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error', format(
        'Purge hanya boleh dijalankan pada tanggal 1 atau 2 (WIB). Tanggal sekarang: %s.',
        to_char(v_today, 'YYYY-MM-DD')
      ),
      'today', to_char(v_today, 'YYYY-MM-DD')
    );
  END IF;

  -- 4. Cutoff = awal bulan berjalan pukul 00:00 WIB
  v_month_start_date := date_trunc('month', now() AT TIME ZONE 'Asia/Jakarta')::date;
  v_cutoff := (v_month_start_date::timestamp AT TIME ZONE 'Asia/Jakarta');

  -- 5. Pesanan + item pesanan (trigger anti-hapus dibuka lokal lalu ditutup lagi)
  IF to_regclass('public.orders') IS NOT NULL THEN
    IF to_regclass('public.order_items') IS NOT NULL THEN
      DELETE FROM public.order_items oi
      USING public.orders o
      WHERE oi.order_id = o.id
        AND o.created_at < v_cutoff;
      GET DIAGNOSTICS v_count = ROW_COUNT;
      v_deleted := v_deleted || jsonb_build_object('order_items', v_count);
      v_total := v_total + v_count;
    END IF;

    PERFORM set_config('app.allow_order_archive', 'on', true);
    DELETE FROM public.orders
    WHERE created_at < v_cutoff;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    v_deleted := v_deleted || jsonb_build_object('orders', v_count);
    v_total := v_total + v_count;
    PERFORM set_config('app.allow_order_archive', '', true);
  END IF;

  -- 6. Pembelian + item pembelian
  IF to_regclass('public.purchases') IS NOT NULL THEN
    IF to_regclass('public.purchase_items') IS NOT NULL THEN
      DELETE FROM public.purchase_items pi
      USING public.purchases p
      WHERE pi.purchase_id = p.id
        AND p.purchase_date < v_cutoff;
      GET DIAGNOSTICS v_count = ROW_COUNT;
      v_deleted := v_deleted || jsonb_build_object('purchase_items', v_count);
      v_total := v_total + v_count;
    END IF;

    DELETE FROM public.purchases
    WHERE purchase_date < v_cutoff;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    v_deleted := v_deleted || jsonb_build_object('purchases', v_count);
    v_total := v_total + v_count;
  END IF;

  -- 7. Stock opname (log + detail)
  IF to_regclass('public.stock_opname_logs') IS NOT NULL THEN
    IF to_regclass('public.stock_opname_details') IS NOT NULL THEN
      DELETE FROM public.stock_opname_details d
      USING public.stock_opname_logs l
      WHERE d.opname_log_id = l.id
        AND l.completed_at < v_cutoff;
      GET DIAGNOSTICS v_count = ROW_COUNT;
      v_deleted := v_deleted || jsonb_build_object('stock_opname_details', v_count);
      v_total := v_total + v_count;
    END IF;

    DELETE FROM public.stock_opname_logs
    WHERE completed_at < v_cutoff;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    v_deleted := v_deleted || jsonb_build_object('stock_opname_logs', v_count);
    v_total := v_total + v_count;
  END IF;

  -- 8. Shift kasir yang sudah ditutup (shift `open` dilindungi)
  IF to_regclass('public.cashier_shifts') IS NOT NULL THEN
    DELETE FROM public.cashier_shifts
    WHERE started_at < v_cutoff
      AND status = 'closed';
    GET DIAGNOSTICS v_count = ROW_COUNT;
    v_deleted := v_deleted || jsonb_build_object('cashier_shifts', v_count);
    v_total := v_total + v_count;
  END IF;

  -- 9. Petty cash, pemasukan manual, jatah karyawan, kalibrasi shift
  IF to_regclass('public.petty_cash_transactions') IS NOT NULL THEN
    DELETE FROM public.petty_cash_transactions
    WHERE transaction_date < v_cutoff;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    v_deleted := v_deleted || jsonb_build_object('petty_cash_transactions', v_count);
    v_total := v_total + v_count;
  END IF;

  IF to_regclass('public.finance_incomes') IS NOT NULL THEN
    DELETE FROM public.finance_incomes
    WHERE income_date < v_cutoff;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    v_deleted := v_deleted || jsonb_build_object('finance_incomes', v_count);
    v_total := v_total + v_count;
  END IF;

  IF to_regclass('public.employee_allowance_logs') IS NOT NULL THEN
    DELETE FROM public.employee_allowance_logs
    WHERE consumed_at < v_cutoff;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    v_deleted := v_deleted || jsonb_build_object('employee_allowance_logs', v_count);
    v_total := v_total + v_count;
  END IF;

  IF to_regclass('public.shift_calibrations') IS NOT NULL THEN
    DELETE FROM public.shift_calibrations
    WHERE created_at < v_cutoff;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    v_deleted := v_deleted || jsonb_build_object('shift_calibrations', v_count);
    v_total := v_total + v_count;
  END IF;

  -- 10. Riwayat membership, audit login, log WhatsApp, notifikasi
  IF to_regclass('public.member_redemption_logs') IS NOT NULL THEN
    DELETE FROM public.member_redemption_logs
    WHERE redeemed_at < v_cutoff;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    v_deleted := v_deleted || jsonb_build_object('member_redemption_logs', v_count);
    v_total := v_total + v_count;
  END IF;

  IF to_regclass('public.login_audit_logs') IS NOT NULL THEN
    DELETE FROM public.login_audit_logs
    WHERE logged_in_at < v_cutoff;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    v_deleted := v_deleted || jsonb_build_object('login_audit_logs', v_count);
    v_total := v_total + v_count;
  END IF;

  IF to_regclass('public.whatsapp_logs') IS NOT NULL THEN
    DELETE FROM public.whatsapp_logs
    WHERE sent_at < v_cutoff;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    v_deleted := v_deleted || jsonb_build_object('whatsapp_logs', v_count);
    v_total := v_total + v_count;
  END IF;

  IF to_regclass('public.operational_notifications') IS NOT NULL THEN
    DELETE FROM public.operational_notifications
    WHERE created_at < v_cutoff;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    v_deleted := v_deleted || jsonb_build_object('operational_notifications', v_count);
    v_total := v_total + v_count;
  END IF;

  -- 11. Restock request yang sudah selesai (pending/ordered tetap disimpan)
  IF to_regclass('public.restock_requests') IS NOT NULL THEN
    DELETE FROM public.restock_requests
    WHERE created_at < v_cutoff
      AND status = 'completed';
    GET DIAGNOSTICS v_count = ROW_COUNT;
    v_deleted := v_deleted || jsonb_build_object('restock_requests', v_count);
    v_total := v_total + v_count;
  END IF;

  -- 12. Counter nomor order harian & anggaran petty cash mingguan lama
  IF to_regclass('public.daily_order_counters') IS NOT NULL THEN
    DELETE FROM public.daily_order_counters
    WHERE order_date < v_month_start_date;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    v_deleted := v_deleted || jsonb_build_object('daily_order_counters', v_count);
    v_total := v_total + v_count;
  END IF;

  IF to_regclass('public.petty_cash_weekly_budgets') IS NOT NULL THEN
    DELETE FROM public.petty_cash_weekly_budgets
    WHERE week_end < v_month_start_date;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    v_deleted := v_deleted || jsonb_build_object('petty_cash_weekly_budgets', v_count);
    v_total := v_total + v_count;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'executed_at', to_char(now() AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD"T"HH24:MI:SS'),
    'today', to_char(v_today, 'YYYY-MM-DD'),
    'cutoff', to_char(v_cutoff AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD"T"HH24:MI:SS'),
    'deleted', v_deleted,
    'total_deleted', v_total
  );
EXCEPTION
  WHEN OTHERS THEN
    -- Transaksi di-rollback otomatis saat exception keluar dari fungsi,
    -- jadi tidak ada penghapusan setengah jalan.
    RETURN jsonb_build_object('ok', false, 'error', SQLERRM, 'sqlstate', SQLSTATE);
END;
$$;

-- Role anon/authenticated perlu izin eksekusi RPC; otorisasi tetap di dalam fungsi.
REVOKE ALL ON FUNCTION public.purge_archived_monthly_data(boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.purge_archived_monthly_data(boolean) TO anon, authenticated;

-- ============================================================================
-- Verifikasi manual (tidak dijalankan otomatis):
-- ============================================================================
-- SELECT proname, prosecdef
-- FROM pg_proc
-- WHERE proname = 'purge_archived_monthly_data';
--
-- SELECT grantee, privilege_type
-- FROM information_schema.routine_privileges
-- WHERE routine_name = 'purge_archived_monthly_data';
-- ============================================================================
