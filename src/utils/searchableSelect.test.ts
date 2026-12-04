import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeMatchSegments,
  computePopoverPosition,
  filterSearchableOptions,
  getNextEnabledOptionIndex,
  type SearchableSelectOption,
} from './searchableSelect';

const SAMPLE_OPTIONS: SearchableSelectOption[] = [
  { value: 'inv-1', label: 'Biji Kopi Arabica (gr)', group: 'Bahan Baku' },
  { value: 'inv-2', label: 'Susu Fresh Milk 1L (ml)', group: 'Bahan Baku' },
  { value: 'inv-3', label: 'Air Galon 19L (ml)', group: 'Bahan Baku' },
  { value: 'inv-4', label: 'Gula Aren Cair (ml)', group: 'Bahan Baku' },
  { value: 'inv-5', label: 'Cup 16oz + Lid (pcs)', group: 'Kemasan' },
  { value: 'inv-6', label: 'Sirup Karamel (ml)', group: 'Bahan Baku', disabled: true },
];

test('filterSearchableOptions filters by character, ranks prefix/word matches first, and supports multi-token queries', () => {
  assert.equal(filterSearchableOptions(SAMPLE_OPTIONS, '').length, 6);

  // Prefix / character match ("su" -> Susu Fresh Milk)
  const susuRes = filterSearchableOptions(SAMPLE_OPTIONS, 'su');
  assert.equal(susuRes.length, 1);
  assert.equal(susuRes[0].value, 'inv-2');

  // Word-boundary ranking ("gal" -> Air Galon)
  const galRes = filterSearchableOptions(SAMPLE_OPTIONS, 'gal');
  assert.equal(galRes.length, 1);
  assert.equal(galRes[0].value, 'inv-3');

  // Multi-token match across label + group ("kemasan 16oz" -> Cup 16oz)
  const multiRes = filterSearchableOptions(SAMPLE_OPTIONS, 'kemasan 16oz');
  assert.equal(multiRes.length, 1);
  assert.equal(multiRes[0].value, 'inv-5');

  // Ranking: prefix match beats word-boundary match, which beats inner substring match
  const rankOptions: SearchableSelectOption[] = [
    { value: 'sub', label: 'Kopisusu Blend' },
    { value: 'word', label: 'Latte Susu' },
    { value: 'prefix', label: 'Susu UHT' },
  ];
  const ranked = filterSearchableOptions(rankOptions, 'susu');
  assert.deepEqual(
    ranked.map((o) => o.value),
    ['prefix', 'word', 'sub']
  );

  // Unmatched query returns empty list
  assert.equal(filterSearchableOptions(SAMPLE_OPTIONS, 'xyz123').length, 0);
});

test('computeMatchSegments highlights contiguous and multi-token character matches accurately', () => {
  const direct = computeMatchSegments('Susu Fresh Milk 1L', 'fresh');
  assert.deepEqual(direct, [
    { text: 'Susu ', matched: false },
    { text: 'Fresh', matched: true },
    { text: ' Milk 1L', matched: false },
  ]);

  const multi = computeMatchSegments('Air Galon 19L', 'air 19l');
  assert.equal(multi.filter((s) => s.matched).map((s) => s.text).join('|'), 'Air|19L');

  const empty = computeMatchSegments('Kopi', '');
  assert.deepEqual(empty, [{ text: 'Kopi', matched: false }]);
});

test('computePopoverPosition clamps to viewport right edge and flips above trigger when bottom space is tight', () => {
  // Normal bottom placement with right-edge clamping
  const rightEdge = computePopoverPosition(
    { top: 100, bottom: 140, left: 1320, width: 110 },
    { width: 1440, height: 900 },
    268,
    220
  );
  assert.equal(rightEdge.placement, 'bottom');
  assert.equal(rightEdge.width, 220);
  assert.equal(rightEdge.left + rightEdge.width <= 1440 - 8, true);

  // Near bottom of viewport -> flips upward
  const nearBottom = computePopoverPosition(
    { top: 790, bottom: 830, left: 120, width: 240 },
    { width: 1440, height: 900 },
    268,
    200
  );
  assert.equal(nearBottom.placement, 'top');
  assert.equal(nearBottom.bottom, 900 - 790 + 6);
  assert.equal(nearBottom.top + nearBottom.maxHeight <= 790, true);
});

test('getNextEnabledOptionIndex skips disabled options and wraps cleanly on ArrowUp/ArrowDown', () => {
  assert.equal(getNextEnabledOptionIndex(SAMPLE_OPTIONS, -1, 1), 0);
  assert.equal(getNextEnabledOptionIndex(SAMPLE_OPTIONS, 4, 1), 0); // skips index 5 (disabled) and wraps to 0
  assert.equal(getNextEnabledOptionIndex(SAMPLE_OPTIONS, 0, -1), 4); // wraps backwards, skipping disabled index 5
  assert.equal(getNextEnabledOptionIndex([], -1, 1), -1);
});
