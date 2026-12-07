-- =============================================================================
-- BrewFlow POS - Bersihkan foto base64 lama di menus.image_url (idempoten)
-- Jalankan di Supabase Dashboard -> SQL Editor.
--
-- Kenapa perlu:
--   Versi lama menyimpan foto sebagai data URL base64 langsung di
--   `menus.image_url`. Satu foto bisa 3-4 MB. Akibatnya:
--     * `select * from menus` melewati statement timeout Postgres
--       (HTTP 500, SQLSTATE 57014) -> polling katalog 15 detik SELALU gagal,
--     * event Realtime `menus` terlalu besar sehingga UPDATE harga tidak
--       diterima perangkat lain,
--     * localStorage penuh dan foto hilang setelah reload.
--
--   Perbaikan kode sekarang mengunggah foto ke bucket `menu-images` (lihat
--   supabase/menu_images_storage.sql) dan menyimpan URL pendek saja. Skrip ini
--   membersihkan sisa data lama dan mencegah base64 besar masuk lagi.
--
-- CATATAN: foto lama yang berupa base64 akan dihapus dari database. Setelah
-- skrip ini dijalankan, unggah ulang foto menu tersebut lewat form menu agar
-- tersimpan di Storage dan tampil di semua perangkat.
-- =============================================================================

-- 1. Lihat menu yang masih menyimpan foto base64 (opsional, untuk laporan)
select
  id,
  name,
  length(image_url) as image_chars,
  pg_size_pretty(length(image_url)::bigint) as image_size
from public.menus
where left(image_url, 5) = 'data:'
order by length(image_url) desc;

-- 2. Hapus foto base64 besar dari kolom (URL Storage yang pendek tidak disentuh)
update public.menus
set image_url = null
where left(image_url, 5) = 'data:'
  and length(image_url) > 65536;

-- 3. Pengaman: tolak base64 besar dari klien lama / fallback yang salah
create or replace function public.guard_menu_image_url()
returns trigger
language plpgsql
as $$
begin
  if left(new.image_url, 5) = 'data:' and length(new.image_url) > 65536 then
    -- Jangan simpan blob besar; biarkan foto sebagai data lokal di perangkat.
    new.image_url := null;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_guard_menu_image_url on public.menus;
create trigger trg_guard_menu_image_url
before insert or update of image_url on public.menus
for each row execute function public.guard_menu_image_url();

-- 4. Segarkan statistik agar query katalog kembali cepat
analyze public.menus;

-- 5. Reclaim ruang (jalankan terpisah di SQL Editor; VACUUM tidak bisa di dalam transaksi)
-- vacuum (analyze) public.menus;

-- 6. Verifikasi: `base64_rows` harus 0 dan `total_rows` tetap jumlah menu asli
select
  count(*) filter (where left(image_url, 5) = 'data:') as base64_rows,
  count(*) as total_rows
from public.menus;
