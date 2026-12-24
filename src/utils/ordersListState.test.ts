import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveOrdersListViewState } from './ordersListState';

test('menampilkan skeleton selama hydration walau daftar pesanan masih kosong', () => {
  assert.equal(
    resolveOrdersListViewState({ isHydrating: true, totalOrders: 0, visibleCount: 0 }),
    'skeleton'
  );
});

test('tidak menampilkan empty state saat filter kosong sementara data masih dimuat', () => {
  assert.equal(
    resolveOrdersListViewState({ isHydrating: true, totalOrders: 5, visibleCount: 0 }),
    'skeleton'
  );
});

test('empty state hanya muncul setelah loading selesai dan data benar-benar kosong', () => {
  assert.equal(
    resolveOrdersListViewState({ isHydrating: false, totalOrders: 0, visibleCount: 0 }),
    'empty'
  );
});

test('membedakan hasil filter kosong dari data yang benar-benar kosong', () => {
  assert.equal(
    resolveOrdersListViewState({ isHydrating: false, totalOrders: 5, visibleCount: 0 }),
    'filtered-empty'
  );
});

test('menampilkan daftar begitu ada baris yang siap ditampilkan', () => {
  assert.equal(
    resolveOrdersListViewState({ isHydrating: true, totalOrders: 5, visibleCount: 3 }),
    'list'
  );
  assert.equal(
    resolveOrdersListViewState({ isHydrating: false, totalOrders: 5, visibleCount: 3 }),
    'list'
  );
});
