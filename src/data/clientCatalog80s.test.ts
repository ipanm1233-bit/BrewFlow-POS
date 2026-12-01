import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CLIENT_80S_INVENTORY,
  CLIENT_80S_MENUS,
  countMissingClientCatalog80s,
  mergeClientCatalog80s,
} from './clientCatalog80s';
import { INITIAL_CATEGORIES } from './seedData';
import { calculateMenuHpp } from '../utils/posCalculations';

test('CLIENT_80S_INVENTORY contains all 47 unique raw materials, preps, and packaging items', () => {
  assert.equal(CLIENT_80S_INVENTORY.length, 47);

  const ids = new Set(CLIENT_80S_INVENTORY.map((i) => i.id));
  const skus = new Set(CLIENT_80S_INVENTORY.map((i) => i.sku));
  assert.equal(ids.size, CLIENT_80S_INVENTORY.length);
  assert.equal(skus.size, CLIENT_80S_INVENTORY.length);

  for (const inv of CLIENT_80S_INVENTORY) {
    assert.ok(inv.last_purchase_price > 0, `Expected positive price for ${inv.name}`);
    assert.ok(inv.current_stock > 0, `Expected starter stock for ${inv.name}`);
    assert.ok(
      inv.category_type === 'raw_material' || inv.category_type === 'packaging',
      `Unexpected category_type for ${inv.name}`
    );
  }
});

test('CLIENT_80S_MENUS contains all 34 menus with valid categories and linked BOM recipes', () => {
  assert.equal(CLIENT_80S_MENUS.length, 34);

  const invIds = new Set(CLIENT_80S_INVENTORY.map((i) => i.id));
  const menuIds = new Set(CLIENT_80S_MENUS.map((m) => m.id));
  const menuNames = new Set(CLIENT_80S_MENUS.map((m) => m.name.toLowerCase()));
  assert.equal(menuIds.size, 34);
  assert.equal(menuNames.size, 34);

  const validCategoryIds = new Set(['cat-coffee', 'cat-non-coffee', 'cat-food', 'cat-snack']);
  for (const menu of CLIENT_80S_MENUS) {
    assert.ok(validCategoryIds.has(menu.category_id), `Invalid category for ${menu.name}`);
    assert.ok(menu.selling_price > 0, `Positive selling price required for ${menu.name}`);
    assert.ok(menu.recipes.length > 0, `Recipes required for ${menu.name}`);
    for (const rec of menu.recipes) {
      assert.ok(
        invIds.has(rec.inventory_item_id),
        `Recipe item ${rec.inventory_item_id} missing in inventory for ${menu.name}`
      );
      assert.ok(rec.quantity_needed > 0, `Recipe qty must be positive for ${menu.name}`);
    }
  }
});

test('Food and Snack menus match exact selling prices and exact HPP from client specification', () => {
  const byName = new Map(CLIENT_80S_MENUS.map((m) => [m.name, m]));

  const expectedFoodSnack: Array<{ name: string; sellingPrice: number; expectedHpp: number }> = [
    { name: 'Mix Snack', sellingPrice: 20000, expectedHpp: 12000 },
    { name: 'Wedges 80s', sellingPrice: 20000, expectedHpp: 11000 },
    { name: 'Baso Goreng', sellingPrice: 20000, expectedHpp: 7500 },
    { name: 'Rujak Cireng', sellingPrice: 15000, expectedHpp: 8500 },
    { name: 'Sambosa', sellingPrice: 15000, expectedHpp: 10000 },
    { name: 'Roti Bakar', sellingPrice: 15000, expectedHpp: 8500 },
    { name: 'Nasi 80s', sellingPrice: 35000, expectedHpp: 20000 },
    { name: 'Nasi Ayam Rica', sellingPrice: 33000, expectedHpp: 20000 },
    { name: 'Mie Goreng Jawa', sellingPrice: 30000, expectedHpp: 20000 },
  ];

  for (const spec of expectedFoodSnack) {
    const menu = byName.get(spec.name);
    assert.ok(menu, `Missing menu: ${spec.name}`);
    assert.equal(menu.selling_price, spec.sellingPrice, `Selling price mismatch for ${spec.name}`);
    const hpp = calculateMenuHpp(menu.selling_price, menu.recipes, CLIENT_80S_INVENTORY);
    assert.equal(hpp.totalHpp, spec.expectedHpp, `HPP mismatch for ${spec.name}`);
    assert.ok(hpp.grossProfit > 0, `Expected positive profit for ${spec.name}`);
  }
});

test('Beverage menus compute exact Acuan Harga BOM HPP aligned with client sheet', () => {
  const byName = new Map(CLIENT_80S_MENUS.map((m) => [m.name, m]));

  const expectedBeverages: Array<{ name: string; expectedHpp: number }> = [
    { name: 'Espresso', expectedHpp: 8000 },
    { name: 'Americano', expectedHpp: 8000 },
    { name: 'Longblack', expectedHpp: 8000 },
    { name: 'Cafe Latte', expectedHpp: 13250 },
    { name: 'Cappucino', expectedHpp: 13250 },
    { name: 'Mocacino', expectedHpp: 14150 },
    { name: 'Filter Coffee', expectedHpp: 7850 },
    { name: "80's Sunrise", expectedHpp: 10935 },
    { name: "80's Sunset", expectedHpp: 10935 },
    { name: "80's Widow", expectedHpp: 11880 },
    { name: 'Mont Blanc', expectedHpp: 13085 },
    { name: 'Lycheecano', expectedHpp: 15075 },
    { name: 'Peachcano', expectedHpp: 15075 },
    { name: 'Mixberrycano', expectedHpp: 15075 },
    { name: 'Romano', expectedHpp: 10680 },
    { name: "Kopi Susu 80's", expectedHpp: 12250 },
    { name: 'Butterscotch Latte', expectedHpp: 14525 },
    { name: 'Seasalt Caramel Latte', expectedHpp: 18780 },
    { name: 'Caramel Latte', expectedHpp: 14525 },
    { name: "Chocolate 80's", expectedHpp: 10550 },
    { name: "Matcha Latte 80's", expectedHpp: 10550 },
    { name: "Matcha Strawberry 80's", expectedHpp: 14275 },
    { name: 'Lychee Tea', expectedHpp: 9347 },
    { name: 'Peach Tea', expectedHpp: 9347 },
    { name: 'Lemon Tea', expectedHpp: 7552 },
  ];

  for (const spec of expectedBeverages) {
    const menu = byName.get(spec.name);
    assert.ok(menu, `Missing beverage menu: ${spec.name}`);
    const hpp = calculateMenuHpp(menu.selling_price, menu.recipes, CLIENT_80S_INVENTORY);
    assert.equal(hpp.totalHpp, spec.expectedHpp, `HPP mismatch for ${spec.name}`);
    assert.ok(hpp.grossProfit > 0, `Expected positive profit for ${spec.name}`);
  }
});

test('mergeClientCatalog80s is idempotent, maps UUID categories/inventory, and preserves existing items', () => {
  const supabaseCategories = [
    { id: 'all', name: 'Semua', icon_name: 'grid' as const, sort_order: 0 },
    { id: '11111111-1111-1111-1111-111111111111', name: 'Kopi', icon_name: 'coffee' as const, sort_order: 1 },
    { id: '22222222-2222-2222-2222-222222222222', name: 'Non-Kopi', icon_name: 'cup-soda' as const, sort_order: 2 },
    { id: '33333333-3333-3333-3333-333333333333', name: 'Makanan', icon_name: 'utensils' as const, sort_order: 3 },
    { id: '44444444-4444-4444-4444-444444444444', name: 'Snack', icon_name: 'cookie' as const, sort_order: 4 },
  ];

  // Pre-existing custom Coffee Espresso Base with UUID & customized stock
  const existingInv = [
    {
      id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      name: 'Coffee Espresso Base',
      sku: 'RM-80S-ESP',
      category_type: 'raw_material' as const,
      unit: 'gr',
      current_stock: 2500,
      min_stock_threshold: 500,
      last_purchase_price: 310,
      updated_at: '2026-01-02T00:00:00.000Z',
    },
  ];

  const firstMerge = mergeClientCatalog80s(existingInv, [], supabaseCategories);
  assert.equal(firstMerge.addedInventory.length, 46);
  assert.equal(firstMerge.skippedInventoryCount, 1);
  assert.equal(firstMerge.addedMenus.length, 34);
  assert.equal(firstMerge.mergedInventory.length, 47);
  assert.equal(firstMerge.mergedMenus.length, 34);

  // Espresso recipe should reference the existing UUID inventory item and UUID coffee category
  const espresso = firstMerge.mergedMenus.find((m) => m.name === 'Espresso')!;
  assert.equal(espresso.category_id, '11111111-1111-1111-1111-111111111111');
  assert.equal(espresso.recipes[0].inventory_item_id, 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');

  // Re-running merge must add zero duplicates
  const secondMerge = mergeClientCatalog80s(
    firstMerge.mergedInventory,
    firstMerge.mergedMenus,
    supabaseCategories
  );
  assert.equal(secondMerge.addedInventory.length, 0);
  assert.equal(secondMerge.addedMenus.length, 0);
  assert.equal(secondMerge.mergedInventory.length, 47);
  assert.equal(secondMerge.mergedMenus.length, 34);

  const missingAfter = countMissingClientCatalog80s(
    secondMerge.mergedInventory,
    secondMerge.mergedMenus
  );
  assert.equal(missingAfter.missingInventoryCount, 0);
  assert.equal(missingAfter.missingMenusCount, 0);
});

test('countMissingClientCatalog80s detects empty state vs loaded catalog accurately', () => {
  const emptyCounts = countMissingClientCatalog80s([], []);
  assert.equal(emptyCounts.missingInventoryCount, 47);
  assert.equal(emptyCounts.missingMenusCount, 34);

  const fullCounts = countMissingClientCatalog80s(CLIENT_80S_INVENTORY, CLIENT_80S_MENUS);
  assert.equal(fullCounts.missingInventoryCount, 0);
  assert.equal(fullCounts.missingMenusCount, 0);
  assert.ok(INITIAL_CATEGORIES.length >= 5);
});
