# Panduan Deploy & Hosting BrewFlow POS di Vercel + Supabase

Aplikasi **BrewFlow POS** menggunakan **Supabase** (PostgreSQL, Row Level Security, RPC atomik, Auth Google OAuth, dan Edge Functions) serta **Vercel** (frontend SPA + serverless API `/api/send-login-alert`).

## 1. Setup Database Supabase (Sekali Jalan & Idempoten)

1. Buka **Supabase Dashboard → SQL Editor**.
2. Jalankan seluruh isi file **`supabase/schema_full_brewflow.sql`** *(atau **`supabase/enable_realtime_notifications.sql`** untuk upgrade cepat tabel multi-perangkat & kolom WA terbaru)*.
   - File ini bersifat **standalone & idempoten** (aman dijalankan berulang pada database baru maupun lama).
   - Mencakup tabel karyawan (`employees`, `app_sessions`, `login_audit_logs`, `login_rate_limits`), katalog & transaksi (`categories`, `menus`, `menu_recipes`, `inventory_items`, `orders`, `order_items`, `daily_order_counters`, `customers`, `vouchers`, `purchases`, `purchase_items`, `stock_opname_*`, `store_settings`), tabel operasional multi-device (`vendors`, `restock_requests`, `operational_notifications`, `whatsapp_logs`, `cashier_shifts`, `petty_cash_transactions`, `petty_cash_weekly_budgets`), seluruh fungsi RPC atomik (`checkout_order_atomic`, `cancel_order_atomic`, `next_order_number`, `revoke_all_employee_sessions`, `get_pos_stock_levels`, `get_pos_store_settings`), publikasi Realtime, serta kebijakan RLS ketat per peran (Owner / Manager / Kasir).
3. Jalankan juga **`supabase/menu_images_storage.sql`** (idempoten). File ini membuat bucket publik `menu-images`, kebijakan Storage untuk Owner/Manager, dan kebijakan baca publik untuk `menus`/`categories` agar Realtime harga & foto sampai ke perangkat kasir.
   - Tanpa langkah ini, foto menu tetap bisa diunggah tetapi jatuh ke mode data lokal (muncul peringatan kuning di form menu) sehingga tidak tampil di perangkat lain.
4. Jalankan **`supabase/fix_legacy_menu_images.sql`** (idempoten). File ini membersihkan foto base64 lama yang tersimpan di `menus.image_url`.
   - **Wajib jika harga tidak tersinkron antar perangkat.** Base64 berukuran 3–4 MB per menu membuat `select * from menus` melewati statement timeout Postgres (HTTP 500 kode `57014`), sehingga polling katalog 15 detik selalu gagal dan event Realtime `menus` ikut terlalu besar.
   - Setelah dijalankan, unggah ulang foto menu yang terdampak lewat form menu (foto akan masuk ke Storage dan hanya URL pendek yang disimpan).
5. Jalankan **`supabase/fix_menu_delete_rls.sql`** (idempoten). File ini memperbaiki FK `order_items.menu_id` menjadi `ON DELETE SET NULL`, memastikan policy DELETE `menus` untuk Owner/Manager, dan menyediakan RPC `delete_menu_atomic`.
   - Tanpa langkah ini, menghapus menu bisa gagal dengan error `order_items_menu_id_fkey`, atau "sukses" di UI tetapi 0 baris terhapus di database, lalu menu muncul lagi setelah polling/hydration.
   - Riwayat order tetap utuh: `order_items` menyimpan snapshot `menu_name`, `unit_price`, `unit_hpp`, dan `subtotal`.
6. Jalankan **`supabase/fix_pos_rpc_and_employee_rls.sql`** (idempoten). File ini memperbaiki `get_pos_stock_levels()` (enum `category_type` → `text`) dan policy baca `employees`.
   - Wajib agar kasir tetap bisa membaca stok tanpa akses HPP/harga beli. Tanpa ini, RPC stok gagal dengan `42804` dan daftar stok kasir kosong.
   - Policy `employees` yang lama melakukan query langsung ke `app_sessions`, sehingga muncul `permission denied for table app_sessions`.
7. Jalankan **`supabase/add_performance_indexes.sql`** (idempoten). File ini menambahkan index untuk polling & laporan.
   - Mengurangi risiko `DbConnectionTimeout` / HTTP 544 saat beberapa perangkat memakai POS bersamaan.
   - Setelah dijalankan, hard refresh semua perangkat.

## 2. Setup Google OAuth & Checklist Keamanan Auth Supabase

1. Di [Google Cloud Console → APIs & Services → Credentials](https://console.cloud.google.com/apis/credentials):
   - Buat **OAuth 2.0 Client ID** (tipe **Web application**).
   - Tambahkan **Authorized redirect URI**:
     `https://<PROJECT-REF-SUPABASE-ANDA>.supabase.co/auth/v1/callback`
2. Di **Supabase Dashboard → Authentication → Providers → Google**:
   - Aktifkan **Enable Sign in with Google** dan tempel **Client ID** serta **Client Secret**.
3. **Checklist Keamanan Wajib di Supabase Dashboard → Authentication → Providers → Email**:
   - Nonaktifkan **Allow new users to sign up** (Disable Public Signups) agar hanya karyawan terdaftar di tabel `public.employees` yang dapat masuk.
   - Pastikan **Confirm email** tetap aktif.

## 3. Deploy & Environment Variables di Vercel

1. Import repository GitHub ke [vercel.com/new](https://vercel.com/new). Konfigurasi build otomatis terbaca dari `vercel.json` (`Framework: Vite`, `Install: bun install --no-frozen-lockfile`, `Build: bun run build`, `Output: dist`).
   - **Konsistensi Package Manager:** Gunakan **Bun** (`bun install`, `bun run build`) di lingkungan lokal agar resolusi dependensi selalu konsisten dengan `bun.lock` dan build Vercel.
2. Di **Vercel Project Settings → Environment Variables**, atur variabel berikut:
   - `VITE_SUPABASE_URL` — URL project Supabase (`https://<PROJECT-REF>.supabase.co`)
   - `VITE_SUPABASE_ANON_KEY` — Anon/Publishable Key dari **Supabase → Project Settings → API**
   - `GMAIL_USER` — Alamat Gmail pengirim notifikasi login (opsional, untuk `/api/send-login-alert`)
   - `GMAIL_APP_PASSWORD` — Sandi Aplikasi (App Password) 16 karakter dari akun Google (bukan password utama)
   - `OWNER_ALERT_EMAIL` — Email default Owner penerima notifikasi login username
3. Setelah deploy, buka **Supabase Dashboard → Authentication → URL Configuration**:
   - Isi **Site URL** dengan domain produksi Vercel Anda (misal `https://brewflow-pos.vercel.app`).
   - Tambahkan domain produksi pada **Redirect URLs** lalu simpan.

## 4. Deploy Edge Functions WhatsApp & Cron Otomatis 24/7

Jika menggunakan notifikasi WhatsApp otomatis (Fonnte / Wablas), atur seluruh Secrets di **Supabase Dashboard → Edge Functions → Secrets** (atau via CLI):

```bash
supabase secrets set ALLOWED_ORIGINS="https://brewflow-pos.vercel.app"
supabase secrets set WHATSAPP_GATEWAY_PROVIDER="fonnte"
supabase secrets set WHATSAPP_GATEWAY_URL="https://api.fonnte.com/send"
supabase secrets set WHATSAPP_API_TOKEN="TOKEN_GATEWAY_ANDA"
supabase secrets set CRON_SECRET="SECRET_ACAK_PANJANG_ANDA"
supabase secrets set PERIODIC_RECAP_HOURS="5"

supabase functions deploy send-whatsapp --no-verify-jwt
supabase functions deploy send-opname-reminder --no-verify-jwt
supabase functions deploy send-periodic-recap --no-verify-jwt
```

Ringkasan ketiga Edge Function:
- **`send-whatsapp`**: menangani pengiriman real-time untuk struk digital POS, alert stok menipis, pengingat/laporan opname, notifikasi kasir **Mulai/Akhiri Shift**, **Ajukan Restock**, dan **Rekap 5 Jam** manual. Memverifikasi sesi karyawan aktif (Google OAuth & Username) serta memeriksa status aktual respons gateway (termasuk HTTP 200 dengan `status: false`).
- **`send-opname-reminder`**: memeriksa jadwal `stock_opname_schedules` dan toggle `whatsapp_auto_opname_reminder` dari tabel `store_settings` (`id = 'default'`) untuk mengirim pengingat otomatis 24/7.
- **`send-periodic-recap`**: mematuhi toggle `whatsapp_auto_periodic_recap` & `whatsapp_periodic_recap_hours` dari `store_settings`, serta menghitung pesanan selesai, menu terlaris, pembelian/pengeluaran operasional, **dan pengeluaran Petty Cash** (selaras dengan perhitungan lokal di aplikasi).

### Jadwal Cron 24/7 via Supabase `pg_cron` + `pg_net` (Direkomendasikan)

Gunakan `pg_cron` langsung di Supabase agar berjalan 24/7 tanpa batas frekuensi Cron paket Vercel Hobby dan tanpa menyimpan rahasia di `vercel.json`:

1. Aktifkan ekstensi **`pg_cron`** dan **`pg_net`** di **Supabase Dashboard → Database → Extensions**.
2. Jalankan SQL berikut di **Supabase SQL Editor** *(ganti `<PROJECT_REF>` dan `<CRON_SECRET>`)*:

```sql
-- 1. Pengingat Stock Opname tiap 15 menit
SELECT cron.unschedule('brewflow-opname-reminder-15m')
WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'brewflow-opname-reminder-15m');

SELECT cron.schedule(
  'brewflow-opname-reminder-15m',
  '*/15 * * * *',
  $$
  SELECT net.http_post(
    url := 'https://<PROJECT_REF>.supabase.co/functions/v1/send-opname-reminder',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer <CRON_SECRET>'
    ),
    body := '{}'::jsonb
  );
  $$
);

-- 2. Rekap Pesanan & Pengeluaran (termasuk Petty Cash) tiap 5 jam
SELECT cron.unschedule('brewflow-periodic-recap-5h')
WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'brewflow-periodic-recap-5h');

SELECT cron.schedule(
  'brewflow-periodic-recap-5h',
  '0 */5 * * *',
  $$
  SELECT net.http_post(
    url := 'https://<PROJECT_REF>.supabase.co/functions/v1/send-periodic-recap',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer <CRON_SECRET>'
    ),
    body := '{}'::jsonb
  );
  $$
);
```

## 5. Fitur Bawaan di Domain Produksi HTTPS

- **PWA & Antrean Transaksi Offline**: Aplikasi dapat dipasang ke homescreen perangkat. Jika internet terputus saat checkout, transaksi tersimpan aman di antrean lokal (IndexedDB) dan otomatis tersinkronisasi saat koneksi kembali.
- **Printer Thermal Bluetooth & USB Serial**: Header `Permissions-Policy: bluetooth=(self), serial=(self), usb=(self)` pada `vercel.json` mengaktifkan koneksi printer thermal langsung melalui Chrome/Edge di domain HTTPS.
