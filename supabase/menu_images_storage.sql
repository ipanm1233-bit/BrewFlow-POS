-- =============================================================================
-- BrewFlow POS - Foto Menu di Supabase Storage (idempotent, aman dijalankan ulang)
-- Jalankan di Supabase Dashboard -> SQL Editor SETELAH schema_full_brewflow.sql.
--
-- Kenapa perlu:
--   Sebelumnya foto menu disimpan sebagai base64 (data URL) di kolom
--   `menus.image_url`. Satu foto bisa 100-400 KB, sehingga:
--     * setiap polling katalog (15 detik) mengunduh ulang ratusan KB per menu,
--     * localStorage penuh -> foto hilang setelah reload,
--     * perangkat lain lambat/gagal menerima foto.
--   Dengan Storage, kolom `menus.image_url` hanya berisi URL pendek.
-- =============================================================================

-- 1. Bucket publik untuk foto menu (dibaca POS, TV display, dan perangkat kasir)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'menu-images',
  'menu-images',
  true,
  5242880, -- 5 MB per file
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- 2. Baca publik (URL /object/public/... tidak butuh login)
drop policy if exists "Menu images public read" on storage.objects;
create policy "Menu images public read"
  on storage.objects for select
  to anon, authenticated
  using (bucket_id = 'menu-images');

-- 3. Hanya Owner/Manager dengan sesi aktif (Google JWT atau bf-sess) yang boleh menulis
drop policy if exists "Owner/Manager upload menu images" on storage.objects;
create policy "Owner/Manager upload menu images"
  on storage.objects for insert
  to anon, authenticated
  with check (
    bucket_id = 'menu-images'
    and public.is_active_manager_or_owner()
  );

drop policy if exists "Owner/Manager update menu images" on storage.objects;
create policy "Owner/Manager update menu images"
  on storage.objects for update
  to anon, authenticated
  using (bucket_id = 'menu-images' and public.is_active_manager_or_owner())
  with check (bucket_id = 'menu-images' and public.is_active_manager_or_owner());

drop policy if exists "Owner/Manager delete menu images" on storage.objects;
create policy "Owner/Manager delete menu images"
  on storage.objects for delete
  to anon, authenticated
  using (bucket_id = 'menu-images' and public.is_active_manager_or_owner());

-- 4. Katalog publik: agar Realtime `menus` juga sampai ke kasir yang login
--    username/password. Koneksi WebSocket Realtime tidak mengirim header
--    `x-client-info: bf-sess=...`, sehingga RLS `is_active_employee()` menolak
--    event. Tabel `menus`/`categories` tidak memuat HPP (resep tetap privat di
--    `menu_recipes`), jadi aman dibaca publik.
drop policy if exists "POS public read menus" on public.menus;
create policy "POS public read menus"
  on public.menus for select
  to anon, authenticated
  using (true);

drop policy if exists "POS public read categories" on public.categories;
create policy "POS public read categories"
  on public.categories for select
  to anon, authenticated
  using (true);
