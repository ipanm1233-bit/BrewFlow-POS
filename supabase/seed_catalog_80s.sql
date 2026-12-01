-- =============================================================================
-- BrewFlow POS — Seed Katalog Real 80's Coffee Shop (100% Idempotent & Aman)
-- =============================================================================
-- Jalankan di Supabase Dashboard -> SQL Editor untuk mengisi tabel `categories`,
-- `inventory_items`, `menus`, dan `menu_recipes` di database Supabase live.
-- Tidak bergantung pada constraint UNIQUE (`ON CONFLICT`), sehingga aman
-- dijalankan pada skema database lama maupun baru, dan aman dijalankan ulang.
-- =============================================================================

BEGIN;

-- Pastikan kolom opsional tersedia pada skema lama
ALTER TABLE public.categories ADD COLUMN IF NOT EXISTS icon_name text NOT NULL DEFAULT 'coffee';
ALTER TABLE public.categories ADD COLUMN IF NOT EXISTS sort_order integer NOT NULL DEFAULT 0;

ALTER TABLE public.inventory_items ADD COLUMN IF NOT EXISTS expense_category text DEFAULT 'pembelian_bahan_baku';
ALTER TABLE public.inventory_items ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE public.menus ADD COLUMN IF NOT EXISTS description text DEFAULT '';
ALTER TABLE public.menus ADD COLUMN IF NOT EXISTS is_available boolean NOT NULL DEFAULT true;
ALTER TABLE public.menus ADD COLUMN IF NOT EXISTS visual_tone text DEFAULT 'espresso';

-- 1. Pastikan 4 kategori utama tersedia (tanpa ON CONFLICT)
DO $$
DECLARE
  c record;
  v_cat_id uuid;
BEGIN
  FOR c IN
    SELECT * FROM (VALUES
      ('Kopi', 'coffee', 1),
      ('Non-Kopi', 'cup-soda', 2),
      ('Makanan', 'utensils', 3),
      ('Snack', 'cookie', 4)
    ) AS t(name, icon_name, sort_order)
  LOOP
    SELECT id INTO v_cat_id
    FROM public.categories
    WHERE lower(trim(name)) = lower(trim(c.name))
    LIMIT 1;

    IF v_cat_id IS NULL THEN
      INSERT INTO public.categories (name, icon_name, sort_order)
      VALUES (c.name, c.icon_name, c.sort_order);
    ELSE
      UPDATE public.categories
      SET icon_name = c.icon_name,
          sort_order = c.sort_order
      WHERE id = v_cat_id;
    END IF;
  END LOOP;
END $$;

-- 2. Acuan Harga Bahan Baku, HPP Preparing, Bahan Makanan/Snack & Kemasan (47 item, tanpa ON CONFLICT)
DO $$
DECLARE
  i record;
  v_inv_id uuid;
BEGIN
  FOR i IN
    SELECT * FROM (VALUES
      -- Bahan Baku Minuman (Acuan Harga)
      ('Coffee Espresso Base', 'RM-80S-ESP', 'raw_material', 'pembelian_bahan_baku', 'gr', 1000::numeric, 250::numeric, 300::numeric),
      ('Coffee Arabika', 'RM-80S-ARB', 'raw_material', 'pembelian_bahan_baku', 'gr', 1000::numeric, 200::numeric, 450::numeric),
      ('Gula Pasir', 'RM-80S-GUL', 'raw_material', 'pembelian_bahan_baku', 'gr', 1000::numeric, 250::numeric, 27::numeric),
      ('Gula Aren', 'RM-80S-ARN', 'raw_material', 'pembelian_bahan_baku', 'gr', 500::numeric, 150::numeric, 60::numeric),
      ('Susu Fresh Milk', 'RM-80S-FML', 'raw_material', 'pembelian_bahan_baku', 'ml', 3000::numeric, 1000::numeric, 35::numeric),
      ('Susu UHT Milk', 'RM-80S-UHT', 'raw_material', 'pembelian_bahan_baku', 'ml', 3000::numeric, 1000::numeric, 35::numeric),
      ('Heavy Cream Everwhip', 'RM-80S-HCR', 'raw_material', 'pembelian_bahan_baku', 'ml', 1000::numeric, 300::numeric, 80::numeric),
      ('Creamer Bubuk', 'RM-80S-CRM', 'raw_material', 'pembelian_bahan_baku', 'gr', 1000::numeric, 250::numeric, 75::numeric),
      ('Teh Daun', 'RM-80S-TEH', 'raw_material', 'pembelian_bahan_baku', 'gr', 80::numeric, 20::numeric, 125::numeric),
      ('Syrup Drip Strawberry', 'RM-80S-DST', 'raw_material', 'pembelian_bahan_baku', 'ml', 460::numeric, 100::numeric, 285::numeric),
      ('Syrup Drip Vanilla', 'RM-80S-DVN', 'raw_material', 'pembelian_bahan_baku', 'ml', 460::numeric, 100::numeric, 285::numeric),
      ('Syrup Drip Lychee', 'RM-80S-DLY', 'raw_material', 'pembelian_bahan_baku', 'ml', 460::numeric, 100::numeric, 285::numeric),
      ('Syrup Drip Peach', 'RM-80S-DPC', 'raw_material', 'pembelian_bahan_baku', 'ml', 460::numeric, 100::numeric, 285::numeric),
      ('Syrup Drip Mixberry', 'RM-80S-DMB', 'raw_material', 'pembelian_bahan_baku', 'ml', 460::numeric, 100::numeric, 285::numeric),
      ('Syrup Drip Butterscotch', 'RM-80S-DBS', 'raw_material', 'pembelian_bahan_baku', 'ml', 460::numeric, 100::numeric, 285::numeric),
      ('Syrup Drip Caramel', 'RM-80S-DCR', 'raw_material', 'pembelian_bahan_baku', 'ml', 460::numeric, 100::numeric, 285::numeric),
      ('Syrup Drip Butterfly', 'RM-80S-DBF', 'raw_material', 'pembelian_bahan_baku', 'ml', 460::numeric, 100::numeric, 285::numeric),
      ('Citrilemon', 'RM-80S-CLM', 'raw_material', 'pembelian_bahan_baku', 'ml', 1000::numeric, 200::numeric, 170::numeric),
      ('Soda Zoda', 'RM-80S-SDA', 'raw_material', 'pembelian_bahan_baku', 'ml', 1500::numeric, 500::numeric, 28::numeric),
      ('Sunquick Lemon', 'RM-80S-SQL', 'raw_material', 'pembelian_bahan_baku', 'ml', 2000::numeric, 400::numeric, 100::numeric),
      ('Sunquick Orange', 'RM-80S-SQO', 'raw_material', 'pembelian_bahan_baku', 'ml', 2000::numeric, 400::numeric, 100::numeric),
      ('Chocolate Powder', 'RM-80S-CKL', 'raw_material', 'pembelian_bahan_baku', 'gr', 1000::numeric, 200::numeric, 180::numeric),
      ('Matcha Powder', 'RM-80S-MTC', 'raw_material', 'pembelian_bahan_baku', 'gr', 1000::numeric, 200::numeric, 180::numeric),
      ('Lychee Kaleng', 'RM-80S-LYK', 'raw_material', 'pembelian_bahan_baku', 'buah', 20::numeric, 6::numeric, 2500::numeric),
      ('Peach Kaleng', 'RM-80S-PCK', 'raw_material', 'pembelian_bahan_baku', 'slice', 20::numeric, 6::numeric, 2500::numeric),
      ('Lemon Dried', 'RM-80S-LMD', 'raw_material', 'pembelian_bahan_baku', 'slice', 35::numeric, 10::numeric, 2300::numeric),
      ('Crumble Caramel', 'RM-80S-CMB', 'raw_material', 'pembelian_bahan_baku', 'gr', 1000::numeric, 200::numeric, 100::numeric),
      -- HPP Preparing (Base Siap Pakai)
      ('Freebach Espresso (Prep 1:3)', 'PR-80S-FBE', 'raw_material', 'pembelian_bahan_baku', 'ml', 1000::numeric, 250::numeric, 100::numeric),
      ('Creamer Cair (Prep)', 'PR-80S-CRC', 'raw_material', 'pembelian_bahan_baku', 'ml', 1000::numeric, 250::numeric, 75::numeric),
      ('Simple Syrup (Prep)', 'PR-80S-SSY', 'raw_material', 'pembelian_bahan_baku', 'ml', 1250::numeric, 300::numeric, 22::numeric),
      ('Gula Aren Cair (Prep)', 'PR-80S-GAC', 'raw_material', 'pembelian_bahan_baku', 'ml', 500::numeric, 150::numeric, 60::numeric),
      ('Teh Seduh (Prep)', 'PR-80S-TEH', 'raw_material', 'pembelian_bahan_baku', 'ml', 3500::numeric, 800::numeric, 2.86::numeric),
      -- Bahan Makanan & Snack
      ('Sosis, Kentang & Nugget (Mix Snack)', 'RM-80S-MSN', 'raw_material', 'pembelian_bahan_baku', 'porsi', 30::numeric, 8::numeric, 9000::numeric),
      ('Potato Wedges', 'RM-80S-WDG', 'raw_material', 'pembelian_bahan_baku', 'porsi', 30::numeric, 8::numeric, 10000::numeric),
      ('Baso Goreng (Bahan)', 'RM-80S-BSG', 'raw_material', 'pembelian_bahan_baku', 'porsi', 30::numeric, 8::numeric, 4500::numeric),
      ('Rujak Cireng (Bahan)', 'RM-80S-RJC', 'raw_material', 'pembelian_bahan_baku', 'porsi', 30::numeric, 8::numeric, 8000::numeric),
      ('Sambosa (Bahan)', 'RM-80S-SMB', 'raw_material', 'pembelian_bahan_baku', 'porsi', 30::numeric, 8::numeric, 7000::numeric),
      ('Roti Bakar (Bahan)', 'RM-80S-RTB', 'raw_material', 'pembelian_bahan_baku', 'porsi', 30::numeric, 8::numeric, 8000::numeric),
      ('Bahan Nasi 80s', 'RM-80S-N80', 'raw_material', 'pembelian_bahan_baku', 'porsi', 25::numeric, 6::numeric, 20000::numeric),
      ('Bahan Nasi Ayam Rica', 'RM-80S-NRC', 'raw_material', 'pembelian_bahan_baku', 'porsi', 25::numeric, 6::numeric, 20000::numeric),
      ('Bahan Mie Goreng Jawa', 'RM-80S-MJW', 'raw_material', 'pembelian_bahan_baku', 'porsi', 25::numeric, 6::numeric, 20000::numeric),
      -- Kemasan & Perlengkapan
      ('Cup Plastik', 'PK-80S-CUP', 'packaging', 'kemasan_perlengkapan', 'pcs', 200::numeric, 50::numeric, 1000::numeric),
      ('Cup & Perlengkapan Minuman (Cup dll)', 'PK-80S-SET', 'packaging', 'kemasan_perlengkapan', 'set', 200::numeric, 50::numeric, 2000::numeric),
      ('Paper Filter V60', 'PK-80S-V60', 'packaging', 'kemasan_perlengkapan', 'lembar', 100::numeric, 25::numeric, 1500::numeric),
      ('Paper Tray', 'PK-80S-PTR', 'packaging', 'kemasan_perlengkapan', 'pcs', 150::numeric, 30::numeric, 500::numeric),
      ('Minyak Goreng, Knorr, Parsley, Gas & Paper Tray', 'PK-80S-FRY', 'packaging', 'kemasan_perlengkapan', 'porsi', 100::numeric, 20::numeric, 3000::numeric),
      ('Parsley & Paper Tray', 'PK-80S-PRT', 'packaging', 'kemasan_perlengkapan', 'porsi', 100::numeric, 20::numeric, 1000::numeric)
    ) AS t(name, sku, category_type, expense_category, unit, current_stock, min_stock_threshold, last_purchase_price)
  LOOP
    SELECT id INTO v_inv_id
    FROM public.inventory_items
    WHERE upper(trim(sku)) = upper(trim(i.sku))
       OR lower(trim(name)) = lower(trim(i.name))
    LIMIT 1;

    IF v_inv_id IS NULL THEN
      INSERT INTO public.inventory_items (
        name, sku, category_type, expense_category, unit, current_stock, min_stock_threshold, last_purchase_price, updated_at
      ) VALUES (
        i.name, i.sku, i.category_type, i.expense_category, i.unit, i.current_stock, i.min_stock_threshold, i.last_purchase_price, now()
      );
    ELSE
      UPDATE public.inventory_items
      SET name = i.name,
          sku = i.sku,
          category_type = i.category_type,
          expense_category = i.expense_category,
          unit = i.unit,
          last_purchase_price = i.last_purchase_price,
          updated_at = now()
      WHERE id = v_inv_id;
    END IF;
  END LOOP;
END $$;

-- 3. Insert 34 Menu & Resep HPP (hanya menyisipkan menu yang belum ada berdasarkan nama)
DO $$
DECLARE
  v_cat_coffee uuid;
  v_cat_non_coffee uuid;
  v_cat_food uuid;
  v_cat_snack uuid;
  v_menu_id uuid;
  m record;
BEGIN
  SELECT id INTO v_cat_coffee FROM public.categories WHERE lower(trim(name)) = 'kopi' LIMIT 1;
  SELECT id INTO v_cat_non_coffee FROM public.categories WHERE lower(trim(name)) = 'non-kopi' LIMIT 1;
  SELECT id INTO v_cat_food FROM public.categories WHERE lower(trim(name)) = 'makanan' LIMIT 1;
  SELECT id INTO v_cat_snack FROM public.categories WHERE lower(trim(name)) = 'snack' LIMIT 1;

  FOR m IN
    SELECT * FROM (VALUES
      -- Kopi (18)
      ('Espresso', 'Single espresso shot 20gr coffee espresso base.', 22000::numeric, 'espresso', v_cat_coffee,
        '[{"sku":"RM-80S-ESP","qty":20},{"sku":"PK-80S-SET","qty":1}]'::jsonb),
      ('Americano', 'Espresso shot 20gr dengan air mineral dingin/panas.', 25000::numeric, 'espresso', v_cat_coffee,
        '[{"sku":"RM-80S-ESP","qty":20},{"sku":"PK-80S-SET","qty":1}]'::jsonb),
      ('Longblack', 'Air panas dengan ekstraksi espresso shot 20gr di atasnya.', 25000::numeric, 'espresso', v_cat_coffee,
        '[{"sku":"RM-80S-ESP","qty":20},{"sku":"PK-80S-SET","qty":1}]'::jsonb),
      ('Cafe Latte', 'Espresso shot 20gr berpadu susu fresh milk 150ml.', 32000::numeric, 'latte', v_cat_coffee,
        '[{"sku":"RM-80S-ESP","qty":20},{"sku":"RM-80S-FML","qty":150},{"sku":"PK-80S-SET","qty":1}]'::jsonb),
      ('Cappucino', 'Espresso shot 20gr dengan susu fresh milk 150ml berbusa lembut.', 32000::numeric, 'latte', v_cat_coffee,
        '[{"sku":"RM-80S-ESP","qty":20},{"sku":"RM-80S-FML","qty":150},{"sku":"PK-80S-SET","qty":1}]'::jsonb),
      ('Mocacino', 'Espresso shot 20gr, susu fresh milk 150ml, dan chocolate powder 5gr.', 35000::numeric, 'chocolate', v_cat_coffee,
        '[{"sku":"RM-80S-ESP","qty":20},{"sku":"RM-80S-FML","qty":150},{"sku":"RM-80S-CKL","qty":5},{"sku":"PK-80S-SET","qty":1}]'::jsonb),
      ('Filter Coffee', 'Manual brew Arabika pilihan 13gr dengan karakter bersih.', 28000::numeric, 'espresso', v_cat_coffee,
        '[{"sku":"RM-80S-ARB","qty":13},{"sku":"PK-80S-SET","qty":1}]'::jsonb),
      ('80''s Sunrise', 'Signature coffee mocktail dengan Sunquick lemon, citrilemon, freebach espresso, heavy cream & drip strawberry.', 32000::numeric, 'citrus', v_cat_coffee,
        '[{"sku":"RM-80S-SQL","qty":15},{"sku":"PR-80S-SSY","qty":15},{"sku":"RM-80S-CLM","qty":5},{"sku":"PR-80S-FBE","qty":30},{"sku":"RM-80S-HCR","qty":30},{"sku":"RM-80S-DST","qty":3},{"sku":"PK-80S-SET","qty":1}]'::jsonb),
      ('80''s Sunset', 'Signature coffee mocktail dengan Sunquick orange, citrilemon, freebach espresso, heavy cream & drip strawberry.', 32000::numeric, 'citrus', v_cat_coffee,
        '[{"sku":"RM-80S-SQO","qty":15},{"sku":"PR-80S-SSY","qty":15},{"sku":"RM-80S-CLM","qty":5},{"sku":"PR-80S-FBE","qty":30},{"sku":"RM-80S-HCR","qty":30},{"sku":"RM-80S-DST","qty":3},{"sku":"PK-80S-SET","qty":1}]'::jsonb),
      ('Mont Blanc', 'Espresso shot dengan Sunquick orange, heavy cream, dan sentuhan drip vanilla.', 35000::numeric, 'latte', v_cat_coffee,
        '[{"sku":"RM-80S-SQO","qty":15},{"sku":"PR-80S-SSY","qty":15},{"sku":"RM-80S-ESP","qty":20},{"sku":"RM-80S-HCR","qty":30},{"sku":"RM-80S-DVN","qty":3},{"sku":"PK-80S-SET","qty":1}]'::jsonb),
      ('Lycheecano', 'Sparkling espresso dengan drip lychee 15ml dan soda 100ml.', 35000::numeric, 'berry', v_cat_coffee,
        '[{"sku":"RM-80S-DLY","qty":15},{"sku":"RM-80S-ESP","qty":20},{"sku":"RM-80S-SDA","qty":100},{"sku":"PK-80S-SET","qty":1}]'::jsonb),
      ('Peachcano', 'Sparkling espresso dengan drip peach 15ml dan soda 100ml.', 35000::numeric, 'citrus', v_cat_coffee,
        '[{"sku":"RM-80S-DPC","qty":15},{"sku":"RM-80S-ESP","qty":20},{"sku":"RM-80S-SDA","qty":100},{"sku":"PK-80S-SET","qty":1}]'::jsonb),
      ('Mixberrycano', 'Sparkling espresso dengan drip mixberry 15ml dan soda 100ml.', 35000::numeric, 'berry', v_cat_coffee,
        '[{"sku":"RM-80S-DMB","qty":15},{"sku":"RM-80S-ESP","qty":20},{"sku":"RM-80S-SDA","qty":100},{"sku":"PK-80S-SET","qty":1}]'::jsonb),
      ('Romano', 'Espresso shot segar berpadu citrilemon, Sunquick lemon & simple syrup.', 28000::numeric, 'citrus', v_cat_coffee,
        '[{"sku":"RM-80S-ESP","qty":20},{"sku":"RM-80S-CLM","qty":5},{"sku":"RM-80S-SQL","qty":15},{"sku":"PR-80S-SSY","qty":15},{"sku":"PK-80S-SET","qty":1}]'::jsonb),
      ('Kopi Susu 80''s', 'Freebach espresso 30ml, gula aren cair 25ml, creamer cair 30ml & susu UHT 100ml.', 28000::numeric, 'latte', v_cat_coffee,
        '[{"sku":"PR-80S-FBE","qty":30},{"sku":"PR-80S-GAC","qty":25},{"sku":"PR-80S-CRC","qty":30},{"sku":"RM-80S-UHT","qty":100},{"sku":"PK-80S-SET","qty":1}]'::jsonb),
      ('Butterscotch Latte', 'Freebach espresso 30ml dengan drip butterscotch 15ml dan susu fresh milk 150ml.', 35000::numeric, 'latte', v_cat_coffee,
        '[{"sku":"RM-80S-DBS","qty":15},{"sku":"PR-80S-FBE","qty":30},{"sku":"RM-80S-FML","qty":150},{"sku":"PK-80S-SET","qty":1}]'::jsonb),
      ('Seasalt Caramel Latte', 'Freebach espresso, drip caramel, fresh milk, heavy cream, drip vanilla & crumble caramel.', 38000::numeric, 'latte', v_cat_coffee,
        '[{"sku":"RM-80S-DCR","qty":15},{"sku":"PR-80S-FBE","qty":30},{"sku":"RM-80S-FML","qty":150},{"sku":"RM-80S-HCR","qty":30},{"sku":"RM-80S-DVN","qty":3},{"sku":"RM-80S-CMB","qty":10},{"sku":"PK-80S-SET","qty":1}]'::jsonb),
      ('Caramel Latte', 'Freebach espresso 30ml dengan drip caramel 15ml dan susu fresh milk 150ml.', 35000::numeric, 'latte', v_cat_coffee,
        '[{"sku":"RM-80S-DCR","qty":15},{"sku":"PR-80S-FBE","qty":30},{"sku":"RM-80S-FML","qty":150},{"sku":"PK-80S-SET","qty":1}]'::jsonb),
      -- Non-Kopi & Teh (7)
      ('80''s Widow', 'Signature mocktail butterfly 15ml, Sunquick lemon, citrilemon, heavy cream & drip strawberry.', 32000::numeric, 'berry', v_cat_non_coffee,
        '[{"sku":"RM-80S-DBF","qty":15},{"sku":"RM-80S-SQL","qty":15},{"sku":"RM-80S-CLM","qty":5},{"sku":"RM-80S-HCR","qty":30},{"sku":"RM-80S-DST","qty":3},{"sku":"PK-80S-SET","qty":1}]'::jsonb),
      ('Chocolate 80''s', 'Chocolate powder 25gr dengan susu UHT 100ml dan simple syrup 25ml.', 28000::numeric, 'chocolate', v_cat_non_coffee,
        '[{"sku":"RM-80S-CKL","qty":25},{"sku":"RM-80S-UHT","qty":100},{"sku":"PR-80S-SSY","qty":25},{"sku":"PK-80S-SET","qty":1}]'::jsonb),
      ('Matcha Latte 80''s', 'Matcha powder 25gr dengan susu UHT 100ml dan simple syrup 25ml.', 28000::numeric, 'matcha', v_cat_non_coffee,
        '[{"sku":"RM-80S-MTC","qty":25},{"sku":"RM-80S-UHT","qty":100},{"sku":"PR-80S-SSY","qty":25},{"sku":"PK-80S-SET","qty":1}]'::jsonb),
      ('Matcha Strawberry 80''s', 'Matcha powder 25gr, susu UHT 100ml & drip strawberry 15ml.', 34000::numeric, 'matcha', v_cat_non_coffee,
        '[{"sku":"RM-80S-MTC","qty":25},{"sku":"RM-80S-UHT","qty":100},{"sku":"RM-80S-DST","qty":15},{"sku":"PK-80S-SET","qty":1}]'::jsonb),
      ('Lychee Tea', 'Teh seduh 200ml dengan drip lychee 15ml dan topping buah lychee kaleng.', 25000::numeric, 'berry', v_cat_non_coffee,
        '[{"sku":"RM-80S-DLY","qty":15},{"sku":"PR-80S-TEH","qty":200},{"sku":"RM-80S-LYK","qty":1},{"sku":"PK-80S-SET","qty":1}]'::jsonb),
      ('Peach Tea', 'Teh seduh 200ml dengan drip peach 15ml dan potongan buah peach kaleng.', 25000::numeric, 'citrus', v_cat_non_coffee,
        '[{"sku":"RM-80S-DPC","qty":15},{"sku":"PR-80S-TEH","qty":200},{"sku":"RM-80S-PCK","qty":1},{"sku":"PK-80S-SET","qty":1}]'::jsonb),
      ('Lemon Tea', 'Teh seduh 200ml, Sunquick lemon, citrilemon, simple syrup & garnish lemon dried.', 24000::numeric, 'citrus', v_cat_non_coffee,
        '[{"sku":"RM-80S-SQL","qty":15},{"sku":"RM-80S-CLM","qty":5},{"sku":"PR-80S-SSY","qty":15},{"sku":"PR-80S-TEH","qty":200},{"sku":"RM-80S-LMD","qty":1},{"sku":"PK-80S-SET","qty":1}]'::jsonb),
      -- Makanan Berat (3)
      ('Nasi 80s', 'Menu utama khas 80s dengan porsi lengkap.', 35000::numeric, 'savory', v_cat_food,
        '[{"sku":"RM-80S-N80","qty":1}]'::jsonb),
      ('Nasi Ayam Rica', 'Nasi hangat dengan ayam bumbu rica-rica pedas gurih.', 33000::numeric, 'savory', v_cat_food,
        '[{"sku":"RM-80S-NRC","qty":1}]'::jsonb),
      ('Mie Goreng Jawa', 'Mie goreng bumbu khas Jawa dimasak hangat per porsi.', 30000::numeric, 'savory', v_cat_food,
        '[{"sku":"RM-80S-MJW","qty":1}]'::jsonb),
      -- Snack (6)
      ('Mix Snack', 'Platter gorengan sosis, kentang & nugget disajikan dengan parsley & paper tray.', 20000::numeric, 'pastry', v_cat_snack,
        '[{"sku":"RM-80S-MSN","qty":1},{"sku":"PK-80S-FRY","qty":1}]'::jsonb),
      ('Wedges 80s', 'Potato wedges renyah taburan parsley disajikan di paper tray.', 20000::numeric, 'pastry', v_cat_snack,
        '[{"sku":"RM-80S-WDG","qty":1},{"sku":"PK-80S-PRT","qty":1}]'::jsonb),
      ('Baso Goreng', 'Baso goreng renyah disajikan hangat dengan seasoning & paper tray.', 20000::numeric, 'pastry', v_cat_snack,
        '[{"sku":"RM-80S-BSG","qty":1},{"sku":"PK-80S-FRY","qty":1}]'::jsonb),
      ('Rujak Cireng', 'Cireng crispy dengan bumbu rujak pedas manis di paper tray.', 15000::numeric, 'pastry', v_cat_snack,
        '[{"sku":"RM-80S-RJC","qty":1},{"sku":"PK-80S-PTR","qty":1}]'::jsonb),
      ('Sambosa', 'Sambosa goreng renyah disajikan hangat di paper tray.', 15000::numeric, 'pastry', v_cat_snack,
        '[{"sku":"RM-80S-SMB","qty":1},{"sku":"PK-80S-FRY","qty":1}]'::jsonb),
      ('Roti Bakar', 'Roti bakar hangat disajikan di paper tray.', 15000::numeric, 'pastry', v_cat_snack,
        '[{"sku":"RM-80S-RTB","qty":1},{"sku":"PK-80S-PTR","qty":1}]'::jsonb)
    ) AS t(name, description, selling_price, visual_tone, category_id, recipes)
  LOOP
    SELECT id INTO v_menu_id
    FROM public.menus
    WHERE lower(trim(name)) = lower(trim(m.name))
    LIMIT 1;

    IF v_menu_id IS NULL THEN
      INSERT INTO public.menus (category_id, name, description, selling_price, is_available, visual_tone)
      VALUES (m.category_id, m.name, m.description, m.selling_price, true, m.visual_tone)
      RETURNING id INTO v_menu_id;

      INSERT INTO public.menu_recipes (menu_id, inventory_item_id, quantity_needed)
      SELECT v_menu_id, inv.id, (r->>'qty')::numeric
      FROM jsonb_array_elements(m.recipes) AS r
      JOIN LATERAL (
        SELECT id
        FROM public.inventory_items
        WHERE upper(trim(sku)) = upper(trim(r->>'sku'))
        LIMIT 1
      ) inv ON true;
    END IF;
  END LOOP;
END $$;

COMMIT;
