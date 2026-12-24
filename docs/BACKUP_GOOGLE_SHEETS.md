# Backup & Arsip Bulanan BrewFlow POS ke Google Sheets (gratis)

Panduan ini membuat **siklus arsip bulanan**:

1. Setiap **tanggal 1 dan 2 pukul 02:00 WIB**, script membuat backup lengkap
   semua tabel ke Google Spreadsheet baru di folder **BrewFlow Backups**.
2. **Hanya jika backup selesai tanpa error**, script memanggil RPC
   `purge_archived_monthly_data` untuk menghapus data transaksional
   **sebelum awal bulan berjalan** dari Supabase.
3. Jika backup gagal / ada tabel error, **purge tidak dijalankan** sehingga data
   tetap aman di sistem.
4. Tombol/fungsi `backupAll` manual **hanya membuat backup**, tidak menghapus data.

> Untuk data yang sangat besar (puluhan ribu transaksi), Google Sheets tetap bisa,
> tetapi backup CSV di Google Drive lebih cepat. Lihat bagian **Alternatif manual** di bawah.

---

## 0. Prasyarat database (sekali jalan)

Owner harus menjalankan file SQL berikut di **Supabase Dashboard → SQL Editor**
(jangan `supabase db push`):

```
supabase/20261224_p4_monthly_archive_purge.sql
```

File ini hanya membuat fungsi RPC `purge_archived_monthly_data` (idempotent,
tidak menghapus data saat dijalankan). Pengaman purge:

- hanya bisa dipanggil oleh karyawan aktif dengan role **Owner**;
- hanya berjalan pada **tanggal 1 atau 2 WIB**;
- wajib `p_confirm: true`;
- cutoff selalu **awal bulan berjalan (WIB)** — tidak bisa ditentukan dari client;
- shift kasir berstatus `open` tidak pernah dihapus;
- tabel master/pengaturan (menu, resep, inventori, karyawan, pelanggan, voucher,
  vendor, pengaturan toko, jadwal opname) **tidak dihapus**.

Yang dihapus (hanya baris sebelum awal bulan berjalan): `orders` +
`order_items`, `purchases` + `purchase_items`, `stock_opname_logs` +
`stock_opname_details`, `cashier_shifts` (hanya yang `closed`),
`petty_cash_transactions`, `finance_incomes`, `employee_allowance_logs`,
`shift_calibrations`, `member_redemption_logs`, `login_audit_logs`,
`whatsapp_logs`, `operational_notifications`, `restock_requests` (hanya yang
`completed`), `daily_order_counters`, dan `petty_cash_weekly_budgets` lama.

---

## 1. Siapkan akun backup

Jangan memakai akun Owner pribadi untuk script.

1. Login ke BrewFlow sebagai Owner.
2. Buka **Data Karyawan** → tambah karyawan:
   - Nama: `Backup Bot`
   - Username: `backup-bot`
   - Role: **Owner** (dibutuhkan untuk membaca `employees` & `login_audit_logs`)
   - Password: gunakan password panjang dan unik
   - Status: Aktif
3. Catat username dan password.

Jika tidak ingin membuat akun Owner, gunakan akun **Manager** dan hapus dua tabel
`employees` + `login_audit_logs` dari daftar `TABLES` di script.

---

## 2. Ambil kredensial Supabase

1. Buka **Supabase Dashboard → Project Settings → API**.
2. Catat:
   - **Project URL** — contoh `https://abcdefgh.supabase.co`
   - **anon public key**

Jangan memakai `service_role` key. Key itu bisa melewati RLS dan berbahaya jika bocor.

---

## 3. Buat Google Apps Script

1. Buka [Google Sheets](https://sheets.google.com) → buat spreadsheet kosong
   (nama bebas, misalnya `BrewFlow Backup`).
2. Menu **Extensions → Apps Script**.
3. Hapus isi `Code.gs`, lalu tempel seluruh isi file:
   `scripts/google-apps-script/BrewFlowBackup.gs`
4. Simpan (Ctrl/Cmd + S).

---

## 4. Isi Script Properties

Di Apps Script:

1. Klik **Project Settings** (ikon gerigi).
2. Bagian **Script Properties** → **Add script property**:

| Property | Nilai |
|---|---|
| `SUPABASE_URL` | `https://<project-ref>.supabase.co` |
| `SUPABASE_ANON_KEY` | anon public key |
| `BACKUP_USERNAME` | `backup-bot` |
| `BACKUP_PASSWORD` | password akun backup |
| `RETENTION_DAYS` | `365` (opsional, jumlah hari file backup disimpan di Drive) |
| `ENABLE_MONTHLY_PURGE` | `true` (opsional; isi `false` bila hanya ingin backup tanpa hapus data) |

3. Klik **Save script properties**.
4. Buka **Project Settings → Time zone**, pilih **Asia/Jakarta (WIB)**.

---

## 5. Jalankan setup

1. Di editor Apps Script, pilih fungsi **`setup`**.
2. Klik **Run**.
3. Setujui izin Google (Drive + Spreadsheet).
4. Jika berhasil, akan muncul:
   - Folder **BrewFlow Backups** di Google Drive
   - Dua trigger bulanan: **tanggal 1 dan 2 pukul 02:00 WIB**
     (timezone project diset `Asia/Jakarta`)

Trigger lama (harian) otomatis dihapus oleh `setup`. Setelah itu jalankan
**`testLogin`** untuk memastikan koneksi dan jumlah data.

---

## 6. Tes backup manual

Pilih fungsi **`backupAll`** → **Run**.

Akan dibuat spreadsheet baru di folder **BrewFlow Backups** dengan nama:

```
BrewFlow Backup 2026-12-07 1430
```

Isinya:

- Satu tab per tabel (`menus`, `menu_recipes`, `inventory_items`, `orders`, dst.)
- Tab `_info` berisi waktu backup, jumlah baris, dan error (jika ada)

Backup lama otomatis dipindahkan ke Trash setelah `RETENTION_DAYS` hari.
Fungsi manual `backupAll` / menu **Backup sekarang** tidak menghapus data Supabase.

### Tes siklus bulanan (tanggal 1 atau 2 WIB)

Pilih fungsi **`monthlyArchiveAndPurge`** → **Run** (atau menu
**BrewFlow → Backup + purge bulanan (tgl 1-2)**), lalu cek:

- Di luar tanggal 1/2 WIB: fungsi mengembalikan `skipped: true` dan tidak
  membuat backup maupun menghapus data.
- Pada tanggal 1/2 WIB: backup dibuat tanpa error, lalu RPC purge dipanggil.
  Tab `_info` akan mendapat baris tambahan **Purge arsip bulanan = BERHASIL**
  beserta cutoff dan jumlah baris per tabel yang dihapus.
- Jika ada tabel backup yang error, hasil berisi `purged: false` dan tidak ada
  data Supabase yang dihapus.

---

## 7. Cek hasil

Buka folder **BrewFlow Backups** di Google Drive. Pastikan:

- Spreadsheet terbaru ada.
- Tab `menus` berisi menu terkini.
- Tab `_info` tidak berisi `ERROR`.
- Untuk backup tanggal 1/2, tab `_info` juga mencatat status purge.

Jika ada `ERROR` pada tabel tertentu, biasanya karena akun backup tidak punya role
yang cukup. Gunakan role Owner atau hapus tabel tersebut dari `TABLES`.
Pada tanggal 1/2, backup yang error akan **membatalkan purge** (data tetap aman);
perbaiki error lalu jalankan ulang `monthlyArchiveAndPurge`.

---

## 7b. Kirim analisa laporan bulanan ke Owner (email)

Di aplikasi, buka **Laporan Bulanan Store** sebagai Owner (role tertinggi /
superadmin operasional), lalu klik **Kirim Analisa ke Owner**. Ringkasan
analisa (P&L, petty cash, arus kas, metode bayar, stok & opname) dikirim ke
email Owner aktif yang terdaftar di Data Karyawan melalui endpoint
`/api/send-report-email` (Vercel serverless, memakai `GMAIL_USER` +
`GMAIL_APP_PASSWORD` atau `RESEND_API_KEY` yang sama dengan notifikasi login).

- Penerima selalu di-resolve server dari database (bukan dari input browser).
- Hanya sesi aktif dengan role **Owner** yang diizinkan; role lain ditolak 403.
- Role `manager`, `head_barista`, dan `cashier` tidak melihat tombolnya.

---

## 8. Restore dari backup

Backup ini berbentuk spreadsheet, bukan file SQL. Untuk restore:

1. Buka tab tabel yang ingin dikembalikan.
2. **File → Download → CSV** (atau copy langsung).
3. Di Supabase **Table Editor**, import CSV ke tabel yang sesuai.
4. Untuk `menus`/`menu_recipes`, pastikan ID kategori dan inventori masih cocok.
   Jika database di-reset total, restore `categories` dan `inventory_items` lebih dulu.

> Untuk restore penuh setelah database rusak, cara paling aman adalah meminta
> bantuan developer karena urutan foreign key harus benar.

---

## Alternatif manual (tanpa script)

Kalau belum ingin memasang Apps Script:

1. Supabase Dashboard → **Table Editor**.
2. Pilih tabel → tombol **Export** → **CSV**.
3. Buka Google Sheets → **File → Import → Upload**.
4. Ulangi untuk tabel penting: `menus`, `menu_recipes`, `inventory_items`,
   `orders`, `order_items`, `customers`, `purchases`, `purchase_items`.

Cara ini tidak otomatis dan mudah terlupa. Apps Script lebih disarankan.

---

## Troubleshooting

### `Login HTTP 404: PGRST125 Invalid path specified in request URL`

Penyebab hampir selalu `SUPABASE_URL` salah. Nilai yang benar **hanya**:

```
https://<project-ref>.supabase.co
```

Contoh benar:

```
https://zqyzsaxmirnmfdnkeebo.supabase.co
```

Yang **salah**:

```
https://zqyzsaxmirnmfdnkeebo.supabase.co/rest/v1
https://supabase.com/dashboard/project/zqyzsaxmirnmfdnkeebo
https://zqyzsaxmirnmfdnkeebo.supabase.co/
"https://zqyzsaxmirnmfdnkeebo.supabase.co"
```

Perbaiki di **Script Properties → SUPABASE_URL**, simpan, lalu jalankan `setup` lagi.
Script versi terbaru sudah otomatis membuang spasi, tanda kutip, trailing slash,
dan `/rest/v1` yang tidak sengaja ikut tersalin.

### `Login gagal: Username atau kata sandi tidak sesuai`

- Pastikan akun backup aktif.
- Coba login akun tersebut lewat aplikasi BrewFlow.
- Jika salah 5 kali, akun terkunci 15 menit.

### `purge_archived_monthly_data HTTP 404` / `Could not find the function`

File `supabase/20261224_p4_monthly_archive_purge.sql` belum dijalankan di
Supabase SQL Editor. Jalankan file tersebut (idempotent), lalu ulangi.

### `Purge ditolak: Purge hanya boleh dijalankan pada tanggal 1 atau 2 (WIB)`

Normal jika trigger/tes dijalankan di luar tanggal 1 atau 2 WIB. RPC sengaja
menolak agar data tidak terhapus di luar jadwal. Tidak ada data yang dihapus.

### `Purge ditolak: Hanya Owner aktif ...`

Akun `BACKUP_USERNAME` harus memiliki role **Owner** dan status Aktif, atau
sesinya sudah kedaluwarsa.

### `permission denied` pada tabel tertentu

Akun backup belum punya role yang cukup. Gunakan role Owner, atau hapus tabel
tersebut dari daftar `TABLES`.

### `column ... does not exist` saat backup

Versi lama script memakai kolom `id`/`created_at` yang tidak ada di beberapa tabel:

- `daily_order_counters` → kolom kuncinya `order_date`
- `employee_allowance_quotas` → kolom kuncinya `employee_id`
- `login_audit_logs` → kolom waktunya `logged_in_at`

Copy ulang **`scripts/google-apps-script/BrewFlowBackup.gs` versi terbaru**,
lalu jalankan `backupAll` lagi. Tidak perlu mengubah database.

### `employees: permission denied for table app_sessions`

Ini bug policy lama. Script versi terbaru membaca karyawan lewat RPC
`get_all_employees_for_owner` (bukan SELECT langsung), jadi backup tetap jalan.
Untuk memperbaiki policy-nya secara permanen, jalankan
`supabase/fix_pos_rpc_and_employee_rls.sql` (PR #5).

---

## Catatan keamanan

- Script memakai **anon key + login username/password**; tidak memakai service role.
- Password disimpan di **Script Properties**, bukan di dalam kode.
- Batasi akses spreadsheet dan Apps Script hanya ke akun Google Owner.
- Jangan bagikan link folder **BrewFlow Backups** ke publik.
- Aktifkan 2FA di akun Google yang menjalankan script.
- Penghapusan data hanya terjadi pada tanggal 1/2 WIB, hanya oleh role Owner,
  hanya setelah backup selesai tanpa error. Simpan minimal satu backup sebelum
  menjalankan purge manual.
- Jika akun backup tidak dipakai lagi, nonaktifkan di menu Data Karyawan dan
  jalankan **Revoke semua sesi**.
