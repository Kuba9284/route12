import test from 'node:test';
import assert from 'node:assert/strict';
import { worldToScreen, screenToWorld, bearingAndDistance } from '../src/ui/MapRenderer.js';

const view = (o = {}) => ({ cx: 10, cz: -40, scale: 0.8, rot: 0, w: 400, h: 300, ...o });

test('map centre maps to screen centre, and screen->world is the exact inverse', () => {
  for (const rot of [0, 0.7, -2.1, 3.0]) {
    const v = view({ rot });
    const c = worldToScreen(v, v.cx, v.cz);
    assert.ok(Math.abs(c.x - 200) < 1e-9 && Math.abs(c.y - 150) < 1e-9);
    for (const [x, z] of [[100, 50], [-300, 200], [12.5, -41]]) {
      const s = worldToScreen(v, x, z), w = screenToWorld(v, s.x, s.y);
      assert.ok(Math.abs(w.x - x) < 1e-6 && Math.abs(w.z - z) < 1e-6, `rot ${rot}`);
    }
  }
});

test('north-up: +Z (forward at heading 0) is up the screen; the bus LEFT (+X) is screen-left', () => {
  const v = view();
  const ahead = worldToScreen(v, v.cx, v.cz + 50), left = worldToScreen(v, v.cx + 50, v.cz);
  assert.ok(ahead.y < 150 && Math.abs(ahead.x - 200) < 1e-9);
  assert.ok(left.x < 200 && Math.abs(left.y - 150) < 1e-9);
});

test('heading-up: whatever way the bus faces, a point ahead is up and a point on its left is left', () => {
  for (const psi of [0, 0.4, 1.9, -2.5, Math.PI]) {
    const v = view({ rot: psi, cx: 0, cz: 0 });
    const f = [Math.sin(psi), Math.cos(psi)], l = [Math.cos(psi), -Math.sin(psi)];
    const a = worldToScreen(v, f[0] * 100, f[1] * 100), b = worldToScreen(v, l[0] * 100, l[1] * 100);
    assert.ok(a.y < 150 && Math.abs(a.x - 200) < 1e-6, `ahead at psi ${psi}`);
    assert.ok(b.x < 200 && Math.abs(b.y - 150) < 1e-6, `left at psi ${psi}`);
  }
});

test('bearing/distance to a waypoint use heading convention (0 = +Z, positive toward +X)', () => {
  const r = bearingAndDistance({ x: 0, z: 0 }, { x: 30, z: 40 });
  assert.ok(Math.abs(r.dist - 50) < 1e-9);
  assert.ok(Math.abs(r.bearing - Math.atan2(30, 40)) < 1e-12);
  assert.ok(Math.abs(bearingAndDistance({ x: 0, z: 0 }, { x: 0, z: -10 }).bearing - Math.PI) < 1e-12);
});

import { relativeBearing, compassDeg } from '../src/ui/MapRenderer.js';
test('relative bearing: waypoint on the bus right is positive; compass turns clockwise when steering right', () => {
  const bw = bearingAndDistance({ x: 0, z: 0 }, { x: -10, z: 0 }).bearing; // 10 m to the right of a north-facing bus
  assert.ok(relativeBearing(0, bw) > 1.5 && relativeBearing(0, bw) < 1.65);
  assert.ok(relativeBearing(0, bearingAndDistance({ x: 0, z: 0 }, { x: 10, z: 0 }).bearing) < -1.5);
  assert.ok(Math.abs(relativeBearing(0, 0)) < 1e-12);
  assert.ok(Math.abs(compassDeg(-Math.PI / 2) - 90) < 1e-9, 'a right turn (negative yaw) heads east');
  assert.equal(compassDeg(0), 0);
  assert.ok(Math.abs(compassDeg(Math.PI / 2) - 270) < 1e-9);
});
