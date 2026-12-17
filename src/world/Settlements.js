/**
 * Everything that stands on the land: city blocks and towers, suburban and village houses, farms, the industrial park, churches,
 * trees (forests, parks, avenues, gardens), street lamps and wind turbines. Pure data bucketed per 400 m tile (no THREE here).
 */
import { mulberry32, clamp, smoothstep, hash2 } from './noise.js';
import { REGION, PLACES, WATER_LEVEL, W } from './Layout.js';
import { HALF } from './Terrain.js';

export const TILE = 400;
export const TILES = Math.round((HALF * 2) / TILE);
export const tileOf = (x, z) => [clamp(Math.floor((x + HALF) / TILE), 0, TILES - 1), clamp(Math.floor((z + HALF) / TILE), 0, TILES - 1)];
export const tileKey = (tx, tz) => tz * TILES + tx;

const PAL = {
  cityRes: [0xe3d3b0, 0xc78f6d, 0xd8c7a8, 0xb5604a, 0xe8e2d4, 0xa9b89a, 0xd5c2a0],
  cityCom: [0xd9d2c3, 0xb9c7d0, 0xcfd4d8, 0xc9b79c, 0x9fb2c0],
  industrial: [0x7d8791, 0x9aa3ab, 0x6d7a84, 0xb4b9bd, 0x8a9a8f],
  house: [0xefe2c4, 0xe6cfa0, 0xd9b99b, 0xf0ebe0, 0xc9d3c0, 0xe9d3d0, 0xdcc7a6, 0xf2e9d0],
  roof: [0xa34a36, 0x8f3b2c, 0x5a5d62, 0x6b4a3a, 0x7d3b2e, 0x4a4f55],
};
const pick = (rnd, arr) => arr[Math.floor(rnd() * arr.length) % arr.length];

export function buildSettlements(net, terrain, seed = 12) {
  const rnd = mulberry32(seed);
  const tiles = new Map();
  const T = (x, z) => { const [tx, tz] = tileOf(x, z), k = tileKey(tx, tz); let t = tiles.get(k); if (!t) tiles.set(k, (t = { tx, tz, buildings: [], trees: [], slabs: [], props: [], spires: [] })); return t; };
  const placed = new Map(); // coarse hash of placed circles to avoid overlaps
  const cellOf = (x, z) => Math.floor(x / 40) * 7919 + Math.floor(z / 40);
  const taken = (x, z, r) => { for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) { const arr = placed.get(Math.floor(x / 40 + a) * 7919 + Math.floor(z / 40 + b)); if (arr) for (const c of arr) if ((c[0] - x) ** 2 + (c[1] - z) ** 2 < (c[2] + r) ** 2) return true; } return false; };
  const claim = (x, z, r) => { const k = cellOf(x, z); (placed.get(k) ?? placed.set(k, []).get(k)).push([x, z, r]); };
  const roadFree = (x, z, r) => { let ok = true; net.within(x, z, r + 24, (e, i, d) => { const sp = e.spec; if (d < r + sp.width / 2 + (sp.shoulder ?? 0) + (sp.sidewalk ?? 0) + 2.5) ok = false; }); return ok; };
  const H = (x, z) => terrain.heightAt(x, z);

  /** Add a building footprint (centre, size, rotation theta about Y). Returns the record or null when it does not fit. */
  function building(x, z, w, d, h, theta, kind, color, o = {}) {
    const r = Math.hypot(w, d) / 2;
    if (!o.force) {
      if (taken(x, z, r * 0.9)) return null;
      if (!roadFree(x, z, r)) return null;
    }
    const c = Math.cos(theta), s = Math.sin(theta); let lo = 1e9, hi = -1e9;
    for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1], [0, 0]]) { const px = x + (a * w * c) / 2 + (b * d * s) / 2, pz = z + (-a * w * s) / 2 + (b * d * c) / 2, y = H(px, pz); lo = Math.min(lo, y); hi = Math.max(hi, y); }
    if (hi - lo > (o.maxSlope ?? 1.8) || lo < WATER_LEVEL + 1.0) return null;
    const b = { x, z, w, d, h, theta, kind, color, y0: lo - 1.4, yg: hi, y1: hi + h, roof: o.roof ?? 'flat', roofColor: o.roofColor ?? 0x4a4d50, cls: o.cls ?? 'house' };
    claim(x, z, r * 0.9); T(x, z).buildings.push(b); return b;
  }

  // ---- the city grid: blocks of buildings, parks ------------------------------------------------------------------------------------
  const L = REGION.cityLines, RW = 12, SW = 3;
  for (let i = 0; i < L.length - 1; i++) for (let j = 0; j < L.length - 1; j++) {
    const cx = (L[i] + L[i + 1]) / 2, cz = (L[j] + L[j + 1]) / 2, size = L[i + 1] - L[i] - RW;
    const core = Math.abs(cx) < 150 && Math.abs(cz) < 150, mid = Math.abs(cx) < 290 && Math.abs(cz) < 290;
    const kind = rnd() < 0.12 ? 'park' : core ? 'commercial' : (rnd() < 0.15 ? 'industrial' : 'residential');
    T(cx, cz).slabs.push({ cx, cz, size, kind });
    if (kind === 'park') {
      for (let n = 0; n < 34; n++) { const x = cx + (rnd() - 0.5) * (size - 10), z = cz + (rnd() - 0.5) * (size - 10); T(x, z).trees.push({ x, z, s: 0.9 + rnd() * 0.8, k: rnd() < 0.2 ? 1 : 0, y: 0.15 }); }
      T(cx, cz).props.push({ type: 'pond', x: cx, z: cz, r: 14 });
      continue;
    }
    const inner = size - SW * 2, n = kind === 'industrial' ? 1 : 2 + Math.floor(rnd() * 2), cell = inner / n;
    for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) {
      const inset = 1.5 + rnd() * 2, extra = kind === 'residential' ? 4 : 0, w = cell - inset * 2 - extra, d = cell - inset * 2 - extra;
      let h = kind === 'industrial' ? 8 + rnd() * 6 : kind === 'commercial' ? 18 + rnd() * 26 : 11 + rnd() * 15;
      if (core && rnd() < 0.35) h += 18 + rnd() * 26; else if (mid && rnd() < 0.2) h += 6 + rnd() * 8;
      const px = cx - inner / 2 + cell * (a + 0.5), pz = cz - inner / 2 + cell * (b + 0.5);
      building(px, pz, w, d, h, 0, 'box', pick(rnd, kind === 'industrial' ? PAL.industrial : kind === 'commercial' ? PAL.cityCom : PAL.cityRes), { force: true, cls: 'city', roofColor: 0x4a4d50 });
    }
    // trees along the footpaths
    const half = size / 2;
    for (let t = -half + 12; t < half - 8; t += 22) for (const [x, z] of [[cx + t, cz - half + 1.4], [cx + t, cz + half - 1.4], [cx - half + 1.4, cz + t], [cx + half - 1.4, cz + t]]) if (rnd() < 0.65) T(x, z).trees.push({ x, z, s: 0.7 + rnd() * 0.4, k: 0, y: 0.15 });
  }

  // ---- frontage houses along streets and village roads ---------------------------------------------------------------------------------
  function frontage(e, o) {
    const sp = e.spec, hw = sp.width / 2 + (sp.sidewalk ?? 0) + (sp.shoulder ?? 0);
    for (const side of [1, -1]) {
      let s = (o.start ?? 14) + rnd() * 10;
      while (s < e.length - (o.end ?? 14)) {
        const a = e.at(s), nx = Math.cos(a.psi), nz = -Math.sin(a.psi); // LEFT normal of the road (side +1)
        const w = o.w[0] + rnd() * (o.w[1] - o.w[0]), d = o.d[0] + rnd() * (o.d[1] - o.d[0]), setback = o.setback[0] + rnd() * (o.setback[1] - o.setback[0]);
        const off = side * (hw + setback + d / 2), x = a.x + nx * off, z = a.z + nz * off;
        const theta = a.psi - Math.PI / 2 + (side > 0 ? 0 : Math.PI); // front (local +Z) faces the road (side +1 = left of the road)
        const b = building(x, z, w, d, o.h[0] + rnd() * (o.h[1] - o.h[0]), theta, 'house', pick(rnd, PAL.house), { roof: 'gable', roofColor: pick(rnd, PAL.roof), maxSlope: 2.2, cls: o.cls ?? 'house' });
        if (b && rnd() < 0.8) { // garden tree behind or beside the house
          const gx = x + nx * side * (d / 2 + 5 + rnd() * 4) + Math.cos(a.psi + 1.57) * (rnd() - 0.5) * 8, gz = z + nz * side * (d / 2 + 5 + rnd() * 4); if (roadFree(gx, gz, 1.5)) T(gx, gz).trees.push({ x: gx, z: gz, s: 0.7 + rnd() * 0.6, k: rnd() < 0.25 ? 1 : 0, y: H(gx, gz) });
        }
        s += (b ? w : 6) + o.gap[0] + rnd() * (o.gap[1] - o.gap[0]);
      }
    }
  }
  for (const e of net.edges) {
    if (e.type === 'village') frontage(e, { w: [8, 12.5], d: [7.5, 10], h: [5.8, 8.2], setback: [5, 9], gap: [5, 13], cls: 'village' });
    else if (e.tags.suburb) frontage(e, { w: [9, 13], d: [8, 11], h: [5.6, 7.6], setback: [7, 12], gap: [4, 10], cls: 'suburb' });
    else if (e.type === 'street' && !e.city) frontage(e, { w: [9, 13], d: [8, 11], h: [5.6, 7.6], setback: [7, 12], gap: [4, 10], cls: 'suburb' });
  }

  // ---- villages: church, green and a few extras -------------------------------------------------------------------------------------------
  for (const p of PLACES.filter((q) => q.kind === 'village')) {
    // the church sits near the village centre, set back from the road
    for (let tries = 0; tries < 40; tries++) {
      const a = rnd() * 6.28, rr = 25 + rnd() * 50, x = p.x + Math.cos(a) * rr, z = p.z + Math.sin(a) * rr;
      const nr = net.nearest(x, z, 60); const th = nr ? nr.edge.PSI[nr.i] - Math.PI / 2 : 0;
      const b = building(x, z, 11, 22, 11, th, 'house', 0xe9e2d0, { roof: 'gable', roofColor: 0x6b3a2e, cls: 'church', maxSlope: 2.5 });
      if (b) {
        const sx = x + Math.cos(th) * 0 + Math.sin(th) * 0, sz = z; void sx; void sz;
        const tx = x - Math.sin(th - Math.PI / 2) * 0, tz = z; void tx; void tz;
        // bell tower at the end of the nave (local -Z), with a spire
        const cx = x + Math.sin(th) * 0 + (-Math.sin(th)) * 0; void cx;
        const tw = building(x + Math.sin(th) * (-11.5) * -1, z + Math.cos(th) * (-11.5) * -1, 6.5, 6.5, 26, th, 'box', 0xe9e2d0, { force: true, cls: 'church', roof: 'flat' });
        if (tw) T(tw.x, tw.z).spires.push({ x: tw.x, z: tw.z, y: tw.y1, r: 4.2, h: 12, color: 0x3d4a52 });
        break;
      }
    }
  }
  // ---- farms scattered along the country roads ----------------------------------------------------------------------------------------------
  for (const e of net.edges) {
    if (e.type !== 'rural') continue;
    for (let s = 120; s < e.length - 120; s += 160 + rnd() * 260) {
      if (rnd() < 0.45) continue; const a = e.at(s), side = rnd() < 0.5 ? 1 : -1, off = side * (e.spec.width / 2 + 35 + rnd() * 25);
      const x = a.x + Math.cos(a.psi) * off, z = a.z - Math.sin(a.psi) * off; if (terrain.settleDist(x, z) < 30 || terrain.forestAmount(x, z) > 0.2) continue;
      const th = a.psi - Math.PI / 2 + (rnd() < 0.5 ? 0 : Math.PI / 2);
      const main = building(x, z, 11, 9, 6.5, th, 'house', pick(rnd, PAL.house), { roof: 'gable', roofColor: pick(rnd, PAL.roof), cls: 'farm', maxSlope: 2.5 }); if (!main) continue;
      building(x + Math.cos(th) * 22, z - Math.sin(th) * 22, 14, 28, 8.5, th + Math.PI / 2, 'house', pick(rnd, [0xa4553e, 0x8e6b4a, 0x7a8a6a, 0xb59a74]), { roof: 'gable', roofColor: 0x555a5f, cls: 'farm', maxSlope: 3 });
      if (rnd() < 0.6) building(x - Math.sin(th) * 20, z - Math.cos(th) * 20, 4.5, 4.5, 14, 0, 'box', 0xb8bcc0, { roof: 'flat', cls: 'silo', maxSlope: 3 });
    }
  }
  // ---- industrial park along the two service roads -------------------------------------------------------------------------------------------
  for (const e of net.edges) {
    if (!e.tags.industrial) continue;
    for (const side of [1, -1]) {
      let s = 22;
      while (s < e.length - 30) {
        const w = 34 + rnd() * 34, d = 26 + rnd() * 22, a = e.at(s + w / 2), off = side * (e.spec.width / 2 + 12 + d / 2);
        const b = building(a.x + Math.cos(a.psi) * off, a.z - Math.sin(a.psi) * off, w, d, 8 + rnd() * 5, a.psi - Math.PI / 2 + (side > 0 ? 0 : Math.PI), 'box', pick(rnd, PAL.industrial), { roof: 'flat', cls: 'industrial', maxSlope: 3 });
        s += (b ? w : 12) + 10 + rnd() * 10;
      }
    }
  }

  // ---- trees: roadside avenues, village greens and forests ---------------------------------------------------------------------------------------
  const tree = (x, z, s, k) => {
    if (!roadFree(x, z, 1.2)) return false;
    const y = H(x, z); if (y < WATER_LEVEL + 0.8) return false;
    const n = terrain.normalAt(x, z); if (n[1] < 0.88) return false;
    T(x, z).trees.push({ x, z, s, k, y }); return true;
  };
  for (const e of net.edges) { // avenues of trees on the country roads
    if (e.type !== 'rural' && e.type !== 'village') continue;
    for (let s = 20 + rnd() * 10; s < e.length - 20; s += 11 + rnd() * 5) {
      const a = e.at(s); const patch = hash2(Math.floor(a.x / 120), Math.floor(a.z / 120), 21);
      if (patch < 0.55) continue; const side = rnd() < 0.5 ? 1 : -1, off = side * (e.spec.width / 2 + (e.spec.shoulder ?? 0) + (e.spec.sidewalk ?? 0) + 2.2);
      tree(a.x + Math.cos(a.psi) * off, a.z - Math.sin(a.psi) * off, 1.0 + rnd() * 0.5, 0);
    }
  }
  for (const e of net.edges) { // ring roundabout islands and city arterial trees
    if (e.roundabout && e.island && e.a === net.edges.find((q) => q.island === e.island)?.a) { const { cx, cz } = e.island; for (let n = 0; n < 5; n++) { const a = n * 1.256, x = cx + Math.cos(a) * 7, z = cz + Math.sin(a) * 7; T(x, z).trees.push({ x, z, s: 0.9 + rnd() * 0.3, k: 0, y: e.a.y + 0.2 }); } }
  }
  // forests: jittered grid of candidate positions
  const STEP = 11;
  for (let gx = -HALF + 40; gx < HALF - 40; gx += STEP) for (let gz = -HALF + 40; gz < HALF - 40; gz += STEP) {
    const x = gx + (rnd() - 0.5) * STEP * 1.2, z = gz + (rnd() - 0.5) * STEP * 1.2, f = terrain.forestAmount(x, z);
    if (f < 0.12 || rnd() > f * 0.95) continue;
    tree(x, z, 1.4 + rnd() * 1.5, rnd() < 0.55 ? 1 : 0);
  }
  // scattered single trees and hedges in the open country
  for (let n = 0; n < 1400; n++) {
    const x = (rnd() * 2 - 1) * (HALF - 60), z = (rnd() * 2 - 1) * (HALF - 60);
    if (Math.hypot(x, z) < 900 || terrain.forestAmount(x, z) > 0.1) continue; tree(x, z, 1.1 + rnd() * 0.9, rnd() < 0.3 ? 1 : 0);
  }
  // wind turbines on the high ground
  const turbines = [];
  for (let n = 0; n < 400 && turbines.length < 9; n++) {
    const x = (rnd() * 2 - 1) * (HALF - 150), z = (rnd() * 2 - 1) * (HALF - 150);
    if (Math.hypot(x, z) < 1500 || terrain.settleDist(x, z) < 160 || terrain.forestAmount(x, z) > 0.05 || H(x, z) < 12 || !roadFree(x, z, 12)) continue;
    if (turbines.some((t) => Math.hypot(t.x - x, t.z - z) < 260)) continue;
    const t = { type: 'turbine', x, z, y: H(x, z), h: 62, rot: rnd() * 6.28 }; turbines.push(t); T(x, z).props.push(t);
  }
  void W; void smoothstep;
  return { tiles, count: { buildings: [...tiles.values()].reduce((s, t) => s + t.buildings.length, 0), trees: [...tiles.values()].reduce((s, t) => s + t.trees.length, 0) } };
}
