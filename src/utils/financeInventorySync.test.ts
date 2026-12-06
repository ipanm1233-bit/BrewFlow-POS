import assert from 'node:assert/strict';
import test from 'node:test';
import type { InventoryItem, PurchaseRecord } from '../types';
import {
  detachDeletedInventoryFromPurchases,
  findUnlinkedInventoryPurchaseLines,
  reconcilePurchasesToInventory,
} from './financeInventorySync';

function makePurchase(overrides: Partial<PurchaseRecord>): PurchaseRecord {
  return {
    id: overrides.id ?? 'po-1',
    expense_category: overrides.expense_category ?? 'pembelian_bahan_baku',
    supplier_name: overrides.supplier_name ?? 'Supplier Kopi',
    invoice_number: overrides.invoice_number ?? 'INV-001',
    total_cost: overrides.total_cost ?? 250000,
    purchased_by_name: overrides.purchased_by_name ?? 'Owner',
    purchase_date: overrides.purchase_date ?? '2026-11-01T08:00:00.000Z',
    items: overrides.items ?? [],
  };
}

test('reconcilePurchasesToInventory creates Bahan Baku, Kemasan, and Aset items from unlinked finance purchases and skips operational expenses', () => {
  const purchases: PurchaseRecord[] = [
    makePurchase({
      id: 'po-older',
      expense_category: 'pembelian_bahan_baku',
      invoice_number: 'INV-001',
      purchase_date: '2026-11-01T09:00:00.000Z',
      items: [
        {
          id: 'pi-1',
          inventory_item_id: null,
          item_name: 'Biji Kopi Arabica Gayo',
          unit: 'gr',
          quantity: 1000,
          unit_price: 250,
        },
      ],
    }),
    makePurchase({
      id: 'po-newer',
      expense_category: 'pembelian_bahan_baku',
      invoice_number: 'INV-002',
      purchase_date: '2026-11-10T09:00:00.000Z',
      items: [
        {
          id: 'pi-2',
          inventory_item_id: null,
          item_name: 'biji kopi arabica gayo', // case-insensitive merge
          unit: 'gr',
          quantity: 2000,
          unit_price: 275,
        },
      ],
    }),
    makePurchase({
      id: 'po-pack',
      expense_category: 'kemasan_perlengkapan',
      invoice_number: 'INV-003',
      purchase_date: '2026-11-05T09:00:00.000Z',
      items: [
        {
          id: 'pi-3',
          inventory_item_id: null,
          item_name: 'Cup 16oz + Lid',
          unit: 'pcs',
          quantity: 500,
          unit_price: 950,
        },
      ],
    }),
    makePurchase({
      id: 'po-asset',
      expense_category: 'pembelian_asset',
      invoice_number: 'INV-004',
      purchase_date: '2026-11-06T09:00:00.000Z',
      items: [
        {
          id: 'pi-4',
          inventory_item_id: null,
          item_name: 'Grinder Kopi Commercial',
          unit: 'unit',
          quantity: 1,
          unit_price: 4500000,
        },
      ],
    }),
    makePurchase({
      id: 'po-ops',
      expense_category: 'listrik_air_internet',
      invoice_number: 'INV-005',
      purchase_date: '2026-11-07T09:00:00.000Z',
      items: [
        {
          id: 'pi-5',
          inventory_item_id: null,
          item_name: 'Tagihan Listrik PLN',
          unit: 'bulan',
          quantity: 1,
          unit_price: 1200000,
        },
      ],
    }),
  ];

  const summaryBefore = findUnlinkedInventoryPurchaseLines(purchases, []);
  assert.equal(summaryBefore.unlinkedLinesCount, 4);
  assert.equal(summaryBefore.unlinkedPurchasesCount, 4);
  assert.equal(summaryBefore.uniqueItemNamesCount, 3);

  // Pass purchases newest-first to prove chronological ordering still picks newest price
  const result = reconcilePurchasesToInventory([...purchases].reverse(), []);

  assert.equal(result.createdItems.length, 3);
  assert.equal(result.updatedExistingItems.length, 0);
  assert.equal(result.linkedLinesCount, 4);
  assert.equal(result.touchedPurchasesCount, 4);

  const coffee = result.nextInventory.find((i) => i.name === 'Biji Kopi Arabica Gayo');
  assert.ok(coffee, 'Coffee item should be created');
  assert.equal(coffee.category_type, 'raw_material');
  assert.equal(coffee.current_stock, 3000);
  assert.equal(coffee.last_purchase_price, 275); // newer invoice wins
  assert.ok(coffee.sku.startsWith('BB-'));

  const cup = result.nextInventory.find((i) => i.name === 'Cup 16oz + Lid');
  assert.ok(cup, 'Packaging item should be created');
  assert.equal(cup.category_type, 'packaging');
  assert.equal(cup.current_stock, 500);
  assert.ok(cup.sku.startsWith('KM-'));

  const grinder = result.nextInventory.find((i) => i.name === 'Grinder Kopi Commercial');
  assert.ok(grinder, 'Asset item should be created');
  assert.equal(grinder.category_type, 'asset');
  assert.equal(grinder.asset_condition, 'Baik');
  assert.equal(grinder.min_stock_threshold, 0);
  assert.ok(grinder.sku.startsWith('AS-'));

  // Operational electricity bill must NOT enter inventory
  assert.equal(
    result.nextInventory.find((i) => i.name.includes('Listrik')),
    undefined
  );

  // Re-running reconciliation on reconciled outputs must be a strict 0-change no-op (idempotent!)
  const summaryAfter = findUnlinkedInventoryPurchaseLines(
    result.nextPurchases,
    result.nextInventory
  );
  assert.equal(summaryAfter.unlinkedLinesCount, 0);

  const secondPass = reconcilePurchasesToInventory(result.nextPurchases, result.nextInventory);
  assert.equal(secondPass.linkedLinesCount, 0);
  assert.equal(secondPass.createdItems.length, 0);
  assert.equal(secondPass.updatedExistingItems.length, 0);
  assert.equal(
    secondPass.nextInventory.find((i) => i.name === 'Biji Kopi Arabica Gayo')?.current_stock,
    3000
  );
});

test('reconcilePurchasesToInventory merges unlinked lines into existing inventory items without duplicating already-linked lines', () => {
  const existingInventory: InventoryItem[] = [
    {
      id: 'inv-milk-1',
      name: 'Susu Full Cream',
      sku: 'BB-SUSU-001',
      category_type: 'raw_material',
      expense_category: 'pembelian_bahan_baku',
      unit: 'ml',
      current_stock: 5000,
      min_stock_threshold: 1000,
      last_purchase_price: 20,
      updated_at: '2026-11-01T08:00:00.000Z',
    },
  ];

  const purchases: PurchaseRecord[] = [
    // Already linked -> MUST NOT be counted again
    makePurchase({
      id: 'po-already-linked',
      purchase_date: '2026-11-01T08:00:00.000Z',
      items: [
        {
          id: 'pi-linked',
          inventory_item_id: 'inv-milk-1',
          item_name: 'Susu Full Cream',
          unit: 'ml',
          quantity: 5000,
          unit_price: 20,
        },
      ],
    }),
    // Unlinked -> should merge into inv-milk-1 (+2000 ml, price 22)
    makePurchase({
      id: 'po-unlinked',
      purchase_date: '2026-11-12T08:00:00.000Z',
      items: [
        {
          id: 'pi-unlinked',
          inventory_item_id: null,
          item_name: 'Susu Full Cream',
          unit: 'ml',
          quantity: 2000,
          unit_price: 22,
        },
      ],
    }),
  ];

  const result = reconcilePurchasesToInventory(purchases, existingInventory);
  assert.equal(result.createdItems.length, 0);
  assert.equal(result.updatedExistingItems.length, 1);
  assert.equal(result.linkedLinesCount, 1);

  const milk = result.nextInventory.find((i) => i.id === 'inv-milk-1');
  assert.ok(milk);
  assert.equal(milk.current_stock, 7000);
  assert.equal(milk.last_purchase_price, 22);
});

test('Input Bebas (skip_inventory_sync) lines under stock-linked categories are never imported into Inventory', () => {
  const purchases: PurchaseRecord[] = [
    makePurchase({
      id: 'po-free-input-1',
      expense_category: 'pembelian_bahan_baku',
      purchase_date: '2026-12-01T10:00:00.000Z',
      items: [
        {
          id: 'pi-free-1',
          inventory_item_id: null,
          item_name: 'Es Batu Kristal Darurat',
          unit: 'kantong',
          quantity: 1,
          unit_price: 15000,
          skip_inventory_sync: true,
        },
      ],
    }),
  ];

  const summary = findUnlinkedInventoryPurchaseLines(purchases, []);
  assert.equal(summary.unlinkedLinesCount, 0);
  assert.equal(summary.unlinkedPurchasesCount, 0);

  const result = reconcilePurchasesToInventory(purchases, []);
  assert.equal(result.createdItems.length, 0);
  assert.equal(result.nextInventory.length, 0);
  assert.equal(result.linkedLinesCount, 0);
});

test('detachDeletedInventoryFromPurchases marks deleted item purchase history skip_inventory_sync so reload never resurrects it', () => {
  const deletedItem: InventoryItem = {
    id: 'inv-deleted-zero',
    name: 'Sirup Hazelnut',
    sku: 'RM-HZ-01',
    category_type: 'raw_material',
    unit: 'ml',
    current_stock: 0,
    min_stock_threshold: 250,
    last_purchase_price: 45,
    updated_at: '2026-12-01T10:00:00.000Z',
  };
  const keptMilk: InventoryItem = {
    id: 'inv-milk-kept',
    name: 'Susu Fresh Milk',
    sku: 'RM-MILK-01',
    category_type: 'raw_material',
    unit: 'ml',
    current_stock: 4000,
    min_stock_threshold: 500,
    last_purchase_price: 22,
    updated_at: '2026-12-01T10:00:00.000Z',
  };

  const purchases: PurchaseRecord[] = [
    makePurchase({
      id: 'po-hist-1',
      expense_category: 'pembelian_bahan_baku',
      purchase_date: '2026-11-20T08:00:00.000Z',
      items: [
        {
          id: 'pi-hz-linked',
          inventory_item_id: deletedItem.id,
          item_name: 'Sirup Hazelnut',
          unit: 'ml',
          quantity: 1000,
          unit_price: 45,
        },
        {
          id: 'pi-milk-linked',
          inventory_item_id: keptMilk.id,
          item_name: 'Susu Fresh Milk',
          unit: 'ml',
          quantity: 2000,
          unit_price: 22,
        },
      ],
    }),
    makePurchase({
      id: 'po-hist-2',
      expense_category: 'pembelian_bahan_baku',
      purchase_date: '2026-11-10T08:00:00.000Z',
      items: [
        {
          id: 'pi-hz-already-orphaned',
          inventory_item_id: null,
          item_name: 'Sirup Hazelnut',
          unit: 'ml',
          quantity: 500,
          unit_price: 44,
        },
      ],
    }),
  ];

  const remainingInventory = [keptMilk];
  const { nextPurchases, modifiedPurchases } = detachDeletedInventoryFromPurchases(
    purchases,
    deletedItem,
    new Set(remainingInventory.map((i) => i.id))
  );

  assert.equal(modifiedPurchases.length, 2);
  assert.equal(nextPurchases[0].items[0].inventory_item_id, null);
  assert.equal(nextPurchases[0].items[0].skip_inventory_sync, true);
  assert.equal(nextPurchases[0].items[1].inventory_item_id, keptMilk.id);
  assert.equal(nextPurchases[0].items[1].skip_inventory_sync, undefined);
  assert.equal(nextPurchases[1].items[0].skip_inventory_sync, true);

  // After reload, auto-sync sees 0 unlinked lines and NEVER resurrects Sirup Hazelnut
  const summaryAfterDelete = findUnlinkedInventoryPurchaseLines(nextPurchases, remainingInventory);
  assert.equal(summaryAfterDelete.unlinkedLinesCount, 0);

  const reconciledAfterReload = reconcilePurchasesToInventory(nextPurchases, remainingInventory);
  assert.equal(reconciledAfterReload.createdItems.length, 0);
  assert.equal(reconciledAfterReload.nextInventory.length, 1);
  assert.equal(reconciledAfterReload.nextInventory[0].id, keptMilk.id);
});

