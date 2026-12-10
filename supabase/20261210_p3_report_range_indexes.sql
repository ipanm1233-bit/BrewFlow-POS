-- =============================================================================
-- BrewFlow POS - Index untuk laporan per rentang tanggal (idempotent)
-- Jalankan di Supabase Dashboard -> SQL Editor. Aman dijalankan berulang.
--
-- Kenapa perlu:
--   Laporan 3/6/12 bulan mengambil data langsung dengan filter tanggal, bukan
--   dari hydration aplikasi. Tanpa index, query ini memindai seluruh tabel dan
--   di Supabase Free bisa memicu DbConnectionTimeout / HTTP 544.
--
-- Index lain yang dibutuhkan laporan sudah dibuat di file:
--   - suprabase/add_performance_indexes.sql  -> orders.created_at,
--     stock_opname_logs.completed_at, stock_opname_details.opname_log_id,
--     purchases.purchase_date
--   - supabase/schema_full_brewflow.sql      -> petty_cash_transactions.transaction_date,
--     employee_allowance_logs.consumed_at
--   - supabase/20261209_p2_finance_incomes.sql -> finance_incomes.income_date
-- =============================================================================

-- Kas keluar: tempo bulan lalu yang dibayar bulan ini dicari lewat paid_at.
create index if not exists purchases_paid_at_idx
  on public.purchases (paid_at desc)
  where paid_at is not null;

-- Rekap pembelian belum lunas per periode (dashboard finance).
create index if not exists purchases_payment_status_idx
  on public.purchases (payment_status, purchase_date desc);

analyze public.purchases;

-- Verifikasi: harus muncul dua baris index di bawah ini.
select schemaname, tablename, indexname
from pg_indexes
where schemaname = 'public'
  and indexname in ('purchases_paid_at_idx', 'purchases_payment_status_idx')
order by indexname;
