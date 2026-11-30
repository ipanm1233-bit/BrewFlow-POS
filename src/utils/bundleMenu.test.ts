import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { INITIAL_INVENTORY, INITIAL_MENUS } from '../data/seedData';
import {
  aggregateBundleRecipes,
  calculateBundleEconomics,
  formatBundleItemsSummary,
} from './bundleMenu';

describe('bundleMenu pure helpers', () => {
  it('aggregates and merges overlapping BOM ingredients across bundle constituent menus', () => {
    const coffee = INITIAL_MENUS[0]; // Es Kopi Susu Gula Aren
    const pastry = INITIAL_MENUS[5] ?? INITIAL_MENUS[1];
    assert.ok(coffee && pastry);

    const recipes = aggregateBundleRecipes(
      [
        { menu_id: coffee.id, menu_name: coffee.name, quantity: 2 },
        { menu_id: pastry.id, menu_name: pastry.name, quantity: 1 },
      ],
      INITIAL_MENUS,
      'bundle-1'
    );

    // Every ingredient from coffee should be scaled by 2 (plus any overlap with pastry)
    for (const r of coffee.recipes) {
      const merged = recipes.find((m) => m.inventory_item_id === r.inventory_item_id);
      assert.ok(merged, `Expected ingredient ${r.inventory_item_id} in bundle BOM`);
      assert.ok(merged.quantity_needed >= r.quantity_needed * 2);
    }

    // No duplicate inventory_item_id entries
    const uniqueIds = new Set(recipes.map((r) => r.inventory_item_id));
    assert.equal(uniqueIds.size, recipes.length);
  });

  it('calculates bundle normal price, customer savings, and HPP profitability', () => {
    const m1 = INITIAL_MENUS[0];
    const m2 = INITIAL_MENUS[1];
    const normalSum = m1.selling_price + m2.selling_price;
    const specialPrice = normalSum - 10000;

    const econ = calculateBundleEconomics(
      [
        { menu_id: m1.id, menu_name: m1.name, quantity: 1 },
        { menu_id: m2.id, menu_name: m2.name, quantity: 1 },
      ],
      specialPrice,
      INITIAL_MENUS,
      INITIAL_INVENTORY
    );

    assert.equal(econ.normalPrice, normalSum);
    assert.equal(econ.bundlePrice, specialPrice);
    assert.equal(econ.savingsAmount, 10000);
    assert.ok(econ.savingsPercent > 0);
    assert.ok(econ.totalHpp > 0);
    assert.equal(econ.grossProfit, specialPrice - econ.totalHpp);
    assert.equal(econ.itemCount, 2);
  });

  it('formats human-readable bundle contents summary', () => {
    const label = formatBundleItemsSummary([
      { menu_id: 'm1', menu_name: 'Kopi Susu', quantity: 1 },
      { menu_id: 'm2', menu_name: 'Croissant', quantity: 2 },
    ]);
    assert.equal(label, '1x Kopi Susu + 2x Croissant');
  });
});
