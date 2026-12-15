import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { tuneShadowCasters, DetailLOD, AdaptiveResolution } from '../src/rendering/Budget.js';

const box = (s, name = '') => { const m = new THREE.Mesh(new THREE.BoxGeometry(s, s, s), new THREE.MeshBasicMaterial()); m.castShadow = true; m.name = name; return m; };

test('shadow budget: small parts and the cockpit stop casting, big parts keep casting', () => {
  const root = new THREE.Group(), cockpit = new THREE.Group(); cockpit.name = 'Cockpit';
  const big = box(3), small = box(0.1), inCockpit = box(2); const scaled = box(0.1); scaled.scale.setScalar(20);
  cockpit.add(inCockpit); root.add(big, small, cockpit, scaled);
  const r = tuneShadowCasters(root);
  assert.deepEqual(r, { before: 4, after: 2 });
  assert.ok(big.castShadow && scaled.castShadow && !small.castShadow && !inCockpit.castShadow);
});

test('detail LOD hides tiny parts when far, shows them inside the cab or near, with hysteresis', () => {
  const g = new THREE.Group(); const tiny = box(0.05), large = box(1); g.add(tiny, large);
  const lod = new DetailLOD(g, { maxRadius: 0.08, distance: 7 });
  assert.equal(lod.count, 1);
  lod.update(new THREE.Vector3(0, 0, 20)); assert.ok(!tiny.visible && large.visible);
  lod.update(new THREE.Vector3(0, 0, 6.5)); assert.ok(!tiny.visible, 'still hidden inside the 15 % band');
  lod.update(new THREE.Vector3(0, 0, 5)); assert.ok(tiny.visible);
  lod.update(new THREE.Vector3(0, 0, 30), true); assert.ok(tiny.visible, 'cockpit camera always shows detail');
});

test('adaptive resolution: drops when slow, recovers slowly, bounded, ignores stalls', () => {
  const a = new AdaptiveResolution();
  const run = (ms, secs) => { let changed = 0; for (let t = 0; t < secs; t += ms / 1000) changed += a.push(ms / 1000) ? 1 : 0; return changed; };
  assert.equal(run(16, 10), 0); assert.equal(a.scale, 1);
  assert.ok(run(50, 4) >= 2); assert.ok(a.scale <= 0.8);
  run(50, 60); assert.equal(a.scale, 0.5);
  run(10, 30); assert.ok(a.scale > 0.5 && a.scale <= 1);
  run(10, 120); assert.equal(a.scale, 1);
  assert.equal(a.push(3), false); // a 3 s stall is ignored
  assert.equal(a.scale, 1);
});
