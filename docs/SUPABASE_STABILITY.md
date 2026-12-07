# Menjaga Supabase Tetap Stabil (HTTP 544 / DbConnectionTimeout)

Dokumen ini menjelaskan error yang pernah muncul:

```
Failed to retrieve schemas
Error: DbConnectionTimeout
HTTP status: 544
Failed to run sql query: Connection terminated due to connection timeout
Endpoint: /platform/pg-meta/{ref}/query
```

## Artinya apa?

`/platform/pg-meta/...` adalah endpoint **dashboard Supabase**, bukan endpoint aplikasi.
Error ini berarti database **tidak merespons dalam batas waktu platform**.

Penyebab umum:

1. **Platform Supabase sedang gangguan / maintenance** — cek
   [status.supabase.com](https://status.supabase.com).
2. **Connection pool penuh** karena terlalu banyak query bersamaan dari beberapa
   perangkat.
3. **Query berat / full table scan** (misalnya foto base64 lama, laporan besar).
4. **Free plan** berbagi CPU/RAM; lonjakan traffic bisa membuat database lambat
   atau restart.
5. Project Free sedang **pause/restart**.

Rate limiter aplikasi membantu penyebab nomor 2 dan 3, tetapi **tidak bisa**
mencegah gangguan platform (nomor 1 dan 5).

---

## Yang sudah diperbaiki di aplikasi

### 1. Polling tidak lagi menumpuk

Sebelumnya:

- Polling setiap **15 detik**
- Bisa berjalan bersamaan jika poll sebelumnya belum selesai
- Error langsung dicoba lagi 15 detik kemudian

Sekarang:

- Polling setiap **30 detik**
- **Tidak boleh overlap** — poll baru menunggu poll sebelumnya selesai
- Jika error, jeda diperpanjang otomatis:
  **30s → 60s → 120s → 240s → maksimal 5 menit**
- Polling berhenti saat tab tidak aktif (`document.hidden`)

Realtime tetap aktif, jadi perubahan menu/notifikasi tetap cepat.

### 2. Batas query baca per tab

Maksimal **4 query GET bersamaan** per tab. Login/hydration yang biasanya
menembak puluhan query sekaligus sekarang berjalan bertahap.

Operasi tulis (`POST`/`PATCH`/`DELETE`) **tidak diantrekan**, jadi checkout dan
edit menu tidak diperlambat.

### 3. Index database

File `supabase/add_performance_indexes.sql` menambahkan index untuk:

- `orders.created_at`
- `order_items.order_id` dan `menu_id`
- `menu_recipes.menu_id` dan `inventory_item_id`
- `operational_notifications.created_at`
- `restock_requests.created_at`
- `customers.created_at`
- `purchases.purchase_date`
- `stock_opname_logs.completed_at`
- `stock_opname_details.opname_log_id`
- `login_audit_logs.logged_in_at`

Jalankan file itu sekali di Supabase SQL Editor.

### 4. Foto menu bukan base64

Foto menu sekarang berupa URL Storage pendek, bukan base64 3–4 MB di
`menus.image_url`. Ini sebelumnya membuat query katalog timeout.

---

## Yang perlu Anda lakukan

1. Merge PR performa ini.
2. Jalankan `supabase/add_performance_indexes.sql` di SQL Editor.
3. Hard refresh / update PWA di semua perangkat.
4. Pastikan tidak ada tab BrewFlow yang dibiarkan terbuka berhari-hari di
   banyak perangkat. Tutup tab yang tidak dipakai.

---

## Kalau 544 muncul lagi

Lakukan berurutan:

1. Buka [status.supabase.com](https://status.supabase.com) — jika ada insiden,
   tunggu.
2. Buka Supabase Dashboard → **Reports / Database**:
   - cek CPU,
   - cek jumlah koneksi,
   - cek query yang lama berjalan.
3. Jangan refresh berulang-ulang; itu menambah beban.
4. Jika dashboard tidak bisa dibuka sama sekali, tunggu 5–10 menit lalu coba
   lagi.
5. Jika project Free dalam keadaan pause/restart, buka dashboard dan resume.

---

## Rate limit login

Login username sudah dibatasi di database:

- 5 percobaan gagal → akun terkunci **15 menit**
- Setelah berhasil, counter dihapus

Ini melindungi dari brute force, tetapi bukan penyebab error 544. Error 544
terjadi sebelum/ketika database tidak merespons, bukan karena salah password.

---

## Kapan perlu upgrade?

Pertimbangkan Supabase Pro jika:

- muncul 544 berulang walau trafik normal,
- database mendekati 500 MB,
- butuh backup/PITR otomatis,
- butuh compute lebih besar untuk laporan tahunan.

Untuk volume sekarang (ratusan order), Free seharusnya cukup setelah perbaikan
di atas.
