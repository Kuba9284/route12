/**
 * Autopilot: plans a route over the town's road grid to the map waypoint, turns it into a smooth lane path (straights joined by
 * curvature-continuous corners), computes the fastest speed profile that stays inside the chosen mode's comfort / grip limits
 * (a friction ellipse in the style of a lap-time optimiser) and then drives it with feed-forward + feedback steering, throttle and
 * brake, stopping with the bus centre on the destination.
 *
 * Conventions: heading psi = atan2(x, z) (0 = +Z, increasing = LEFT turn, because the bus's left is +X); curvature kappa = dpsi/ds (+ = left);
 * steering input / angle + = RIGHT (as the vehicle uses it).
 */
import { BUS, TUNING } from '../bus/BusSpec.js';
import { engineSummary } from './specs.js';

const TAU = Math.PI * 2;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const wrap = (a) => { a %= TAU; if (a > Math.PI) a -= TAU; if (a < -Math.PI) a += TAU; return a; };
const smooth = (u) => { u = clamp(u, 0, 1); return u * u * (3 - 2 * u); };

export const AP_MODES = {
  grandma: { id: 'grandma', label: 'Grandma', vmax: 30 / 3.6, aLat: 0.7, aAcc: 0.55, aBrk: 0.75, rCorner: 12, omega: 0.55, slew: 0.45 },
  relaxed: { id: 'relaxed', label: 'Relaxed', vmax: 45 / 3.6, aLat: 1.2, aAcc: 0.9, aBrk: 1.2, rCorner: 11, omega: 0.7, slew: 0.8 },
  normal: { id: 'normal', label: 'Normal', vmax: 55 / 3.6, aLat: 2.0, aAcc: 1.3, aBrk: 2.0, rCorner: 10, omega: 0.9, slew: 1.4 },
  sport: { id: 'sport', label: 'Sport', vmax: 75 / 3.6, aLat: 3.2, aAcc: 1.9, aBrk: 3.2, rCorner: 13, omega: 1.1, slew: 2.4 },
  max: { id: 'max', label: 'Max Verstappen', vmax: 100 / 3.6, aLat: 5.0, aAcc: 99, aBrk: 6.0, rCorner: 24, omega: 1.4, slew: 6 },
};
export const AP_ORDER = ['grandma', 'relaxed', 'normal', 'sport', 'max'];

// ---------------------------------------------------------------------------------------------------------------------
// Road grid
// ---------------------------------------------------------------------------------------------------------------------
export const DIRS = [{ x: 0, z: 1 }, { x: 1, z: 0 }, { x: 0, z: -1 }, { x: -1, z: 0 }]; // index + 1 = turn left, + 3 = turn right
const rightOf = (d) => ({ x: -d.z, z: d.x });
const dirOfHeading = (psi) => (((Math.round(psi / (Math.PI / 2)) % 4) + 4) % 4);
const LANE = 2.4; // path offset, m right of the road centre line (inside the 3 m lane centre: keeps right turns wide enough for the steering lock)
const REAR = BUS.axles.rear.z; // rear axle relative to the body centre (negative)

// Corner blend: heading follows a smoothstep over the corner, so curvature rises and falls smoothly and peaks at 1/r.
const BLEND = (() => {
  const N = 400; let a = 0;
  for (let i = 0; i < N; i++) { const u = (i + 0.5) / N; a += Math.cos((Math.PI / 2) * smooth(u)) / N; }
  return { Ls: 1.5 * (Math.PI / 2), T: a * 1.5 * (Math.PI / 2) }; // per metre of minimum radius: length and tangent length
})();
export const cornerTangent = (r) => BLEND.T * r;

function onRoad(x, z, lines, half) {
  let ax = 1e9, az = 1e9;
  for (const l of lines) { ax = Math.min(ax, Math.abs(x - l)); az = Math.min(az, Math.abs(z - l)); }
  return ax <= half || az <= half;
}

class Path {
  constructor(X, Z, ds, dest) {
    this.ds = ds; this.n = X.length; this.x = X; this.z = Z; this.dest = dest;
    const n = this.n, psi = new Float64Array(n), kap = new Float64Array(n);
    for (let i = 0; i < n; i++) { const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1); psi[i] = Math.atan2(X[b] - X[a], Z[b] - Z[a]); }
    for (let i = 1; i < n; i++) psi[i] = psi[i - 1] + wrap(psi[i] - psi[i - 1]); // unwrapped
    const W = 3; // curvature from a +-1.5 m heading difference
    for (let i = 0; i < n; i++) { const a = Math.max(0, i - W), b = Math.min(n - 1, i + W); kap[i] = (psi[b] - psi[a]) / ((b - a) * ds); }
    this.psi = psi; this.kappa = kap; this.length = (n - 1) * ds;
  }
  at(s) { const f = clamp(s / this.ds, 0, this.n - 1.0001), i = Math.floor(f), t = f - i; return { i, t }; }
  psiAt(s) { const { i, t } = this.at(s); return this.psi[i] * (1 - t) + this.psi[i + 1] * t; }
  kappaAt(s) { const { i, t } = this.at(s); return this.kappa[i] * (1 - t) + this.kappa[i + 1] * t; }
  pointAt(s) { const { i, t } = this.at(s); return { x: this.x[i] * (1 - t) + this.x[i + 1] * t, z: this.z[i] * (1 - t) + this.z[i + 1] * t }; }
  /** Nearest point to (x, z) searching around sample `hint`: {s, e (+ = left of the path), psi}. */
  project(x, z, hint = 0, win = 120) {
    const lo = clamp(hint - win, 0, this.n - 2), hi = clamp(hint + win, 1, this.n - 1);
    let best = lo, bd = Infinity;
    for (let i = lo; i <= hi; i++) { const d = (this.x[i] - x) ** 2 + (this.z[i] - z) ** 2; if (d < bd) { bd = d; best = i; } }
    const a = Math.max(0, best - 1), b = Math.min(this.n - 1, best + 1);
    // refine on the segment best..neighbour that is closest
    let s = best * this.ds, bestD = bd;
    for (const [p, q] of [[a, best], [best, b]]) {
      const px = this.x[p], pz = this.z[p], vx = this.x[q] - px, vz = this.z[q] - pz, L2 = vx * vx + vz * vz; if (L2 < 1e-9) continue;
      const t = clamp(((x - px) * vx + (z - pz) * vz) / L2, 0, 1), cx = px + vx * t, cz = pz + vz * t, d = (x - cx) ** 2 + (z - cz) ** 2;
      if (d < bestD) { bestD = d; s = (p + t * (q - p)) * this.ds; }
    }
    const psi = this.psiAt(s), pt = this.pointAt(s);
    const e = (x - pt.x) * Math.cos(psi) - (z - pt.z) * Math.sin(psi); // left normal of d=(sin,cos) is (cos,-sin)
    return { s, e, psi, index: Math.round(s / this.ds) };
  }
}
export { Path };

/**
 * Plan a path from the bus (rear-axle position + heading) to a destination point.
 * @param {{x:number,z:number,heading:number,speed?:number}} start rear-axle reference of the bus
 * @param {{x:number,z:number}} dest where the BUS CENTRE should stop
 * @param {{lines:number[], roadWidth:number}} town
 * @param {object} mode one of AP_MODES
 */
export function planRoute(start, dest, town, mode) {
  const L = town.lines, half = town.roadWidth / 2 - 1.2; // usable half road width for the rear-axle path (the rear axle track is the innermost one in a turn)
  const NL = L.length;
  const k0 = dirOfHeading(start.heading), dir0 = DIRS[k0], sg0 = dir0.x + dir0.z; // +1 / -1 along the road axis
  const alongZ = k0 % 2 === 0; // travelling along a N-S road (x = const)
  // --- which road are we on
  let roadIdx = 0, bd = Infinity;
  for (let i = 0; i < NL; i++) { const d = Math.abs((alongZ ? start.x : start.z) - L[i]); if (d < bd) { bd = d; roadIdx = i; } }
  if (bd > 18) return { ok: false, reason: 'The bus is not on a road' };
  const c0 = alongZ ? start.z : start.x; // position along the road
  let m = -1;
  if (sg0 > 0) { for (let i = 0; i < NL; i++) if (L[i] > c0 + 0.5) { m = i; break; } } else { for (let i = NL - 1; i >= 0; i--) if (L[i] < c0 - 0.5) { m = i; break; } }
  if (m < 0) return { ok: false, reason: 'No road ahead' };
  // node index pairs: (ix, iz) with x = L[ix], z = L[iz]
  const nodeIdx = (road, along) => (alongZ ? [road, along] : [along, road]);
  const step = (ix, iz, k) => { const d = DIRS[k]; return d.x ? [ix + d.x, iz] : [ix, iz + d.z]; };
  const inGrid = (ix, iz) => ix >= 0 && ix < NL && iz >= 0 && iz < NL;

  const rMinOk = 8; // tightest corner radius we will plan at all
  const needLead = 6 + cornerTangent(rMinOk);
  let [nix, niz] = nodeIdx(roadIdx, m);
  let distFirst = Math.abs(L[m] - c0);
  let skipped = false;
  if (distFirst < needLead) { // too close to turn at the next junction: go straight through it
    const [sx, sz] = step(nix, niz, k0); if (!inGrid(sx, sz)) return { ok: false, reason: 'No room to turn ahead' };
    distFirst += Math.abs(L[alongZ ? sz : sx] - L[alongZ ? niz : nix]); nix = sx; niz = sz; skipped = true;
  }

  // --- destination snapped to the road network
  let best = null;
  for (let axisZ = 0; axisZ < 2; axisZ++) {
    for (let i = 0; i < NL; i++) {
      const perp = Math.abs((axisZ ? dest.x : dest.z) - L[i]);
      if (!best || perp < best.perp - 1e-6) best = { axisZ: !!axisZ, i, perp };
    }
  }
  const dAlong = clamp(best.axisZ ? dest.z : dest.x, L[0], L[NL - 1]);
  const destCentre = best.axisZ ? { x: L[best.i], z: dAlong } : { x: dAlong, z: L[best.i] };

  // --- Dijkstra over (node, incoming direction)
  const cost = new Float64Array(NL * NL * 4).fill(Infinity), prev = new Int32Array(NL * NL * 4).fill(-1);
  const id = (ix, iz, k) => (ix * NL + iz) * 4 + k;
  const open = [];
  cost[id(nix, niz, k0)] = distFirst; open.push(id(nix, niz, k0));
  const turnCost = [0, 40, 3000, 15]; // straight, left, U-turn, right (by (kOut-kIn) mod 4)
  while (open.length) {
    let bi = 0; for (let i = 1; i < open.length; i++) if (cost[open[i]] < cost[open[bi]]) bi = i;
    const cur = open.splice(bi, 1)[0], k = cur % 4, iz = Math.floor(cur / 4) % NL, ix = Math.floor(cur / 4 / NL);
    for (let t = 0; t < 4; t++) {
      const ko = (k + t) % 4, [jx, jz] = step(ix, iz, ko); if (!inGrid(jx, jz)) continue;
      const len = Math.abs((jx !== ix ? L[jx] - L[ix] : L[jz] - L[iz]));
      const c = cost[cur] + turnCost[t] + len, nid = id(jx, jz, ko);
      if (c < cost[nid] - 1e-9) { cost[nid] = c; prev[nid] = cur; if (!open.includes(nid)) open.push(nid); }
    }
  }
  // --- choose the travel direction on the destination road and the entry node
  let choice = null;
  const exitMin = cornerTangent(rMinOk) + 12;
  for (const sgD of [1, -1]) {
    const kD = best.axisZ ? (sgD > 0 ? 0 : 2) : (sgD > 0 ? 1 : 3);
    let e = -1;
    if (sgD > 0) { for (let i = NL - 1; i >= 0; i--) if (L[i] < dAlong - 1e-6) { e = i; break; } } else { for (let i = 0; i < NL; i++) if (L[i] > dAlong + 1e-6) { e = i; break; } }
    if (e < 0) continue;
    const exitLen = Math.abs(dAlong - L[e]);
    const [ex, ez] = best.axisZ ? [best.i, e] : [e, best.i];
    for (let kin = 0; kin < 4; kin++) {
      const base = cost[id(ex, ez, kin)]; if (!isFinite(base)) continue;
      const t = (kD - kin + 4) % 4; let c = base + turnCost[t] + exitLen;
      if (t !== 0 && exitLen < exitMin) c += 600 - exitLen; // a turn right before the stop is awkward: avoid if there is any alternative
      if (!choice || c < choice.c) choice = { c, kD, sgD, ex, ez, kin, exitLen, e };
    }
    // destination on the bus's own road segment, ahead of it: drive straight there
    if (!skipped && kD === k0 && (best.axisZ === alongZ) && best.i === roadIdx && sgD === sg0) {
      const ahead = (dAlong - c0) * sg0;
      if (ahead > 8 && ahead < distFirst + (skipped ? 0 : 0) - 1e-6 + 1e-6 && ahead <= Math.abs(L[m] - c0) + 1e-6) {
        const c = ahead; if (!choice || c < choice.c) choice = { c, kD, sgD, direct: true };
      }
    }
  }
  if (!choice) return { ok: false, reason: 'No route to that destination' };

  // --- list of corners (turns) in order
  const corners = []; // {ix, iz, kIn, kOut}
  if (!choice.direct) {
    const seq = []; let cur = id(choice.ex, choice.ez, choice.kin);
    while (cur >= 0) { seq.push(cur); cur = prev[cur]; }
    seq.reverse(); // from the first node (dirIn = k0 at start node) to the entry node
    for (let q = 0; q < seq.length; q++) {
      const k = seq[q] % 4, iz = Math.floor(seq[q] / 4) % NL, ix = Math.floor(seq[q] / 4 / NL);
      const kOut = q + 1 < seq.length ? seq[q + 1] % 4 : choice.kD;
      if (kOut !== k) corners.push({ ix, iz, kIn: k, kOut });
    }
  }
  const kD = choice.kD, dD = DIRS[kD], rD = rightOf(dD);

  // --- skeleton of lane-line vertices
  const d0 = dir0, r0 = rightOf(d0);
  const laneLine0 = alongZ ? L[roadIdx] + LANE * r0.x : L[roadIdx] + LANE * r0.z; // lane coordinate across the road
  const lanePt = (along) => (alongZ ? { x: laneLine0, z: along } : { x: along, z: laneLine0 });
  // lead-in distance
  const lat0 = (alongZ ? start.x : start.z) - laneLine0;
  const spd = Math.max(0, start.speed ?? 0);
  let Ld = clamp(10 + 3 * Math.abs(lat0) + 0.8 * spd, 12, 60);
  const firstCornerDist = corners.length ? Math.abs(L[alongZ ? corners[0].iz : corners[0].ix] - c0) : Infinity;
  const finalPt = { x: destCentre.x + rD.x * LANE - dD.x * 0, z: destCentre.z + rD.z * LANE }; // lane point abeam of the destination
  // The rear axle ends REAR metres behind the bus centre (REAR < 0 -> behind), so the path's final point is shifted back along the heading.
  const lateralFinal = clamp(((dest.x - destCentre.x) * rD.x + (dest.z - destCentre.z) * rD.z), -half, half); // wanted offset right of the centre line
  const target = { x: destCentre.x + rD.x * lateralFinal + dD.x * REAR, z: destCentre.z + rD.z * lateralFinal + dD.z * REAR };
  const lanedTarget = { x: destCentre.x + rD.x * LANE + dD.x * REAR, z: destCentre.z + rD.z * LANE + dD.z * REAR };

  const pts = []; // dense, non-uniform points
  const push = (x, z) => pts.push([x, z]);
  const line = (a, b, step = 0.25) => { const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / step)); for (let i = 1; i <= n; i++) push(a.x + ((b.x - a.x) * i) / n, a.z + ((b.z - a.z) * i) / n); };
  const first = corners.length ? corners[0] : null;
  let anchorAlong;
  if (choice.direct) {
    const dist = (dAlong - c0) * sg0 + REAR * 0; Ld = clamp(Ld, 6, Math.max(6, dist * 0.55));
    anchorAlong = c0 + sg0 * Ld;
  } else {
    const cap = first ? firstCornerDist - cornerTangent(rMinOk) - 2 : Infinity;
    Ld = Math.min(Ld, Math.max(6, cap));
    anchorAlong = c0 + sg0 * Ld;
  }
  const L0 = lanePt(anchorAlong);
  // Hermite lead-in from the bus to L0
  {
    const P0 = { x: start.x, z: start.z }, m0 = { x: Math.sin(start.heading) * Ld * 1.1, z: Math.cos(start.heading) * Ld * 1.1 }, m1 = { x: d0.x * Ld * 1.1, z: d0.z * Ld * 1.1 };
    push(P0.x, P0.z);
    const n = 160;
    for (let i = 1; i <= n; i++) {
      const t = i / n, t2 = t * t, t3 = t2 * t, h00 = 2 * t3 - 3 * t2 + 1, h10 = t3 - 2 * t2 + t, h01 = -2 * t3 + 3 * t2, h11 = t3 - t2;
      push(h00 * P0.x + h10 * m0.x + h01 * L0.x + h11 * m1.x, h00 * P0.z + h10 * m0.z + h01 * L0.z + h11 * m1.z);
    }
  }
  // corners
  let cursor = { x: L0.x, z: L0.z }, cursorDir = k0;
  const radii = [];
  for (let q = 0; q < corners.length; q++) {
    const c = corners[q], d1 = DIRS[c.kIn], d2 = DIRS[c.kOut], r1 = rightOf(d1), r2 = rightOf(d2);
    const C = { x: L[c.ix] + LANE * (r1.x + r2.x), z: L[c.iz] + LANE * (r1.z + r2.z) };
    const lenIn = Math.hypot(C.x - cursor.x, C.z - cursor.z);
    const next = q + 1 < corners.length ? (() => { const n = corners[q + 1], a = DIRS[n.kIn], b = DIRS[n.kOut], ra = rightOf(a), rb = rightOf(b); return { x: L[n.ix] + LANE * (ra.x + rb.x), z: L[n.iz] + LANE * (ra.z + rb.z) }; })() : lanedTarget;
    const lenOut = Math.hypot(next.x - C.x, next.z - C.z);
    const inLimit = q === 0 ? lenIn - 1 : lenIn * 0.5, outLimit = q === corners.length - 1 ? lenOut - 14 : lenOut * 0.5;
    let rMax = Math.min(inLimit, outLimit) / BLEND.T;
    const turn = wrap(Math.atan2(d2.x, d2.z) - Math.atan2(d1.x, d1.z)); // + left
    const wantR = mode.rCorner * (turn < 0 ? 1 : 1.15);
    let r = Math.min(wantR, rMax), shape = null;
    for (let tries = 0; tries < 12 && r >= rMinOk * 0.8; tries++, r *= 0.88) {
      shape = cornerPoints(C, d1, d2, turn, r);
      if (shape.every((p) => onRoad(p[0], p[1], L, half + 0.2))) break;
      shape = null;
    }
    if (!shape) { // the tightest feasible one anyway
      r = Math.max(Math.min(rMax, rMinOk), 6.5); shape = cornerPoints(C, d1, d2, turn, r);
    }
    radii.push(r);
    const T = cornerTangent(r), a = { x: C.x - d1.x * T, z: C.z - d1.z * T };
    line(cursor, a);
    for (const p of shape) push(p[0], p[1]);
    cursor = { x: C.x + d2.x * T, z: C.z + d2.z * T }; cursorDir = c.kOut;
  }
  // final straight with the lateral blend into the wanted offset
  {
    const a = cursor, b = lanedTarget, len = Math.hypot(b.x - a.x, b.z - a.z), blend = Math.min(40, len * 0.6), off = lateralFinal - LANE;
    const n = Math.max(2, Math.ceil(len / 0.25));
    for (let i = 1; i <= n; i++) {
      const u = i / n, s = len * u, k = off === 0 ? 0 : smooth((s - (len - blend)) / blend);
      push(a.x + (b.x - a.x) * u + rD.x * off * k, a.z + (b.z - a.z) * u + rD.z * off * k);
    }
    // keep rolling a few metres past the end so the stop point has a defined path ahead of it
    for (let i = 1; i <= 16; i++) push(target.x + dD.x * i * 0.25, target.z + dD.z * i * 0.25);
  }
  // --- uniform resampling
  const ds = 0.5, X = [], Z = [];
  let acc = 0, px = pts[0][0], pz = pts[0][1]; X.push(px); Z.push(pz);
  let carry = 0;
  for (let i = 1; i < pts.length; i++) {
    let sx = px, sz = pz; const ex = pts[i][0], ez = pts[i][1]; let seg = Math.hypot(ex - sx, ez - sz);
    while (carry + seg >= ds) {
      const t = (ds - carry) / seg; sx += (ex - sx) * t; sz += (ez - sz) * t; X.push(sx); Z.push(sz);
      seg = Math.hypot(ex - sx, ez - sz); carry = 0;
    }
    carry += seg; px = ex; pz = ez;
  }
  // stop 4 m (the tail we added) before the end: the path's real end is `target`
  let endIdx = X.length - 1, bestD = Infinity;
  for (let i = 0; i < X.length; i++) { const d = Math.hypot(X[i] - target.x, Z[i] - target.z); if (d < bestD && i > X.length - 40) { bestD = d; endIdx = i; } }
  const path = new Path(Float64Array.from(X), Float64Array.from(Z), ds, dest);
  path.endS = path.project(target.x, target.z, endIdx, 24).s; path.target = target; path.radii = radii; path.corners = corners.length; path.skipped = skipped;
  path.destCentre = { x: destCentre.x + rD.x * lateralFinal, z: destCentre.z + rD.z * lateralFinal };
  path.distanceToDest = Math.hypot(dest.x - path.destCentre.x, dest.z - path.destCentre.z);
  return { ok: true, path };
}

/** Points of a smooth corner of minimum radius r joining lane lines through C (heading d1 -> d2). */
function cornerPoints(C, d1, d2, turn, r) {
  const Ls = BLEND.Ls * r, T = BLEND.T * r, n = Math.max(8, Math.ceil(Ls / 0.2)), psi1 = Math.atan2(d1.x, d1.z);
  let x = C.x - d1.x * T, z = C.z - d1.z * T; const out = [];
  const ds = Ls / n;
  for (let i = 1; i <= n; i++) {
    const um = (i - 0.5) / n, psi = psi1 + turn * smooth(um);
    x += Math.sin(psi) * ds; z += Math.cos(psi) * ds; out.push([x, z]);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// Speed profile
// ---------------------------------------------------------------------------------------------------------------------
/**
 * Fastest speed along the path inside the mode's limits: speed cap from lateral acceleration, then a backward pass (braking) and a forward
 * pass (engine/traction/comfort acceleration), both using a friction ellipse so cornering and accelerating/braking share the grip.
 * @param cap {{mass:number, powerW:number, mu:number}}
 */
export function speedProfile(path, mode, v0, cap) {
  const n = path.n, ds = path.ds, v = new Float64Array(n), lim = new Float64Array(n);
  const g = 9.81, rho = 1.2, Cd = TUNING.dragCd, A = TUNING.frontalArea, crr = TUNING.crr;
  const aGrip = cap.mu * g;
  const kEnd = 0.55; // exponential tail: the last metres are crawled in so the stop is gentle and exact
  for (let i = 0; i < n; i++) {
    const k = Math.abs(path.kappa[i]);
    let vl = Math.min(mode.vmax, k > 1e-5 ? Math.sqrt(mode.aLat / k) : Infinity);
    const toEnd = Math.max(0, path.endS - i * ds); vl = Math.min(vl, kEnd * toEnd + 0.0);
    if (i * ds >= path.endS) vl = 0;
    lim[i] = vl;
  }
  const ell = (a, lat, aMax) => a * Math.sqrt(Math.max(0.02, 1 - (lat / Math.max(0.1, aMax)) ** 2)); // friction ellipse
  // backward (braking)
  v.set(lim);
  for (let i = n - 2; i >= 0; i--) {
    const vi = Math.max(v[i + 1], 0.2), lat = vi * vi * Math.abs(path.kappa[i]);
    const ab = ell(Math.min(mode.aBrk, aGrip * 0.9), lat, mode.aLat >= 4 ? aGrip * 0.9 : mode.aLat * 1.3);
    v[i] = Math.min(v[i], Math.sqrt(v[i + 1] * v[i + 1] + 2 * ab * ds));
  }
  // forward (accelerating)
  v[0] = Math.min(v[0], Math.max(v0, 0));
  for (let i = 0; i < n - 1; i++) {
    const vi = Math.max(v[i], 1.0), lat = vi * vi * Math.abs(path.kappa[i]);
    const res = crr * g + 0.5 * rho * Cd * A * vi * vi / cap.mass;
    const eng = 0.62 * cap.powerW / (cap.mass * vi) - res;
    const a = ell(Math.max(0.2, Math.min(mode.aAcc, eng, aGrip * 0.55)), lat, mode.aLat >= 4 ? aGrip * 0.9 : mode.aLat * 1.3);
    v[i + 1] = Math.min(v[i + 1], Math.sqrt(v[i] * v[i] + 2 * a * ds));
  }
  return v;
}

// ---------------------------------------------------------------------------------------------------------------------
// Controller
// ---------------------------------------------------------------------------------------------------------------------
export class Autopilot {
  /** @param {{vehicle:object, pt:object, controls:object, town:{lines:number[],roadWidth:number}, getWaypoint:()=>({x:number,z:number}|null), say?:(s:string)=>void}} o */
  constructor(o) {
    Object.assign(this, { veh: o.vehicle, pt: o.pt, controls: o.controls, town: o.town, getWaypoint: o.getWaypoint });
    this.say = o.say ?? (() => {});
    this.modeId = 'normal'; this.active = false; this.state = 'off'; this.path = null; this.profile = null; this.s = 0; this.hint = 0;
    this.out = { throttle: 0, brake: 0, steer: 0 }; this._thr = 0; this._brk = 0; this._steer = 0; this._I = 0; this._ki = 0; this._lastWp = null; this._replanT = 0; this._stuck = 0; this.events = [];
    this.info = { eCross: 0, vRef: 0, remaining: 0, arrivedErr: null };
    const spec = this.pt.spec;
    this.cap = { mass: BUS.mass * 1.1, powerW: engineSummary(spec).peakPowerW, mu: 0.9 };
  }
  get mode() { return AP_MODES[this.modeId]; }
  setMode(id) { if (!AP_MODES[id]) return; this.modeId = id; if (this.active && this.path) this._profile(); }
  cycleMode() { this.setMode(AP_ORDER[(AP_ORDER.indexOf(this.modeId) + 1) % AP_ORDER.length]); return this.mode; }

  _pose() {
    const t = this.veh.body.translation(), r = this.veh.body.rotation();
    // forward vector from the quaternion
    const fx = 2 * (r.x * r.z + r.w * r.y), fz = 1 - 2 * (r.x * r.x + r.y * r.y);
    const hl = Math.hypot(fx, fz) || 1, ux = fx / hl, uz = fz / hl;
    const back = BUS.cgZ - BUS.axles.rear.z; // CG -> rear axle distance
    return { cgx: t.x, cgz: t.z, psi: Math.atan2(ux, uz), ux, uz, rx: t.x - ux * back, rz: t.z - uz * back, v: this.veh.speed };
  }
  _centre(p) { return { x: p.cgx - p.ux * BUS.cgZ, z: p.cgz - p.uz * BUS.cgZ }; } // body centre (model origin) on the ground

  /** Engage: requires a waypoint, a running engine, closed doors and an automatic gearbox. Returns {ok, reason}. */
  engage() {
    const wp = this.getWaypoint();
    if (!wp) return { ok: false, reason: 'Set a destination on the map first (M)' };
    if (this.pt.engine.state !== 'running') return { ok: false, reason: 'Start the engine first' };
    if (this.pt.trans.mode === 'manual') return { ok: false, reason: 'Autopilot needs the automatic gearbox' };
    if (this.controls.anyDoorOpen) return { ok: false, reason: 'Close the doors first' };
    const r = this._plan(wp);
    if (!r.ok) return r;
    this.active = true; this.state = 'driving'; this._lastWp = { x: wp.x, z: wp.z };
    this._thr = this._brk = 0; this._I = 0; this._ki = 0; this._stuck = 0; this.info.arrivedErr = null;
    this.controls.parking = false;
    if (this.pt.trans.selector !== 'D') this.pt.selectGear('D', { speed: Math.abs(this.veh.speed), brake: 1 });
    return { ok: true };
  }
  disengage(reason) {
    if (!this.active && this.state === 'off') return;
    this.active = false; this.state = 'off'; this.out = { throttle: 0, brake: 0, steer: 0 }; if (reason) this.say(reason);
  }
  _plan(wp) {
    const p = this._pose();
    const r = planRoute({ x: p.rx, z: p.rz, heading: p.psi, speed: Math.abs(p.v) }, wp, this.town, this.mode);
    if (!r.ok) return r;
    this.path = r.path; this.s = 0; this.hint = 0; this._profile(); this._replanT = 0;
    return { ok: true };
  }
  _profile() { this.profile = speedProfile(this.path, this.mode, Math.abs(this.veh.speed), this.cap); }

  /** One control step. Returns the driver inputs {throttle, brake, steer} to feed the vehicle. */
  update(dt) {
    if (!this.active) return this.out;
    const p = this._pose(), P = this.path, m = this.mode;
    // --- new destination -> replan
    const wp = this.getWaypoint();
    if (!wp) { this.disengage('Autopilot off: destination cleared'); return this.out; }
    if (!this._lastWp || Math.hypot(wp.x - this._lastWp.x, wp.z - this._lastWp.z) > 0.5) { this._lastWp = { x: wp.x, z: wp.z }; const r = this._plan(wp); if (!r.ok) { this.disengage(`Autopilot off: ${r.reason}`); return this.out; } this.say('New destination: route recalculated'); }
    const pr = P.project(p.rx, p.rz, this.hint, 160); this.hint = pr.index; this.s = pr.s;
    this.info.eCross = pr.e;
    const remaining = P.endS - pr.s; this.info.remaining = remaining;
    // --- off the path (pushed away, spun out): replan, then give up if it keeps happening
    if (Math.abs(pr.e) > 3.5) { this._replanT += dt; if (this._replanT > 0.5) { const r = this._plan(wp); if (!r.ok) { this.disengage(`Autopilot off: ${r.reason}`); return this.out; } } } else this._replanT = 0;

    const v = p.v, vAbs = Math.abs(v);
    // --- lateral: curvature = feed-forward + state feedback (critically damped in the time domain)
    const tauLook = 0.22 + 0.0 * vAbs;
    const kRef = P.kappaAt(pr.s + Math.max(0.5, vAbs * tauLook));
    const psiE = wrap(p.psi - pr.psi), ve = Math.max(vAbs, 1.6), w = m.omega, z = 0.9;
    this._ki = clamp(this._ki + 0.0012 * pr.e * dt, -0.006, 0.006);
    let kCmd = kRef - (2 * z * w / ve) * psiE - (w * w / (ve * ve)) * pr.e - this._ki;
    const delta = -Math.atan((BUS.axles.front.z - BUS.axles.rear.z) * kCmd); // road-wheel angle, + = right (kCmd + = left)
    const steerCmd = this.veh.steerInputFor(delta, v);
    this._steer += clamp(steerCmd - this._steer, -m.slew * 1.4 * dt, m.slew * 1.4 * dt);

    // --- longitudinal
    const idx = Math.min(this.profile.length - 1, Math.max(0, Math.round((pr.s + Math.max(0, vAbs * 0.25)) / P.ds)));
    const vRef = remaining <= 0.03 ? 0 : this.profile[idx];
    const iN = Math.min(this.profile.length - 2, idx), aRef = (this.profile[iN + 1] ** 2 - this.profile[iN] ** 2) / (2 * P.ds);
    this.info.vRef = vRef;
    let throttle = 0, brake = 0;
    const err = vRef - v, mass = this.cap.mass, g = 9.81;
    const aCmd = clamp(aRef + 1.1 * err, -9, 4);
    if (vRef < 1.0 && remaining < 6) { // creep zone: P control on speed with the brake / a whisper of throttle, so the last metres are exact
      this._I = 0;
      if (v > vRef + 0.03) brake = clamp(0.10 + 0.9 * (v - vRef), 0, 0.6);
      else if (v < vRef - 0.05) throttle = clamp(0.07 + 0.6 * (vRef - v), 0, 0.3);
      if (remaining < 0.06 || vRef < 0.02) { brake = Math.max(brake, vAbs > 0.08 ? 0.4 : 0.5); throttle = 0; }
    } else if (aCmd >= -0.05) {
      const res = TUNING.crr * g + 0.5 * 1.2 * TUNING.dragCd * TUNING.frontalArea * v * v / mass;
      const aMax = Math.max(0.5, Math.min(2.6, 0.55 * this.cap.powerW / (mass * Math.max(vAbs, 2.5)) - res));
      this._I = clamp(this._I + 0.25 * err * dt, -0.25, 0.35);
      throttle = clamp(((aCmd + res) / (aMax + res)) * 0.85 + this._I + 0.06 * (vRef > 0.5 ? 1 : 0), 0, 1);
    } else {
      this._I = Math.max(0, this._I - 0.5 * dt);
      brake = clamp(brakeForDecel(-aCmd) - 0.18 * Math.min(0, err), 0, 1);
    }
    // pedal slew (comfort): throttle and brake never jump
    const rate = m.slew * 0.9;
    this._thr += clamp(throttle - this._thr, -rate * 2.5 * dt, rate * dt);
    this._brk += clamp(brake - this._brk, -rate * 2.0 * dt, rate * 2.5 * dt + (brake > 0.9 ? 1 : 0));
    this.out = { throttle: this._thr, brake: this._brk, steer: this._steer };
    this.info.arrivedErr = null;

    // --- arrival
    if ((remaining < 0.1 && vAbs < 0.2) || (remaining < 0.35 && vAbs < 0.03 && this._brk > 0.3)) {
      const c = this._centre(p), e = Math.hypot(c.x - this.path.destCentre.x, c.z - this.path.destCentre.z);
      this.info.arrivedErr = e; this.state = 'arrived'; this.active = false; this.out = { throttle: 0, brake: 0.6, steer: 0 }; this.events.push('arrived');
      this.say(`You have arrived (${e.toFixed(2)} m from the target)`);
    }
    // --- blocked (stuck against something while the profile wants to move)
    if (vAbs < 0.15 && vRef > 1.5) { this._stuck += dt; if (this._stuck > 8) this.disengage('Autopilot off: the bus is blocked'); } else this._stuck = 0;
    return this.out;
  }

  /** 0..1 progress along the route. */
  get progress() { return this.path ? clamp(this.s / Math.max(1, this.path.endS), 0, 1) : 0; }
}

/** Pedal position needed for a given deceleration (m/s^2), measured from the air-brake model. */
export function brakeForDecel(a) {
  // measured on the vehicle model (tests/autopilot.test.js keeps this honest): decel ~ 0.35 + 9.0 * pedal up to the tyre limit
  return clamp((a - 0.35) / 9.0, 0, 1);
}
