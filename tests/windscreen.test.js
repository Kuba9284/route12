import test from 'node:test';
import assert from 'node:assert/strict';
// WindscreenFX imports three (fine in node) and only touches the DOM inside its constructor.
import { sweepContains } from '../src/ui/WindscreenFX.js';

test('sweepContains handles direction and angle wrap-around', () => {
  assert.ok(sweepContains(0, 1, 0.5)); assert.ok(!sweepContains(0, 1, 1.5)); assert.ok(!sweepContains(0, 1, -0.2));
  assert.ok(sweepContains(1, 0, 0.5), 'backwards sweep'); assert.ok(!sweepContains(1, 0, 1.2));
  assert.ok(sweepContains(3.0, -3.0, 3.14), 'across +-pi'); assert.ok(sweepContains(3.0, -3.0, -3.1)); assert.ok(!sweepContains(3.0, -3.0, 0));
});
