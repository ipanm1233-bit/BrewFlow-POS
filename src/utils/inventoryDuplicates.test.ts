import assert from 'node:assert/strict';
import test from 'node:test';
import type { InventoryItem } from '../types';
import {
  findExactInventoryDuplicate,
  findSimilarInventoryItems,
  normalizeInventoryName,
  normalizeInventoryUnit,
} from './inventoryDuplicates';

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

const inventory: InventoryItem[] = [
  item({ id: 'beans-arabika', name: 'ESPRESSO FULL ARABIKA', unit: 'gr', current_stock: 5895 }),
  item({ id: 'beans-robusta', name: 'ESPRESSO FULL ROBUSTA FINE', unit: 'gr', current_stock: 4000 }),
  item({ id: 'freebach-prep', name: 'Freebach Espresso (Prep 1:3)', unit: 'ml', current_stock: 190 }),
  item({ id: 'cup-bening', name: 'CUP BENING', unit: 'pcs', current_stock: 500 }),
];

test('normalisasi nama membuang keterangan kurung dan tanda baca', () => {
  assert.equal(normalizeInventoryName('Freebach Espresso (Prep 1:3)'), 'freebach espresso');
  assert.equal(normalizeInventoryName('  CUP   BENING 16oz '), 'cup bening 16oz');
  assert.equal(normalizeInventoryUnit('Gram'), 'gr');
  assert.equal(normalizeInventoryUnit('ML'), 'ml');
});

test('nama identik (beda huruf besar/kecil) terdeteksi sebagai duplikat kuat', () => {
  const match = findExactInventoryDuplicate('espresso full arabika', 'gr', inventory);
  assert.equal(match?.id, 'beans-arabika');
  assert.equal(findExactInventoryDuplicate('Espresso Full Arabika', 'ml', inventory), null);
});

test('item prep menyarankan item biji yang sudah ada tanpa menggabungkan varian berbeda', () => {
  const candidates = findSimilarInventoryItems({
    name: 'Freebach Espresso',
    unit: 'gr',
    inventory,
  });

  assert.equal(candidates[0]?.item.id, 'freebach-prep');
  assert.equal(candidates[0]?.reason, 'exact');
  assert.equal(candidates[0]?.score, 0.95);

  const arabika = findSimilarInventoryItems({ name: 'ESPRESSO FULL ARABIKA', unit: 'gr', inventory });
  assert.equal(arabika[0]?.item.id, 'beans-arabika');
  assert.ok(
    !arabika.some((candidate) => candidate.item.id === 'beans-robusta'),
    'varian robusta tidak boleh disarankan sebagai duplikat arabika'
  );
});

test('nama yang benar-benar berbeda tidak menghasilkan saran', () => {
  assert.deepEqual(
    findSimilarInventoryItems({ name: 'Susu UHT Full Cream', unit: 'liter', inventory }),
    []
  );
  assert.deepEqual(
    findSimilarInventoryItems({ name: 'Cup Plastik 22oz', unit: 'pcs', inventory }),
    []
  );
});

test('item yang sedang dipilih dapat dikecualikan dari saran', () => {
  const candidates = findSimilarInventoryItems({
    name: 'CUP BENING',
    unit: 'pcs',
    inventory,
    excludeIds: new Set(['cup-bening']),
  });
  assert.deepEqual(candidates, []);
});
