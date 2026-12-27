// node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import { spread } from '../web/js/abacus.js';

test('beads keep their order, never overlap and stay inside', () => {
  for (let k = 0; k < 300; k++) {
    const n = 1 + (k % 14), t = Array.from({ length: n }, () => Math.random() * 400).sort((a, b) => a - b), x = spread(t, 20, 10, 390);
    x.forEach((v, i) => { assert.ok(v >= 9.99 && v <= 390.01); if (i) assert.ok(v - x[i - 1] >= 19.99); });
  }
});
test('beads that do not touch are not moved', () => assert.deepEqual(spread([50, 120, 300], 20, 0, 400), [50, 120, 300]));
