-- =============================================================================
-- BrewFlow POS - Seed katalog menu & resep (34 menu, 121 resep)
-- Idempotent: aman dijalankan berulang. Tidak menimpa menu yang sudah ada.
-- Jalankan di Supabase SQL Editor setelah tabel categories, menus,
-- menu_recipes, dan inventory_items tersedia.
-- =============================================================================

begin;

-- 1. Pastikan kategori tersedia
insert into public.categories (name, icon_name, sort_order)
select v.name, v.icon_name, v.sort_order
from (values
  ('Kopi & Espresso', 'coffee', 1),
  ('Non-Kopi & Teh', 'cup-soda', 2),
  ('Makanan Berat', 'utensils', 3),
  ('Pastry & Snack', 'cookie', 4)
) as v(name, icon_name, sort_order)
where not exists (select 1 from public.categories c where c.name = v.name);

-- 2. Menu
insert into public.menus (category_id, name, description, image_url, selling_price, is_available, visual_tone)
select c.id, v.name, v.description, v.image_url, v.selling_price, true, v.visual_tone
from (values
  ('80''s Sunrise', 'Kopi & Espresso', 'Signature coffee mocktail dengan Sunquick lemon, citrilemon, freebach espresso, heavy cream & drip strawberry.', 'https://zqyzsaxmirnmfdnkeebo.supabase.co/storage/v1/object/public/menu-images/dbe22465-89cd-418f-8a29-8331d5f5ecc6/e0b0a277-4dd1-4cb9-85d8-34ee75a49326.jpg', 25000, 'latte'),
  ('80''s Sunset', 'Kopi & Espresso', 'Signature coffee mocktail dengan Sunquick orange, citrilemon, freebach espresso, heavy cream & drip strawberry.', 'https://zqyzsaxmirnmfdnkeebo.supabase.co/storage/v1/object/public/menu-images/c175a718-6fab-4502-b3ed-f799e121c609-v2.jpg', 25000, 'latte'),
  ('Americano', 'Kopi & Espresso', 'Espresso Based. Espresso shot 20gr dengan air mineral dingin/panas.', 'https://zqyzsaxmirnmfdnkeebo.supabase.co/storage/v1/object/public/menu-images/4d036f04-1c82-44b3-83b4-9904ebccff23/6f3e33f2-fe67-4b1d-98f0-f05c01232ede.jpg', 20000, 'latte'),
  ('Baso Goreng', 'Pastry & Snack', 'Snack. Baso goreng renyah disajikan hangat dengan seasoning & paper tray.', 'https://zqyzsaxmirnmfdnkeebo.supabase.co/storage/v1/object/public/menu-images/887640da-93e0-47e7-86b4-73a0041c362a-v2.jpg', 20000, 'pastry'),
  ('Butterscotch Latte', 'Kopi & Espresso', 'Flavored Latte. Freebach espresso 30ml dengan drip butterscotch 15ml dan susu fresh milk 150ml.', 'https://zqyzsaxmirnmfdnkeebo.supabase.co/storage/v1/object/public/menu-images/cee1326c-aa46-4e00-988c-96e880db1576.jpg', 25000, 'latte'),
  ('Cafe Latte', 'Kopi & Espresso', 'Milk Coffee. Espresso shot 20gr berpadu susu fresh milk 150ml.', 'https://zqyzsaxmirnmfdnkeebo.supabase.co/storage/v1/object/public/menu-images/4a581c46-b751-4f08-afe8-89f73b31e265.jpg', 25000, 'latte'),
  ('Cappucino', 'Kopi & Espresso', 'Milk Coffee. Espresso shot 20gr dengan susu fresh milk 150ml berbusa lembut.', 'https://zqyzsaxmirnmfdnkeebo.supabase.co/storage/v1/object/public/menu-images/9f50bd47-8f7f-47e8-bb62-ce242ab3fa78.jpg', 25000, 'latte'),
  ('Caramel Latte', 'Kopi & Espresso', 'Flavored Latte. Freebach espresso 30ml dengan drip caramel 15ml dan susu fresh milk 150ml.', 'https://zqyzsaxmirnmfdnkeebo.supabase.co/storage/v1/object/public/menu-images/4740a403-6c8c-4740-8975-9269b4ca823c.jpg', 25000, 'latte'),
  ('Chocolate 80''s', 'Non-Kopi & Teh', 'Non-Coffee. Chocolate powder 25gr dengan susu UHT 100ml dan simple syrup 25ml.', 'https://zqyzsaxmirnmfdnkeebo.supabase.co/storage/v1/object/public/menu-images/ee68ae65-2321-4427-b5e3-01f744d99cb5.jpg', 23000, 'matcha'),
  ('Elektrick Pineapple', 'Non-Kopi & Teh', 'Mocktail / Refreshment. Sunquick mix fruit 25 ml, simple syrup 10 ml, soda 100 ml, pineapple kaleng 1 porsi.', 'https://zqyzsaxmirnmfdnkeebo.supabase.co/storage/v1/object/public/menu-images/74961f46-8d89-4584-997b-647d1eb83977-v2.jpg', 25000, 'matcha'),
  ('Espresso', 'Kopi & Espresso', 'Espresso Based. Single espresso shot 20gr coffee espresso base.', 'https://zqyzsaxmirnmfdnkeebo.supabase.co/storage/v1/object/public/menu-images/da130378-dde3-44c7-a3bf-05bb0db04a13.jpg', 7000, 'latte'),
  ('Filter Coffee', 'Kopi & Espresso', 'Manual brew Arabika pilihan 13gr dengan karakter bersih.', 'https://zqyzsaxmirnmfdnkeebo.supabase.co/storage/v1/object/public/menu-images/3f0a4c6b-3d62-433c-8722-ba258d1a72db.jpg', 30000, 'latte'),
  ('Kopi Susu 80''s', 'Kopi & Espresso', 'Milk Coffee. Freebach espresso 30ml, gula aren cair 25ml, creamer cair 30ml & susu UHT 100ml.', 'https://zqyzsaxmirnmfdnkeebo.supabase.co/storage/v1/object/public/menu-images/77af4048-c0e5-4eac-b821-b31c757c9650.jpg', 23000, 'latte'),
  ('Lemon Tea', 'Non-Kopi & Teh', 'Tea Series. Teh seduh 200ml, Sunquick lemon, citrilemon, simple syrup & garnish lemon dried.', 'https://zqyzsaxmirnmfdnkeebo.supabase.co/storage/v1/object/public/menu-images/642f1d4e-72c2-4018-8827-c8d3db357d18.jpg', 18000, 'matcha'),
  ('Longblack', 'Kopi & Espresso', 'Espresso Based. Air panas dengan ekstraksi espresso shot 20gr di atasnya.', 'https://zqyzsaxmirnmfdnkeebo.supabase.co/storage/v1/object/public/menu-images/c6f4bbdc-f0bd-459c-97d4-e9441d4a83fe.jpg', 20000, 'latte'),
  ('Lychee Tea', 'Non-Kopi & Teh', 'Tea Series. Teh seduh 200ml dengan drip lychee 15ml dan topping buah lychee kaleng.', 'https://zqyzsaxmirnmfdnkeebo.supabase.co/storage/v1/object/public/menu-images/a38a071a-9063-4674-afe4-a3b1e206ac98.jpg', 20000, 'matcha'),
  ('Lycheecano', 'Kopi & Espresso', 'Signature Coffee. Sparkling espresso dengan drip lychee 15ml dan soda 100ml.', 'https://zqyzsaxmirnmfdnkeebo.supabase.co/storage/v1/object/public/menu-images/6578be2f-c1de-4403-91ae-248905868f77.jpg', 23000, 'latte'),
  ('Matcha Latte 80''s', 'Non-Kopi & Teh', 'Non-Coffee. Matcha powder 25gr dengan susu UHT 100ml dan simple syrup 25ml.', 'https://zqyzsaxmirnmfdnkeebo.supabase.co/storage/v1/object/public/menu-images/75b92b25-a331-4642-a3e7-02f0efd887b0.jpg', 23000, 'matcha'),
  ('Matcha Strawberry 80''s', 'Non-Kopi & Teh', 'Non-Coffee. Matcha powder 25gr, susu UHT 100ml & drip strawberry 15ml.', 'https://zqyzsaxmirnmfdnkeebo.supabase.co/storage/v1/object/public/menu-images/919b1f4a-07a5-4279-bb40-4f2e138bf802.jpg', 25000, 'matcha'),
  ('Mie Goreng Jawa', 'Makanan Berat', 'Main Course. Mie goreng bumbu khas Jawa dimasak hangat per porsi.', 'https://zqyzsaxmirnmfdnkeebo.supabase.co/storage/v1/object/public/menu-images/85b7b2a3-cff6-4543-84c7-bf9cb367df6c.jpg', 30000, 'savory'),
  ('Mix Snack', 'Pastry & Snack', 'Snack. Platter gorengan sosis, kentang & nugget disajikan dengan parsley & paper tray.', 'https://zqyzsaxmirnmfdnkeebo.supabase.co/storage/v1/object/public/menu-images/874f4047-03ed-4794-9f1c-87070fecd791-v2.jpg', 20000, 'pastry'),
  ('Mixberrycano', 'Kopi & Espresso', 'Signature Coffee. Sparkling espresso dengan drip mixberry 15ml dan soda 100ml.', 'https://zqyzsaxmirnmfdnkeebo.supabase.co/storage/v1/object/public/menu-images/81f4034e-406a-4006-ae5d-b64c2793f7ac.jpg', 23000, 'latte'),
  ('Mocacino', 'Kopi & Espresso', 'Milk Coffee. Espresso shot 20gr, susu fresh milk 150ml, dan chocolate powder 5gr.', 'https://zqyzsaxmirnmfdnkeebo.supabase.co/storage/v1/object/public/menu-images/9c21341d-113e-476b-b491-dcb2b79a3e2e.jpg', 27000, 'latte'),
  ('Mont Blanc', 'Kopi & Espresso', 'Signature Coffee. Espresso shot dengan Sunquick orange, heavy cream, dan sentuhan drip vanilla.', 'https://zqyzsaxmirnmfdnkeebo.supabase.co/storage/v1/object/public/menu-images/cef209c2-a551-4df9-8a81-b10714a7a41a.jpg', 27000, 'latte'),
  ('Nasi 80s', 'Makanan Berat', 'Main Course. Menu utama khas 80s dengan porsi lengkap.', 'https://zqyzsaxmirnmfdnkeebo.supabase.co/storage/v1/object/public/menu-images/aef34bca-0bdf-496b-bd62-f8ed44b8b48a.jpg', 35000, 'savory'),
  ('Nasi Ayam Rica', 'Makanan Berat', 'Main Course. Nasi hangat dengan ayam bumbu rica-rica pedas gurih.', 'https://zqyzsaxmirnmfdnkeebo.supabase.co/storage/v1/object/public/menu-images/7948c08d-2afe-4173-be53-fdf5fcab6a83.jpg', 33000, 'savory'),
  ('Peach Tea', 'Non-Kopi & Teh', 'Tea Series. Teh seduh 200ml dengan drip peach 15ml dan potongan buah peach kaleng.', 'https://zqyzsaxmirnmfdnkeebo.supabase.co/storage/v1/object/public/menu-images/ffbd47e1-a8eb-4903-93fb-1b14c104be4e.jpg', 20000, 'matcha'),
  ('Peachcano', 'Kopi & Espresso', 'Signature Coffee. Sparkling espresso dengan drip peach 15ml dan soda 100ml.', 'https://zqyzsaxmirnmfdnkeebo.supabase.co/storage/v1/object/public/menu-images/101acbd3-e1f9-4b63-9e08-f86f376167f6.jpg', 23000, 'latte'),
  ('Romano', 'Kopi & Espresso', 'Signature Coffee. Espresso shot segar berpadu citrilemon, Sunquick lemon & simple syrup.', 'https://zqyzsaxmirnmfdnkeebo.supabase.co/storage/v1/object/public/menu-images/9a26a4b4-db4f-4190-8f62-5b3683670a27.jpg', 23000, 'latte'),
  ('Roti Bakar', 'Pastry & Snack', 'Snack. Roti bakar hangat disajikan di paper tray.', 'https://zqyzsaxmirnmfdnkeebo.supabase.co/storage/v1/object/public/menu-images/9b5f4cd6-434a-4260-a320-a11f89e4452f-v2.jpg', 15000, 'pastry'),
  ('Rujak Cireng', 'Pastry & Snack', 'Snack. Cireng crispy dengan bumbu rujak pedas manis di paper tray.', 'https://zqyzsaxmirnmfdnkeebo.supabase.co/storage/v1/object/public/menu-images/75843f51-0782-406c-91db-810dc69e5a4a.jpg', 15000, 'pastry'),
  ('Sambosa', 'Pastry & Snack', 'Snack. Sambosa goreng renyah disajikan hangat di paper tray.', 'https://zqyzsaxmirnmfdnkeebo.supabase.co/storage/v1/object/public/menu-images/db3e7432-ec7d-4056-aec6-6c4c4dba05bc-v2.jpg', 15000, 'pastry'),
  ('Seasalt Caramel Latte', 'Kopi & Espresso', 'Flavored Latte. Freebach espresso, drip caramel, fresh milk, heavy cream, drip vanilla & crumble caramel.', 'https://zqyzsaxmirnmfdnkeebo.supabase.co/storage/v1/object/public/menu-images/40332150-1f61-4c79-bfc7-cc485c6d3ea3.jpg', 25000, 'latte'),
  ('Wedges 80s', 'Pastry & Snack', 'Snack. Potato wedges renyah taburan parsley disajikan di paper tray.', 'https://zqyzsaxmirnmfdnkeebo.supabase.co/storage/v1/object/public/menu-images/c1d3837c-2f68-4cd3-867b-cea0aa1dd353/746785a9-d3cb-4299-b89d-49a15ebcfa24.jpg', 20000, 'pastry')
) as v(name, category_name, description, image_url, selling_price, visual_tone)
join public.categories c on c.name = v.category_name
where not exists (select 1 from public.menus m where m.name = v.name);

-- 3. Resep / BOM (dicocokkan lewat nama menu + SKU inventori)
insert into public.menu_recipes (menu_id, inventory_item_id, quantity_needed)
select m.id, i.id, v.quantity_needed
from (values
  ('Matcha Latte 80''s', 'RM-80S-MTC', 25),
  ('Matcha Latte 80''s', 'RM-80S-UHT', 100),
  ('Matcha Latte 80''s', 'PR-80S-SSY', 25),
  ('Matcha Latte 80''s', 'PK-80S-SET', 1),
  ('Matcha Strawberry 80''s', 'RM-80S-MTC', 25),
  ('Matcha Strawberry 80''s', 'RM-80S-UHT', 100),
  ('Matcha Strawberry 80''s', 'RM-80S-DST', 15),
  ('Matcha Strawberry 80''s', 'PK-80S-SET', 1),
  ('Lychee Tea', 'RM-80S-DLY', 15),
  ('Lychee Tea', 'PR-80S-TEH', 200),
  ('Lychee Tea', 'BB-LYKA-039', 38.5),
  ('Lychee Tea', 'PK-80S-SET', 1),
  ('Peach Tea', 'RM-80S-DPC', 15),
  ('Peach Tea', 'PR-80S-TEH', 200),
  ('Peach Tea', 'RM-80S-PCK', 1),
  ('Peach Tea', 'PK-80S-SET', 1),
  ('Lemon Tea', 'RM-80S-SQL', 15),
  ('Lemon Tea', 'RM-80S-CLM', 5),
  ('Lemon Tea', 'PR-80S-SSY', 15),
  ('Lemon Tea', 'PR-80S-TEH', 200),
  ('Lemon Tea', 'RM-80S-LMD', 1),
  ('Lemon Tea', 'PK-80S-SET', 1),
  ('Mix Snack', 'RM-80S-MSN', 1),
  ('Mix Snack', 'PK-80S-FRY', 1),
  ('Wedges 80s', 'RM-80S-WDG', 1),
  ('Wedges 80s', 'PK-80S-PRT', 1),
  ('Baso Goreng', 'RM-80S-BSG', 1),
  ('Baso Goreng', 'PK-80S-FRY', 1),
  ('Rujak Cireng', 'RM-80S-RJC', 1),
  ('Rujak Cireng', 'PK-80S-PTR', 1),
  ('Sambosa', 'RM-80S-SMB', 1),
  ('Sambosa', 'PK-80S-FRY', 1),
  ('Roti Bakar', 'RM-80S-RTB', 1),
  ('Roti Bakar', 'PK-80S-PTR', 1),
  ('Nasi 80s', 'RM-80S-N80', 1),
  ('Nasi Ayam Rica', 'RM-80S-NRC', 1),
  ('Mie Goreng Jawa', 'RM-80S-MJW', 1),
  ('Espresso', 'RM-80S-ESP', 20),
  ('Espresso', 'PK-80S-SET', 1),
  ('Americano', 'RM-80S-ESP', 20),
  ('Americano', 'PK-80S-SET', 1),
  ('Longblack', 'RM-80S-ESP', 20),
  ('Longblack', 'PK-80S-SET', 1),
  ('Cafe Latte', 'RM-80S-ESP', 20),
  ('Cafe Latte', 'BB-SUFR-109', 150),
  ('Cafe Latte', 'PK-80S-SET', 1),
  ('Cappucino', 'RM-80S-ESP', 20),
  ('Cappucino', 'BB-SUFR-109', 150),
  ('Cappucino', 'PK-80S-SET', 1),
  ('Mocacino', 'RM-80S-ESP', 20),
  ('Mocacino', 'BB-SUFR-109', 150),
  ('Mocacino', 'RM-80S-CKL', 5),
  ('Mocacino', 'PK-80S-SET', 1),
  ('Filter Coffee', 'RM-80S-ARB', 13),
  ('Filter Coffee', 'PK-80S-SET', 1),
  ('80''s Sunrise', 'RM-80S-SQL', 15),
  ('80''s Sunrise', 'PR-80S-SSY', 15),
  ('80''s Sunrise', 'RM-80S-CLM', 5),
  ('80''s Sunrise', 'PR-80S-FBE', 30),
  ('80''s Sunrise', 'RM-80S-HCR', 30),
  ('80''s Sunrise', 'RM-80S-DST', 3),
  ('80''s Sunrise', 'PK-80S-SET', 1),
  ('80''s Sunset', 'RM-80S-SQO', 15),
  ('80''s Sunset', 'PR-80S-SSY', 15),
  ('80''s Sunset', 'RM-80S-CLM', 5),
  ('80''s Sunset', 'PR-80S-FBE', 30),
  ('80''s Sunset', 'RM-80S-HCR', 30),
  ('80''s Sunset', 'RM-80S-DST', 3),
  ('80''s Sunset', 'PK-80S-SET', 1),
  ('Elektrick Pineapple', 'RM-07420O', 25),
  ('Elektrick Pineapple', 'PR-80S-SSY', 10),
  ('Elektrick Pineapple', 'RM-80S-SDA', 100),
  ('Elektrick Pineapple', 'BB-PINE-114', 74.5),
  ('Elektrick Pineapple', 'PK-80S-SET', 1),
  ('Mont Blanc', 'RM-80S-SQO', 15),
  ('Mont Blanc', 'PR-80S-SSY', 15),
  ('Mont Blanc', 'RM-80S-ESP', 20),
  ('Mont Blanc', 'RM-80S-HCR', 30),
  ('Mont Blanc', 'RM-80S-DVN', 3),
  ('Mont Blanc', 'PK-80S-SET', 1),
  ('Lycheecano', 'RM-80S-DLY', 15),
  ('Lycheecano', 'RM-80S-ESP', 20),
  ('Lycheecano', 'RM-80S-SDA', 100),
  ('Lycheecano', 'PK-80S-SET', 1),
  ('Peachcano', 'RM-80S-DPC', 15),
  ('Peachcano', 'RM-80S-ESP', 20),
  ('Peachcano', 'RM-80S-SDA', 100),
  ('Peachcano', 'PK-80S-SET', 1),
  ('Mixberrycano', 'RM-80S-DMB', 15),
  ('Mixberrycano', 'RM-80S-ESP', 20),
  ('Mixberrycano', 'RM-80S-SDA', 100),
  ('Mixberrycano', 'PK-80S-SET', 1),
  ('Romano', 'RM-80S-ESP', 20),
  ('Romano', 'RM-80S-CLM', 5),
  ('Romano', 'RM-80S-SQL', 15),
  ('Romano', 'PR-80S-SSY', 15),
  ('Romano', 'PK-80S-SET', 1),
  ('Kopi Susu 80''s', 'PR-80S-FBE', 30),
  ('Kopi Susu 80''s', 'PR-80S-GAC', 25),
  ('Kopi Susu 80''s', 'PR-80S-CRC', 30),
  ('Kopi Susu 80''s', 'RM-80S-UHT', 100),
  ('Kopi Susu 80''s', 'PK-80S-SET', 1),
  ('Butterscotch Latte', 'RM-80S-DBS', 15),
  ('Butterscotch Latte', 'PR-80S-FBE', 30),
  ('Butterscotch Latte', 'BB-SUFR-109', 150),
  ('Butterscotch Latte', 'PK-80S-SET', 1),
  ('Seasalt Caramel Latte', 'RM-80S-DCR', 15),
  ('Seasalt Caramel Latte', 'PR-80S-FBE', 30),
  ('Seasalt Caramel Latte', 'BB-SUFR-109', 150),
  ('Seasalt Caramel Latte', 'RM-80S-HCR', 30),
  ('Seasalt Caramel Latte', 'RM-80S-DVN', 3),
  ('Seasalt Caramel Latte', 'RM-80S-CMB', 10),
  ('Seasalt Caramel Latte', 'PK-80S-SET', 1),
  ('Caramel Latte', 'RM-80S-DCR', 15),
  ('Caramel Latte', 'PR-80S-FBE', 30),
  ('Caramel Latte', 'BB-SUFR-109', 150),
  ('Caramel Latte', 'PK-80S-SET', 1),
  ('Chocolate 80''s', 'RM-80S-CKL', 25),
  ('Chocolate 80''s', 'RM-80S-UHT', 100),
  ('Chocolate 80''s', 'PR-80S-SSY', 25),
  ('Chocolate 80''s', 'PK-80S-SET', 1)
) as v(menu_name, sku, quantity_needed)
join public.menus m on m.name = v.menu_name
join public.inventory_items i on i.sku = v.sku
where not exists (
  select 1 from public.menu_recipes r
  where r.menu_id = m.id and r.inventory_item_id = i.id
);

commit;

analyze public.menus;
analyze public.menu_recipes;

-- Verifikasi
select (select count(*) from public.menus) as menus_total,
       (select count(*) from public.menu_recipes) as recipes_total;
