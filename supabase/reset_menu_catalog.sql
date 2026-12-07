-- =============================================================================
-- BrewFlow POS - RESET KATALOG MENU (DESTRUKTIF, jalankan hanya jika yakin)
-- Jalankan di Supabase Dashboard -> SQL Editor.
--
-- Menghapus SEMUA menu dan resep HPP, supaya Anda bisa menyusun menu dari nol.
-- Yang TIDAK dihapus:
--   - riwayat order (order_items menyimpan menu_name/unit_price/unit_hpp/subtotal
--     sendiri; hanya kolom relasi menu_id yang dilepas),
--   - inventory, purchase, customer, voucher, dan data operasional lain.
--
-- Setelah menjalankan ini:
--   1. Refresh/hard reload aplikasi di semua perangkat.
--   2. Jangan klik tombol "Muat Katalog 80's" kecuali memang ingin memasukkan
--      lagi 34 menu bawaan.
--   3. Tambahkan menu baru lewat halaman Menu & HPP.
-- =============================================================================

begin;

-- Lepas relasi ke riwayat order lebih dulu. Ini wajib pada database lama yang
-- FK-nya masih ON DELETE NO ACTION (error order_items_menu_id_fkey).
-- Jalankan juga supabase/fix_menu_delete_rls.sql agar FK menjadi SET NULL.
update public.order_items set menu_id = null where menu_id is not null;

delete from public.menu_recipes;
delete from public.menus;

commit;

analyze public.menus;
analyze public.menu_recipes;

-- Verifikasi: kedua angka harus 0
select
  (select count(*) from public.menus) as menus_left,
  (select count(*) from public.menu_recipes) as recipes_left;
