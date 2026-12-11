import assert from 'node:assert/strict';
import test from 'node:test';
import type { InventoryItem, InventoryPrepComponent } from '../types';
import {
  buildInventoryStockViewMap,
  computeLowStockItemsWithPrep,
  formatDerivableStockLabel,
  getInventoryStockView,
  isInventoryLowStockWithPrep,
} from './inventoryPrep';

function item(partial: Partial<InventoryItem> & Pick<InventoryItem, 'id' | 'name'>): InventoryItem {
  return {
    sku: `SKU-${partial.id}`,
    category_type: 'raw_material',
    unit: 'gr',
    current_stock: 0,
    min_stock_threshold: 0,
    last_purchase_price: 0,
    updated_at: '2026-12-11T00:00:00Z',
    ...partial,
  };
}

function link(
  prep_item_id: string,
  component_item_id: string,
  quantity_per_unit: number
): InventoryPrepComponent {
  return {
    id: `link-${prep_item_id}-${component_item_id}`,
    prep_item_id,
    component_item_id,
    quantity_per_unit,
  };
}

test('stok prep dihitung dari bahan induk sehingga alert tidak muncul saat biji masih ada', () => {
  const inventory: InventoryItem[] = [
    item({
      id: 'prep-freebach',
      name: 'Freebach Espresso (Prep 1:3)',
      unit: 'ml',
      current_stock: 190,
      min_stock_threshold: 250,
    }),
    item({
      id: 'beans-arabika',
      name: 'ESPRESSO FULL ARABIKA',
      unit: 'gr',
      current_stock: 5895,
      min_stock_threshold: 10,
    }),
  ];
  const links = [link('prep-freebach', 'beans-arabika', 0.5)];

  const views = buildInventoryStockViewMap(inventory, links);
  const prepView = getInventoryStockView(inventory[0], views);

  assert.equal(prepView.physicalStock, 190);
  assert.equal(prepView.derivableStock, 11790);
  assert.equal(prepView.effectiveStock, 11980);
  assert.equal(isInventoryLowStockWithPrep(inventory[0], prepView), false);
  assert.deepEqual(computeLowStockItemsWithPrep(inventory, links), []);
});

test('alert tetap muncul saat prep kosong dan seluruh bahan induk juga kosong', () => {
  const inventory: InventoryItem[] = [
    item({
      id: 'prep-freebach',
      name: 'Freebach Espresso (Prep 1:3)',
      unit: 'ml',
      current_stock: 0,
      min_stock_threshold: 250,
    }),
    item({ id: 'beans-arabika', name: 'ESPRESSO FULL ARABIKA', current_stock: 0 }),
  ];
  const links = [link('prep-freebach', 'beans-arabika', 1)];

  const low = computeLowStockItemsWithPrep(inventory, links);
  assert.deepEqual(low.map((entry) => entry.id), ['prep-freebach', 'beans-arabika']);
});

test('bahan induk paling terbatas menentukan hasil prep (min dari semua komponen)', () => {
  const inventory: InventoryItem[] = [
    item({ id: 'prep-syrup', name: 'Simple Syrup (Prep)', unit: 'ml', current_stock: 0 }),
    item({ id: 'sugar', name: 'Gula Pasir', current_stock: 1000 }),
    item({ id: 'water', name: 'Air RO', unit: 'ml', current_stock: 300 }),
  ];
  const links = [
    link('prep-syrup', 'sugar', 1),
    link('prep-syrup', 'water', 1),
  ];

  const views = buildInventoryStockViewMap(inventory, links);
  const prepView = getInventoryStockView(inventory[0], views);

  assert.equal(prepView.derivableStock, 300);
  assert.equal(prepView.limitingComponent?.itemId, 'water');
});

test('perhitungan prep berantai berhenti aman saat ada siklus', () => {
  const inventory: InventoryItem[] = [
    item({ id: 'a', name: 'Prep A', current_stock: 10 }),
    item({ id: 'b', name: 'Prep B', current_stock: 5 }),
  ];
  const links = [link('a', 'b', 1), link('b', 'a', 1)];

  const views = buildInventoryStockViewMap(inventory, links);
  const viewA = getInventoryStockView(inventory[0], views);

  assert.ok(Number.isFinite(viewA.effectiveStock));
  assert.ok(viewA.effectiveStock >= 10);
});

test('item tanpa komponen prep memakai stok fisik apa adanya', () => {
  const inventory: InventoryItem[] = [
    item({ id: 'milk', name: 'Susu Fresh Milk', unit: 'ml', current_stock: 0, min_stock_threshold: 500 }),
  ];
  const views = buildInventoryStockViewMap(inventory, []);
  const view = getInventoryStockView(inventory[0], views);

  assert.equal(view.effectiveStock, 0);
  assert.equal(isInventoryLowStockWithPrep(inventory[0], view), true);
  assert.equal(formatDerivableStockLabel(view, 'ml'), '');
});

test('label hasil prep menyebut bahan pembatas dan satuannya', () => {
  const inventory: InventoryItem[] = [
    item({ id: 'prep', name: 'Cold Brew (Prep)', unit: 'ml', current_stock: 0 }),
    item({ id: 'beans', name: 'Biji Cold Brew', current_stock: 500 }),
  ];
  const views = buildInventoryStockViewMap(inventory, [link('prep', 'beans', 2)]);
  const view = getInventoryStockView(inventory[0], views);

  assert.equal(
    formatDerivableStockLabel(view, 'ml'),
    '+250 ml bisa dibuat dari Biji Cold Brew'
  );
});

test('item aset tidak pernah dianggap stok menipis', () => {
  const inventory: InventoryItem[] = [
    item({ id: 'grinder', name: 'Grinder', category_type: 'asset', current_stock: 0 }),
  ];
  const views = buildInventoryStockViewMap(inventory, []);
  assert.equal(isInventoryLowStockWithPrep(inventory[0], getInventoryStockView(inventory[0], views)), false);
});
