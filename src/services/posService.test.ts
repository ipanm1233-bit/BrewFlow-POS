import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeFallbackStockDeductions,
  computeRecipeStockDeductions,
  computeUpdatedMember,
  findInsufficientStockItems,
  generateClientOrderId,
  isUuid,
} from './posService';
import type { CartItem, Customer, InventoryItem, MenuItem } from '../types';

const inventory: InventoryItem[] = [
  {
    id: '11111111-1111-4111-8111-111111111111',
    name: 'Biji Kopi Arabica',
    sku: 'RM-01',
    category_type: 'raw_material',
    unit: 'gr',
    current_stock: 100,
    min_stock_threshold: 20,
    last_purchase_price: 250,
    updated_at: '2026-11-25T08:00:00Z',
  },
  {
    id: '22222222-2222-4222-8222-222222222222',
    name: 'Susu Segar',
    sku: 'RM-02',
    category_type: 'raw_material',
    unit: 'ml',
    current_stock: 200,
    min_stock_threshold: 50,
    last_purchase_price: 24,
    updated_at: '2026-11-25T08:00:00Z',
  },
];

const kopiSusu: MenuItem = {
  id: 'menu-1',
  category_id: 'cat-coffee',
  name: 'Es Kopi Susu',
  description: 'Kopi susu',
  selling_price: 28000,
  is_available: true,
  visual_tone: 'latte',
  recipes: [
    {
      id: 'r1',
      menu_id: 'menu-1',
      inventory_item_id: '11111111-1111-4111-8111-111111111111',
      quantity_needed: 18,
    },
    {
      id: 'r2',
      menu_id: 'menu-1',
      inventory_item_id: '22222222-2222-4222-8222-222222222222',
      quantity_needed: 120,
    },
  ],
};

const uuidMenu: MenuItem = {
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  category_id: 'cat-coffee',
  name: 'Americano (Supabase UUID)',
  description: 'Americano',
  selling_price: 22000,
  is_available: true,
  visual_tone: 'espresso',
  recipes: [
    {
      id: 'r3',
      menu_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      inventory_item_id: '11111111-1111-4111-8111-111111111111',
      quantity_needed: 15,
    },
  ],
};

test('computeRecipeStockDeductions aggregates ingredients and clamps stock at zero', () => {
  const cart: CartItem[] = [{ menu: kopiSusu, quantity: 2 }];
  const result = computeRecipeStockDeductions(cart, inventory);

  assert.equal(result.deductionsMap.get('11111111-1111-4111-8111-111111111111'), 36);
  assert.equal(result.deductionsMap.get('22222222-2222-4222-8222-222222222222'), 240);

  const updatedBeans = result.updatedInventory.find(
    (i) => i.id === '11111111-1111-4111-8111-111111111111'
  );
  const updatedMilk = result.updatedInventory.find(
    (i) => i.id === '22222222-2222-4222-8222-222222222222'
  );
  assert.equal(updatedBeans?.current_stock, 64);
  assert.equal(updatedMilk?.current_stock, 0);
  assert.equal(result.summary.length, 2);
});

test('findInsufficientStockItems detects oversell accurately and allows sufficient stock', () => {
  // 2x kopiSusu requires 240 ml milk, but stock is 200 ml -> shortage
  const shortages = findInsufficientStockItems([{ menu: kopiSusu, quantity: 2 }], inventory);
  assert.equal(shortages.length, 1);
  assert.equal(shortages[0]?.itemName, 'Susu Segar');
  assert.equal(shortages[0]?.requiredQuantity, 240);
  assert.equal(shortages[0]?.availableStock, 200);

  // 1x kopiSusu requires 18 gr beans + 120 ml milk -> sufficient
  const ok = findInsufficientStockItems([{ menu: kopiSusu, quantity: 1 }], inventory);
  assert.equal(ok.length, 0);
});

test('computeFallbackStockDeductions excludes UUID menus in mixed carts to prevent double deduction', () => {
  const mixedCart: CartItem[] = [
    { menu: uuidMenu, quantity: 3 }, // UUID menu -> handled by DB menu_recipes (must NOT be in fallback)
    { menu: kopiSusu, quantity: 1 }, // non-UUID / bundle item -> MUST be in fallback
  ];

  const fallback = computeFallbackStockDeductions(mixedCart);
  const beansEntry = fallback.find(
    (d) => d.inventory_item_id === '11111111-1111-4111-8111-111111111111'
  );
  const milkEntry = fallback.find(
    (d) => d.inventory_item_id === '22222222-2222-4222-8222-222222222222'
  );

  // Only 18 gr from kopiSusu, NOT 18 + 45 = 63 gr!
  assert.equal(beansEntry?.quantity_deducted, 18);
  assert.equal(milkEntry?.quantity_deducted, 120);

  // Pure UUID cart returns empty fallback_deductions
  assert.deepEqual(computeFallbackStockDeductions([{ menu: uuidMenu, quantity: 2 }]), []);
});

test('generateClientOrderId returns valid RFC4122 UUIDs suitable for idempotent checkout', () => {
  const id1 = generateClientOrderId();
  const id2 = generateClientOrderId();
  assert.equal(isUuid(id1), true);
  assert.equal(isUuid(id2), true);
  assert.notEqual(id1, id2);
});

test('computeUpdatedMember increments points, total_spent, and upgrades tier at thresholds', () => {
  const silverMember: Customer = {
    id: 'cust-1',
    name: 'Dina',
    phone_number: '08123456',
    email: 'dina@example.com',
    points: 100,
    tier: 'Silver',
    total_spent: 2950000,
    created_at: '2026-01-01T00:00:00Z',
  };

  const upgradedToGold = computeUpdatedMember(silverMember, 80000, 8);
  assert.equal(upgradedToGold.points, 108);
  assert.equal(upgradedToGold.total_spent, 3030000);
  assert.equal(upgradedToGold.tier, 'Gold');

  const upgradedToPlatinum = computeUpdatedMember(upgradedToGold, 5000000, 500);
  assert.equal(upgradedToPlatinum.tier, 'Platinum');
});
