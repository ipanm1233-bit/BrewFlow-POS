# Laporan Keuangan Lintas Periode & Pemasukan Manual

Dokumen ini menjelaskan dua fondasi baru supaya laporan 3, 6, dan 12 bulan bisa
dipercaya: **pemasukan manual disimpan di Supabase** dan **laporan mengambil data
per rentang tanggal**, bukan dari batas hydration aplikasi.

## 1. Mengapa perlu

Hydration aplikasi membatasi jumlah baris agar tidak membebani Supabase:

- `orders` maksimal 1.000 baris
- `purchases` maksimal 500 baris
- `order_items` maksimal 5.000 baris
- `purchase_items` maksimal 2.000 baris

Batas ini wajar untuk operasional harian, tetapi membuat laporan 3/6/12 bulan
**under-count**: transaksi lama tidak ikut terambil, sehingga omzet dan beban
tampak lebih kecil dari sebenarnya.

Selain itu, pemasukan non-penjualan (investor, modal, catering, dll) sebelumnya
hanya tersimpan di `localStorage` perangkat. Data hilang saat cache dibersihkan
dan tidak muncul di perangkat lain.

## 2. Pemasukan manual sekarang di Supabase

Tabel baru: `public.finance_incomes`.

| Kolom | Keterangan |
|---|---|
| `id` | uuid dari database |
| `category` | `investor`, `tambahan_modal`, `catering_event`, `penjualan_biji_merch`, `sewa_tempat_kolaborasi`, `pendapatan_lainnya` |
| `source_name` | nama pemberi dana / sumber |
| `reference_number` | unik, case-insensitive |
| `amount` | nominal (>= 0) |
| `payment_method` | `cash`, `transfer`, `qris`, `debit` |
| `income_date` | tanggal pemasukan |
| `recorded_by_name` | pencatat |

Perilaku aplikasi:

- Saat Owner menambah pemasukan, data disimpan ke Supabase lebih dulu; ID database
  yang dipakai. Kalau offline / script SQL belum dijalankan, data tetap tersimpan
  lokal (tidak ada input yang hilang).
- Pemasukan baru langsung muncul di perangkat lain melalui polling operasional.
- Catatan lama yang masih lokal (ID `inc-...`) tetap ditampilkan dan tidak dihapus.
- Hapus/edit hanya untuk role Owner, sama seperti aturan aplikasi sebelumnya.

## 3. Laporan mengambil data per rentang tanggal

`src/services/financeReportService.ts` mengambil data langsung dari Supabase
untuk satu periode:

- `orders` + `order_items` berdasarkan `created_at`
- `purchases` + `purchase_items` berdasarkan **dua sisi**:
  - `purchase_date` di dalam periode (beban akrual), dan
  - `paid_at` di dalam periode (kas keluar, termasuk tempo bulan lalu yang baru dibayar)
- `finance_incomes` berdasarkan `income_date`
- `petty_cash_transactions` berdasarkan `transaction_date`
- `petty_cash_weekly_budgets` berdasarkan `week_start` (termasuk minggu yang
  mulai sampai 7 hari sebelum tanggal 1)
- `employee_allowance_logs` berdasarkan `consumed_at`
- `stock_opname_logs` + `stock_opname_details` berdasarkan `completed_at`

Semua query dipaginasi 1.000 baris sampai habis (batas keras 50.000 baris per
tabel per periode). Modal **Laporan Bulanan Store** memakai data ini; kalau gagal
(misalnya offline), modal menampilkan peringatan dan memakai data lokal sebagai
fallback.

## 4. Tindakan manual pemilik

Urutan SQL ada di `docs/SUPABASE_OWNER_SQL_CHECKLIST.md`. Minimal untuk fitur
ini jalankan `supabase/20261209_p2_finance_incomes.sql` dan
`supabase/20261210_p3_report_range_indexes.sql` di Supabase SQL Editor. Kedua
script aman dijalankan berulang. Setelah itu:

1. Buka Laporan Bulanan Store dan pilih bulan lama.
2. Pastikan banner “Memuat seluruh transaksi periode ini dari database…” hilang.
3. Bandingkan total omzet dengan rekap manual bila perlu.

## 5. Batas yang masih ada

- `financeActivityLogs` (log edit/hapus keuangan) masih tersimpan lokal.
- Neraca, Laporan Perubahan Ekuitas, klasifikasi arus kas, dan jurnal umum belum
  tersedia. Laporan ini masih laporan manajemen, belum setara SAK EMKM penuh.
