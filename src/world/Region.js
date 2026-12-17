import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { applyWindowShader, buildLampPools } from './BuildingShader.js';
import { buildRegionNet, REGION, PLACES, RIVER, LAKE, WATER_LEVEL } from './Layout.js';
import { Terrain, CELL, N, VN, HALF } from './Terrain.js';
import { buildSettlements, TILE, TILES, tileKey } from './Settlements.js';
import { buildRoadTile } from './RoadMesh.js';
import { Geo, hex } from './Geo.js';
import { vnoise, hash2, clamp, lerp, smoothstep } from './noise.js';

export { REGION };
/** Kept for the autopilot / tests: the region's road network replaces the old street-grid constants. */
export const GRID = { lines: REGION.cityLines, roadWidth: 12, extent: 426 };

const LIN = (h) => new THREE.Color(h);
const COV = { 0: [0x56753c, 0x66803f], 1: [0xc4ae5a, 0xb09a4a], 2: [0x6a523c, 0x7a6048], 3: [0x4c8036, 0x5c8f3e], 4: [0x2d4726, 0x37512c], 6: [0x7a6a50, 0x6a5c46], 9: [0x56783a, 0x628040], shelf: [0x50703a, 0x5a7a3e], rock: [0x6e6a5f, 0x7a7568] };
const COVL = Object.fromEntries(Object.entries(COV).map(([k, v]) => [k, v.map(hex)]));

function weatherShader(mat, wx, snow = 0.95, wet = 0.4) {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uSnow = wx.uSnow; sh.uniforms.uWet = wx.uWet;
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uSnow; uniform float uWet;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        diffuseColor.rgb *= 1.0 - ${wet.toFixed(2)} * uWet * (1.0 - uSnow);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.62, 0.66, 0.70), uSnow * ${snow.toFixed(2)});`);
  };
  mat.customProgramCacheKey = () => `wx-${snow}-${wet}`;
  return mat;
}

function toGeometry(g, { uv = false } = {}) {
  const d = g.finish(), geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(d.position, 3)); geo.setAttribute('normal', new THREE.BufferAttribute(d.normal, 3)); geo.setAttribute('color', new THREE.BufferAttribute(d.color, 3));
  if (uv) geo.setAttribute('uv', new THREE.BufferAttribute(d.uv, 2));
  geo.setIndex(new THREE.BufferAttribute(d.index, 1)); geo.computeBoundingSphere(); return geo;
}

/**
 * The playable world: terrain, roads, settlements and vegetation streamed in 400 m tiles around the bus.
 * Returns the same interface the old test town had, plus update(x, z) which must be called every frame.
 */
export function buildRegion(scene, physics, { seed = 12 } = {}) {
  const t0 = performance.now();
  const lay = buildRegionNet(), net = lay.net, terrain = new Terrain(net), S = buildSettlements(net, terrain, seed);
  const group = new THREE.Group(); group.name = 'Region';
  const R = physics.RAPIER, world = physics.world;
  const wx = { uSnow: { value: 0 }, uWet: { value: 0 } }, night = { uNight: { value: 0 } };

  // ---- materials ---------------------------------------------------------------------------------------------------------------------------------------
  const std = (o) => new THREE.MeshStandardMaterial(o);
  const groundMat = weatherShader(std({ color: 0xffffff, vertexColors: true, roughness: 1 }), wx, 0.97, 0.3);
  const roadMat = weatherShader(std({ color: 0xffffff, vertexColors: true, roughness: 0.93 }), wx, 0.92, 0.5);
  const markMat = weatherShader(std({ color: 0xe8e8e2, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }), wx, 0.5, 0.2);
  const treeMat = weatherShader(std({ color: 0xffffff, vertexColors: true, roughness: 0.95 }), wx, 0.55, 0.25);
  const roofMat = weatherShader(std({ color: 0xffffff, roughness: 0.9 }), wx, 0.85, 0.2);
  const waterMat = std({ color: 0x2c5a70, roughness: 0.12, metalness: 0.0, transparent: true, opacity: 0.93 });
  const wallCity = applyWindowShader(std({ color: 0xffffff, roughness: 0.85 }), night, { winW: 3.4, base: 3.6, floor: 3.3, key: 'city' });
  const wallHouse = applyWindowShader(std({ color: 0xffffff, roughness: 0.9 }), night, { winW: 3.2, base: 0.9, floor: 2.75, key: 'house' });
  const lampPole = std({ color: 0x3b4248, roughness: 0.6, metalness: 0.6 });
  const lampHead = std({ color: 0x777c80, emissive: 0xffd9a0, emissiveIntensity: 0, roughness: 0.4 });
  const spireMat = std({ color: 0xffffff, roughness: 0.7 });

  // ---- shared geometry ----------------------------------------------------------------------------------------------------------------------------------
  const boxG = new THREE.BoxGeometry(1, 1, 1);
  const gableG = (() => { // unit gable roof: base at y = 0 (width x, depth z), ridge along x at y = 1
    const p = [-0.5, 0, -0.5, 0.5, 0, -0.5, 0.5, 0, 0.5, -0.5, 0, 0.5, -0.5, 1, 0, 0.5, 1, 0], g = new Geo(), v = (i) => [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]], w = [1, 1, 1];
    g.face(v(3), v(2), v(5), v(4), w); g.face(v(1), v(0), v(4), v(5), w);
    const tri = (a, b, c) => { const A = v(a), B = v(b), Cc = v(c), n = [0, 0, Math.sign((B[0] - A[0]) * (Cc[1] - A[1]) - 0)]; void n; const i0 = g.v(...A, 0, 0, 0, w), i1 = g.v(...B, 0, 0, 0, w), i2 = g.v(...Cc, 0, 0, 0, w); g.tri(i0, i1, i2); };
    tri(0, 4, 3); tri(2, 5, 1);
    const d = g.finish(), geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(d.position, 3)); geo.setAttribute('normal', new THREE.BufferAttribute(d.normal, 3)); geo.setIndex(new THREE.BufferAttribute(d.index, 1)); geo.computeVertexNormals(); return geo;
  })();
  const spireG = new THREE.ConeGeometry(1, 1, 4); spireG.translate(0, 0.5, 0); spireG.rotateY(Math.PI / 4);
  const treeGeo = (conifer) => {
    const parts = [], col = (g, c) => { const n = g.attributes.position.count, a = new Float32Array(n * 3), l = hex(c); for (let i = 0; i < n; i++) a.set(l, i * 3); g.setAttribute('color', new THREE.BufferAttribute(a, 3)); return g; };
    const trunk = new THREE.CylinderGeometry(0.16, 0.24, conifer ? 1.6 : 2.4, 6); trunk.translate(0, conifer ? 0.8 : 1.2, 0); parts.push(col(trunk, 0x5a4632));
    if (conifer) { const a = new THREE.ConeGeometry(2.0, 4.6, 7); a.translate(0, 3.5, 0); const b = new THREE.ConeGeometry(1.5, 3.8, 7); b.translate(0, 6.0, 0); parts.push(col(a.toNonIndexed(), 0x2c5230), col(b.toNonIndexed(), 0x32603a)); }
    else { const a = new THREE.IcosahedronGeometry(2.1, 0); a.scale(1, 1.1, 1); a.translate(0, 4.0, 0); const b = new THREE.IcosahedronGeometry(1.4, 0); b.translate(0.9, 5.2, 0.4); parts.push(col(a, 0x4a7a36), col(b, 0x558a3d)); }
    for (let i = 0; i < parts.length; i++) if (parts[i].index) parts[i] = parts[i].toNonIndexed();
    const m = mergeGeometries(parts); return m;
  };
  const treeG = [treeGeo(false), treeGeo(true)];
  const lampPoleG = new THREE.CylinderGeometry(0.07, 0.1, 1, 6); lampPoleG.translate(0, 0.5, 0);
  const lampHeadG = new THREE.BoxGeometry(1.0, 0.16, 0.38);
  const poolGeo = buildLampPools([], 9); const poolBase = poolGeo.geometry, poolMat = poolGeo.material; poolMat.opacity = 0;

  // sign atlas (speed limits)
  const SIGN_VALS = [30, 35, 50, 60, 70, 90, 100];
  let signMat = null;
  if (typeof document !== 'undefined') {
    const cv = document.createElement('canvas'); cv.width = 128 * 8; cv.height = 128; const g = cv.getContext('2d');
    SIGN_VALS.forEach((v, i) => { g.save(); g.translate(i * 128 + 64, 64); g.fillStyle = '#fff'; g.beginPath(); g.arc(0, 0, 60, 0, 7); g.fill(); g.fillStyle = '#c4161c'; g.beginPath(); g.arc(0, 0, 60, 0, 7); g.arc(0, 0, 45, 0, 7, true); g.fill('evenodd'); g.fillStyle = '#111'; g.font = `bold ${v >= 100 ? 46 : 58}px Arial, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(String(v), 0, 4); g.restore(); });
    g.fillStyle = '#8b9196'; g.fillRect(7 * 128, 0, 128, 128);
    const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4; signMat = std({ map: tex, roughness: 0.5, side: THREE.DoubleSide });
  }

  // ---- physics: terrain height-field + the map boundary --------------------------------------------------------------------------------------
  {
    const T = new Float32Array(VN * VN); // column-major: index = xIndex * VN + zIndex
    for (let j = 0; j < VN; j++) for (let i = 0; i < VN; i++) T[i * VN + j] = terrain.H[j * VN + i];
    world.createCollider(R.ColliderDesc.heightfield(N, N, T, { x: N * CELL, y: 1, z: N * CELL }).setFriction(0.9));
    const Wl = HALF + 6;
    for (const [x, z, hx, hz] of [[0, Wl, Wl, 2], [0, -Wl, Wl, 2], [Wl, 0, 2, Wl], [-Wl, 0, 2, Wl]]) world.createCollider(R.ColliderDesc.cuboid(hx, 60, hz).setTranslation(x, 20, z).setFriction(0.1));
  }

  // ---- tile building ------------------------------------------------------------------------------------------------------------------------------------------
  const tiles = new Map(); // key -> tile
  const Q = new THREE.Quaternion(), UP = new THREE.Vector3(0, 1, 0), M4 = new THREE.Matrix4(), P3 = new THREE.Vector3(), S3 = new THREE.Vector3(), CO = new THREE.Color();
  const ROOFC = new THREE.Color();
  const tileRoad = (tx, tz) => buildRoadTile(net, terrain, tx, tz);

  function terrainMesh(tx, tz) {
    const n = TILE / CELL, vn = n + 1, pos = new Float32Array(vn * vn * 3), nor = new Float32Array(vn * vn * 3), col = new Float32Array(vn * vn * 3);
    const x0 = tx * TILE - HALF, z0 = tz * TILE - HALF, nrm = [0, 1, 0];
    let minH = 1e9;
    for (let j = 0; j < vn; j++) for (let i = 0; i < vn; i++) {
      const gi = tx * n + i, gj = tz * n + j, x = x0 + i * CELL, z = z0 + j * CELL, h = terrain.H[gj * VN + gi], k = (j * vn + i) * 3;
      pos[k] = x; pos[k + 1] = h; pos[k + 2] = z; minH = Math.min(minH, h);
      terrain.normalAt(x, z, nrm); nor[k] = nrm[0]; nor[k + 1] = nrm[1]; nor[k + 2] = nrm[2];
      const w = terrain.carved[gj * VN + gi], pair = w > 0.55 && nrm[1] > 0.9 ? COVL.shelf : (COVL[terrain.coverAt(x, z, h)] ?? COVL[0]), mixv = vnoise(x / 45, z / 45, 6);
      const c = [lerp(pair[0][0], pair[1][0], mixv), lerp(pair[0][1], pair[1][1], mixv), lerp(pair[0][2], pair[1][2], mixv)];
      const nz = 0.9 + 0.2 * vnoise(x / 23, z / 23, 4), nz2 = 0.94 + 0.12 * vnoise(x / 6, z / 6, 9), tint = nz * nz2;
      let r = c[0] * tint, g = c[1] * tint, b = c[2] * tint;
      const steep = smoothstep(0.86, 0.72, nrm[1]); if (steep > 0) { const rk = COVL.rock[0]; r = lerp(r, rk[0], steep); g = lerp(g, rk[1], steep); b = lerp(b, rk[2], steep); }
      col[k] = r; col[k + 1] = g; col[k + 2] = b;
    }
    const idx = new Uint16Array(n * n * 6); let q = 0;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const a = j * vn + i, b = a + 1, c = a + vn, d = c + 1; idx[q++] = a; idx[q++] = c; idx[q++] = b; idx[q++] = b; idx[q++] = c; idx[q++] = d; }
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); geo.setAttribute('color', new THREE.BufferAttribute(col, 3)); geo.setIndex(new THREE.BufferAttribute(idx, 1)); geo.computeBoundingSphere();
    const m = new THREE.Mesh(geo, groundMat); m.receiveShadow = true; return { mesh: m, minH };
  }

  function buildTile(tx, tz) {
    const key = tileKey(tx, tz), tile = { key, tx, tz, group: new THREE.Group(), colliders: [], road: null, hasColliders: false, cx: tx * TILE - HALF + TILE / 2, cz: tz * TILE - HALF + TILE / 2, disposables: [] };
    const grp = tile.group, data = S.tiles.get(key) ?? { buildings: [], trees: [], slabs: [], props: [], spires: [] };
    // terrain
    const T = terrainMesh(tx, tz); grp.add(T.mesh); tile.disposables.push(T.mesh.geometry);
    if (T.minH < WATER_LEVEL + 0.4) { const w = new THREE.Mesh(new THREE.PlaneGeometry(TILE, TILE), waterMat); w.rotation.x = -Math.PI / 2; w.position.set(tile.cx, WATER_LEVEL, tile.cz); grp.add(w); tile.disposables.push(w.geometry); }
    // roads (+ city block slabs, piers, props merged into the same vertex-coloured mesh)
    const rd = tileRoad(tx, tz); tile.road = rd;
    const extra = rd.asphalt;
    for (const sl of data.slabs) {
      const h = sl.size / 2, y = 0.15, col = sl.kind === 'park' ? hex(0x5a7d3c) : hex(0x9b9892), side = hex(0xb2afa8), a = [sl.cx - h, y, sl.cz - h], b = [sl.cx + h, y, sl.cz - h], c = [sl.cx + h, y, sl.cz + h], d = [sl.cx - h, y, sl.cz + h];
      extra.face(d, c, b, a, col); const lo = (p) => [p[0], 0, p[2]];
      extra.face(lo(a), lo(b), b, a, side); extra.face(lo(c), lo(d), d, c, side); extra.face(lo(b), lo(c), c, b, side); extra.face(lo(d), lo(a), a, d, side);
    }
    for (const p of rd.piers) if (p.y1 - p.y0 > 0.5) extra.box(p.x, (p.y0 + p.y1) / 2, p.z, p.w / 2, (p.y1 - p.y0) / 2, p.d / 2, p.psi - Math.PI / 2 * 0, hex(0x9c9c97));
    for (const p of data.props) {
      if (p.type === 'pond') { const n = 18, c0 = extra.v(p.x, 0.19, p.z, 0, 1, 0, hex(0x35657a)), rim = []; for (let k = 0; k < n; k++) { const a = (k / n) * 6.283; rim.push(extra.v(p.x + Math.cos(a) * p.r, 0.19, p.z + Math.sin(a) * p.r * 0.7, 0, 1, 0, hex(0x35657a))); } for (let k = 0; k < n; k++) extra.tri(c0, rim[(k + 1) % n], rim[k]); }
      else if (p.type === 'turbine') {
        const white = hex(0xeeeeea), base = p.y - 1;
        extra.box(p.x, base + p.h / 2, p.z, 1.3, p.h / 2, 1.3, p.rot, white, (q) => { const k = 1 - 0.45 * ((q[1] + p.h / 2) / p.h); return [q[0] * (1 + 0), q[1], q[2]].map((v, i) => (i === 1 ? v : v * (0.5 + 0.5 * (1 - (q[1] + p.h / 2) / p.h)) * (k > 0 ? 1 : 1))); });
        extra.box(p.x, base + p.h + 1.2, p.z, 1.6, 1.6, 3.2, p.rot, white);
        const hubx = p.x + Math.sin(p.rot) * 3.4, hubz = p.z + Math.cos(p.rot) * 3.4, hy = base + p.h + 1.2;
        for (let b = 0; b < 3; b++) { const ang = (b * 2 * Math.PI) / 3 + p.rot * 3; extra.box(hubx, hy, hubz, 0.35, 19, 0.18, p.rot, white, (q) => { const y = q[1] + 19, rx = Math.sin(ang) * y, ry = Math.cos(ang) * y; return [q[0] * Math.cos(ang) + rx * 0, rx * 0 + ry * 1 - 19 * 0, q[2]].length ? [q[0] * 0 + 0, 0, q[2]].map((v, i) => v) && [q[0], q[1], q[2]] : q; }); }
      }
    }
    if (!extra.empty) { const m = new THREE.Mesh(toGeometry(extra), roadMat); m.receiveShadow = true; grp.add(m); tile.disposables.push(m.geometry); }
    if (!rd.mark.empty) { const m = new THREE.Mesh(toGeometry(rd.mark), markMat); m.receiveShadow = true; m.renderOrder = 1; grp.add(m); tile.disposables.push(m.geometry); }
    // buildings
    const bc = data.buildings.filter((b) => b.roof === 'flat'), bh = data.buildings.filter((b) => b.roof === 'gable'), cityB = data.buildings.filter((b) => b.cls === 'city' || b.kind === 'box'), houseB = data.buildings.filter((b) => b.kind === 'house');
    void bc; void bh;
    const wallMesh = (list, mat) => {
      if (!list.length) return;
      const m = new THREE.InstancedMesh(boxG.clone(), mat, list.length), found = new Float32Array(list.length);
      list.forEach((b, i) => { const hgt = b.y1 - b.y0; Q.setFromAxisAngle(UP, b.theta); P3.set(b.x, b.y0 + hgt / 2, b.z); S3.set(b.w, hgt, b.d); M4.compose(P3, Q, S3); m.setMatrixAt(i, M4); m.setColorAt(i, CO.setHex(b.color)); found[i] = b.yg - b.y0; });
      m.geometry.setAttribute('aFound', new THREE.InstancedBufferAttribute(found, 1)); m.castShadow = m.receiveShadow = true; m.computeBoundingSphere?.(); m.frustumCulled = true; grp.add(m); tile.disposables.push(m.geometry); tile.disposables.push(m);
    };
    wallMesh(cityB, wallCity); wallMesh(houseB.filter((b) => !cityB.includes(b)), wallHouse);
    const roofs = (list, geo, roofCol) => {
      if (!list.length) return; const m = new THREE.InstancedMesh(geo, roofMat, list.length);
      list.forEach((b, i) => { Q.setFromAxisAngle(UP, b.theta); if (b.roof === 'gable') { const rh = Math.min(b.d * 0.34, 3.4); P3.set(b.x, b.y1 - 0.05, b.z); S3.set(b.w + 0.5, rh, b.d + 0.7); } else { P3.set(b.x, b.y1 + 0.25, b.z); S3.set(b.w + 0.4, 0.5, b.d + 0.4); } M4.compose(P3, Q, S3); m.setMatrixAt(i, M4); m.setColorAt(i, roofCol ? ROOFC.setHex(b.roofColor) : ROOFC.setHex(0x4a4d50)); });
      m.castShadow = m.receiveShadow = true; grp.add(m); tile.disposables.push(m);
    };
    roofs(data.buildings.filter((b) => b.roof === 'flat'), boxG, false); roofs(data.buildings.filter((b) => b.roof === 'gable'), gableG, true);
    if (data.spires.length) { const m = new THREE.InstancedMesh(spireG, spireMat, data.spires.length); data.spires.forEach((s, i) => { P3.set(s.x, s.y, s.z); S3.set(s.r, s.h, s.r); M4.compose(P3, Q.identity(), S3); m.setMatrixAt(i, M4); m.setColorAt(i, CO.setHex(s.color)); }); m.castShadow = true; grp.add(m); tile.disposables.push(m); }
    // trees
    for (const k of [0, 1]) {
      const list = data.trees.filter((t) => t.k === k); if (!list.length) continue;
      const m = new THREE.InstancedMesh(treeG[k], treeMat, list.length);
      list.forEach((t, i) => { Q.setFromAxisAngle(UP, hash2(Math.floor(t.x), Math.floor(t.z), 1) * 6.28); P3.set(t.x, t.y - 0.1, t.z); S3.set(t.s, t.s * (0.9 + 0.25 * hash2(Math.floor(t.x * 3), Math.floor(t.z * 3), 2)), t.s); M4.compose(P3, Q, S3); m.setMatrixAt(i, M4); const v = 0.8 + 0.4 * hash2(Math.floor(t.x * 7), Math.floor(t.z * 7), 3); m.setColorAt(i, CO.setRGB(v, v * (0.95 + 0.1 * hash2(Math.floor(t.x), 0, 8)), v * 0.95)); });
      m.castShadow = true; m.receiveShadow = true; grp.add(m); tile.disposables.push(m);
    }
    // lamps (+ night pools)
    if (rd.lamps.length) {
      const poles = [], heads = [], pools = [];
      for (const l of rd.lamps) {
        poles.push([l.x, l.y, l.z, l.h]);
        for (let a = 0; a < l.arms; a++) { const sg = l.arms === 2 ? (a ? -1 : 1) : 1, hx = l.x + l.ax * l.reach * sg, hz = l.z + l.az * l.reach * sg; heads.push([hx, l.y + l.h, hz, Math.atan2(l.ax * sg, l.az * sg)]); pools.push([hx, hz, l.y]); }
      }
      const pm = new THREE.InstancedMesh(lampPoleG, lampPole, poles.length); poles.forEach(([x, y, z, h], i) => { P3.set(x, y, z); S3.set(1, h, 1); M4.compose(P3, Q.identity(), S3); pm.setMatrixAt(i, M4); });
      const hm = new THREE.InstancedMesh(lampHeadG, lampHead, heads.length); heads.forEach(([x, y, z, ang], i) => { Q.setFromAxisAngle(UP, ang); P3.set(x, y, z); S3.set(1, 1, 1); M4.compose(P3, Q, S3); hm.setMatrixAt(i, M4); });
      const pl = new THREE.InstancedMesh(poolBase, poolMat, pools.length); pools.forEach(([x, z, y], i) => { P3.set(x, y + 0.04, z); M4.compose(P3, Q.identity(), S3.set(1, 1, 1)); pl.setMatrixAt(i, M4); });
      pl.frustumCulled = false; pl.renderOrder = 2; pl.visible = state.night > 0.01; tile.pools = pl;
      pm.castShadow = hm.castShadow = false; grp.add(pm, hm, pl); tile.disposables.push(pm, hm, pl);
    }
    // speed-limit signs
    if (rd.signs.length && signMat) {
      const g = new Geo(), grey = hex(0x8b9196), cell = (v) => { const i = Math.max(0, SIGN_VALS.indexOf(v)); return [i / 8, (i + 1) / 8]; };
      for (const s of rd.signs) {
        const v = SIGN_VALS.includes(s.val) ? s.val : SIGN_VALS.reduce((a, b) => (Math.abs(b - s.val) < Math.abs(a - s.val) ? b : a)), [u0, u1] = cell(v), dx = Math.sin(s.psi), dz = Math.cos(s.psi), px = -dz, pz = dx; // plate faces oncoming traffic (-heading)
        const hw = 0.38, y0 = s.y + 2.1, y1 = s.y + 2.86, cx = s.x, cz = s.z;
        g.box(cx, s.y + 1.2, cz, 0.04, 1.2, 0.04, 0, grey);
        g.face([cx - px * hw, y0, cz - pz * hw], [cx + px * hw, y0, cz + pz * hw], [cx + px * hw, y1, cz + pz * hw], [cx - px * hw, y1, cz - pz * hw], [1, 1, 1], [u0, 0, u1, 0, u1, 1, u0, 1]);
      }
      const m = new THREE.Mesh(toGeometry(g, { uv: true }), signMat); m.castShadow = false; grp.add(m); tile.disposables.push(m.geometry);
    }
    grp.visible = true; group.add(grp); return tile;
  }

  function addColliders(tile) {
    if (tile.hasColliders) return; tile.hasColliders = true;
    const data = S.tiles.get(tile.key) ?? { buildings: [], trees: [], slabs: [] }, rd = tile.road, add = (d, body) => tile.colliders.push(world.createCollider(d, body));
    if (rd && rd.phys.pos.length) add(R.ColliderDesc.trimesh(new Float32Array(rd.phys.pos), new Uint32Array(rd.phys.idx)).setFriction(1.0));
    if (rd) for (const b of rd.boxes) {
      if (b.cyl) add(R.ColliderDesc.cylinder(b.hy, b.r).setTranslation(b.x, b.y, b.z).setFriction(0.5));
      else add(R.ColliderDesc.cuboid(b.hx, b.hy, b.hz).setTranslation(b.x, b.y, b.z).setRotation({ x: 0, y: Math.sin(b.ry / 2), z: 0, w: Math.cos(b.ry / 2) }).setFriction(0.3));
    }
    if (rd) for (const p of rd.piers) if (p.y1 - p.y0 > 0.5) add(R.ColliderDesc.cuboid(p.w / 2, (p.y1 - p.y0) / 2, p.d / 2).setTranslation(p.x, (p.y0 + p.y1) / 2, p.z).setRotation({ x: 0, y: Math.sin(p.psi / 2), z: 0, w: Math.cos(p.psi / 2) }).setFriction(0.3));
    for (const s of data.slabs) add(R.ColliderDesc.cuboid(s.size / 2, 0.075, s.size / 2).setTranslation(s.cx, 0.075, s.cz).setFriction(0.8));
    for (const b of data.buildings) { const hgt = b.y1 - b.y0; add(R.ColliderDesc.cuboid(b.w / 2, hgt / 2, b.d / 2).setTranslation(b.x, b.y0 + hgt / 2, b.z).setRotation({ x: 0, y: Math.sin(b.theta / 2), z: 0, w: Math.cos(b.theta / 2) }).setFriction(0.3)); }
    for (const t of data.trees) { if (!t.k && t.s < 0.8) { /* small trees too */ } const nr = net.nearest(t.x, t.z, 45); if (nr) add(R.ColliderDesc.cylinder(2.2, 0.28 * Math.max(1, t.s)).setTranslation(t.x, t.y + 2.2, t.z).setFriction(0.3)); }
  }
  function removeColliders(tile) { if (!tile.hasColliders) return; for (const c of tile.colliders) world.removeCollider(c, true); tile.colliders.length = 0; tile.hasColliders = false; }
  function disposeTile(tile) {
    removeColliders(tile); group.remove(tile.group);
    for (const d of tile.disposables) { if (d.dispose) d.dispose(); }
    tile.group.traverse((o) => { if (o.isInstancedMesh) o.dispose(); });
    tiles.delete(tile.key);
  }

  const state = { night: 0, drawDistance: 600, built: 0, lastBuildMs: 0 };
  const rectDist = (tile, x, z) => { const dx = Math.max(tile.cx - TILE / 2 - x, 0, x - (tile.cx + TILE / 2)), dz = Math.max(tile.cz - TILE / 2 - z, 0, z - (tile.cz + TILE / 2)); return Math.hypot(dx, dz); };

  /** Stream tiles around (x, z). `budget` = how many tiles may be built in this call. */
  function update(x, z, budget = 1) {
    const dd = state.drawDistance, cx = clamp(Math.floor((x + HALF) / TILE), 0, TILES - 1), cz = clamp(Math.floor((z + HALF) / TILE), 0, TILES - 1), want = [];
    const rr = Math.ceil((dd + 40) / TILE) + 1;
    for (let tz = Math.max(0, cz - rr); tz <= Math.min(TILES - 1, cz + rr); tz++) for (let tx = Math.max(0, cx - rr); tx <= Math.min(TILES - 1, cx + rr); tx++) {
      const cxm = tx * TILE - HALF + TILE / 2, czm = tz * TILE - HALF + TILE / 2, d = Math.hypot(Math.max(Math.abs(cxm - x) - TILE / 2, 0), Math.max(Math.abs(czm - z) - TILE / 2, 0));
      if (d <= dd + 40) want.push([d, tx, tz]);
    }
    want.sort((a, b) => a[0] - b[0]);
    let built = 0;
    for (const [d, tx, tz] of want) { if (built >= budget) break; if (tiles.has(tileKey(tx, tz))) continue; const t = performance.now(); tiles.set(tileKey(tx, tz), buildTile(tx, tz)); state.lastBuildMs = performance.now() - t; built++; void d; }
    for (const tile of [...tiles.values()]) {
      const d = rectDist(tile, x, z);
      if (d > dd + TILE * 1.2) { disposeTile(tile); continue; }
      tile.group.visible = d <= dd + 60;
      if (d < 330) addColliders(tile); else if (d > 560) removeColliders(tile);
    }
    return built;
  }
  const spawn = { x: -3.2, z: -240, heading: 0 }; spawn.y = terrain.heightAt(spawn.x, spawn.z) + 0.05;
  // Build everything around the spawn so the first frame is complete
  for (let i = 0; i < 60; i++) if (!update(spawn.x, spawn.z, 4)) break;
  scene.add(group);

  const surfaceAt = (x, z) => {
    const nr = net.nearest(x, z, 22);
    if (nr) {
      const e = nr.edge, i = nr.i, q = (x - e.X[i]) * -Math.cos(e.PSI[i]) + (z - e.Z[i]) * Math.sin(e.PSI[i]), aq = Math.abs(q), sp = e.spec, hw = sp.width / 2;
      if (e.type === 'highway') { if (aq < 2) return 'grass'; if (aq <= hw + 0.3) return 'asphalt'; if (aq <= hw + 2) return 'gravel'; }
      else if (aq <= hw + 0.2) return 'asphalt';
      else if (sp.sidewalk && aq <= hw + sp.sidewalk) return 'kerb';
      else if (!e.city && e.type === 'street' && aq <= hw + 2.2) return 'kerb';
      else if (e.type === 'ring' && aq <= hw + 3) return 'kerb';
      else if (sp.shoulder && aq <= hw + sp.shoulder + 0.3) return 'gravel';
    }
    // inside the city grid the block slabs are pavement
    if (Math.abs(x) < 414 && Math.abs(z) < 414) { const L = REGION.cityLines; let onR = false; for (const l of L) if (Math.abs(x - l) < 6.1 || Math.abs(z - l) < 6.1) { onR = true; break; } if (!onR) return 'kerb'; }
    return 'grass';
  };

  // ---- map data ------------------------------------------------------------------------------------------------------------------------------------------------
  const mapRoads = net.edges.map((e) => {
    const pts = []; for (let i = 0; i < e.n; i += (e.type === 'ring' ? 3 : 6)) pts.push(e.X[i], e.Z[i]); pts.push(e.X[e.n - 1], e.Z[e.n - 1]);
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9; for (let i = 0; i < pts.length; i += 2) { x0 = Math.min(x0, pts[i]); x1 = Math.max(x1, pts[i]); z0 = Math.min(z0, pts[i + 1]); z1 = Math.max(z1, pts[i + 1]); }
    return { pts: Float32Array.from(pts), type: e.type, w: e.spec.width, name: e.name, rank: e.spec.rank, bbox: [x0, z0, x1, z1], elev: e.elev.some((v) => v) };
  });
  const mapData = { extent: HALF, roads: mapRoads, places: PLACES, river: RIVER.line, riverHalf: RIVER.half, lake: LAKE, coverAt: (x, z, h = terrain.heightAt(x, z)) => { return h < WATER_LEVEL + 0.4 ? 'water' : terrain.coverAt(x, z, h); }, forest: (x, z) => terrain.forestAmount(x, z), heightAt: (x, z) => terrain.heightAt(x, z) };

  const AS = [new THREE.Color(0x34373a)];
  void AS;
  return {
    group, net, terrain, layout: lay, settle: S, state, update, surfaceAt, mapData, spawn, tiles,
    heightAt: (x, z) => terrain.heightAt(x, z), lampMaterial: lampHead,
    buildMs: performance.now() - t0, terrainMs: terrain.buildMs, lights: { lampHead, poolMat },
    setWeather(wetness, snowCover) {
      wx.uWet.value = wetness; wx.uSnow.value = snowCover;
      roadMat.roughness = 0.93 - 0.68 * wetness * (1 - snowCover) - 0.05 * snowCover; groundMat.roughness = 1 - 0.3 * wetness * (1 - snowCover);
      waterMat.opacity = 0.93;
    },
    setNight(level) {
      night.uNight.value = level; state.night = level; lampHead.emissiveIntensity = level * 3.2; poolMat.opacity = level;
      for (const t of tiles.values()) if (t.pools) t.pools.visible = level > 0.01;
    },
  };
}
