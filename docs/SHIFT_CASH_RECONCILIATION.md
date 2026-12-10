# Rekonsiliasi Kas Shift — Model 1 (Cash Drawer Payout)

Dokumen ini menjelaskan aturan perhitungan **Kas Seharusnya** pada laporan tutup shift
setelah perbaikan petty cash.

## Model yang dipakai

BrewFlow memakai **Model 1: Cash Drawer Payout**.

Artinya:

- Petty cash dianggap uang yang keluar dari **laci kasir**.
- Tidak ada dompet petty cash terpisah untuk rekonsiliasi shift.
- Setiap pengeluaran tunai mengurangi kas yang seharusnya ada di laci.

## Rumus

```
Kas Seharusnya = Modal Awal
               + Penjualan Tunai
               + Pemasukan Tunai Lain
               - Pengeluaran Tunai
```

Lalu:

```
Selisih = Tunai Fisik - Kas Seharusnya
```

- `0` → sesuai sistem
- negatif → kurang
- positif → lebih

## Yang dihitung sebagai Pengeluaran Tunai

Pengeluaran yang memenuhi **semua** syarat berikut:

1. Terjadi di dalam rentang jam shift (`started_at` sampai `ended_at`).
2. Berupa uang tunai.
3. Berasal dari **Kas Cafe** (laci kasir), bukan dana talang atau Owner.

Sumber data:

- **Petty cash expense** pada rentang shift.
  - Status `pending` tetap dihitung karena uangnya sudah keluar dari laci.
  - Status `rejected` tidak dihitung karena dianggap uang dikembalikan.
  - Baris yang sudah menjadi purchase (nomor referensi sama) tidak dihitung dua kali.
- **Pembelian tunai** dengan:
  - `payment_status` bukan `unpaid`,
  - metode pembayaran efektif `cash`,
  - sumber dana `kas_cafe`.

## Yang tidak dihitung

- Penjualan QRIS, debit, atau transfer.
- Pembelian transfer/QRIS/debit.
- Pembelian tunai dengan sumber dana `dana_talang` atau `owner_lain`.
- Petty cash `rejected`.
- Top-up petty cash (dianggap alokasi anggaran, bukan pengeluaran kas laci).

## Tanggal laporan harian

Laporan harian memakai **tanggal mulai shift** sebagai tanggal bisnis.

Contoh: shift mulai 7 Des pukul 14.00 dan tutup 8 Des pukul 01.00 tetap
menampilkan laporan harian tanggal **7 Des**, bukan 8 Des yang berisi nol.

## Laporan shift lama

Nilai yang sudah tersimpan di database tidak diubah otomatis. Saat membuka
**Riwayat Shift** dan mencetak ulang, aplikasi menghitung ulang:

- pengeluaran tunai pada rentang shift,
- kas seharusnya,
- selisih dan status kas.

Jadi laporan lama yang sebelumnya selalu “kurang” karena petty cash tidak
dihitung akan tampil benar saat dicetak ulang.

## Kalau status masih terlihat aneh

Periksa data berikut:

1. **Pembelian tunai dengan sumber dana Kas Cafe** yang sebenarnya dibayar
   Owner/transfer. Ubah sumber dana pembelian tersebut agar tidak mengurangi
   laci.
2. **Petty cash yang dicatat di luar jam shift**. Pengeluaran sebelum shift
   mulai atau setelah shift selesai tidak masuk hitungan shift tersebut.
3. **Petty cash yang sudah dikonfirmasi tetapi tidak punya purchase terkait**.
   Tetap dihitung untuk kas laci, tetapi perlu dicek untuk laporan keuangan.
4. **Tunai fisik yang dihitung bukan hanya isi laci** (misalnya ikut menghitung
   uang di kotak lain). Hitung hanya uang yang benar-benar ada di laci kasir.
