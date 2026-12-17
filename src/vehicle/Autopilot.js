/**
 * Autopilot: plans a route over the region's road graph (roads, roundabouts, ramps) to the map waypoint, turns it into a smooth lane path
 * (lane lines joined by Hermite connectors at junctions), keeps to the posted limits, computes the fastest speed profile that stays inside the chosen mode's comfort / grip limits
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
  // vmax = hard cap, f = fraction of the posted limit that is driven, aLat / aAcc / aBrk = comfort limits (m/s^2)
  grandma: { id: 'grandma', label: 'Grandma', vmax: 60 / 3.6, f: 0.6, aLat: 0.7, aAcc: 0.55, aBrk: 0.75, rCorner: 12, omega: 0.55, slew: 0.45 },
  relaxed: { id: 'relaxed', label: 'Relaxed', vmax: 80 / 3.6, f: 0.82, aLat: 1.2, aAcc: 0.9, aBrk: 1.2, rCorner: 11, omega: 0.7, slew: 0.8 },
  normal: { id: 'normal', label: 'Normal', vmax: 100 / 3.6, f: 0.95, aLat: 2.0, aAcc: 1.3, aBrk: 2.0, rCorner: 10, omega: 0.9, slew: 1.4 },
  sport: { id: 'sport', label: 'Sport', vmax: 100 / 3.6, f: 1.0, aLat: 3.2, aAcc: 1.9, aBrk: 3.2, rCorner: 13, omega: 1.1, slew: 2.4 },
  max: { id: 'max', label: 'Max Verstappen', vmax: 100 / 3.6, f: 99, ignoreLimits: true, aLat: 5.0, aAcc: 99, aBrk: 6.0, rCorner: 24, omega: 1.4, slew: 6 },
};
export const AP_ORDER = ['grandma', 'relaxed', 'normal', 'sport', 'max'];

// ---------------------------------------------------------------------------------------------------------------------
// Route planning on the road graph
// ---------------------------------------------------------------------------------------------------------------------
const rightOf = (dx, dz) => [-dz, dx];
const REAR = BUS.axles.rear.z; // rear axle relative to the body centre (negative)
export const rightLane = (e) => e.spec.lane;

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

const dirPsi = (e, dir, i) => (dir > 0 ? e.PSI[i] : e.PSI[i] + Math.PI);
/** Lane line (rear-axle track) of directed edge between arc lengths sFrom..sTo (travel order), as points [x,z,limit,psi]. */
function laneLine(e, dir, sFrom, sTo, offFn, step = 0.5) {
  const out = [], L = Math.abs(sTo - sFrom), n = Math.max(1, Math.ceil(L / step)), lim = e.limit / 3.6;
  for (let k = 0; k <= n; k++) {
    const s = sFrom + ((sTo - sFrom) * k) / n, a = e.at(s), psi = dir > 0 ? a.psi : a.psi + Math.PI, off = offFn ? offFn(k / n, s) : e.spec.lane;
    const [rx, rz] = rightOf(Math.sin(psi), Math.cos(psi));
    out.push([a.x + rx * off, a.z + rz * off, lim, psi]);
  }
  return out;
}
/** Is (x,z) on paved road (any edge's asphalt or a junction disc) with `margin` of slack? */
function onPaved(net, x, z, margin) {
  let ok = false;
  net.within(x, z, 18, (e, i, d) => { if (!ok && d <= e.spec.width / 2 + margin + 0.6) ok = true; });
  if (ok) return true;
  for (const nd of net.nodes) if (Math.abs(nd.x - x) < 20 && Math.abs(nd.z - z) < 20 && nd.edges.length >= 3) { let m = 0; for (const e of nd.edges) m = Math.max(m, e.spec.width / 2); if (Math.hypot(nd.x - x, nd.z - z) <= m + 1.2 + margin) return true; }
  return false;
}
const hermiteConnect = (P0, P1, mag = 1.1) => {
  const chord = Math.hypot(P1[0] - P0[0], P1[1] - P0[1]), m = chord * mag, out = [], n = Math.max(6, Math.ceil(chord / 0.25));
  const m0 = [Math.sin(P0[3]) * m, Math.cos(P0[3]) * m], m1 = [Math.sin(P1[3]) * m, Math.cos(P1[3]) * m];
  for (let i = 1; i < n; i++) {
    const t = i / n, t2 = t * t, t3 = t2 * t, h00 = 2 * t3 - 3 * t2 + 1, h10 = t3 - 2 * t2 + t, h01 = -2 * t3 + 3 * t2, h11 = t3 - t2;
    const x = h00 * P0[0] + h10 * m0[0] + h01 * P1[0] + h11 * m1[0], z = h00 * P0[1] + h10 * m0[1] + h01 * P1[1] + h11 * m1[1];
    out.push([x, z, Math.min(P0[2], P1[2]), Math.atan2(((6 * t2 - 6 * t) * P0[0] + (3 * t2 - 4 * t + 1) * m0[0] + (6 * t - 6 * t2) * P1[0] + (3 * t2 - 2 * t) * m1[0]), (6 * t2 - 6 * t) * P0[1] + (3 * t2 - 4 * t + 1) * m0[1] + (6 * t - 6 * t2) * P1[1] + (3 * t2 - 2 * t) * m1[1])]);
  }
  return out;
};

/**
 * Plan a route over the road graph from the bus (rear-axle position + heading) to a destination point.
 * @param {{x:number,z:number,heading:number,speed?:number}} start
 * @param {{x:number,z:number}} dest where the BUS CENTRE should stop
 * @param {import('../world/RoadNet.js').RoadNet} net
 * @param {object} mode one of AP_MODES
 */
export function planRoute(start, dest, net, mode) {
  const sin = Math.sin(start.heading), cos = Math.cos(start.heading);
  // --- where are we: best directed edge by lateral error from its right-hand lane and heading
  let from = null;
  const seen = new Set();
  net.within(start.x, start.z, 30, (e) => {
    if (seen.has(e.id)) return; seen.add(e.id);
    const pr = net.projectOnEdge(e, start.x, start.z);
    if (pr.d > e.spec.width / 2 + 4) return;
    for (const dir of [1, -1]) {
      if (e.oneway && dir < 0) continue;
      const psi = dir > 0 ? pr.psi : pr.psi + Math.PI, al = Math.sin(psi) * sin + Math.cos(psi) * cos; if (al < 0.35) continue;
      const [rx, rz] = rightOf(Math.sin(psi), Math.cos(psi)), q = (start.x - pr.x) * rx + (start.z - pr.z) * rz; // + = right of the centre line in travel direction
      const score = Math.abs(q - e.spec.lane) + (1 - al) * 12;
      if (!from || score < from.score) from = { e, dir, s: pr.s, score };
    }
  });
  if (!from) return { ok: false, reason: 'The bus is not on a road' };
  // --- destination: nearest road sample
  const dn = net.nearest(dest.x, dest.z, 120);
  if (!dn) return { ok: false, reason: 'No road near that destination' };
  const dpr = net.projectOnEdge(dn.edge, dest.x, dest.z, dn.i, 40), dE = dn.edge;

  // --- Dijkstra over directed edges (cost = estimated travel time)
  const speedOf = (e) => Math.min(e.limit, 100) / 3.6 * 0.72;
  const nDE = net.edges.length * 2, startCost = new Float64Array(nDE).fill(Infinity), endCost = new Float64Array(nDE).fill(Infinity), prev = new Int32Array(nDE).fill(-1), done = new Uint8Array(nDE);
  const id0 = from.e.id * 2 + (from.dir < 0 ? 1 : 0), rem0 = from.dir > 0 ? from.e.length - from.s : from.s;
  startCost[id0] = 0; endCost[id0] = rem0 / speedOf(from.e);
  const turnCost = (inId, outId) => {
    const a = net.directed(inId), b = net.directed(outId);
    const pa = a.dir > 0 ? a.edge.PSI[a.edge.n - 1] : a.edge.PSI[0] + Math.PI, pb = b.dir > 0 ? b.edge.PSI[0] : b.edge.PSI[b.edge.n - 1] + Math.PI;
    let d = pb - pa; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
    if (Math.abs(d) > 2.6) return 90;
    if (a.edge.type === 'ring' || b.edge.type === 'ring' || a.edge.type === 'ramp' || b.edge.type === 'ramp') return 1;
    return d > 0.45 ? 7 : d < -0.45 ? 3 : 0;
  };
  for (let it = 0; it < nDE; it++) {
    let c = -1, bc = Infinity; for (let i = 0; i < nDE; i++) if (!done[i] && endCost[i] < bc) { bc = endCost[i]; c = i; }
    if (c < 0) break; done[c] = 1;
    for (const o of net.nextEdges(c)) {
      const { edge: oe } = net.directed(o), t = endCost[c] + turnCost(c, o), tEnd = t + oe.length / speedOf(oe);
      if (tEnd < endCost[o] - 1e-9) { endCost[o] = tEnd; startCost[o] = t; prev[o] = c; }
    }
  }
  // --- final directed edge: either direction of the destination edge
  let best = null;
  for (const dir of [1, -1]) {
    if (dE.oneway && dir < 0) continue;
    const id = dE.id * 2 + (dir < 0 ? 1 : 0), along = dir > 0 ? dpr.s : dE.length - dpr.s;
    let c;
    const psiC = dir > 0 ? dpr.psi : dpr.psi + Math.PI, [qx, qz] = rightOf(Math.sin(psiC), Math.cos(psiC));
    const latErr = Math.abs((dest.x - dpr.x) * qx + (dest.z - dpr.z) * qz - dE.spec.lane), sidePen = dE.type === 'highway' ? Math.min(40, Math.max(0, latErr - 2.5) * 20) : 0; // dual carriageway: use the side the destination is on
    if (id === id0 && (from.dir > 0 ? dpr.s > from.s + 12 : dpr.s < from.s - 12)) c = Math.abs(dpr.s - from.s) / speedOf(dE) + sidePen; // straight ahead on the start edge
    else if (isFinite(startCost[id]) && id !== id0) c = startCost[id] + along / speedOf(dE) + (along < 25 ? 30 - along : 0) + sidePen;
    else continue;
    if (!best || c < best.c) best = { c, id, dir, along, direct: id === id0 && !(prev[id] >= 0 && id !== id0) };
  }
  if (!best) return { ok: false, reason: 'No route to that destination' };
  // sequence of directed edges
  const seq = []; { let c = best.id; if (best.id === id0) seq.push(id0); else { while (c >= 0) { seq.push(c); if (c === id0) break; c = prev[c]; } seq.reverse(); } }
  if (seq[0] !== id0) return { ok: false, reason: 'No route to that destination' };

  // --- lane lines per edge segment (travel order), with the first / last edge trimmed to the bus / destination
  const dEdir = best.dir, [drx, drz] = rightOf(Math.sin(dEdir > 0 ? dpr.psi : dpr.psi + Math.PI), Math.cos(dEdir > 0 ? dpr.psi : dpr.psi + Math.PI));
  const destRight = (dest.x - dpr.x) * drx + (dest.z - dpr.z) * drz, hwD = dE.spec.width / 2;
  const laneD = dE.spec.lane, latFinal = dE.type === 'highway' ? laneD : clamp(destRight, Math.min(laneD, hwD - 1.5), hwD - 1.5);
  const segs = seq.map((id, k) => {
    const { edge: e, dir } = net.directed(id), first = k === 0, last = k === seq.length - 1;
    let sa = dir > 0 ? 0 : e.length, sb = dir > 0 ? e.length : 0;
    if (first) sa = from.s;
    if (last) sb = dpr.s + (dir > 0 ? 1 : -1) * 0; // handled below (stop point)
    return { id, e, dir, sa, sb, first, last };
  });
  // direct case: the destination is ahead on the first edge
  if (segs.length === 1) { segs[0].sb = dpr.s; }
  const sgn = (g) => (g.dir > 0 ? 1 : -1);
  for (const g of segs) if (g.last) g.sb = dpr.s;
  // the path ends where the bus CENTRE stops; the rear axle is |REAR| metres behind
  const stopTravel = (g) => g.sb; // arc length of the destination along the last edge
  const tailLen = 4;

  // --- assemble the dense path with connectors at junctions
  const pts = [];
  const push = (arr) => { for (const p of arr) pts.push(p); };
  const spd = Math.max(0, start.speed ?? 0), g0 = segs[0], e0 = g0.e;
  // lead-in distance
  const lane0 = (() => { const a = e0.at(g0.sa), psi = g0.dir > 0 ? a.psi : a.psi + Math.PI, [rx, rz] = rightOf(Math.sin(psi), Math.cos(psi)); return [a.x + rx * e0.spec.lane, a.z + rz * e0.spec.lane]; })();
  const lat0 = Math.hypot(start.x - lane0[0], start.z - lane0[1]);
  let Ld = clamp(10 + 3 * Math.min(lat0, 8) + 0.8 * spd, 12, 60);
  const dist0 = Math.abs(g0.sb - g0.sa) - (segs.length === 1 ? 0 : 0);
  const trimEnd = (g, D) => (g.dir > 0 ? g.e.length - D : D); // arc length D before the travel end
  const connectors = [];
  // desired corner trims by turning angle
  const cornerD = (A, B) => {
    const endA = A.dir > 0 ? A.e.n - 1 : 0, startB = B.dir > 0 ? 0 : B.e.n - 1, pa = dirPsi(A.e, A.dir, endA), pb = dirPsi(B.e, B.dir, startB);
    let th = pb - pa; while (th > Math.PI) th -= 2 * Math.PI; while (th < -Math.PI) th += 2 * Math.PI;
    const r = mode.rCorner * (th < 0 ? 1 : 1.15), want = clamp(r * Math.tan(Math.abs(th) / 2) * 1.2 + 3, 8, 45);
    return { th, want };
  };
  // lane points at the end of A and the start of B decide the lateral mismatch
  let curLead = Ld;
  const first = segs[0];
  const firstLen = Math.abs(first.sb - first.sa);
  curLead = Math.min(curLead, Math.max(6, firstLen * 0.35));
  // Build each edge's lane line between trims
  const trims = segs.map(() => ({ a: 0, b: 0 })); // metres trimmed from the start / end of each segment's travel span
  const conn = [];
  for (let k = 0; k + 1 < segs.length; k++) {
    const A = segs[k], B = segs[k + 1], { th, want } = cornerD(A, B);
    const lenA = Math.abs(A.sb - A.sa), lenB = Math.abs(B.sb - B.sa);
    let D = Math.min(want, lenA * 0.45 - (A.first ? curLead * 0.5 : 0), lenB * 0.45), ok = false, shape = null;
    if (D < 3) D = Math.max(2, Math.min(lenA, lenB) * 0.4);
    for (let tries = 0; tries < 14; tries++) {
      const sA = A.dir > 0 ? A.sb - D : A.sb + D, sB = B.dir > 0 ? B.sa + D : B.sa - D;
      const la = laneLine(A.e, A.dir, sA, sA, null)[0], lb = laneLine(B.e, B.dir, sB, sB, null)[0];
      shape = hermiteConnect(la, lb); shape.unshift(la); shape.push(lb);
      ok = shape.every((p) => onPaved(net, p[0], p[1], 0.0));
      if (ok || D <= 4.5) break; D *= 0.88;
    }
    trims[k].b = D; trims[k + 1].a = D; conn.push({ shape, th });
  }
  // lead-in
  const firstLaneStart = (() => { const sA = first.dir > 0 ? first.sa + curLead : first.sa - curLead; return laneLine(first.e, first.dir, sA, sA, null)[0]; })();
  {
    const P0 = [start.x, start.z, 0, start.heading], P1 = firstLaneStart, chord = Math.hypot(P1[0] - P0[0], P1[1] - P0[1]) || 1;
    pts.push([P0[0], P0[1], first.e.limit / 3.6, start.heading]);
    push(hermiteConnect(P0, P1, 1.1 * Math.min(1.6, Math.max(0.5, Ld / chord))));
  }
  const radii = [];
  segs.forEach((g, k) => {
    const lastSeg = k === segs.length - 1;
    let sa = g.sa, sb = g.sb;
    if (k === 0) sa = g.dir > 0 ? sa + curLead : sa - curLead;
    else sa = g.dir > 0 ? sa + trims[k].a : sa - trims[k].a;
    if (!lastSeg) sb = g.dir > 0 ? sb - trims[k].b : sb + trims[k].b;
    else sb = g.sb; // the stop point; the tail is added below
    if ((g.dir > 0 && sb < sa) || (g.dir < 0 && sb > sa)) sb = sa;
    // last edge: blend laterally to the wanted stop offset over the final stretch
    const off = lastSeg ? (u, s) => { const total = Math.abs(sb - sa), blend = Math.min(40, total * 0.6), d = Math.abs(s - sa); return g.e.spec.lane + (latFinal - g.e.spec.lane) * smooth((d - (total - blend)) / Math.max(1, blend)); } : null;
    const ln = laneLine(g.e, g.dir, sa, sb, off);
    if (k > 0) { // connector from the previous segment (its first/last points are the lane points at the trims)
      const c = conn[k - 1]; push(c.shape.slice(1, -1));
    }
    push(k === 0 ? ln : ln);
    if (lastSeg) { // roll on a few metres past the stop (clamped to the road end)
      const room = g.dir > 0 ? g.e.length - sb : sb, t = Math.min(tailLen, Math.max(0, room - 0.2));
      if (t > 0.3) push(laneLine(g.e, g.dir, sb, g.dir > 0 ? sb + t : sb - t, () => latFinal).slice(1));
    }
  });
  for (const c of conn) { const D = Math.hypot(c.shape[0][0] - c.shape[c.shape.length - 1][0], c.shape[0][1] - c.shape[c.shape.length - 1][1]); radii.push(D); }
  // --- uniform resampling (keeps the limit of the nearest source point)
  const ds = 0.5, X = [], Z = [], LIM = [];
  let px = pts[0][0], pz = pts[0][1], carry = 0; X.push(px); Z.push(pz); LIM.push(pts[0][2]);
  for (let i = 1; i < pts.length; i++) {
    let sx = px, sz = pz; const ex = pts[i][0], ez = pts[i][1]; let seg = Math.hypot(ex - sx, ez - sz);
    while (carry + seg >= ds) { const t = (ds - carry) / seg; sx += (ex - sx) * t; sz += (ez - sz) * t; X.push(sx); Z.push(sz); LIM.push(pts[i][2]); seg = Math.hypot(ex - sx, ez - sz); carry = 0; }
    carry += seg; px = ex; pz = ez;
  }
  // stop point: the destination centre on the last lane line; the rear axle is REAR behind it
  const lastG = segs[segs.length - 1], aD = lastG.e.at(lastG.sb), psiD = lastG.dir > 0 ? aD.psi : aD.psi + Math.PI, [rdx, rdz] = rightOf(Math.sin(psiD), Math.cos(psiD));
  const destCentre = { x: aD.x + rdx * latFinal, z: aD.z + rdz * latFinal };
  const target = { x: destCentre.x + Math.sin(psiD) * REAR, z: destCentre.z + Math.cos(psiD) * REAR };
  let endIdx = X.length - 1, bestD = Infinity;
  for (let i = Math.max(0, X.length - 80); i < X.length; i++) { const d = Math.hypot(X[i] - target.x, Z[i] - target.z); if (d < bestD) { bestD = d; endIdx = i; } }
  const path = new Path(Float64Array.from(X), Float64Array.from(Z), ds, dest);
  path.vlim = Float64Array.from(LIM);
  path.endS = path.project(target.x, target.z, endIdx, 24).s; path.target = target; path.radii = radii; path.corners = conn.length;
  path.destCentre = destCentre; path.distanceToDest = Math.hypot(dest.x - destCentre.x, dest.z - destCentre.z);
  { const st = 6, r = []; for (let i = 0; i < X.length; i += st) r.push(X[i], Z[i]); r.push(X[X.length - 1], Z[Z.length - 1]); path.routeXZ = r; } // decimated polyline for the map
  path.route = [...new Set(segs.map((g) => g.e.name))];
  path.edgeIds = segs.map((g) => g.e.id);
  return { ok: true, path };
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
    let vl = Math.min(mode.vmax, mode.ignoreLimits ? Infinity : mode.f * (path.vlim ? path.vlim[i] : Infinity), k > 1e-5 ? Math.sqrt(mode.aLat / k) : Infinity);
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
  /** @param {{vehicle:object, pt:object, controls:object, town:import('../world/RoadNet.js').RoadNet, getWaypoint:()=>({x:number,z:number}|null), say?:(s:string)=>void}} o */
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
