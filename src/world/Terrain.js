/**
 * Height field of the region: rolling hills (flat around the city), a river valley and a lake, with the road beds carved in.
 * One shared grid (CELL metres) feeds both the rendered tiles and the physics height-field, so what you see is what you drive on.
 */
import { clamp, lerp, smoothstep, fbm, hash2 } from './noise.js';
import { REGION, RIVER, LAKE, WATER_LEVEL, PLACES, riverDistance } from './Layout.js';

export const CELL = 10;
export const HALF = REGION.half;
export const N = Math.round((HALF * 2) / CELL); // cells per side
export const VN = N + 1; // vertices per side

export class Terrain {
  /** @param {import('./RoadNet.js').RoadNet} net */
  constructor(net) {
    this.net = net;
    const t0 = performance.now();
    this._distFields();
    this.H = new Float32Array(VN * VN);
    this.W = new Float32Array(VN * VN);
    // 1. natural ground
    for (let j = 0; j < VN; j++) for (let i = 0; i < VN; i++) this.H[j * VN + i] = this.base(this.xOf(i), this.zOf(j));
    // 2. road heights follow the natural ground, bridges are lifted, then the index is built
    net.computeHeights((x, z) => this.base(x, z));
    net.applyLifts();
    net.buildIndex(32, 2);
    // 3. carve the road beds
    this._carve();
    this.buildMs = performance.now() - t0;
  }
  xOf(i) { return -HALF + i * CELL; }
  zOf(j) { return -HALF + j * CELL; }

  _distFields() {
    // distance to river / lake shore on the grid (splatted, capped), used by base()
    const D = new Float32Array(VN * VN).fill(900);
    const line = RIVER.line, R = 700;
    for (let k = 0; k < line.length - 1; k++) {
      const ax = line[k][0], az = line[k][1], bx = line[k + 1][0], bz = line[k + 1][1], vx = bx - ax, vz = bz - az, L2 = vx * vx + vz * vz || 1;
      const i0 = Math.max(0, Math.floor((Math.min(ax, bx) - R + HALF) / CELL)), i1 = Math.min(VN - 1, Math.ceil((Math.max(ax, bx) + R + HALF) / CELL));
      const j0 = Math.max(0, Math.floor((Math.min(az, bz) - R + HALF) / CELL)), j1 = Math.min(VN - 1, Math.ceil((Math.max(az, bz) + R + HALF) / CELL));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const x = this.xOf(i), z = this.zOf(j), t = clamp(((x - ax) * vx + (z - az) * vz) / L2, 0, 1), d = Math.hypot(x - ax - vx * t, z - az - vz * t);
        if (d < D[j * VN + i]) D[j * VN + i] = d;
      }
    }
    this.riverD = D;
    const Lk = new Float32Array(VN * VN);
    for (let j = 0; j < VN; j++) for (let i = 0; i < VN; i++) Lk[j * VN + i] = Math.hypot(this.xOf(i) - LAKE.x, this.zOf(j) - LAKE.z) - LAKE.r;
    this.lakeD = Lk;
  }
  _bil(F, x, z) {
    const fx = clamp((x + HALF) / CELL, 0, N - 1e-6), fz = clamp((z + HALF) / CELL, 0, N - 1e-6), i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j;
    const a = F[j * VN + i], b = F[j * VN + i + 1], c = F[(j + 1) * VN + i], d = F[(j + 1) * VN + i + 1];
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  }
  distRiver(x, z) { return this._bil(this.riverD, x, z); }
  distLake(x, z) { return this._bil(this.lakeD, x, z); }

  /** Natural ground height (before roads are carved in). */
  base(x, z) {
    const r = Math.hypot(x, z), rd = this.distRiver(x, z), ld = this.distLake(x, z);
    const f = smoothstep(900, 1450, r), dmp = smoothstep(90, 650, Math.min(rd, ld + 40));
    const hills = (fbm(x / 1100, z / 1100, 4, 11) - 0.5) * 2 * 30 + (fbm(x / 320, z / 320, 3, 5) - 0.5) * 8 + 16;
    const ic = smoothstep(150, 760, Math.hypot(x, z + 1300)); // the A12 interchange sits on much gentler ground
    let h = hills * f * dmp * (0.1 + 0.9 * ic);
    const hw = RIVER.half;
    const rv = rd < hw ? -5 + 1.5 * (rd / hw) ** 2 : rd < hw + 14 ? lerp(-3.5, -0.8, smoothstep(hw, hw + 14, rd)) : -0.8;
    h = lerp(rv, h, smoothstep(hw + 14, hw + 14 + 220, rd));
    const lk = ld < -20 ? -6 : ld < 0 ? lerp(-6, -2.8, smoothstep(-20, 0, ld)) : lerp(-2.8, -0.9, smoothstep(0, 14, ld));
    h = lerp(lk, h, smoothstep(14, 14 + 200, ld));
    return h;
  }

  _carve() {
    const { H, W } = this, net = this.net, Yt = new Float32Array(VN * VN);
    const splat = (x, z, flat, blend, y) => {
      const R = flat + blend, i0 = Math.max(0, Math.floor((x - R + HALF) / CELL)), i1 = Math.min(VN - 1, Math.ceil((x + R + HALF) / CELL));
      const j0 = Math.max(0, Math.floor((z - R + HALF) / CELL)), j1 = Math.min(VN - 1, Math.ceil((z + R + HALF) / CELL));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const d = Math.hypot(this.xOf(i) - x, this.zOf(j) - z); if (d > R) continue;
        const w = d <= flat ? 1 : 1 - smoothstep(flat, R, d), k = j * VN + i;
        if (w > W[k]) { W[k] = w; Yt[k] = y; }
      }
    };
    for (const e of net.edges) {
      const sp = e.spec, halfAll = sp.width / 2 + (sp.shoulder ?? 0) + (sp.sidewalk ?? 0), flat = halfAll + 8;
      for (let i = 0; i < e.n; i += 2) {
        if (e.elev[i]) continue;
        const y = e.Y[i], nat = H[Math.round((e.Z[i] + HALF) / CELL) * VN + Math.round((e.X[i] + HALF) / CELL)], dy = Math.min(40, Math.abs(nat - y));
        splat(e.X[i], e.Z[i], flat, 9 + 2.4 * dy, y - 0.3);
      }
    }
    for (const nd of net.nodes) if (nd.kind === 'roundabout' && nd.radius) { /* roundabout platform handled below */ }
    const seen = new Set();
    for (const e of net.edges) if (e.roundabout && e.island) {
      const key = `${e.island.cx},${e.island.cz}`; if (seen.has(key)) continue; seen.add(key);
      splat(e.island.cx, e.island.cz, e.island.R + 4.5 + 8, 12, e.a.y - 0.3);
    }
    for (let k = 0; k < H.length; k++) if (W[k] > 0) H[k] = lerp(H[k], Yt[k], W[k]);
    this.carved = W;
  }

  /** Bilinear ground height (matches the physics height-field's triangles closely enough for placement). */
  heightAt(x, z) { return this._bil(this.H, x, z); }
  normalAt(x, z, out = [0, 1, 0]) {
    const e = CELL * 0.5, dx = this.heightAt(x + e, z) - this.heightAt(x - e, z), dz = this.heightAt(x, z + e) - this.heightAt(x, z - e), l = Math.hypot(dx, 2 * e, dz);
    out[0] = -dx / l; out[1] = (2 * e) / l; out[2] = -dz / l; return out;
  }
  isWater(x, z) { return this.heightAt(x, z) < WATER_LEVEL - 0.15; }

  // ----- land use ---------------------------------------------------------------------------------------------------------------
  /** 0..1 how "built-up / cultivated" the surroundings are: settlements push forests and fields away. */
  settleDist(x, z) {
    let best = 1e9;
    for (const p of PLACES) { const d = Math.hypot(x - p.x, z - p.z) - p.r; if (d < best) best = d; }
    return best;
  }
  forestAmount(x, z) {
    const sd = this.settleDist(x, z); if (sd < 60) return 0;
    const f = smoothstep(0.5, 0.62, fbm(x / 420, z / 420, 3, 77));
    return f * smoothstep(60, 200, sd) * smoothstep(24, 60, this.distRiver(x, z) - RIVER.half) * smoothstep(10, 40, this.distLake(x, z));
  }
  /** Ground cover id for colouring: 0 meadow, 1 crop yellow, 2 ploughed, 3 crop green, 4 forest floor, 6 river bank mud/sand, 9 lawn (built-up). */
  coverAt(x, z, h) {
    if (h < WATER_LEVEL + 0.6) return 6;
    const sd = this.settleDist(x, z);
    if (sd < 25) return 9;
    if (this.forestAmount(x, z) > 0.35) return 4;
    if (Math.hypot(x, z) < 1000) return 0;
    // field patches on a jittered 170 m grid
    const gx = Math.floor(x / 170), gz = Math.floor(z / 170), px = (hash2(gx, gz, 3) - 0.5) * 60, pz = (hash2(gx, gz, 4) - 0.5) * 60;
    const lx = x - (gx * 170 + 85 + px), lz = z - (gz * 170 + 85 + pz);
    const inField = Math.abs(lx) < 66 && Math.abs(lz) < 66 && fbm(x / 900, z / 900, 2, 9) > 0.38;
    if (!inField || sd < 120) return 0;
    const k = hash2(gx, gz, 5);
    return k < 0.3 ? 1 : k < 0.55 ? 2 : k < 0.85 ? 3 : 0;
  }
}
