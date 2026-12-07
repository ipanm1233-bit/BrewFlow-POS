import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildMenuImageObjectPath,
  buildPublicMenuImageUrl,
  clampPercent,
  isMenuImageStorageUrl,
  MENU_IMAGE_BUCKET,
} from './menuImageService.ts';

test('clampPercent rounds and clamps to 0..100', () => {
  assert.equal(clampPercent(-10), 0);
  assert.equal(clampPercent(0), 0);
  assert.equal(clampPercent(42.6), 43);
  assert.equal(clampPercent(100), 100);
  assert.equal(clampPercent(Number.NaN), 0);
});

test('buildMenuImageObjectPath sanitizes menu id and keeps a unique jpg path', () => {
  const path = buildMenuImageObjectPath('menu 12/../../x');
  assert.match(path, /^menu12x\/[a-f0-9-]{8,}\.jpg$/i);
  const other = buildMenuImageObjectPath('menu 12/../../x');
  assert.notEqual(path, other);
  assert.match(buildMenuImageObjectPath(null), /^new\/.+\.jpg$/);
});

test('buildPublicMenuImageUrl joins base url and bucket without duplicate slashes', () => {
  assert.equal(
    buildPublicMenuImageUrl('https://abc.supabase.co/', 'menu-1/photo.jpg'),
    `https://abc.supabase.co/storage/v1/object/public/${MENU_IMAGE_BUCKET}/menu-1/photo.jpg`
  );
});

test('isMenuImageStorageUrl only matches public menu-image URLs', () => {
  assert.equal(
    isMenuImageStorageUrl(
      `https://abc.supabase.co/storage/v1/object/public/${MENU_IMAGE_BUCKET}/a.jpg`
    ),
    true
  );
  assert.equal(isMenuImageStorageUrl('data:image/jpeg;base64,xxxx'), false);
  assert.equal(isMenuImageStorageUrl(undefined), false);
});
