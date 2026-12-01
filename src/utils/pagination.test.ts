import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_PAGE_SIZE,
  getPaginationPageNumbers,
  paginateItems,
} from './pagination';

test('paginateItems handles empty lists safely', () => {
  const res = paginateItems([], 3, 10);
  assert.deepEqual(res, {
    items: [],
    currentPage: 1,
    totalPages: 1,
    totalItems: 0,
    startIndex: 0,
    endIndex: 0,
    pageSize: 10,
  });
});

test('paginateItems slices first, middle, and final partial page accurately', () => {
  const source = Array.from({ length: 28 }, (_, i) => `item-${i + 1}`);

  const p1 = paginateItems(source, 1, 10);
  assert.equal(p1.currentPage, 1);
  assert.equal(p1.totalPages, 3);
  assert.equal(p1.startIndex, 1);
  assert.equal(p1.endIndex, 10);
  assert.equal(p1.items.length, 10);
  assert.equal(p1.items[0], 'item-1');
  assert.equal(p1.items[9], 'item-10');

  const p2 = paginateItems(source, 2, 10);
  assert.equal(p2.startIndex, 11);
  assert.equal(p2.endIndex, 20);
  assert.equal(p2.items[0], 'item-11');

  const p3 = paginateItems(source, 3, 10);
  assert.equal(p3.startIndex, 21);
  assert.equal(p3.endIndex, 28);
  assert.equal(p3.items.length, 8);
  assert.equal(p3.items[7], 'item-28');
});

test('paginateItems clamps out-of-range page requests and invalid page sizes', () => {
  const source = Array.from({ length: 12 }, (_, i) => i + 1);

  const tooHigh = paginateItems(source, 99, 10);
  assert.equal(tooHigh.currentPage, 2);
  assert.deepEqual(tooHigh.items, [11, 12]);

  const tooLow = paginateItems(source, -4, 10);
  assert.equal(tooLow.currentPage, 1);
  assert.equal(tooLow.items.length, 10);

  const invalidSize = paginateItems(source, 1, 0);
  assert.equal(invalidSize.pageSize, DEFAULT_PAGE_SIZE);
  assert.equal(invalidSize.totalPages, 2);
});

test('getPaginationPageNumbers shows all pages when total <= 7', () => {
  assert.deepEqual(getPaginationPageNumbers(1, 1), [1]);
  assert.deepEqual(getPaginationPageNumbers(3, 7), [1, 2, 3, 4, 5, 6, 7]);
});

test('getPaginationPageNumbers generates compact ellipses for large page counts', () => {
  assert.deepEqual(getPaginationPageNumbers(1, 12), [1, 2, 'ellipsis', 12]);
  assert.deepEqual(getPaginationPageNumbers(6, 12), [1, 'ellipsis', 5, 6, 7, 'ellipsis', 12]);
  assert.deepEqual(getPaginationPageNumbers(12, 12), [1, 'ellipsis', 11, 12]);
});
