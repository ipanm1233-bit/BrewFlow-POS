import test from 'node:test';
import assert from 'node:assert/strict';
import type { CashierShiftRecord, InventoryItem, MenuItem, ShiftCalibrationRecord } from '../types';
import {
  applyCalibrationStockDeduction,
  convertGramsToInventoryUnit,
  getCoffeeBeanInventoryItems,
  resolveDefaultCoffeeBeanForMenu,
  restoreCalibrationStock,
  summarizeShiftCalibrations,
  validateShiftCalibrationInput,
} from './shiftCalibration';

const sampleInventory: InventoryItem[] = [
  {
    id: 'inv-beans-gram',
    name: 'Biji Kopi House Blend Arabika',
    sku: 'RAW-BEAN-01',
    category_type: 'raw_material',
    unit: 'gram',
    current_stock: 1000,
    min_stock_threshold: 250,
    last_purchase_price: 280,
    updated_at: '2026-12-04T00:00:00Z',
  },
  {
    id: 'inv-beans-kg',
    name: 'Single Origin Ethiopia Beans',
    sku: 'RAW-BEAN-02',
    category_type: 'raw_material',
    unit: 'kg',
    current_stock: 1.5,
    min_stock_threshold: 0.3,
    last_purchase_price: 320000,
    updated_at: '2026-12-04T00:00:00Z',
  },
  {
    id: 'inv-milk',
    name: 'Susu UHT Full Cream',
    sku: 'RAW-MILK-01',
    category_type: 'raw_material',
    unit: 'ml',
    current_stock: 5000,
    min_stock_threshold: 1000,
    last_purchase_price: 22,
    updated_at: '2026-12-04T00:00:00Z',
  },
  {
    id: 'inv-cup',
    name: 'Cup Kopi 12oz',
    sku: 'PKG-CUP-12',
    category_type: 'packaging',
    unit: 'pcs',
    current_stock: 200,
    min_stock_threshold: 50,
    last_purchase_price: 650,
    updated_at: '2026-12-04T00:00:00Z',
  },
];

const sampleMenus: MenuItem[] = [
  {
    id: 'menu-latte',
    category_id: 'cat-coffee',
    name: 'Caffe Latte',
    description: 'Espresso dengan susu segar steamed',
    selling_price: 28000,
    image_url: '',
    is_available: true,
    visual_tone: 'latte',
    recipes: [
      { id: 'r1', menu_id: 'menu-latte', inventory_item_id: 'inv-beans-gram', quantity_needed: 18 },
      { id: 'r2', menu_id: 'menu-latte', inventory_item_id: 'inv-milk', quantity_needed: 180 },
    ],
  },
  {
    id: 'menu-v60',
    category_id: 'cat-manual',
    name: 'Manual Brew V60',
    description: 'Seduhan manual pour-over single origin',
    selling_price: 32000,
    image_url: '',
    is_available: true,
    visual_tone: 'espresso',
    recipes: [
      { id: 'r3', menu_id: 'menu-v60', inventory_item_id: 'inv-beans-kg', quantity_needed: 0.015 },
    ],
  },
];

const openShift: CashierShiftRecord = {
  id: 'shift-open-1',
  shift_number: 'SHF-20261204-001',
  cashier_id: 'emp-hb',
  cashier_name: 'Raka Head Barista',
  cashier_role: 'head_barista',
  shift_label: 'Shift Pagi',
  status: 'open',
  opening_cash: 300000,
  has_cash_sales: false,
  expected_cash_total: 300000,
  started_at: '2026-12-04T07:00:00Z',
};

test('getCoffeeBeanInventoryItems filters coffee beans and excludes milk/cups', () => {
  const { beans, usingFallbackRawMaterials } = getCoffeeBeanInventoryItems(sampleInventory);
  assert.equal(usingFallbackRawMaterials, false);
  assert.deepEqual(
    beans.map((b) => b.id),
    ['inv-beans-gram', 'inv-beans-kg']
  );
});

test('resolveDefaultCoffeeBeanForMenu detects bean ingredient and converts kg recipes to grams', () => {
  const latteDefault = resolveDefaultCoffeeBeanForMenu(sampleMenus[0], sampleInventory);
  assert.equal(latteDefault.item?.id, 'inv-beans-gram');
  assert.equal(latteDefault.defaultDoseGrams, 18);

  const v60Default = resolveDefaultCoffeeBeanForMenu(sampleMenus[1], sampleInventory);
  assert.equal(v60Default.item?.id, 'inv-beans-kg');
  assert.equal(v60Default.defaultDoseGrams, 15);
});

test('validateShiftCalibrationInput enforces open shift, bounds, and stock sufficiency across gram and kg units', () => {
  const noShift = validateShiftCalibrationInput(
    {
      shift: null,
      menuId: 'menu-latte',
      inventoryItemId: 'inv-beans-gram',
      doseGrams: 18,
      shotsCount: 2,
      tasteResult: 'balanced',
    },
    sampleInventory,
    sampleMenus
  );
  assert.equal(noShift.ok, false);
  assert.match(noShift.error ?? '', /Shift kasir belum dibuka/i);

  const validGram = validateShiftCalibrationInput(
    {
      shift: openShift,
      menuId: 'menu-latte',
      inventoryItemId: 'inv-beans-gram',
      doseGrams: 18,
      shotsCount: 3,
      yieldMl: 36,
      extractionSeconds: 28,
      tasteResult: 'balanced',
    },
    sampleInventory,
    sampleMenus
  );
  assert.equal(validGram.ok, true);
  assert.equal(validGram.totalGrams, 54);
  assert.equal(validGram.deductedStockQty, 54);
  assert.equal(validGram.stockBefore, 1000);
  assert.equal(validGram.stockAfter, 946);

  // kg conversion: 15g x 2 = 30g = 0.03 kg
  const validKg = validateShiftCalibrationInput(
    {
      shift: openShift,
      menuId: 'menu-v60',
      inventoryItemId: 'inv-beans-kg',
      doseGrams: 15,
      shotsCount: 2,
      tasteResult: 'under',
    },
    sampleInventory,
    sampleMenus
  );
  assert.equal(validKg.ok, true);
  assert.equal(validKg.totalGrams, 30);
  assert.equal(validKg.deductedStockQty, 0.03);
  assert.equal(validKg.stockAfter, 1.47);
  assert.equal(convertGramsToInventoryUnit(250, 'kg'), 0.25);

  // Exceeding stock fails
  const overStock = validateShiftCalibrationInput(
    {
      shift: openShift,
      menuId: 'menu-latte',
      inventoryItemId: 'inv-beans-gram',
      doseGrams: 100,
      shotsCount: 15,
      tasteResult: 'over',
    },
    sampleInventory,
    sampleMenus
  );
  assert.equal(overStock.ok, false);
  assert.match(overStock.error ?? '', /tidak mencukupi/i);
});

test('applyCalibrationStockDeduction and restoreCalibrationStock keep bean stock exact', () => {
  const afterDeduct = applyCalibrationStockDeduction(sampleInventory, 'inv-beans-gram', 36);
  assert.equal(afterDeduct.find((i) => i.id === 'inv-beans-gram')?.current_stock, 964);
  assert.equal(afterDeduct.find((i) => i.id === 'inv-milk')?.current_stock, 5000);

  const afterRestore = restoreCalibrationStock(afterDeduct, 'inv-beans-gram', 36);
  assert.equal(afterRestore.find((i) => i.id === 'inv-beans-gram')?.current_stock, 1000);
});

test('summarizeShiftCalibrations computes active shift totals and dialed-in state', () => {
  const records: ShiftCalibrationRecord[] = [
    {
      id: 'cal-1',
      shift_id: 'shift-open-1',
      shift_number: 'SHF-20261204-001',
      menu_id: 'menu-latte',
      menu_name: 'Caffe Latte',
      inventory_item_id: 'inv-beans-gram',
      inventory_item_name: 'Biji Kopi House Blend Arabika',
      inventory_unit: 'gram',
      dose_grams: 18,
      shots_count: 1,
      total_grams: 18,
      deducted_stock_qty: 18,
      taste_result: 'under',
      barista_name: 'Raka',
      barista_role: 'head_barista',
      created_at: '2026-12-04T07:10:00Z',
    },
    {
      id: 'cal-2',
      shift_id: 'shift-open-1',
      shift_number: 'SHF-20261204-001',
      menu_id: 'menu-latte',
      menu_name: 'Caffe Latte',
      inventory_item_id: 'inv-beans-gram',
      inventory_item_name: 'Biji Kopi House Blend Arabika',
      inventory_unit: 'gram',
      dose_grams: 18.5,
      shots_count: 2,
      total_grams: 37,
      deducted_stock_qty: 37,
      taste_result: 'balanced',
      barista_name: 'Raka',
      barista_role: 'head_barista',
      created_at: '2026-12-04T07:16:00Z',
    },
    {
      id: 'cal-other-shift',
      shift_id: 'shift-prev-9',
      shift_number: 'SHF-20261203-002',
      menu_id: 'menu-latte',
      menu_name: 'Caffe Latte',
      inventory_item_id: 'inv-beans-gram',
      inventory_item_name: 'Biji Kopi House Blend Arabika',
      inventory_unit: 'gram',
      dose_grams: 18,
      shots_count: 2,
      total_grams: 36,
      deducted_stock_qty: 36,
      taste_result: 'balanced',
      barista_name: 'Raka',
      barista_role: 'head_barista',
      created_at: '2026-12-03T15:00:00Z',
    },
  ];

  const summary = summarizeShiftCalibrations(records, 'shift-open-1');
  assert.equal(summary.count, 2);
  assert.equal(summary.totalShots, 3);
  assert.equal(summary.totalGrams, 55);
  assert.equal(summary.dialedInCount, 1);
  assert.equal(summary.hasDialedIn, true);
  assert.equal(summary.latestCalibration?.id, 'cal-2');
});
