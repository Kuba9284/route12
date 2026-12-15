import * as THREE from 'three';
import { applyWindowShader, buildLampPools } from './BuildingShader.js';

/**
 * Compact driving town used until the full city arrives: 7x7 road grid, sidewalk blocks,
 * instanced buildings/trees/lamps, road markings, colliders and a data description for the map.
 * Right-hand traffic: a bus facing +Z keeps to x = -3 on the road x = 0 (its right is -X).
 */
export const TOWN = {
  lines: [-420, -280, -140, 0, 140, 280, 420],
  roadWidth: 12,
  sidewalk: 3,
  extent: 426,
  wall: 560,
};

function mulberry32(a) { return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

export function buildTestTown(scene, physics, { seed = 7 } = {}) {
  const rnd = mulberry32(seed);
  const group = new THREE.Group();
  group.name = 'TestTown';
  const { lines, roadWidth: RW, sidewalk: SW } = TOWN;
  const std = (c, r = 0.9, m = 0) => new THREE.MeshStandardMaterial({ color: c, roughness: r, metalness: m });
  const asphalt = std(0x34373a, 0.93), pave = std(0x9b9892, 0.9), grass = std(0x55703f, 1), paint = std(0xe8e8e2, 0.7), kerbM = std(0xb2afa8, 0.8);
  const AS_DRY = new THREE.Color(0x34373a), AS_WET = new THREE.Color(0x1d2023), AS_SNOW = new THREE.Color(0xdfe5e9), WHITE = new THREE.Color(0xf2f5f7);
  const PV_DRY = new THREE.Color(0x9b9892), PV_WET = new THREE.Color(0x6c6a66), GR_DRY = new THREE.Color(0x55703f), KB_DRY = new THREE.Color(0xb2afa8), PT_DRY = new THREE.Color(0xe8e8e2);
  const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), S = new THREE.Vector3(), P = new THREE.Vector3(), C = new THREE.Color();
  const E = TOWN.extent;

  // Ground (grass) and asphalt roads
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(4000, 4000), grass);
  ground.rotation.x = -Math.PI / 2; ground.position.y = -0.02; ground.receiveShadow = true; group.add(ground);
  for (const a of lines) {
    const ew = new THREE.Mesh(new THREE.BoxGeometry(E * 2, 0.08, RW), asphalt); ew.position.set(0, -0.04, a); ew.receiveShadow = true; group.add(ew);
    const ns = new THREE.Mesh(new THREE.BoxGeometry(RW, 0.08, E * 2), asphalt); ns.position.set(a, -0.04, 0); ns.receiveShadow = true; group.add(ns);
  }

  // Blocks: sidewalk slab + buildings / parks
  const blocks = [];
  const bld = [];
  for (let i = 0; i < lines.length - 1; i++) for (let j = 0; j < lines.length - 1; j++) {
    const cx = (lines[i] + lines[i + 1]) / 2, cz = (lines[j] + lines[j + 1]) / 2, size = lines[i + 1] - lines[i] - RW;
    const kind = rnd() < 0.14 ? 'park' : (Math.abs(cx) < 150 && Math.abs(cz) < 150 ? 'commercial' : (rnd() < 0.18 ? 'industrial' : 'residential'));
    blocks.push({ cx, cz, size, kind });
    const slab = new THREE.Mesh(new THREE.BoxGeometry(size, 0.15, size), kind === 'park' ? grass : pave);
    slab.position.set(cx, 0.075, cz); slab.receiveShadow = true; group.add(slab);
    const col = physics.world.createCollider(physics.RAPIER.ColliderDesc.cuboid(size / 2, 0.075, size / 2).setTranslation(cx, 0.075, cz).setFriction(0.8));
    if (kind === 'park') continue;
    const inner = size - SW * 2;
    const pal = kind === 'industrial' ? [0x7d8791, 0x9aa3ab, 0x6d7a84] : kind === 'commercial' ? [0xd9d2c3, 0xb9c7d0, 0xcfd4d8, 0xc9b79c] : [0xe3d3b0, 0xc78f6d, 0xd8c7a8, 0xb5604a, 0xe8e2d4, 0xa9b89a];
    const cellsN = kind === 'industrial' ? 1 : 2 + Math.floor(rnd() * 2);
    const cell = inner / cellsN;
    for (let a = 0; a < cellsN; a++) for (let b = 0; b < cellsN; b++) {
      const inset = 1.5 + rnd() * 2;
      const w = cell - inset * 2 - (kind === 'residential' ? 4 : 0), d = cell - inset * 2 - (kind === 'residential' ? 4 : 0);
      const h = kind === 'industrial' ? 8 + rnd() * 6 : kind === 'commercial' ? 16 + rnd() * 24 : 11 + rnd() * 15;
      const px = cx - inner / 2 + cell * (a + 0.5), pz = cz - inner / 2 + cell * (b + 0.5);
      bld.push({ px, pz, w, d, h, color: pal[Math.floor(rnd() * pal.length)] });
      physics.world.createCollider(physics.RAPIER.ColliderDesc.cuboid(w / 2, h / 2, d / 2).setTranslation(px, 0.15 + h / 2, pz).setFriction(0.3));
    }
  }
  const night = { uNight: { value: 0 } };
  const bMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), applyWindowShader(std(0xffffff, 0.85), night), bld.length);
  const roof = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), std(0x4a4d50, 0.9), bld.length);
  const base = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), std(0x5b5f63, 0.9), bld.length);
  bld.forEach((b, i) => {
    S.set(b.w, b.h, b.d); P.set(b.px, 0.15 + b.h / 2, b.pz); M.compose(P, Q.identity(), S); bMesh.setMatrixAt(i, M); bMesh.setColorAt(i, C.set(b.color));
    S.set(b.w + 0.4, 0.5, b.d + 0.4); P.set(b.px, 0.15 + b.h + 0.25, b.pz); M.compose(P, Q.identity(), S); roof.setMatrixAt(i, M);
    S.set(b.w + 0.2, 3.2, b.d + 0.2); P.set(b.px, 0.15 + 1.6, b.pz); M.compose(P, Q.identity(), S); base.setMatrixAt(i, M);
  });
  for (const m of [bMesh, roof, base]) { m.castShadow = true; m.receiveShadow = true; group.add(m); }

  // Road markings: dashed centre lines, solid edge lines, zebra crossings
  const dashes = [], solids = [], zebra = [];
  const clear = RW / 2 + 3; // keep markings out of intersections
  for (const a of lines) {
    for (let k = 0; k < lines.length - 1; k++) {
      const s = lines[k] + clear, e = lines[k + 1] - clear;
      for (let t = s + 2; t < e - 2; t += 6) { dashes.push([a, t, 0.14, 3, 0]); dashes.push([t, a, 3, 0.14, 0]); }
      solids.push([a - RW / 2 + 0.25, (s + e) / 2, 0.12, e - s]); solids.push([a + RW / 2 - 0.25, (s + e) / 2, 0.12, e - s]);
      solids.push([(s + e) / 2, a - RW / 2 + 0.25, e - s, 0.12]); solids.push([(s + e) / 2, a + RW / 2 - 0.25, e - s, 0.12]);
    }
  }
  for (const ax of lines) for (const az of lines) {
    for (let n = -4; n <= 4; n++) {
      const o = n * 1.2;
      zebra.push([ax + o, az - RW / 2 - 2.2, 0.6, 3]); zebra.push([ax + o, az + RW / 2 + 2.2, 0.6, 3]);
      zebra.push([ax - RW / 2 - 2.2, az + o, 3, 0.6]); zebra.push([ax + RW / 2 + 2.2, az + o, 3, 0.6]);
    }
  }
  const paintMesh = (arr, name) => {
    const im = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 0.01, 1), paint, arr.length);
    arr.forEach((r, i) => {
      const [x, z, w, d] = name === 'dash' ? [r[0], r[1], r[2], r[3]] : r;
      S.set(w, 1, d); P.set(x, 0.006, z); M.compose(P, Q.identity(), S); im.setMatrixAt(i, M);
    });
    im.receiveShadow = true; group.add(im);
  };
  paintMesh(dashes, 'dash'); paintMesh(solids, 'solid'); paintMesh(zebra, 'zebra');

  // Trees and street lamps along the sidewalk
  const trees = [], lamps = [];
  for (const b of blocks) {
    const half = b.size / 2;
    if (b.kind === 'park') {
      for (let n = 0; n < 26; n++) trees.push([b.cx + (rnd() - 0.5) * (b.size - 12), b.cz + (rnd() - 0.5) * (b.size - 12), 0.8 + rnd() * 0.7]);
    }
    for (let t = -half + 12; t < half - 8; t += 22) {
      if (rnd() < 0.7) { trees.push([b.cx + t, b.cz - half + 1.4, 0.7 + rnd() * 0.4]); }
      if (rnd() < 0.7) { trees.push([b.cx + t, b.cz + half - 1.4, 0.7 + rnd() * 0.4]); }
      if (rnd() < 0.7) { trees.push([b.cx - half + 1.4, b.cz + t, 0.7 + rnd() * 0.4]); }
      if (rnd() < 0.7) { trees.push([b.cx + half - 1.4, b.cz + t, 0.7 + rnd() * 0.4]); }
    }
    for (let t = -half + 20; t < half; t += 44) {
      lamps.push([b.cx + t, b.cz - half + 0.6, 0]); lamps.push([b.cx + t + 22, b.cz + half - 0.6, Math.PI]);
    }
  }
  const trunk = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.18, 0.25, 3, 8), std(0x5a4632, 0.95), trees.length);
  const crown = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1.8, 1), std(0x3f6b34, 0.9), trees.length);
  trees.forEach(([x, z, s], i) => {
    S.set(s, s, s); P.set(x, 0.15 + 1.5 * s, z); M.compose(P, Q.identity(), S); trunk.setMatrixAt(i, M);
    S.set(s * 1.1, s * 1.15, s * 1.1); P.set(x, 0.15 + 4.2 * s, z); M.compose(P, Q.identity(), S); crown.setMatrixAt(i, M);
    crown.setColorAt(i, C.setHSL(0.27 + rnd() * 0.06, 0.45, 0.28 + rnd() * 0.08));
  });
  const pole = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.07, 0.1, 8, 8), std(0x3b4248, 0.6, 0.6), lamps.length);
  const head = new THREE.InstancedMesh(new THREE.BoxGeometry(1.2, 0.18, 0.4), new THREE.MeshStandardMaterial({ color: 0x777c80, emissive: 0xffd9a0, emissiveIntensity: 0, roughness: 0.4 }), lamps.length);
  lamps.forEach(([x, z, ry], i) => {
    S.set(1, 1, 1); P.set(x, 4.15, z); M.compose(P, Q.identity(), S); pole.setMatrixAt(i, M);
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), 0);
    P.set(x, 8.1, z + (ry === 0 ? 0.6 : -0.6)); M.compose(P, q, S); head.setMatrixAt(i, M);
  });
  for (const m of [trunk, crown, pole, head]) { m.castShadow = true; m.receiveShadow = true; group.add(m); }
  // Light pools under the lamps (switched on with the night level)
  const pools = buildLampPools(lamps.map(([x, z, ry]) => [x, z + (ry === 0 ? 1.2 : -1.2)]));
  group.add(pools);
  scene.add(group);

  // Boundary walls and a wide base ground collider (physics ground already exists if created by caller)
  const W = TOWN.wall;
  for (const [x, z, hx, hz] of [[0, W, W, 2], [0, -W, W, 2], [W, 0, 2, W], [-W, 0, 2, W]]) {
    physics.world.createCollider(physics.RAPIER.ColliderDesc.cuboid(hx, 20, hz).setTranslation(x, 20, z).setFriction(0.1));
  }
  physics.createGround(2000);

  const onRoadAxis = (v) => lines.some((l) => Math.abs(v - l) < RW / 2);
  const surfaceAt = (x, z) => {
    if (Math.abs(x) > E || Math.abs(z) > E) return 'grass';
    if (onRoadAxis(x) || onRoadAxis(z)) return 'asphalt';
    const blk = blocks.find((b) => Math.abs(x - b.cx) < b.size / 2 && Math.abs(z - b.cz) < b.size / 2);
    return blk && blk.kind === 'park' ? 'grass' : 'kerb';
  };

  return {
    group, surfaceAt, blocks, buildings: bld, lamps,
    lampMaterial: head.material,
    /** Wet / snow-covered surfaces (both 0..1). */
    setWeather(wetness, snowCover) {
      const L = (a, b, t) => a.clone().lerp(b, t);
      asphalt.color.copy(L(L(AS_DRY, AS_WET, wetness), AS_SNOW, snowCover * 0.9)); asphalt.roughness = 0.93 - 0.68 * wetness * (1 - snowCover) - 0.05 * snowCover;
      pave.color.copy(L(L(PV_DRY, PV_WET, wetness), WHITE, snowCover * 0.85)); pave.roughness = 0.9 - 0.45 * wetness;
      grass.color.copy(L(GR_DRY, WHITE, snowCover * 0.92)); kerbM.color.copy(L(KB_DRY, WHITE, snowCover * 0.8));
      paint.color.copy(L(PT_DRY, AS_SNOW, snowCover * 0.7));
    },
    /** 0 (day) .. 1 (night): lit windows, glowing lamp heads and light pools. */
    setNight(level) {
      night.uNight.value = level; head.material.emissiveIntensity = level * 3.2;
      pools.visible = level > 0.01; pools.material.opacity = level;
    },
    /** Data for the map: road segments and block rectangles. */
    mapData: {
      extent: E,
      roads: lines.flatMap((a) => [{ x0: -E, z0: a, x1: E, z1: a, w: RW, name: `E-W ${a}` }, { x0: a, z0: -E, x1: a, z1: E, w: RW, name: `N-S ${a === 0 ? 0 : -a}` }]),
      blocks: blocks.map((b) => ({ cx: b.cx, cz: b.cz, size: b.size, kind: b.kind })),
    },
    /** Spawn on the right-hand lane of the road z = lines[3]=0 heading +X? We use the N-S road x = 0 heading +Z (right lane at x = +3). */
    spawn: { x: -3.2, z: -240, heading: 0 },
  };
}
