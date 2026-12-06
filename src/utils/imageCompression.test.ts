import assert from 'node:assert/strict';
import test from 'node:test';
import { computeConstrainedDimensions } from './imageCompression.ts';

test('computeConstrainedDimensions preserves smaller images without upscaling', () => {
  assert.deepEqual(computeConstrainedDimensions(400, 300, 640, 640), {
    width: 400,
    height: 300,
  });
});

test('computeConstrainedDimensions scales landscape and portrait photos proportionally within bounds', () => {
  assert.deepEqual(computeConstrainedDimensions(4000, 3000, 640, 640), {
    width: 640,
    height: 480,
  });
  assert.deepEqual(computeConstrainedDimensions(1200, 2400, 640, 640), {
    width: 320,
    height: 640,
  });
});
