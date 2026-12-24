# Checklist SQL Supabase untuk Pemilik

Semua perubahan database BrewFlow POS dilakukan **manual oleh Owner** di
Supabase Dashboard -> **SQL Editor**. Jangan pakai `service_role`, jangan
`supabase db push`. Semua script di bawah **idempotent** (aman dijalankan
berulang), kecuali disebutkan lain.

## 0. Sebelum mulai

1. Pastikan branch/PR sudah di-merge ke `main`:
   - PR #9 (shift & petty cash) — sudah berisi perbaikan rekonsiliasi kas.
   - PR #10 (arus kas & integritas nota) — berisi `20261209_p1_finance_integrity.sql`.
   - PR #11 (pemasukan Supabase + laporan rentang tanggal) — berisi
     `20261209_p2_finance_incomes.sql` dan `20261210_p3_report_range_indexes.sql`.
2. Buka Supabase -> SQL Editor, lalu jalankan **satu per satu** sesuai urutan.
3. Setelah tiap script, cek bagian **Verifikasi** di bawah.

## 1. Urutan menjalankan

| # | File | Untuk apa | Wajib? |
|---|---|---|---|
| 1 | `supabase/add_performance_indexes.sql` | Index katalog, order, pembelian, opname. Mencegah timeout 544. | Ya, kalau belum pernah |
| 2 | `supabase/fix_pos_rpc_and_employee_rls.sql` | Guard RPC checkout (tidak bisa order kosong) + RLS karyawan. | Ya |
| 3 | `supabase/20261209_p1_finance_integrity.sql` | Unique index nomor nota + guard keranjang kosong. | Ya, setelah langkah 2 |
| 4 | `supabase/20261209_p2_finance_incomes.sql` | Tabel `finance_incomes` + RLS (pemasukan manual). | Ya |
| 5 | `supabase/20261210_p3_report_range_indexes.sql` | Index `purchases.paid_at` & `payment_status` untuk laporan. | Ya |
| 6 | `supabase/20261211_p3_inventory_prep_components.sql` | Tabel relasi item prep -> bahan induk (stok prep tidak terpecah). | Ya, opsional (aplikasi tetap jalan tanpa tabel ini) |
| 7 | `supabase/20261224_p4_monthly_archive_purge.sql` | RPC purge arsip bulanan (dipanggil Apps Script tanggal 1/2 WIB setelah backup sukses). | Ya, untuk siklus backup + hapus bulanan |

Catatan: kalau langkah 1 dan 2 sudah pernah dijalankan sebelumnya, boleh
dilewati. Langkah 3–5 **baru** dan belum ada di database Anda.

Penting: kalau `20261209_p2_finance_incomes.sql` sudah pernah dijalankan **sebelum**
GRANT ditambahkan, cukup jalankan satu baris ini sekali:

```sql
grant select, insert, update, delete on public.finance_incomes to anon, authenticated;
```

## 2. Sebelum langkah 3: cek nomor nota duplikat

Unique index bisa gagal kalau sudah ada nota ganda. Jalankan dulu:

```sql
select upper(btrim(invoice_number)) as nota, count(*) as jumlah
from public.purchases
where invoice_number is not null and btrim(invoice_number) <> ''
group by 1
having count(*) > 1
order by jumlah desc;
```

- **Hasil kosong** -> lanjut jalankan `20261209_p1_finance_integrity.sql`.
- **Ada hasil** -> rapikan dulu di menu Pembelian (gabungkan/hapus yang dobel),
  lalu jalankan ulang query ini sampai kosong. Script juga akan berhenti dengan
  pesan jelas kalau masih ada duplikat.

## 3. Verifikasi setelah semua script

### 3.1 Tabel & kolom

```sql
-- Harus mengembalikan 'finance_incomes'
select to_regclass('public.finance_incomes') as tabel_pemasukan;

-- Harus muncul paid_at, payment_status, due_date
select column_name
from information_schema.columns
where table_schema = 'public' and table_name = 'purchases'
  and column_name in ('paid_at', 'payment_status', 'due_date')
order by column_name;
```

### 3.2 Index penting

```sql
select tablename, indexname
from pg_indexes
where schemaname = 'public'
  and indexname in (
    'orders_created_at_idx',
    'purchases_purchase_date_idx',
    'purchases_paid_at_idx',
    'purchases_payment_status_idx',
    'petty_cash_transactions_date_idx',
    'employee_allowance_logs_consumed_idx',
    'stock_opname_logs_completed_at_idx',
    'finance_incomes_income_date_idx',
    'purchases_invoice_number_unique'
  )
order by tablename, indexname;
```

Harus muncul **9 baris**.

### 3.3 RLS pemasukan manual

```sql
select policyname, cmd
from pg_policies
where schemaname = 'public' and tablename = 'finance_incomes'
order by policyname;
```

Harus ada 4 policy: `Staff read finance_incomes` (SELECT),
`Owner insert/update/delete finance_incomes`.

### 3.3b Izin tabel pemasukan manual

Policy RLS tidak cukup tanpa `GRANT`. Tabel yang dibuat lewat SQL Editor bisa
gagal dengan `permission denied for table finance_incomes` (kode 42501).

```sql
select grantee, privilege_type
from information_schema.role_table_grants
where table_schema = 'public' and table_name = 'finance_incomes'
  and grantee in ('anon', 'authenticated')
order by grantee, privilege_type;
```

Harus muncul 8 baris (4 privilege × 2 role). Kalau kosong, jalankan:

```sql
grant select, insert, update, delete on public.finance_incomes to anon, authenticated;
```

### 3.3c Izin & policy tabel bahan prep

Setelah menjalankan `20261211_p3_inventory_prep_components.sql`, cek izinnya:

```sql
select grantee, privilege_type
from information_schema.role_table_grants
where table_schema = 'public' and table_name = 'inventory_prep_components'
  and grantee in ('anon', 'authenticated')
order by grantee, privilege_type;
```

Harus muncul 8 baris (4 privilege × 2 role). Lalu cek policy:

```sql
select policyname, cmd
from pg_policies
where schemaname = 'public' and tablename = 'inventory_prep_components';
```

Harus ada 2 policy: `Staff read inventory_prep_components` (SELECT) dan
`Manager/Owner manage inventory_prep_components` (ALL).

Kalau kosong, jalankan ulang:

```sql
grant select, insert, update, delete on public.inventory_prep_components to anon, authenticated;
```

### 3.3d Verifikasi RPC purge arsip bulanan

Setelah menjalankan `20261224_p4_monthly_archive_purge.sql`, cek fungsi dan izinnya:

```sql
select proname, prosecdef as security_definer
from pg_proc
where proname = 'purge_archived_monthly_data';

select grantee, privilege_type
from information_schema.routine_privileges
where routine_name = 'purge_archived_monthly_data'
order by grantee, privilege_type;
```

- `security_definer` harus `true`.
- Izin `EXECUTE` harus ada untuk `anon` dan `authenticated` (otorisasi Owner,
  tanggal 1/2 WIB, dan konfirmasi dicek di dalam fungsi).

Jangan menguji purge di tanggal selain 1/2 karena RPC akan menolak (normal).
Uji alur lengkap dari Apps Script: `monthlyArchiveAndPurge` (lihat
`docs/BACKUP_GOOGLE_SHEETS.md`).

### 3.4 Uji laporan rentang tanggal

Ganti tanggal sesuai kebutuhan:

```sql
-- Omzet November 2026 (contoh: harus ratusan order)
select count(*) as jumlah_order, sum(total_amount) as omzet
from public.orders
where created_at >= '2026-11-01T00:00:00+07:00'
  and created_at <= '2026-11-30T23:59:59+07:00';

-- Kas keluar Desember 2026 (berdasarkan tanggal bayar)
select count(*) as jumlah_bayar, sum(total_cost) as kas_keluar
from public.purchases
where paid_at >= '2026-12-01T00:00:00+07:00'
  and paid_at <= '2026-12-31T23:59:59+07:00';
```

Bandingkan angka ini dengan modal **Laporan Bulanan Store** di aplikasi. Kalau
sama (atau selisihnya bisa dijelaskan), query rentang sudah benar.

## 4. Setelah SQL dijalankan

1. Buka aplikasi, login sebagai Owner.
2. Buka **Laporan Bulanan Store**, pilih bulan lama (mis. 3–12 bulan ke belakang).
3. Pastikan banner “Memuat seluruh transaksi periode ini dari database…” hilang.
4. Tambah satu pemasukan manual (mis. kategori `pendapatan_lainnya`), lalu buka
   di perangkat/browser lain — harus muncul dalam ±30 detik.
5. Kalau `finance_incomes` belum dibuat, input tetap tersimpan lokal, tetapi
   tidak muncul di perangkat lain. Ini tanda SQL langkah 4 belum jalan.

## 5. Yang belum perlu dijalankan

- `supabase/20261127_p0_atomic_pos_and_rls.sql` — **jangan dijalankan** (belum
  disetujui).
- `supabase/reset_*.sql`, `seed_*.sql` — hanya untuk setup toko baru.
- `supabase/menu_images_storage.sql` — sudah dijalankan saat setup foto menu.
