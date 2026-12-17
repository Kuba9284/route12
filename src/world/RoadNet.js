/**
 * Road network of the Route 12 region: a graph of nodes and edges (centre-line polylines with heights), road cross-sections,
 * bridges / overpasses ("lifts"), roundabouts, junction turn rules and a spatial index. Pure data + maths (no THREE), so it also runs in tests.
 *
 * World axes: +Z is north, +X is WEST (east = -X). Headings psi = atan2(dx, dz); a left turn increases psi. Right-hand traffic.
 */
import { clamp, smoothstep } from './noise.js';

export const ROAD_TYPES = {
  // width = paved width, lane = distance from the centre line to the centre of the right-hand (slow) lane
  street: { width: 12, lane: 2.4, speed: 50, name: 'street', rank: 2 },
  arterial: { width: 14, lane: 5.0, speed: 70, sidewalk: 3, rank: 3 },
  rural: { width: 7.0, lane: 1.75, speed: 90, shoulder: 1.1, rank: 1 },
  village: { width: 6.4, lane: 1.6, speed: 50, shoulder: 0.8, sidewalk: 1.8, rank: 1 },
  highway: { width: 24, lane: 7.6, speed: 100, dual: true, median: 4, shoulder: 2.5, rank: 4 },
  ramp: { width: 6.5, lane: 0, speed: 60, oneway: true, shoulder: 1.0, rank: 1 },
  ring: { width: 9, lane: 2.25, speed: 35, oneway: true, kerb: true, rank: 2 },
  service: { width: 6, lane: 1.5, speed: 30, shoulder: 0.6, rank: 0 },
};

const TAU = Math.PI * 2;
const wrap = (a) => { a %= TAU; if (a > Math.PI) a -= TAU; if (a < -Math.PI) a += TAU; return a; };
export const rightOf = (dx, dz) => [-dz, dx];

/** Piecewise cubic Hermite through `pts` ([x,z]...) with optional end headings; returns a dense polyline (about `step` m apart). */
export function hermite(pts, { tanA = null, tanB = null, step = 1, mag = 1 } = {}) {
  const n = pts.length; if (n < 2) return pts.slice();
  const T = [];
  for (let i = 0; i < n; i++) {
    let dx, dz, m;
    if (i === 0 && tanA !== null) { dx = Math.sin(tanA); dz = Math.cos(tanA); m = Math.hypot(pts[1][0] - pts[0][0], pts[1][1] - pts[0][1]) * mag; }
    else if (i === n - 1 && tanB !== null) { dx = Math.sin(tanB); dz = Math.cos(tanB); m = Math.hypot(pts[n - 1][0] - pts[n - 2][0], pts[n - 1][1] - pts[n - 2][1]) * mag; }
    else if (i === 0) { dx = pts[1][0] - pts[0][0]; dz = pts[1][1] - pts[0][1]; m = Math.hypot(dx, dz) * mag; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l; }
    else if (i === n - 1) { dx = pts[i][0] - pts[i - 1][0]; dz = pts[i][1] - pts[i - 1][1]; m = Math.hypot(dx, dz) * mag; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l; }
    else {
      dx = pts[i + 1][0] - pts[i - 1][0]; dz = pts[i + 1][1] - pts[i - 1][1]; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
      m = (Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]) + Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1])) * 0.5 * mag;
    }
    T.push([dx * m, dz * m]);
  }
  const out = [[pts[0][0], pts[0][1]]];
  for (let i = 0; i < n - 1; i++) {
    const P0 = pts[i], P1 = pts[i + 1], M0 = T[i], M1 = T[i + 1];
    const len = Math.hypot(P1[0] - P0[0], P1[1] - P0[1]), k = Math.max(2, Math.ceil(len / (step * 0.5)));
    for (let j = 1; j <= k; j++) {
      const t = j / k, t2 = t * t, t3 = t2 * t, h00 = 2 * t3 - 3 * t2 + 1, h10 = t3 - 2 * t2 + t, h01 = -2 * t3 + 3 * t2, h11 = t3 - t2;
      out.push([h00 * P0[0] + h10 * M0[0] + h01 * P1[0] + h11 * M1[0], h00 * P0[1] + h10 * M0[1] + h01 * P1[1] + h11 * M1[1]]);
    }
  }
  return out;
}

/** Circular arc as a polyline: centre c, radius R, from heading psi0 to psi1 travelling counter-clockwise seen from above (psi increasing). */
export function arcPoints(cx, cz, R, psi0, psi1, step = 1) {
  const n = Math.max(2, Math.ceil((Math.abs(psi1 - psi0) * R) / step)), out = [];
  for (let i = 0; i <= n; i++) { const psi = psi0 + ((psi1 - psi0) * i) / n; out.push([cx - R * Math.cos(psi), cz + R * Math.sin(psi)]); }
  return out;
}

/** Resample a polyline to uniform spacing `ds` (the last point is kept, so the final step can be shorter). */
export function resample(poly, ds = 1) {
  const L = [0];
  for (let i = 1; i < poly.length; i++) L.push(L[i - 1] + Math.hypot(poly[i][0] - poly[i - 1][0], poly[i][1] - poly[i - 1][1]));
  const total = L[L.length - 1], n = Math.max(1, Math.round(total / ds)), X = new Float64Array(n + 1), Z = new Float64Array(n + 1);
  let k = 1;
  for (let i = 0; i <= n; i++) {
    const s = (total * i) / n;
    while (k < poly.length - 1 && L[k] < s) k++;
    const seg = L[k] - L[k - 1] || 1, t = clamp((s - L[k - 1]) / seg, 0, 1);
    X[i] = poly[k - 1][0] + (poly[k][0] - poly[k - 1][0]) * t; Z[i] = poly[k - 1][1] + (poly[k][1] - poly[k - 1][1]) * t;
  }
  return { X, Z, length: total, n: n + 1 };
}

export class Edge {
  constructor(id, type, name, a, b, poly, opts) {
    this.id = id; this.type = type; this.spec = ROAD_TYPES[type]; this.name = name; this.a = a; this.b = b;
    const r = resample(poly, 1); this.X = r.X; this.Z = r.Z; this.n = r.n; this.length = r.length;
    this.S = new Float64Array(this.n); this.PSI = new Float64Array(this.n); this.Y = new Float64Array(this.n);
    for (let i = 1; i < this.n; i++) this.S[i] = this.S[i - 1] + Math.hypot(this.X[i] - this.X[i - 1], this.Z[i] - this.Z[i - 1]);
    this.length = this.S[this.n - 1];
    for (let i = 0; i < this.n; i++) { const p = Math.max(0, i - 1), q = Math.min(this.n - 1, i + 1); this.PSI[i] = Math.atan2(this.X[q] - this.X[p], this.Z[q] - this.Z[p]); }
    for (let i = 1; i < this.n; i++) this.PSI[i] = this.PSI[i - 1] + wrap(this.PSI[i] - this.PSI[i - 1]);
    this.oneway = !!this.spec.oneway || !!opts.oneway; this.lifts = []; this.elev = new Uint8Array(this.n); this.limit = opts.limit ?? this.spec.speed;
    this.noMarks = !!opts.noMarks; this.city = !!opts.city; this.lamps = opts.lamps ?? null; this.roundabout = !!opts.roundabout; this.island = opts.island ?? null;
    this.tags = opts.tags ?? {};
  }
  /** Index of the sample at arc length s (clamped). */
  idx(s) { return clamp(Math.round(s), 0, this.n - 1); } // samples are ~1 m apart
  /** Interpolated {x,z,y,psi} at arc length s. */
  at(s) {
    const f = clamp(s / (this.length / (this.n - 1)), 0, this.n - 1.0001), i = Math.floor(f), t = f - i;
    return { x: this.X[i] + (this.X[i + 1] - this.X[i]) * t, z: this.Z[i] + (this.Z[i + 1] - this.Z[i]) * t, y: this.Y[i] + (this.Y[i + 1] - this.Y[i]) * t, psi: this.PSI[i] + (this.PSI[i + 1] - this.PSI[i]) * t };
  }
  get half() { return this.spec.width / 2; }
}

export class RoadNet {
  constructor() { this.nodes = []; this.edges = []; this.byName = new Map(); this.index = null; }

  node(x, z, opts = {}) {
    for (const n of this.nodes) if (Math.abs(n.x - x) < 0.6 && Math.abs(n.z - z) < 0.6) return n;
    const n = { id: this.nodes.length, x, z, y: opts.y ?? null, edges: [], rules: new Set(), restricted: new Set(), kind: opts.kind ?? 'junction', radius: opts.radius ?? 0 };
    this.nodes.push(n); return n;
  }

  /** Add an edge through control points `via` (world x,z) from node a to node b. */
  road(type, name, a, b, via = [], opts = {}) {
    const pts = [opts.pa ?? [a.x, a.z], ...via, opts.pb ?? [b.x, b.z]];
    const poly = opts.straight || (pts.length === 2 && opts.tanA == null && opts.tanB == null) ? pts : hermite(pts, { tanA: opts.tanA ?? null, tanB: opts.tanB ?? null, mag: opts.mag ?? 1 });
    return this.addPoly(type, name, a, b, poly, opts);
  }
  addPoly(type, name, a, b, poly, opts = {}) {
    const e = new Edge(this.edges.length, type, name, a, b, poly, opts);
    this.edges.push(e); a.edges.push(e); b.edges.push(e);
    return e;
  }

  /** Roundabout: a one-way counter-clockwise ring of radius R around (cx,cz) with a node at every arm. arms = outward headings (psi of the arm direction). */
  roundabout(name, cx, cz, R, armHeadings, opts = {}) {
    // outward unit vector u = (dx,dz) -> ring position angle psi_r with (-cos, sin) = u  => psi_r = atan2(dz, -dx)
    const arms = armHeadings.map((h) => { const dx = Math.sin(h), dz = Math.cos(h); const pr = Math.atan2(dz, -dx); return { h, pr: ((pr % TAU) + TAU) % TAU, dx, dz }; }).sort((p, q) => p.pr - q.pr);
    const out = {};
    for (const a of arms) a.node = this.node(cx + R * a.dx, cz + R * a.dz, { kind: 'roundabout', radius: R });
    for (let i = 0; i < arms.length; i++) {
      const A = arms[i], B = arms[(i + 1) % arms.length]; let p1 = B.pr; if (p1 <= A.pr) p1 += TAU;
      const poly = arcPoints(cx, cz, R, A.pr, p1, 1);
      this.addPoly('ring', name, A.node, B.node, poly, { roundabout: true, city: opts.city, island: { cx, cz, R }, lamps: opts.lamps ?? 'ring', noMarks: false });
    }
    for (const a of arms) out[Math.round(a.h * 1000)] = a.node;
    out.at = (h) => { const k = arms.find((a) => Math.abs(wrap(a.h - h)) < 1e-3); return k.node; };
    out.centre = { x: cx, z: cz, R };
    return out;
  }

  /** Allow only the listed (inDirectedEdge -> outDirectedEdge) transitions for the restricted edges at a node. */
  restrict(node, edge, allowed) { node.restricted.add(edge.id); for (const [i, o] of allowed) node.rules.add(`${i}>${o}`); }

  /** Directed edge id: edge.id*2 (a->b) or edge.id*2+1 (b->a). */
  static de(edge, dir) { return edge.id * 2 + (dir < 0 ? 1 : 0); }
  directed(id) { return { edge: this.edges[id >> 1], dir: id & 1 ? -1 : 1 }; }
  endNode(id) { const { edge, dir } = this.directed(id); return dir > 0 ? edge.b : edge.a; }
  startNode(id) { const { edge, dir } = this.directed(id); return dir > 0 ? edge.a : edge.b; }
  /** Outgoing directed edges that may follow directed edge `inId`. */
  nextEdges(inId) {
    const { edge: ie } = this.directed(inId), node = this.endNode(inId), out = [];
    for (const e of node.edges) {
      for (const dir of [1, -1]) {
        if (e.oneway && dir < 0) continue;
        if ((dir > 0 ? e.a : e.b) !== node) continue;
        if (e === ie && !(e.a === e.b) && node.edges.length > 2) continue; // no U-turns on the same road (except at dead ends, where the road turns round)
        if (e === ie && node.edges.length === 2 && !(e.a === e.b)) continue;
        const o = RoadNet.de(e, dir);
        if ((node.restricted.has(ie.id) || node.restricted.has(e.id)) && !node.rules.has(`${inId}>${o}`)) continue;
        out.push(o);
      }
    }
    return out;
  }

  // ------------------------------------------------------------------------------------------------------------------
  // Heights
  // ------------------------------------------------------------------------------------------------------------------
  /** Compute node and edge heights from the natural terrain `base(x,z)` (smoothed so roads follow the land gently). */
  computeHeights(base) {
    const smoothWin = { highway: 150, arterial: 40, rural: 55, village: 30, street: 25, ramp: 30, ring: 6, service: 25 };
    for (const e of this.edges) {
      const raw = new Float64Array(e.n);
      for (let i = 0; i < e.n; i++) raw[i] = base(e.X[i], e.Z[i]);
      const w = Math.max(1, Math.min(Math.floor(e.n / 2) - 1, smoothWin[e.type] ?? 30)), pre = new Float64Array(e.n + 1);
      for (let i = 0; i < e.n; i++) pre[i + 1] = pre[i] + raw[i];
      e._ysm = new Float64Array(e.n);
      for (let i = 0; i < e.n; i++) { const a = Math.max(0, i - w), b = Math.min(e.n - 1, i + w); e._ysm[i] = (pre[b + 1] - pre[a]) / (b - a + 1); }
    }
    for (const nd of this.nodes) {
      if (nd.y !== null) continue;
      let sum = 0, c = 0;
      for (const e of nd.edges) { const i = e.a === nd ? 0 : e.n - 1; sum += e._ysm[i]; c++; if (e.a === e.b) { sum += e._ysm[e.n - 1]; c++; } }
      nd.y = c ? sum / c : 0;
    }
    // roundabout rings are level: every node of a ring gets the mean
    for (const e of this.edges) if (e.roundabout && e.island) { const key = `${e.island.cx},${e.island.cz}`; (this._rings ??= new Map()).set(key, [...(this._rings.get(key) ?? []), e]); }
    if (this._rings) for (const list of this._rings.values()) { const ns = new Set(); list.forEach((e) => { ns.add(e.a); ns.add(e.b); }); const m = [...ns].reduce((s, n) => s + n.y, 0) / ns.size; ns.forEach((n) => { n.y = m; }); }
    for (const e of this.edges) {
      const ya = e.a.y, yb = e.b.y, blend = e.type === 'ring' ? 5 : e.type === 'highway' ? 80 : 45;
      for (let i = 0; i < e.n; i++) {
        const s = e.S[i], wa = 1 - smoothstep(0, blend, s), wb = 1 - smoothstep(0, blend, e.length - s);
        e.Y[i] = e._ysm[i] + (ya - e._ysm[0]) * wa + (yb - e._ysm[e.n - 1]) * wb;
      }
      limitGrade(e, e.type === 'highway' ? 0.045 : 0.075);
    }
  }
  /** Lift an edge over/under something between arc lengths: rise metres above the edge's own profile; the deck stays flat inside `half`. */
  lift(edge, sCentre, half, rise, ramp, kind = 'bridge') { edge.lifts.push({ s: sCentre, half, rise, ramp, kind }); }
  applyLifts(sampleOther) {
    // lifts with a function rise are resolved against another edge's height (overpass)
    for (const e of this.edges) {
      for (const L of e.lifts) {
        let rise = L.rise;
        if (typeof rise === 'function') rise = rise(e.at(L.s).y);
        L.rise = rise;
        for (let i = 0; i < e.n; i++) {
          const d = Math.abs(e.S[i] - L.s), k = d <= L.half ? 1 : 1 - smoothstep(0, L.ramp, d - L.half);
          e.Y[i] += rise * k; if (d <= L.half) e.elev[i] = L.kind === 'bridge' ? 1 : 2;
        }
      }
    }
    void sampleOther;
  }

  // ------------------------------------------------------------------------------------------------------------------
  // Spatial index
  // ------------------------------------------------------------------------------------------------------------------
  buildIndex(cell = 32, stride = 2) {
    const map = new Map(); this.cell = cell; this.stride = stride;
    for (const e of this.edges) for (let i = 0; i < e.n; i += stride) {
      const k = Math.floor(e.X[i] / cell) * 100003 + Math.floor(e.Z[i] / cell);
      let a = map.get(k); if (!a) map.set(k, (a = [])); a.push(e.id, i);
    }
    this.grid = map;
  }
  /** Nearest road sample within maxD: {edge, i, d} (prefers non-elevated samples when d is similar). */
  nearest(x, z, maxD = 40) {
    const c = this.cell, r = Math.ceil(maxD / c), cx = Math.floor(x / c), cz = Math.floor(z / c);
    let best = null, bd = maxD * maxD;
    for (let a = cx - r; a <= cx + r; a++) for (let b = cz - r; b <= cz + r; b++) {
      const arr = this.grid.get(a * 100003 + b); if (!arr) continue;
      for (let q = 0; q < arr.length; q += 2) {
        const e = this.edges[arr[q]], i = arr[q + 1], d = (e.X[i] - x) ** 2 + (e.Z[i] - z) ** 2;
        if (d < bd) { bd = d; best = { edge: e, i, d: Math.sqrt(d) }; }
      }
    }
    return best;
  }
  /** All road samples within maxD, calling fn(edge, i, d). */
  within(x, z, maxD, fn) {
    const c = this.cell, r = Math.ceil(maxD / c), cx = Math.floor(x / c), cz = Math.floor(z / c), m2 = maxD * maxD;
    for (let a = cx - r; a <= cx + r; a++) for (let b = cz - r; b <= cz + r; b++) {
      const arr = this.grid.get(a * 100003 + b); if (!arr) continue;
      for (let q = 0; q < arr.length; q += 2) { const e = this.edges[arr[q]], i = arr[q + 1], d = (e.X[i] - x) ** 2 + (e.Z[i] - z) ** 2; if (d < m2) fn(e, i, Math.sqrt(d)); }
    }
  }
  /** Project onto an edge's polyline: {s, e (left +), x, z, psi, d} using a local search around sample i. */
  projectOnEdge(edge, x, z, i0 = null, win = 60) {
    let lo = 0, hi = edge.n - 1;
    if (i0 !== null) { lo = Math.max(0, i0 - win); hi = Math.min(edge.n - 1, i0 + win); }
    let best = lo, bd = Infinity;
    for (let i = lo; i <= hi; i++) { const d = (edge.X[i] - x) ** 2 + (edge.Z[i] - z) ** 2; if (d < bd) { bd = d; best = i; } }
    const a = Math.max(0, best - 1), b = Math.min(edge.n - 1, best + 1);
    let s = edge.S[best], px = edge.X[best], pz = edge.Z[best], bestD = bd;
    for (const [p, q] of [[a, best], [best, b]]) {
      const vx = edge.X[q] - edge.X[p], vz = edge.Z[q] - edge.Z[p], L2 = vx * vx + vz * vz; if (L2 < 1e-9) continue;
      const t = clamp(((x - edge.X[p]) * vx + (z - edge.Z[p]) * vz) / L2, 0, 1), cx = edge.X[p] + vx * t, cz = edge.Z[p] + vz * t, d = (x - cx) ** 2 + (z - cz) ** 2;
      if (d < bestD) { bestD = d; s = edge.S[p] + (edge.S[q] - edge.S[p]) * t; px = cx; pz = cz; }
    }
    const psi = edge.at(s).psi;
    return { s, x: px, z: pz, psi, d: Math.sqrt(bestD), e: (x - px) * Math.cos(psi) - (z - pz) * Math.sin(psi) };
  }
}

/** Limit the slope of an edge's height profile (forward / backward passes keep the shape and only trim the steep parts). */
function limitGrade(e, g) {
  for (let k = 0; k < 3; k++) {
    for (let i = 1; i < e.n; i++) { const ds = e.S[i] - e.S[i - 1]; e.Y[i] = clamp(e.Y[i], e.Y[i - 1] - g * ds, e.Y[i - 1] + g * ds); }
    for (let i = e.n - 2; i >= 0; i--) { const ds = e.S[i + 1] - e.S[i]; e.Y[i] = clamp(e.Y[i], e.Y[i + 1] - g * ds, e.Y[i + 1] + g * ds); }
  }
}
