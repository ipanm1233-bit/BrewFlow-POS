# Backup BrewFlow POS ke Google Sheets (gratis)

Panduan ini membuat **backup otomatis harian** dari Supabase ke Google Spreadsheet.
Script hanya **membaca** data (SELECT), tidak pernah mengubah atau menghapus data di Supabase.

> Untuk data yang sangat besar (puluhan ribu transaksi), Google Sheets tetap bisa,
> tetapi backup CSV di Google Drive lebih cepat. Lihat bagian **Alternatif manual** di bawah.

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
| `RETENTION_DAYS` | `30` (opsional, jumlah hari backup disimpan) |

3. Klik **Save script properties**.

---

## 5. Jalankan setup

1. Di editor Apps Script, pilih fungsi **`setup`**.
2. Klik **Run**.
3. Setujui izin Google (Drive + Spreadsheet).
4. Jika berhasil, akan muncul:
   - Folder **BrewFlow Backups** di Google Drive
   - Trigger harian pukul **02:00** (timezone script)

Setelah itu jalankan **`testLogin`** untuk memastikan koneksi dan jumlah data.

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

---

## 7. Cek hasil

Buka folder **BrewFlow Backups** di Google Drive. Pastikan:

- Spreadsheet hari ini ada.
- Tab `menus` berisi 34 menu.
- Tab `menu_recipes` berisi 121 resep.
- Tab `_info` tidak berisi `ERROR`.

Jika ada `ERROR` pada tabel tertentu, biasanya karena akun backup tidak punya role
yang cukup. Gunakan role Owner atau hapus tabel tersebut dari `TABLES`.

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
- Jika akun backup tidak dipakai lagi, nonaktifkan di menu Data Karyawan dan
  jalankan **Revoke semua sesi**.
