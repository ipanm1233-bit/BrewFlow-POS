import type { Category, InventoryItem, MenuItem, MenuRecipeItem } from '../types';
import { resolveMenuCategoryId } from '../utils/menuCategoryMatcher';

const CATALOG_TIMESTAMP = '2026-01-01T00:00:00.000Z';

function makeRawMaterial(
  id: string,
  sku: string,
  name: string,
  unit: string,
  lastPurchasePrice: number,
  currentStock: number,
  minStockThreshold: number
): InventoryItem {
  return {
    id,
    name,
    sku,
    category_type: 'raw_material',
    expense_category: 'pembelian_bahan_baku',
    unit,
    current_stock: currentStock,
    min_stock_threshold: minStockThreshold,
    last_purchase_price: lastPurchasePrice,
    updated_at: CATALOG_TIMESTAMP,
  };
}

function makePackaging(
  id: string,
  sku: string,
  name: string,
  unit: string,
  lastPurchasePrice: number,
  currentStock: number,
  minStockThreshold: number
): InventoryItem {
  return {
    id,
    name,
    sku,
    category_type: 'packaging',
    expense_category: 'kemasan_perlengkapan',
    unit,
    current_stock: currentStock,
    min_stock_threshold: minStockThreshold,
    last_purchase_price: lastPurchasePrice,
    updated_at: CATALOG_TIMESTAMP,
  };
}

/**
 * Daftar lengkap Bahan Baku (Acuan Harga), Base HPP Preparing, Bahan Makanan/Snack,
 * dan Kemasan & Perlengkapan untuk katalog 80's Coffee Shop.
 */
export const CLIENT_80S_INVENTORY: InventoryItem[] = [
  // --- ACUAN HARGA: BAHAN BAKU MINUMAN ---
  makeRawMaterial('inv-80s-coffee-espresso', 'RM-80S-ESP', 'Coffee Espresso Base', 'gr', 300, 1000, 250),
  makeRawMaterial('inv-80s-coffee-arabika', 'RM-80S-ARB', 'Coffee Arabika', 'gr', 450, 1000, 200),
  makeRawMaterial('inv-80s-gula-pasir', 'RM-80S-GUL', 'Gula Pasir', 'gr', 27, 1000, 250),
  makeRawMaterial('inv-80s-gula-aren', 'RM-80S-ARN', 'Gula Aren', 'gr', 60, 500, 150),
  makeRawMaterial('inv-80s-fresh-milk', 'RM-80S-FML', 'Susu Fresh Milk', 'ml', 35, 3000, 1000),
  makeRawMaterial('inv-80s-uht-milk', 'RM-80S-UHT', 'Susu UHT Milk', 'ml', 35, 3000, 1000),
  makeRawMaterial('inv-80s-heavy-cream', 'RM-80S-HCR', 'Heavy Cream Everwhip', 'ml', 80, 1000, 300),
  makeRawMaterial('inv-80s-creamer', 'RM-80S-CRM', 'Creamer Bubuk', 'gr', 75, 1000, 250),
  makeRawMaterial('inv-80s-teh', 'RM-80S-TEH', 'Teh Daun', 'gr', 125, 80, 20),
  makeRawMaterial('inv-80s-drip-strawberry', 'RM-80S-DST', 'Syrup Drip Strawberry', 'ml', 285, 460, 100),
  makeRawMaterial('inv-80s-drip-vanilla', 'RM-80S-DVN', 'Syrup Drip Vanilla', 'ml', 285, 460, 100),
  makeRawMaterial('inv-80s-drip-lychee', 'RM-80S-DLY', 'Syrup Drip Lychee', 'ml', 285, 460, 100),
  makeRawMaterial('inv-80s-drip-peach', 'RM-80S-DPC', 'Syrup Drip Peach', 'ml', 285, 460, 100),
  makeRawMaterial('inv-80s-drip-mixberry', 'RM-80S-DMB', 'Syrup Drip Mixberry', 'ml', 285, 460, 100),
  makeRawMaterial('inv-80s-drip-butterscotch', 'RM-80S-DBS', 'Syrup Drip Butterscotch', 'ml', 285, 460, 100),
  makeRawMaterial('inv-80s-drip-caramel', 'RM-80S-DCR', 'Syrup Drip Caramel', 'ml', 285, 460, 100),
  makeRawMaterial('inv-80s-drip-butterfly', 'RM-80S-DBF', 'Syrup Drip Butterfly', 'ml', 285, 460, 100),
  makeRawMaterial('inv-80s-citrilemon', 'RM-80S-CLM', 'Citrilemon', 'ml', 170, 1000, 200),
  makeRawMaterial('inv-80s-soda-zoda', 'RM-80S-SDA', 'Soda Zoda', 'ml', 28, 1500, 500),
  makeRawMaterial('inv-80s-sunquick-lemon', 'RM-80S-SQL', 'Sunquick Lemon', 'ml', 100, 2000, 400),
  makeRawMaterial('inv-80s-sunquick-orange', 'RM-80S-SQO', 'Sunquick Orange', 'ml', 100, 2000, 400),
  makeRawMaterial('inv-80s-coklat', 'RM-80S-CKL', 'Chocolate Powder', 'gr', 180, 1000, 200),
  makeRawMaterial('inv-80s-matcha', 'RM-80S-MTC', 'Matcha Powder', 'gr', 180, 1000, 200),
  makeRawMaterial('inv-80s-lychee-kaleng', 'RM-80S-LYK', 'Lychee Kaleng', 'buah', 2500, 20, 6),
  makeRawMaterial('inv-80s-peach-kaleng', 'RM-80S-PCK', 'Peach Kaleng', 'slice', 2500, 20, 6),
  makeRawMaterial('inv-80s-lemon-dried', 'RM-80S-LMD', 'Lemon Dried', 'slice', 2300, 35, 10),
  makeRawMaterial('inv-80s-crumble-caramel', 'RM-80S-CMB', 'Crumble Caramel', 'gr', 100, 1000, 200),

  // --- HPP PREPARING (BASE SIAP PAKAI) ---
  makeRawMaterial('inv-80s-prep-freebach', 'PR-80S-FBE', 'Freebach Espresso (Prep 1:3)', 'ml', 100, 1000, 250),
  makeRawMaterial('inv-80s-prep-creamer', 'PR-80S-CRC', 'Creamer Cair (Prep)', 'ml', 75, 1000, 250),
  makeRawMaterial('inv-80s-prep-simple-syrup', 'PR-80S-SSY', 'Simple Syrup (Prep)', 'ml', 22, 1250, 300),
  makeRawMaterial('inv-80s-prep-gula-aren', 'PR-80S-GAC', 'Gula Aren Cair (Prep)', 'ml', 60, 500, 150),
  makeRawMaterial('inv-80s-prep-teh', 'PR-80S-TEH', 'Teh Seduh (Prep)', 'ml', 2.86, 3500, 800),

  // --- BAHAN MAKANAN & SNACK ---
  makeRawMaterial('inv-80s-food-mix-snack', 'RM-80S-MSN', 'Sosis, Kentang & Nugget (Mix Snack)', 'porsi', 9000, 30, 8),
  makeRawMaterial('inv-80s-food-wedges', 'RM-80S-WDG', 'Potato Wedges', 'porsi', 10000, 30, 8),
  makeRawMaterial('inv-80s-food-baso-goreng', 'RM-80S-BSG', 'Baso Goreng (Bahan)', 'porsi', 4500, 30, 8),
  makeRawMaterial('inv-80s-food-rujak-cireng', 'RM-80S-RJC', 'Rujak Cireng (Bahan)', 'porsi', 8000, 30, 8),
  makeRawMaterial('inv-80s-food-sambosa', 'RM-80S-SMB', 'Sambosa (Bahan)', 'porsi', 7000, 30, 8),
  makeRawMaterial('inv-80s-food-roti-bakar', 'RM-80S-RTB', 'Roti Bakar (Bahan)', 'porsi', 8000, 30, 8),
  makeRawMaterial('inv-80s-food-nasi-80s', 'RM-80S-N80', 'Bahan Nasi 80s', 'porsi', 20000, 25, 6),
  makeRawMaterial('inv-80s-food-nasi-rica', 'RM-80S-NRC', 'Bahan Nasi Ayam Rica', 'porsi', 20000, 25, 6),
  makeRawMaterial('inv-80s-food-mie-jawa', 'RM-80S-MJW', 'Bahan Mie Goreng Jawa', 'porsi', 20000, 25, 6),

  // --- KEMASAN & PERLENGKAPAN ---
  makePackaging('inv-80s-pack-cup-plastik', 'PK-80S-CUP', 'Cup Plastik', 'pcs', 1000, 200, 50),
  makePackaging(
    'inv-80s-pack-cup-set',
    'PK-80S-SET',
    'Cup & Perlengkapan Minuman (Cup dll)',
    'set',
    2000,
    200,
    50
  ),
  makePackaging('inv-80s-pack-v60', 'PK-80S-V60', 'Paper Filter V60', 'lembar', 1500, 100, 25),
  makePackaging('inv-80s-pack-paper-tray', 'PK-80S-PTR', 'Paper Tray', 'pcs', 500, 150, 30),
  makePackaging(
    'inv-80s-pack-fry-seasoning',
    'PK-80S-FRY',
    'Minyak Goreng, Knorr, Parsley, Gas & Paper Tray',
    'porsi',
    3000,
    100,
    20
  ),
  makePackaging(
    'inv-80s-pack-parsley-tray',
    'PK-80S-PRT',
    'Parsley & Paper Tray',
    'porsi',
    1000,
    100,
    20
  ),
];

function makeRecipes(menuId: string, lines: Array<[string, number]>): MenuRecipeItem[] {
  return lines.map(([inventoryItemId, quantityNeeded], idx) => ({
    id: `rec-${menuId}-${idx + 1}`,
    menu_id: menuId,
    inventory_item_id: inventoryItemId,
    quantity_needed: quantityNeeded,
  }));
}

function makeMenu(params: {
  id: string;
  categoryId: 'cat-coffee' | 'cat-non-coffee' | 'cat-food' | 'cat-snack';
  name: string;
  description: string;
  sellingPrice: number;
  visualTone: MenuItem['visual_tone'];
  recipes: Array<[string, number]>;
}): MenuItem {
  return {
    id: params.id,
    category_id: params.categoryId,
    name: params.name,
    description: params.description,
    selling_price: params.sellingPrice,
    is_available: true,
    visual_tone: params.visualTone,
    recipes: makeRecipes(params.id, params.recipes),
  };
}

/**
 * 34 Menu Lengkap Katalog 80's Coffee Shop beserta komposisi resep BOM & HPP.
 * Catatan: Harga jual Makanan & Snack mengikuti daftar acuan client;
 * harga jual Minuman & Wedges 80s memakai saran awal berbasis margin sehat dan dapat diubah kapan saja oleh Owner.
 */
export const CLIENT_80S_MENUS: MenuItem[] = [
  // =========================================================================
  // KOPI & SIGNATURE ESPRESSO (18 MENU)
  // =========================================================================
  makeMenu({
    id: 'menu-80s-espresso',
    categoryId: 'cat-coffee',
    name: 'Espresso',
    description: 'Single espresso shot 20gr coffee espresso base.',
    sellingPrice: 22000,
    visualTone: 'espresso',
    recipes: [
      ['inv-80s-coffee-espresso', 20],
      ['inv-80s-pack-cup-set', 1],
    ],
  }),
  makeMenu({
    id: 'menu-80s-americano',
    categoryId: 'cat-coffee',
    name: 'Americano',
    description: 'Espresso shot 20gr dengan air mineral dingin/panas.',
    sellingPrice: 25000,
    visualTone: 'espresso',
    recipes: [
      ['inv-80s-coffee-espresso', 20],
      ['inv-80s-pack-cup-set', 1],
    ],
  }),
  makeMenu({
    id: 'menu-80s-longblack',
    categoryId: 'cat-coffee',
    name: 'Longblack',
    description: 'Air panas dengan ekstraksi espresso shot 20gr di atasnya.',
    sellingPrice: 25000,
    visualTone: 'espresso',
    recipes: [
      ['inv-80s-coffee-espresso', 20],
      ['inv-80s-pack-cup-set', 1],
    ],
  }),
  makeMenu({
    id: 'menu-80s-cafe-latte',
    categoryId: 'cat-coffee',
    name: 'Cafe Latte',
    description: 'Espresso shot 20gr berpadu susu fresh milk 150ml.',
    sellingPrice: 32000,
    visualTone: 'latte',
    recipes: [
      ['inv-80s-coffee-espresso', 20],
      ['inv-80s-fresh-milk', 150],
      ['inv-80s-pack-cup-set', 1],
    ],
  }),
  makeMenu({
    id: 'menu-80s-cappucino',
    categoryId: 'cat-coffee',
    name: 'Cappucino',
    description: 'Espresso shot 20gr dengan susu fresh milk 150ml berbusa lembut.',
    sellingPrice: 32000,
    visualTone: 'latte',
    recipes: [
      ['inv-80s-coffee-espresso', 20],
      ['inv-80s-fresh-milk', 150],
      ['inv-80s-pack-cup-set', 1],
    ],
  }),
  makeMenu({
    id: 'menu-80s-mocacino',
    categoryId: 'cat-coffee',
    name: 'Mocacino',
    description: 'Espresso shot 20gr, susu fresh milk 150ml, dan chocolate powder 5gr.',
    sellingPrice: 35000,
    visualTone: 'chocolate',
    recipes: [
      ['inv-80s-coffee-espresso', 20],
      ['inv-80s-fresh-milk', 150],
      ['inv-80s-coklat', 5],
      ['inv-80s-pack-cup-set', 1],
    ],
  }),
  makeMenu({
    id: 'menu-80s-filter-coffee',
    categoryId: 'cat-coffee',
    name: 'Filter Coffee',
    description: 'Manual brew Arabika pilihan 13gr dengan karakter bersih.',
    sellingPrice: 28000,
    visualTone: 'espresso',
    recipes: [
      ['inv-80s-coffee-arabika', 13],
      ['inv-80s-pack-cup-set', 1],
    ],
  }),
  makeMenu({
    id: 'menu-80s-sunrise',
    categoryId: 'cat-coffee',
    name: "80's Sunrise",
    description: 'Signature coffee mocktail dengan Sunquick lemon, citrilemon, freebach espresso, heavy cream & drip strawberry.',
    sellingPrice: 32000,
    visualTone: 'citrus',
    recipes: [
      ['inv-80s-sunquick-lemon', 15],
      ['inv-80s-prep-simple-syrup', 15],
      ['inv-80s-citrilemon', 5],
      ['inv-80s-prep-freebach', 30],
      ['inv-80s-heavy-cream', 30],
      ['inv-80s-drip-strawberry', 3],
      ['inv-80s-pack-cup-set', 1],
    ],
  }),
  makeMenu({
    id: 'menu-80s-sunset',
    categoryId: 'cat-coffee',
    name: "80's Sunset",
    description: 'Signature coffee mocktail dengan Sunquick orange, citrilemon, freebach espresso, heavy cream & drip strawberry.',
    sellingPrice: 32000,
    visualTone: 'citrus',
    recipes: [
      ['inv-80s-sunquick-orange', 15],
      ['inv-80s-prep-simple-syrup', 15],
      ['inv-80s-citrilemon', 5],
      ['inv-80s-prep-freebach', 30],
      ['inv-80s-heavy-cream', 30],
      ['inv-80s-drip-strawberry', 3],
      ['inv-80s-pack-cup-set', 1],
    ],
  }),
  makeMenu({
    id: 'menu-80s-mont-blanc',
    categoryId: 'cat-coffee',
    name: 'Mont Blanc',
    description: 'Espresso shot dengan Sunquick orange, heavy cream, dan sentuhan drip vanilla.',
    sellingPrice: 35000,
    visualTone: 'latte',
    recipes: [
      ['inv-80s-sunquick-orange', 15],
      ['inv-80s-prep-simple-syrup', 15],
      ['inv-80s-coffee-espresso', 20],
      ['inv-80s-heavy-cream', 30],
      ['inv-80s-drip-vanilla', 3],
      ['inv-80s-pack-cup-set', 1],
    ],
  }),
  makeMenu({
    id: 'menu-80s-lycheecano',
    categoryId: 'cat-coffee',
    name: 'Lycheecano',
    description: 'Sparkling espresso dengan drip lychee 15ml dan soda 100ml.',
    sellingPrice: 35000,
    visualTone: 'berry',
    recipes: [
      ['inv-80s-drip-lychee', 15],
      ['inv-80s-coffee-espresso', 20],
      ['inv-80s-soda-zoda', 100],
      ['inv-80s-pack-cup-set', 1],
    ],
  }),
  makeMenu({
    id: 'menu-80s-peachcano',
    categoryId: 'cat-coffee',
    name: 'Peachcano',
    description: 'Sparkling espresso dengan drip peach 15ml dan soda 100ml.',
    sellingPrice: 35000,
    visualTone: 'citrus',
    recipes: [
      ['inv-80s-drip-peach', 15],
      ['inv-80s-coffee-espresso', 20],
      ['inv-80s-soda-zoda', 100],
      ['inv-80s-pack-cup-set', 1],
    ],
  }),
  makeMenu({
    id: 'menu-80s-mixberrycano',
    categoryId: 'cat-coffee',
    name: 'Mixberrycano',
    description: 'Sparkling espresso dengan drip mixberry 15ml dan soda 100ml.',
    sellingPrice: 35000,
    visualTone: 'berry',
    recipes: [
      ['inv-80s-drip-mixberry', 15],
      ['inv-80s-coffee-espresso', 20],
      ['inv-80s-soda-zoda', 100],
      ['inv-80s-pack-cup-set', 1],
    ],
  }),
  makeMenu({
    id: 'menu-80s-romano',
    categoryId: 'cat-coffee',
    name: 'Romano',
    description: 'Espresso shot segar berpadu citrilemon, Sunquick lemon & simple syrup.',
    sellingPrice: 28000,
    visualTone: 'citrus',
    recipes: [
      ['inv-80s-coffee-espresso', 20],
      ['inv-80s-citrilemon', 5],
      ['inv-80s-sunquick-lemon', 15],
      ['inv-80s-prep-simple-syrup', 15],
      ['inv-80s-pack-cup-set', 1],
    ],
  }),
  makeMenu({
    id: 'menu-80s-kopi-susu',
    categoryId: 'cat-coffee',
    name: "Kopi Susu 80's",
    description: 'Freebach espresso 30ml, gula aren cair 25ml, creamer cair 30ml & susu UHT 100ml.',
    sellingPrice: 28000,
    visualTone: 'latte',
    recipes: [
      ['inv-80s-prep-freebach', 30],
      ['inv-80s-prep-gula-aren', 25],
      ['inv-80s-prep-creamer', 30],
      ['inv-80s-uht-milk', 100],
      ['inv-80s-pack-cup-set', 1],
    ],
  }),
  makeMenu({
    id: 'menu-80s-butterscotch-latte',
    categoryId: 'cat-coffee',
    name: 'Butterscotch Latte',
    description: 'Freebach espresso 30ml dengan drip butterscotch 15ml dan susu fresh milk 150ml.',
    sellingPrice: 35000,
    visualTone: 'latte',
    recipes: [
      ['inv-80s-drip-butterscotch', 15],
      ['inv-80s-prep-freebach', 30],
      ['inv-80s-fresh-milk', 150],
      ['inv-80s-pack-cup-set', 1],
    ],
  }),
  makeMenu({
    id: 'menu-80s-seasalt-caramel-latte',
    categoryId: 'cat-coffee',
    name: 'Seasalt Caramel Latte',
    description: 'Freebach espresso, drip caramel, fresh milk, heavy cream, drip vanilla & crumble caramel.',
    sellingPrice: 38000,
    visualTone: 'latte',
    recipes: [
      ['inv-80s-drip-caramel', 15],
      ['inv-80s-prep-freebach', 30],
      ['inv-80s-fresh-milk', 150],
      ['inv-80s-heavy-cream', 30],
      ['inv-80s-drip-vanilla', 3],
      ['inv-80s-crumble-caramel', 10],
      ['inv-80s-pack-cup-set', 1],
    ],
  }),
  makeMenu({
    id: 'menu-80s-caramel-latte',
    categoryId: 'cat-coffee',
    name: 'Caramel Latte',
    description: 'Freebach espresso 30ml dengan drip caramel 15ml dan susu fresh milk 150ml.',
    sellingPrice: 35000,
    visualTone: 'latte',
    recipes: [
      ['inv-80s-drip-caramel', 15],
      ['inv-80s-prep-freebach', 30],
      ['inv-80s-fresh-milk', 150],
      ['inv-80s-pack-cup-set', 1],
    ],
  }),

  // =========================================================================
  // NON-KOPI & TEH (7 MENU)
  // =========================================================================
  makeMenu({
    id: 'menu-80s-widow',
    categoryId: 'cat-non-coffee',
    name: "80's Widow",
    description: 'Signature mocktail butterfly 15ml, Sunquick lemon, citrilemon, heavy cream & drip strawberry.',
    sellingPrice: 32000,
    visualTone: 'berry',
    recipes: [
      ['inv-80s-drip-butterfly', 15],
      ['inv-80s-sunquick-lemon', 15],
      ['inv-80s-citrilemon', 5],
      ['inv-80s-heavy-cream', 30],
      ['inv-80s-drip-strawberry', 3],
      ['inv-80s-pack-cup-set', 1],
    ],
  }),
  makeMenu({
    id: 'menu-80s-chocolate',
    categoryId: 'cat-non-coffee',
    name: "Chocolate 80's",
    description: 'Chocolate powder 25gr dengan susu UHT 100ml dan simple syrup 25ml.',
    sellingPrice: 28000,
    visualTone: 'chocolate',
    recipes: [
      ['inv-80s-coklat', 25],
      ['inv-80s-uht-milk', 100],
      ['inv-80s-prep-simple-syrup', 25],
      ['inv-80s-pack-cup-set', 1],
    ],
  }),
  makeMenu({
    id: 'menu-80s-matcha-latte',
    categoryId: 'cat-non-coffee',
    name: "Matcha Latte 80's",
    description: 'Matcha powder 25gr dengan susu UHT 100ml dan simple syrup 25ml.',
    sellingPrice: 28000,
    visualTone: 'matcha',
    recipes: [
      ['inv-80s-matcha', 25],
      ['inv-80s-uht-milk', 100],
      ['inv-80s-prep-simple-syrup', 25],
      ['inv-80s-pack-cup-set', 1],
    ],
  }),
  makeMenu({
    id: 'menu-80s-matcha-strawberry',
    categoryId: 'cat-non-coffee',
    name: "Matcha Strawberry 80's",
    description: 'Matcha powder 25gr, susu UHT 100ml & drip strawberry 15ml.',
    sellingPrice: 34000,
    visualTone: 'matcha',
    recipes: [
      ['inv-80s-matcha', 25],
      ['inv-80s-uht-milk', 100],
      ['inv-80s-drip-strawberry', 15],
      ['inv-80s-pack-cup-set', 1],
    ],
  }),
  makeMenu({
    id: 'menu-80s-lychee-tea',
    categoryId: 'cat-non-coffee',
    name: 'Lychee Tea',
    description: 'Teh seduh 200ml dengan drip lychee 15ml dan topping buah lychee kaleng.',
    sellingPrice: 25000,
    visualTone: 'berry',
    recipes: [
      ['inv-80s-drip-lychee', 15],
      ['inv-80s-prep-teh', 200],
      ['inv-80s-lychee-kaleng', 1],
      ['inv-80s-pack-cup-set', 1],
    ],
  }),
  makeMenu({
    id: 'menu-80s-peach-tea',
    categoryId: 'cat-non-coffee',
    name: 'Peach Tea',
    description: 'Teh seduh 200ml dengan drip peach 15ml dan potongan buah peach kaleng.',
    sellingPrice: 25000,
    visualTone: 'citrus',
    recipes: [
      ['inv-80s-drip-peach', 15],
      ['inv-80s-prep-teh', 200],
      ['inv-80s-peach-kaleng', 1],
      ['inv-80s-pack-cup-set', 1],
    ],
  }),
  makeMenu({
    id: 'menu-80s-lemon-tea',
    categoryId: 'cat-non-coffee',
    name: 'Lemon Tea',
    description: 'Teh seduh 200ml, Sunquick lemon, citrilemon, simple syrup & garnish lemon dried.',
    sellingPrice: 24000,
    visualTone: 'citrus',
    recipes: [
      ['inv-80s-sunquick-lemon', 15],
      ['inv-80s-citrilemon', 5],
      ['inv-80s-prep-simple-syrup', 15],
      ['inv-80s-prep-teh', 200],
      ['inv-80s-lemon-dried', 1],
      ['inv-80s-pack-cup-set', 1],
    ],
  }),

  // =========================================================================
  // MAKANAN BERAT (3 MENU)
  // =========================================================================
  makeMenu({
    id: 'menu-80s-nasi-80s',
    categoryId: 'cat-food',
    name: 'Nasi 80s',
    description: 'Menu utama khas 80s dengan porsi lengkap.',
    sellingPrice: 35000,
    visualTone: 'savory',
    recipes: [['inv-80s-food-nasi-80s', 1]],
  }),
  makeMenu({
    id: 'menu-80s-nasi-ayam-rica',
    categoryId: 'cat-food',
    name: 'Nasi Ayam Rica',
    description: 'Nasi hangat dengan ayam bumbu rica-rica pedas gurih.',
    sellingPrice: 33000,
    visualTone: 'savory',
    recipes: [['inv-80s-food-nasi-rica', 1]],
  }),
  makeMenu({
    id: 'menu-80s-mie-goreng-jawa',
    categoryId: 'cat-food',
    name: 'Mie Goreng Jawa',
    description: 'Mie goreng bumbu khas Jawa dimasak hangat per porsi.',
    sellingPrice: 30000,
    visualTone: 'savory',
    recipes: [['inv-80s-food-mie-jawa', 1]],
  }),

  // =========================================================================
  // SNACK (6 MENU)
  // =========================================================================
  makeMenu({
    id: 'menu-80s-mix-snack',
    categoryId: 'cat-snack',
    name: 'Mix Snack',
    description: 'Platter gorengan sosis, kentang & nugget disajikan dengan parsley & paper tray.',
    sellingPrice: 20000,
    visualTone: 'pastry',
    recipes: [
      ['inv-80s-food-mix-snack', 1],
      ['inv-80s-pack-fry-seasoning', 1],
    ],
  }),
  makeMenu({
    id: 'menu-80s-wedges',
    categoryId: 'cat-snack',
    name: 'Wedges 80s',
    description: 'Potato wedges renyah taburan parsley disajikan di paper tray.',
    sellingPrice: 20000,
    visualTone: 'pastry',
    recipes: [
      ['inv-80s-food-wedges', 1],
      ['inv-80s-pack-parsley-tray', 1],
    ],
  }),
  makeMenu({
    id: 'menu-80s-baso-goreng',
    categoryId: 'cat-snack',
    name: 'Baso Goreng',
    description: 'Baso goreng renyah disajikan hangat dengan seasoning & paper tray.',
    sellingPrice: 20000,
    visualTone: 'pastry',
    recipes: [
      ['inv-80s-food-baso-goreng', 1],
      ['inv-80s-pack-fry-seasoning', 1],
    ],
  }),
  makeMenu({
    id: 'menu-80s-rujak-cireng',
    categoryId: 'cat-snack',
    name: 'Rujak Cireng',
    description: 'Cireng crispy dengan bumbu rujak pedas manis di paper tray.',
    sellingPrice: 15000,
    visualTone: 'pastry',
    recipes: [
      ['inv-80s-food-rujak-cireng', 1],
      ['inv-80s-pack-paper-tray', 1],
    ],
  }),
  makeMenu({
    id: 'menu-80s-sambosa',
    categoryId: 'cat-snack',
    name: 'Sambosa',
    description: 'Sambosa goreng renyah disajikan hangat di paper tray.',
    sellingPrice: 15000,
    visualTone: 'pastry',
    recipes: [
      ['inv-80s-food-sambosa', 1],
      ['inv-80s-pack-fry-seasoning', 1],
    ],
  }),
  makeMenu({
    id: 'menu-80s-roti-bakar',
    categoryId: 'cat-snack',
    name: 'Roti Bakar',
    description: 'Roti bakar hangat disajikan di paper tray.',
    sellingPrice: 15000,
    visualTone: 'pastry',
    recipes: [
      ['inv-80s-food-roti-bakar', 1],
      ['inv-80s-pack-paper-tray', 1],
    ],
  }),
];

function normalizeKey(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

export interface ClientCatalogMergeResult {
  mergedInventory: InventoryItem[];
  mergedMenus: MenuItem[];
  addedInventory: InventoryItem[];
  addedMenus: MenuItem[];
  skippedInventoryCount: number;
  skippedMenusCount: number;
}

/**
 * Pure & idempotent merge helper:
 * - Menambahkan item inventori & menu dari katalog 80's yang belum ada.
 * - Tidak menimpa stok/harga item atau menu yang sudah dimodifikasi user.
 * - Menyelaraskan ID bahan baku di dalam resep BOM dengan ID inventori aktual (termasuk UUID Supabase).
 */
export function mergeClientCatalog80s(
  existingInventory: InventoryItem[],
  existingMenus: MenuItem[],
  activeCategories: Category[],
  nowIso = new Date().toISOString()
): ClientCatalogMergeResult {
  const invBySku = new Map<string, InventoryItem>();
  const invByName = new Map<string, InventoryItem>();
  for (const inv of existingInventory) {
    if (inv.sku) invBySku.set(normalizeKey(inv.sku), inv);
    if (inv.name) invByName.set(normalizeKey(inv.name), inv);
  }

  const catalogInvIdToActualId = new Map<string, string>();
  const addedInventory: InventoryItem[] = [];
  let skippedInventoryCount = 0;

  for (const templateInv of CLIENT_80S_INVENTORY) {
    const existing =
      invBySku.get(normalizeKey(templateInv.sku)) ??
      invByName.get(normalizeKey(templateInv.name));
    if (existing) {
      catalogInvIdToActualId.set(templateInv.id, existing.id);
      skippedInventoryCount += 1;
    } else {
      const cloned: InventoryItem = { ...templateInv, updated_at: nowIso };
      addedInventory.push(cloned);
      catalogInvIdToActualId.set(templateInv.id, cloned.id);
      invBySku.set(normalizeKey(cloned.sku), cloned);
      invByName.set(normalizeKey(cloned.name), cloned);
    }
  }

  const existingMenuNames = new Set(existingMenus.map((m) => normalizeKey(m.name)));
  const addedMenus: MenuItem[] = [];
  let skippedMenusCount = 0;

  for (const templateMenu of CLIENT_80S_MENUS) {
    if (existingMenuNames.has(normalizeKey(templateMenu.name))) {
      skippedMenusCount += 1;
      continue;
    }

    const resolvedCatId = resolveMenuCategoryId(templateMenu.category_id, activeCategories);
    const remappedRecipes: MenuRecipeItem[] = templateMenu.recipes.map((rec) => ({
      ...rec,
      inventory_item_id:
        catalogInvIdToActualId.get(rec.inventory_item_id) ?? rec.inventory_item_id,
    }));

    const clonedMenu: MenuItem = {
      ...templateMenu,
      category_id: resolvedCatId,
      recipes: remappedRecipes,
    };
    addedMenus.push(clonedMenu);
    existingMenuNames.add(normalizeKey(clonedMenu.name));
  }

  return {
    mergedInventory: [...existingInventory, ...addedInventory],
    mergedMenus: [...existingMenus, ...addedMenus],
    addedInventory,
    addedMenus,
    skippedInventoryCount,
    skippedMenusCount,
  };
}

export function countMissingClientCatalog80s(
  existingInventory: InventoryItem[],
  existingMenus: MenuItem[]
): { missingInventoryCount: number; missingMenusCount: number } {
  const existingSkus = new Set(existingInventory.map((i) => normalizeKey(i.sku)));
  const existingInvNames = new Set(existingInventory.map((i) => normalizeKey(i.name)));
  const existingMenuNames = new Set(existingMenus.map((m) => normalizeKey(m.name)));

  let missingInventoryCount = 0;
  for (const inv of CLIENT_80S_INVENTORY) {
    if (
      !existingSkus.has(normalizeKey(inv.sku)) &&
      !existingInvNames.has(normalizeKey(inv.name))
    ) {
      missingInventoryCount += 1;
    }
  }

  let missingMenusCount = 0;
  for (const menu of CLIENT_80S_MENUS) {
    if (!existingMenuNames.has(normalizeKey(menu.name))) {
      missingMenusCount += 1;
    }
  }

  return { missingInventoryCount, missingMenusCount };
}

function normalizeTokenSet(value: string): string {
  const tokens = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .sort();
  return tokens.join(' ');
}

export interface MissingCatalog80sRecipeBackfill {
  menuId: string;
  menuName: string;
  recipes: MenuRecipeItem[];
  unresolvedIngredientNames: string[];
}

/**
 * Pure & strictly non-destructive HPP recipe restore helper:
 * - ONLY inspects existing menus that currently have ZERO recipes (`menu.recipes.length === 0`).
 * - NEVER modifies `selling_price`, `name`, `description`, `image_url`, or menus that already have recipes.
 * - Resolves 80's catalog BOM recipes against the store's actual `existingInventory` (matching by SKU,
 *   exact normalized name, or unambiguous word-set match like "Sambosa (Bahan)" <-> "Bahan Sambosa").
 */
export function buildMissingCatalog80sRecipesForExistingMenus(
  existingMenus: MenuItem[],
  existingInventory: InventoryItem[]
): MissingCatalog80sRecipeBackfill[] {
  const invBySku = new Map<string, InventoryItem>();
  const invByName = new Map<string, InventoryItem>();
  const invByTokens = new Map<string, InventoryItem[]>();

  for (const inv of existingInventory) {
    if (inv.sku) invBySku.set(normalizeKey(inv.sku), inv);
    if (inv.name) {
      invByName.set(normalizeKey(inv.name), inv);
      const tokenKey = normalizeTokenSet(inv.name);
      if (tokenKey) {
        const list = invByTokens.get(tokenKey) ?? [];
        list.push(inv);
        invByTokens.set(tokenKey, list);
      }
    }
  }

  const templateInvById = new Map<string, InventoryItem>(
    CLIENT_80S_INVENTORY.map((inv) => [inv.id, inv])
  );
  const templateMenuByName = new Map<string, MenuItem>(
    CLIENT_80S_MENUS.map((m) => [normalizeKey(m.name), m])
  );

  const results: MissingCatalog80sRecipeBackfill[] = [];

  for (const menu of existingMenus) {
    // STRICT GUARD: never touch menus that already have HPP recipes!
    if (Array.isArray(menu.recipes) && menu.recipes.length > 0) continue;

    const templateMenu = templateMenuByName.get(normalizeKey(menu.name));
    if (!templateMenu || templateMenu.recipes.length === 0) continue;

    const resolvedRecipes: MenuRecipeItem[] = [];
    const unresolvedIngredientNames: string[] = [];

    for (let idx = 0; idx < templateMenu.recipes.length; idx += 1) {
      const templateRec = templateMenu.recipes[idx];
      const templateInv = templateInvById.get(templateRec.inventory_item_id);
      if (!templateInv) continue;

      let matchedInv =
        invBySku.get(normalizeKey(templateInv.sku)) ??
        invByName.get(normalizeKey(templateInv.name));

      if (!matchedInv) {
        const tokenCandidates = invByTokens.get(normalizeTokenSet(templateInv.name)) ?? [];
        if (tokenCandidates.length === 1) {
          matchedInv = tokenCandidates[0];
        }
      }

      if (matchedInv) {
        resolvedRecipes.push({
          id: `restore-rec-${menu.id}-${idx + 1}`,
          menu_id: menu.id,
          inventory_item_id: matchedInv.id,
          quantity_needed: templateRec.quantity_needed,
        });
      } else {
        unresolvedIngredientNames.push(templateInv.name);
      }
    }

    if (resolvedRecipes.length > 0) {
      results.push({
        menuId: menu.id,
        menuName: menu.name,
        recipes: resolvedRecipes,
        unresolvedIngredientNames,
      });
    }
  }

  return results;
}

export function countMenusWithMissingCatalog80sRecipes(
  existingMenus: MenuItem[],
  existingInventory: InventoryItem[]
): { restorableMenuCount: number; menuNames: string[] } {
  const candidates = buildMissingCatalog80sRecipesForExistingMenus(existingMenus, existingInventory);
  return {
    restorableMenuCount: candidates.length,
    menuNames: candidates.map((c) => c.menuName),
  };
}

