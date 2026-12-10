# Periode Laporan & Arus Kas (Akrual vs Kas)

Dokumen ini menjelaskan **tanggal mana yang dipakai** oleh laporan keuangan BrewFlow,
supaya angka Laba Rugi dan Arus Kas tidak tertukar.

## Ringkasan aturan

| Laporan | Dasar tanggal | Arti |
|---|---|---|
| Laba Rugi / Beban | `purchase_date` | Beban diakui saat nota/transaksi terjadi (akrual). |
| Arus Kas keluar | `paid_at` (fallback `purchase_date`) | Uang dianggap keluar saat benar-benar dibayar. |
| Pembelian tempo belum lunas | tidak masuk kas | Tetap masuk beban, tetapi **tidak** mengurangi kas. |
| Petty Cash | `transaction_date` | Uang keluar saat kasir membelanjakan. |
| Penjualan POS | `orders.created_at` | Omzet diakui saat order selesai. |

## Contoh: pengeluaran November dibayar Desember

- Nota: 20 November, Rp 300.000, tempo.
- Dibayar: 5 Desember.

Hasil di BrewFlow:

- **Laba Rugi November**: beban Rp 300.000 (akrual).
- **Arus Kas November**: tidak ada kas keluar untuk nota ini.
- **Arus Kas Desember**: kas keluar Rp 300.000 (saat `paid_at`).

Ini standar yang benar: beban mengikuti periode terjadinya, kas mengikuti periode pembayaran.

## Data lama tanpa `paid_at`

Sebagian pembelian lama tidak punya `paid_at` (di data live: 250 dari 266 pembelian
lunas). Untuk data seperti ini sistem memakai `purchase_date` sebagai fallback, supaya
angka kas tidak hilang. Pembelian baru selalu mengisi `paid_at` saat ditandai lunas.

## Petty Cash tidak dihitung dua kali

Saat Owner mengonfirmasi pengeluaran Petty Cash, sistem membuat satu baris pembelian
otomatis dengan nomor nota = `reference_number` petty cash. Karena itu, laporan bulanan:

1. mengeluarkan pembelian ber-nomor petty cash dari rekap pembelian, dan
2. menghitungnya sekali lewat ringkasan Petty Cash.

Sebelum perbaikan, keduanya dijumlahkan sehingga beban dan kas keluar bulanan
**lebih besar dari seharusnya**.

## Perubahan terkait

- `src/utils/financeAnalytics.ts` — `totalCashOutflow` memakai `paid_at`; tambah
  `totalPurchaseAccrual` dan `unpaidPurchaseTotal`.
- `src/utils/excelExport.ts` — laporan bulanan tidak menghitung petty cash dua kali
  dan memakai `paid_at` untuk arus kas.
- `supabase/20261209_p1_finance_integrity.sql` — unique index nomor nota + guard
  keranjang kosong pada RPC checkout.

## Catatan untuk akuntan

Laporan ini masih **manajemen**, belum setara SAK EMKM penuh: belum ada Neraca,
Laporan Perubahan Ekuitas, klasifikasi arus kas operasi/investasi/pendanaan, jurnal
umum, dan akuntansi PPN formal. Angka Laba Rugi dan Arus Kas sudah dipisahkan
basisnya, tetapi belum menjadi laporan keuangan resmi.
