import test from 'node:test';
import assert from 'node:assert/strict';
import type { InventoryItem, MenuItem, PurchaseRecord } from '../types';
import {
  applyUnitConversionsToPurchasesAndInventory,
  getEffectiveStockQuantity,
  getEffectiveStockUnitPrice,
  hasPurchaseItemConversion,
  inferRealisticUnitConversion,
  parseExplicitSizeFromName,
  scanPurchasesForUnitConversion,
} from './purchaseUnitConversion';
import {
  encodePurchaseNotesPreservingConversions,
  hydratePurchaseRowFromDb,
} from './purchaseMetaSync';

const SAMPLE_INVENTORY: InventoryItem[] = [
  {
    id: 'inv-galon',
    name: 'Air Galon Mineral',
    sku: 'BB-GL-001',
    category_type: 'raw_material',
    expense_category: 'pembelian_bahan_baku',
    unit: 'pcs',
    current_stock: 2,
    min_stock_threshold: 1,
    last_purchase_price: 20000,
    updated_at: '2026-11-20T08:00:00.000Z',
  },
  {
    id: 'inv-susu',
    name: 'Susu Fresh Milk',
    sku: 'RM-80S-FML',
    category_type: 'raw_material',
    expense_category: 'pembelian_bahan_baku',
    unit: 'ml',
    current_stock: 12,
    min_stock_threshold: 1000,
    last_purchase_price: 20000,
    updated_at: '2026-11-20T08:00:00.000Z',
  },
  {
    id: 'inv-espresso',
    name: 'Coffee Espresso Base',
    sku: 'RM-80S-ESP',
    category_type: 'raw_material',
    expense_category: 'pembelian_bahan_baku',
    unit: 'gr',
    current_stock: 2,
    min_stock_threshold: 250,
    last_purchase_price: 300000,
    updated_at: '2026-11-20T08:00:00.000Z',
  },
  {
    id: 'inv-syrup-drip',
    name: 'Syrup Drip Vanilla',
    sku: 'RM-80S-DVN',
    category_type: 'raw_material',
    expense_category: 'pembelian_bahan_baku',
    unit: 'ml',
    current_stock: 460,
    min_stock_threshold: 100,
    last_purchase_price: 285,
    updated_at: '2026-11-20T08:00:00.000Z',
  },
  {
    id: 'inv-cup',
    name: 'Cup Plastik',
    sku: 'PK-80S-CUP',
    category_type: 'packaging',
    expense_category: 'kemasan_perlengkapan',
    unit: 'pcs',
    current_stock: 2,
    min_stock_threshold: 50,
    last_purchase_price: 45000,
    updated_at: '2026-11-20T08:00:00.000Z',
  },
];

const SAMPLE_MENUS: MenuItem[] = [
  {
    id: 'menu-latte',
    category_id: 'cat-coffee',
    name: 'Cafe Latte',
    description: 'Espresso + Fresh Milk',
    selling_price: 28000,
    is_available: true,
    visual_tone: 'latte',
    recipes: [
      { id: 'r1', menu_id: 'menu-latte', inventory_item_id: 'inv-espresso', quantity_needed: 18 },
      { id: 'r2', menu_id: 'menu-latte', inventory_item_id: 'inv-susu', quantity_needed: 150 },
      { id: 'r3', menu_id: 'menu-latte', inventory_item_id: 'inv-cup', quantity_needed: 1 },
    ],
  },
];

const SAMPLE_PURCHASES: PurchaseRecord[] = [
  {
    id: 'po-1',
    expense_category: 'pembelian_bahan_baku',
    supplier_name: 'Agen Depot & Susu',
    invoice_number: 'INV-001',
    total_cost: 280000,
    purchased_by_name: 'Owner',
    purchase_date: '2026-11-21T09:00:00.000Z',
    items: [
      {
        inventory_item_id: 'inv-galon',
        item_name: 'Galon Air Mineral',
        unit: 'pcs',
        quantity: 2,
        unit_price: 20000,
        net_line_total: 40000,
      },
      {
        inventory_item_id: 'inv-susu',
        item_name: 'Susu Fresh Milk',
        unit: 'pcs',
        quantity: 12,
        unit_price: 20000,
        net_line_total: 240000,
      },
    ],
  },
  {
    id: 'po-2',
    expense_category: 'pembelian_bahan_baku',
    supplier_name: 'Roastery & Syrup Co',
    invoice_number: 'INV-002',
    total_cost: 990000,
    purchased_by_name: 'Owner',
    purchase_date: '2026-11-22T10:00:00.000Z',
    items: [
      {
        inventory_item_id: 'inv-espresso',
        item_name: 'Coffee Espresso Base',
        unit: 'pack',
        quantity: 2,
        unit_price: 300000,
        net_line_total: 600000,
      },
      {
        inventory_item_id: 'inv-syrup-drip',
        item_name: 'Syrup Drip Vanilla',
        unit: 'pcs',
        quantity: 3,
        unit_price: 130000,
        net_line_total: 390000,
      },
    ],
  },
  {
    id: 'po-3',
    expense_category: 'kemasan_perlengkapan',
    supplier_name: 'Toko Kemasan',
    invoice_number: 'INV-003',
    total_cost: 90000,
    purchased_by_name: 'Owner',
    purchase_date: '2026-11-22T11:00:00.000Z',
    items: [
      {
        inventory_item_id: 'inv-cup',
        item_name: 'Cup Plastik',
        unit: 'slop',
        quantity: 2,
        unit_price: 45000,
        net_line_total: 90000,
      },
    ],
  },
];

test('parseExplicitSizeFromName detects volume, weight, and piece counts in item names', () => {
  assert.deepEqual(parseExplicitSizeFromName('Susu UHT 1L')?.size, 1000);
  assert.equal(parseExplicitSizeFromName('Susu UHT 1L')?.unit, 'ml');
  assert.equal(parseExplicitSizeFromName('Gula Aren 500gr')?.size, 500);
  assert.equal(parseExplicitSizeFromName('Gula Aren 500gr')?.unit, 'gr');
  assert.equal(parseExplicitSizeFromName('Air Galon 19 liter')?.size, 19000);
  assert.equal(parseExplicitSizeFromName('Air Galon 19 liter')?.unit, 'ml');
});

test('inferRealisticUnitConversion suggests 19000 ml for Galon and 1000 ml for Susu without altering originals', () => {
  const galonInf = inferRealisticUnitConversion(
    SAMPLE_PURCHASES[0].items[0],
    SAMPLE_INVENTORY,
    SAMPLE_MENUS
  );
  assert.equal(galonInf.needsConversion, true);
  assert.equal(galonInf.suggestedStockUnit, 'ml');
  assert.equal(galonInf.suggestedConversionFactor, 19000);
  assert.equal(galonInf.convertedStockQuantity, 38000);
  assert.equal(galonInf.convertedStockUnitPrice, 1.05);

  const susuInf = inferRealisticUnitConversion(
    SAMPLE_PURCHASES[0].items[1],
    SAMPLE_INVENTORY,
    SAMPLE_MENUS
  );
  assert.equal(susuInf.needsConversion, true);
  assert.equal(susuInf.suggestedStockUnit, 'ml');
  assert.equal(susuInf.suggestedConversionFactor, 1000);
  assert.equal(susuInf.convertedStockQuantity, 12000);
  assert.equal(susuInf.convertedStockUnitPrice, 20);
});

test('scanPurchasesForUnitConversion finds all unconverted items across finance records', () => {
  const scan = scanPurchasesForUnitConversion(SAMPLE_PURCHASES, SAMPLE_INVENTORY, SAMPLE_MENUS);
  assert.equal(scan.pendingProposals.length, 5);
  assert.equal(scan.affectedPurchasesCount, 3);

  const drip = scan.pendingProposals.find((p) => p.itemName === 'Syrup Drip Vanilla');
  assert.ok(drip);
  assert.equal(drip.suggestedStockUnit, 'ml');
  assert.equal(drip.suggestedConversionFactor, 460);
  assert.equal(drip.convertedStockQuantity, 1380);

  const cup = scan.pendingProposals.find((p) => p.itemName === 'Cup Plastik');
  assert.ok(cup);
  assert.equal(cup.suggestedStockUnit, 'pcs');
  assert.equal(cup.suggestedConversionFactor, 50);
  assert.equal(cup.convertedStockQuantity, 100);
});

test('applyUnitConversionsToPurchasesAndInventory keeps original Qty & total_cost untouched and reconciles inventory & HPP', () => {
  const scan = scanPurchasesForUnitConversion(SAMPLE_PURCHASES, SAMPLE_INVENTORY, SAMPLE_MENUS);
  const decisions = scan.pendingProposals.map((p) => ({
    purchaseId: p.purchaseId,
    lineIndex: p.lineIndex,
    targetInventoryItemId: p.suggestedInventoryItemId,
    stockUnit: p.suggestedStockUnit,
    conversionFactor: p.suggestedConversionFactor,
  }));

  const applied = applyUnitConversionsToPurchasesAndInventory(
    SAMPLE_PURCHASES,
    SAMPLE_INVENTORY,
    decisions,
    '2026-12-02T01:00:00.000Z'
  );

  assert.equal(applied.appliedLinesCount, 5);
  assert.equal(applied.touchedPurchaseIds.length, 3);

  // INVARIANT: original Qty, original unit, original unit_price, and total_cost are NEVER changed
  const po1 = applied.nextPurchases.find((p) => p.id === 'po-1')!;
  assert.equal(po1.total_cost, 280000);
  assert.equal(po1.items[0].quantity, 2);
  assert.equal(po1.items[0].unit, 'pcs');
  assert.equal(po1.items[0].unit_price, 20000);
  assert.equal(po1.items[0].stock_unit, 'ml');
  assert.equal(po1.items[0].stock_conversion_factor, 19000);
  assert.equal(po1.items[0].stock_quantity, 38000);
  assert.equal(getEffectiveStockQuantity(po1.items[0]), 38000);
  assert.equal(getEffectiveStockUnitPrice(po1.items[0]), 1.05);

  assert.equal(po1.items[1].quantity, 12);
  assert.equal(po1.items[1].unit, 'pcs');
  assert.equal(po1.items[1].unit_price, 20000);
  assert.equal(po1.items[1].stock_quantity, 12000);
  assert.equal(po1.items[1].stock_unit_price, 20);

  // Inventory stock replaced old un-converted 2/12 with 38000/12000 (no double counting!)
  const galonInv = applied.nextInventory.find((i) => i.id === 'inv-galon')!;
  assert.equal(galonInv.unit, 'ml');
  assert.equal(galonInv.current_stock, 38000);
  assert.equal(galonInv.last_purchase_price, 1.05);

  const susuInv = applied.nextInventory.find((i) => i.id === 'inv-susu')!;
  assert.equal(susuInv.unit, 'ml');
  assert.equal(susuInv.current_stock, 12000);
  assert.equal(susuInv.last_purchase_price, 20);

  const coffeeInv = applied.nextInventory.find((i) => i.id === 'inv-espresso')!;
  assert.equal(coffeeInv.unit, 'gr');
  assert.equal(coffeeInv.current_stock, 2000);
  assert.equal(coffeeInv.last_purchase_price, 300);

  // Idempotency: re-scanning & re-applying causes zero additional stock change
  const rescan = scanPurchasesForUnitConversion(
    applied.nextPurchases,
    applied.nextInventory,
    SAMPLE_MENUS
  );
  assert.equal(rescan.pendingProposals.length, 0);
  assert.equal(rescan.alreadyConvertedCount, 5);

  const reapplied = applyUnitConversionsToPurchasesAndInventory(
    applied.nextPurchases,
    applied.nextInventory,
    decisions,
    '2026-12-02T01:05:00.000Z'
  );
  assert.equal(reapplied.appliedLinesCount, 0);
  assert.equal(reapplied.nextInventory.find((i) => i.id === 'inv-susu')!.current_stock, 12000);
});

test('barang baru dengan konversi identitas (faktor 1, satuan sama) tidak pending berulang dan bertahan setelah round-trip BFMETA', () => {
  const newGalonInventory: InventoryItem = {
    id: 'inv-galon-baru',
    name: 'Galon Air Mineral',
    sku: 'BB-GL-NEW',
    category_type: 'raw_material',
    expense_category: 'pembelian_bahan_baku',
    unit: 'pcs',
    current_stock: 2,
    min_stock_threshold: 1,
    last_purchase_price: 20000,
    updated_at: '2026-12-01T08:00:00.000Z',
  };
  const purchase: PurchaseRecord = {
    id: 'po-new-1',
    expense_category: 'pembelian_bahan_baku',
    supplier_name: 'Depot Air',
    invoice_number: 'INV-NEW-1',
    total_cost: 40000,
    purchased_by_name: 'Owner',
    purchase_date: '2026-12-01T09:00:00.000Z',
    items: [
      {
        inventory_item_id: 'inv-galon-baru',
        item_name: 'Galon Air Mineral',
        unit: 'pcs',
        quantity: 2,
        unit_price: 20000,
        package_count: 2,
        package_size: 1,
        package_label: 'Pack / Unit',
        net_line_total: 40000,
      },
    ],
  };

  const before = scanPurchasesForUnitConversion([purchase], [newGalonInventory], []);
  assert.equal(before.pendingProposals.length, 1);
  assert.equal(before.pendingProposals[0].suggestedStockUnit, 'ml');
  assert.equal(before.pendingProposals[0].suggestedConversionFactor, 19000);

  // User adjusts qty/factor to 1 and keeps the invoice unit (pcs).
  const decision = [
    {
      purchaseId: 'po-new-1',
      lineIndex: 0,
      targetInventoryItemId: 'inv-galon-baru',
      stockUnit: 'pcs',
      conversionFactor: 1,
    },
  ];
  const applied = applyUnitConversionsToPurchasesAndInventory(
    [purchase],
    [newGalonInventory],
    decision,
    '2026-12-01T10:00:00.000Z'
  );
  assert.equal(applied.appliedLinesCount, 1);
  const appliedPo = applied.nextPurchases[0];
  const appliedItem = appliedPo.items[0];
  assert.equal(appliedPo.total_cost, 40000);
  assert.equal(appliedItem.quantity, 2);
  assert.equal(appliedItem.unit, 'pcs');
  assert.equal(appliedItem.net_line_total, 40000);
  assert.equal(appliedItem.stock_unit, 'pcs');
  assert.equal(appliedItem.stock_conversion_factor, 1);
  assert.equal(appliedItem.stock_quantity, 2);
  assert.equal(appliedItem.stock_unit_price, 20000);
  assert.equal(hasPurchaseItemConversion(appliedItem), true);

  const invAfter = applied.nextInventory.find((i) => i.id === 'inv-galon-baru')!;
  assert.equal(invAfter.unit, 'pcs');
  assert.equal(invAfter.current_stock, 2);
  assert.equal(invAfter.last_purchase_price, 20000);

  // Scanner stops proposing the same line; re-applying is a no-op.
  const rescanned = scanPurchasesForUnitConversion(applied.nextPurchases, applied.nextInventory, []);
  assert.equal(rescanned.pendingProposals.length, 0);
  assert.equal(rescanned.proposals.length, 1);
  assert.equal(rescanned.proposals[0].needsConversion, false);
  assert.equal(rescanned.proposals[0].alreadyConverted, true);
  assert.equal(rescanned.alreadyConvertedCount, 1);

  const reapplied = applyUnitConversionsToPurchasesAndInventory(
    applied.nextPurchases,
    applied.nextInventory,
    [{ ...decision[0], stockUnit: 'PCS' }],
    '2026-12-01T10:05:00.000Z'
  );
  assert.equal(reapplied.appliedLinesCount, 0);
  assert.equal(reapplied.nextInventory.find((i) => i.id === 'inv-galon-baru')!.current_stock, 2);

  // Persisted via Supabase BFMETA notes (purchase_items has no stock columns)
  const encodedNotes = encodePurchaseNotesPreservingConversions(appliedPo);
  const hydrated = hydratePurchaseRowFromDb(
    {
      id: 'po-new-1',
      expense_category: 'pembelian_bahan_baku',
      supplier_name: 'Depot Air',
      invoice_number: 'INV-NEW-1',
      total_cost: 40000,
      payment_method: 'transfer',
      payment_status: 'paid',
      notes: encodedNotes,
      purchased_by_name: 'Owner',
      purchase_date: '2026-12-01T09:00:00.000Z',
    },
    [
      {
        inventory_item_id: 'inv-galon-baru',
        item_name: 'Galon Air Mineral',
        unit: 'pcs',
        quantity: 2,
        unit_price: 20000,
      },
    ]
  );
  assert.equal(hydrated.notes, undefined);
  assert.equal(hydrated.items[0].quantity, 2);
  assert.equal(hydrated.items[0].unit, 'pcs');
  assert.equal(hydrated.items[0].stock_unit, 'pcs');
  assert.equal(hydrated.items[0].stock_conversion_factor, 1);
  assert.equal(hydrated.items[0].stock_quantity, 2);
  assert.equal(hydrated.items[0].stock_unit_price, 20000);

  const rescannedAfterReload = scanPurchasesForUnitConversion(
    [hydrated],
    applied.nextInventory,
    []
  );
  assert.equal(rescannedAfterReload.pendingProposals.length, 0);
  assert.equal(rescannedAfterReload.alreadyConvertedCount, 1);
});
