import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Category } from '../types';
import {
  doesMenuMatchCategoryFilter,
  ensureAllCategoryTab,
  resolveMenuCategoryId,
} from './menuCategoryMatcher';

const SUPABASE_CATEGORIES: Category[] = [
  { id: 'uuid-kopi-espresso', name: 'Kopi & Espresso', icon_name: 'coffee', sort_order: 1 },
  { id: 'uuid-non-kopi', name: 'Non-Kopi & Teh', icon_name: 'cup-soda', sort_order: 2 },
  { id: 'uuid-makanan', name: 'Makanan Berat', icon_name: 'utensils', sort_order: 3 },
  { id: 'uuid-pastry', name: 'Pastry & Snack', icon_name: 'cookie', sort_order: 4 },
];

describe('menuCategoryMatcher', () => {
  it('prepends the Semua tab when Supabase categories omit id="all"', () => {
    const normalized = ensureAllCategoryTab(SUPABASE_CATEGORIES);
    assert.equal(normalized[0].id, 'all');
    assert.equal(normalized[0].name, 'Semua');
    assert.equal(normalized.length, 5);
  });

  it('matches exact Supabase category UUID and maps legacy cat-coffee alias to Kopi & Espresso', () => {
    const cats = ensureAllCategoryTab(SUPABASE_CATEGORIES);

    // Newly created menu with exact UUID
    assert.equal(
      doesMenuMatchCategoryFilter(
        { category_id: 'uuid-kopi-espresso' },
        'uuid-kopi-espresso',
        cats
      ),
      true
    );

    // Previously created menu saved with stale default 'cat-coffee' still matches Kopi & Espresso!
    assert.equal(
      resolveMenuCategoryId('cat-coffee', cats),
      'uuid-kopi-espresso'
    );
    assert.equal(
      doesMenuMatchCategoryFilter({ category_id: 'cat-coffee' }, 'uuid-kopi-espresso', cats),
      true
    );
    assert.equal(
      doesMenuMatchCategoryFilter({ category_id: 'cat-coffee' }, 'uuid-makanan', cats),
      false
    );
  });

  it('resolves legacy food, snack, and non-coffee aliases accurately', () => {
    const cats = ensureAllCategoryTab(SUPABASE_CATEGORIES);
    assert.equal(resolveMenuCategoryId('cat-non-coffee', cats), 'uuid-non-kopi');
    assert.equal(resolveMenuCategoryId('cat-food', cats), 'uuid-makanan');
    assert.equal(resolveMenuCategoryId('cat-snack', cats), 'uuid-pastry');
    assert.equal(resolveMenuCategoryId('Kopi & Espresso', cats), 'uuid-kopi-espresso');
  });
});
