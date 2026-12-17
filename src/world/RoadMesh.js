/**
 * Road geometry for one tile: asphalt, pavements, kerbs, shoulders, bridge decks and piers, barriers, guardrails, lane markings,
 * junction discs, roundabout islands, plus lists of street lamps, signs and collider boxes. THREE-free (typed arrays).
 * Lateral coordinate q is measured to the RIGHT of the direction of increasing arc length.
 */
import { Geo, hex } from './Geo.js';
import { TILE, tileOf } from './Settlements.js';
import { HALF } from './Terrain.js';

const C = {
  asphalt: hex(0x34373a), asphaltHw: hex(0x3a3d40), shoulder: hex(0x5d5a52), pave: hex(0x9b9892), kerb: hex(0xb2afa8), concrete: hex(0xa9a9a4), concreteD: hex(0x8b8c88),
  grass: hex(0x55703f), median: hex(0x4b6a38), rail: hex(0x9aa2a6), dirt: hex(0x6e5f48), islandRim: hex(0xbdb9b0), paint: hex(0xe8e8e2), pier: hex(0x9c9c97),
};
const wrapPi = (a) => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };

/** Which side bands each road type has: [q0, q1, yOffset, colour, drivable]. */
function bands(e) {
  const sp = e.spec, hw = sp.width / 2, out = [];
  switch (e.type) {
    case 'highway': {
      const a = 2, b = 2 + (sp.width - sp.median) / 2; // carriageway from the median to the outer shoulder
      for (const s of [1, -1]) {
        out.push([s > 0 ? a : -b, s > 0 ? b : -a, 0, C.asphaltHw, true]);
        out.push([s > 0 ? b : -b - 1.8, s > 0 ? b + 1.8 : -b, -0.03, C.shoulder, true]);
      }
      out.push([-2, 2, 0, C.median, true]);
      return out;
    }
    case 'arterial': out.push([-hw, hw, 0, C.asphalt, true], [-hw - sp.sidewalk, -hw, 0.14, C.pave, true], [hw, hw + sp.sidewalk, 0.14, C.pave, true]); return out;
    case 'street': out.push([-hw, hw, 0, C.asphalt, true]); if (!e.city) out.push([-hw - 2.2, -hw, 0.13, C.pave, true], [hw, hw + 2.2, 0.13, C.pave, true]); return out;
    case 'village': out.push([-hw, hw, 0, C.asphalt, true], [-hw - sp.sidewalk, -hw, 0.12, C.pave, true], [hw, hw + sp.sidewalk, 0.12, C.pave, true]); return out;
    case 'ring': out.push([-hw, hw, 0, C.asphalt, true], [hw, hw + 3, 0.15, C.pave, true], [-hw - 0.7, -hw, 0.15, C.kerb, true]); return out;
    default: out.push([-hw, hw, 0, C.asphalt, true], [-hw - sp.shoulder, -hw, -0.02, C.shoulder, true], [hw, hw + sp.shoulder, -0.02, C.shoulder, true]); return out;
  }
}
const outer = (e) => { let m = 0; for (const b of bands(e)) m = Math.max(m, Math.abs(b[0]), Math.abs(b[1])); return m; };

/** Sample indices to use for samples lo..hi: dense in curves, sparse on straights. */
function adaptive(e, lo, hi) {
  const out = [lo]; let i = lo;
  while (i < hi) {
    let st = 8; while (st > 1 && Math.abs(e.PSI[Math.min(e.n - 1, i + st)] - e.PSI[i]) > (st === 8 ? 0.012 : st === 4 ? 0.03 : 0.06)) st >>= 1;
    i = Math.min(hi, i + st); out.push(i);
  }
  return out;
}

export function buildRoadTile(net, terrain, tx, tz) {
  const G = { asphalt: new Geo(), mark: new Geo() }; G.struct = G.asphalt;
  const phys = { pos: [], idx: [] }, boxes = [], lamps = [], signs = [], zebras = [], piers = [];
  const x0 = tx * TILE - HALF, z0 = tz * TILE - HALF, inTile = (x, z) => x >= x0 && x < x0 + TILE && z >= z0 && z < z0 + TILE;
  const P = (e, i, q, dy = 0) => [e.X[i] - Math.cos(e.PSI[i]) * q, e.Y[i] + dy, e.Z[i] + Math.sin(e.PSI[i]) * q];
  const Pm = (e, s, q, dy = 0) => { const a = e.at(s); return [a.x - Math.cos(a.psi) * q, a.y + dy, a.z + Math.sin(a.psi) * q]; };
  const up = [0, 1, 0];

  // physics surface = same triangles as the drawn drivable bands
  const physStrip = (A, B) => { const base = phys.pos.length / 3; phys.pos.push(...A[0], ...A[1], ...B[0], ...B[1]); phys.idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2); };

  const clearance = (nd) => { if (nd.edges.length < 3 && nd.kind !== 'roundabout') return 2; let m = 0; for (const e of nd.edges) m = Math.max(m, e.spec.width / 2 + (e.spec.sidewalk ?? 0)); return m + 4; };

  for (const e of net.edges) {
    // find runs of samples inside this tile
    let i = 0;
    while (i < e.n) {
      if (!inTile(e.X[i], e.Z[i])) { i++; continue; }
      let j = i; while (j + 1 < e.n && inTile(e.X[j + 1], e.Z[j + 1])) j++;
      const lo = Math.max(0, i - 1), hi = Math.min(e.n - 1, j + 1), idx = adaptive(e, lo, hi);
      emitEdge(e, idx, lo, hi);
      i = j + 1;
    }
  }

  function emitEdge(e, idx, lo, hi) {
    const bs = bands(e), sp = e.spec, ao = outer(e);
    // ---- surface bands
    for (const [q0, q1, dy, col, drv] of bs) {
      let prev = null;
      const raised = dy > 0.05, sa = raised ? clearance(e.a) - 1 : -1, sb = raised ? e.length - (clearance(e.b) - 1) : 1e9;
      for (const k of idx) {
        if (raised && (e.S[k] < sa || e.S[k] > sb)) { prev = null; continue; } // pavements stop short of junctions
        const a = P(e, k, q0, dy), b = P(e, k, q1, dy);
        const va = G.asphalt.v(a[0], a[1], a[2], 0, 1, 0, col), vb = G.asphalt.v(b[0], b[1], b[2], 0, 1, 0, col);
        if (prev) { G.asphalt.quad(prev[0], prev[1], vb, va); if (drv) physStrip(prev[2], [a, b]); }
        prev = [va, vb, [a, b]];
      }
      // kerb wall on raised bands
      if (dy > 0.05) for (let m = 1; m < idx.length; m++) for (const q of [q0, q1]) {
        if (e.S[idx[m - 1]] < sa || e.S[idx[m]] > sb) continue;
        if (Math.abs(q) !== Math.min(Math.abs(q0), Math.abs(q1))) continue;
        const A = P(e, idx[m - 1], q, dy), B = P(e, idx[m], q, dy), A0 = P(e, idx[m - 1], q, 0), B0 = P(e, idx[m], q, 0);
        const flip = q > 0 ? 1 : -1; if (flip > 0) G.asphalt.face(A0, B0, B, A, C.kerb); else G.asphalt.face(B0, A0, A, B, C.kerb);
      }
    }
    // ---- skirt hiding the cut between road and ground
    for (const sgn of [1, -1]) for (let m = 1; m < idx.length; m++) {
      if (e.elev[idx[m]] || e.elev[idx[m - 1]]) continue;
      const q = sgn * ao, A = P(e, idx[m - 1], q, -0.02), B = P(e, idx[m], q, -0.02), A1 = P(e, idx[m - 1], q, -0.55), B1 = P(e, idx[m], q, -0.55);
      if (sgn > 0) G.asphalt.face(A1, B1, B, A, C.dirt); else G.asphalt.face(B1, A1, A, B, C.dirt);
    }
    // ---- bridge deck: fascia, underside, parapets, piers
    for (let m = 1; m < idx.length; m++) {
      const ia = idx[m - 1], ib = idx[m]; if (!e.elev[ia] || !e.elev[ib]) continue;
      for (const sgn of [1, -1]) {
        const q = sgn * ao, A = P(e, ia, q, 0), B = P(e, ib, q, 0), A1 = P(e, ia, q, -1.0), B1 = P(e, ib, q, -1.0);
        if (sgn > 0) G.struct.face(A1, B1, B, A, C.concrete); else G.struct.face(B1, A1, A, B, C.concrete);
        // parapet
        const Ah = P(e, ia, q, 0.95), Bh = P(e, ib, q, 0.95), qi = sgn * (ao - 0.4), Ai = P(e, ia, qi, 0.95), Bi = P(e, ib, qi, 0.95), Aib = P(e, ia, qi, 0), Bib = P(e, ib, qi, 0);
        if (sgn > 0) { G.struct.face(A, B, Bh, Ah, C.concreteD); G.struct.face(Ah, Bh, Bi, Ai, C.concrete); G.struct.face(Ai, Bi, Bib, Aib, C.concreteD); }
        else { G.struct.face(B, A, Ah, Bh, C.concreteD); G.struct.face(Bh, Ah, Ai, Bi, C.concrete); G.struct.face(Bi, Ai, Aib, Bib, C.concreteD); }
      }
      const L = P(e, ia, -ao, -1.0), R = P(e, ia, ao, -1.0), L2 = P(e, ib, -ao, -1.0), R2 = P(e, ib, ao, -1.0);
      G.struct.face(L, L2, R2, R, C.concreteD);
      if (m % 3 === 0 || idx.length < 5) { // barrier collider every few samples
        for (const sgn of [1, -1]) { const A = Pm(e, e.S[ia], sgn * (ao - 0.2), 0.5), B = Pm(e, e.S[ib], sgn * (ao - 0.2), 0.5); boxes.push(boxBetween(A, B, 0.25, 0.5)); }
      }
    }
    // piers: every ~26 m inside elevated spans, down to the ground
    for (let s = Math.ceil(e.S[idx[0]] / 26) * 26; s < e.S[idx[idx.length - 1]]; s += 26) {
      const k = e.idx(s); if (!e.elev[k]) continue;
      const a = e.at(s), hw = sp.width / 2;
      for (const q of [-hw * 0.6, hw * 0.6]) { const x = a.x - Math.cos(a.psi) * q, z = a.z + Math.sin(a.psi) * q; if (inTile(x, z)) piers.push({ x, z, y1: a.y - 1.0, y0: terrain.heightAt(x, z) - 1.0, psi: a.psi, w: 1.6, d: 2.4 }); }
    }
    // ---- highway median barrier and outer guard rails (not on bridges: they have parapets)
    if (e.type === 'highway') {
      for (let m = 1; m < idx.length; m++) {
        if (e.elev[idx[m]] || e.elev[idx[m - 1]]) continue;
        const ia = idx[m - 1], ib = idx[m];
        const A = P(e, ia, -0.3, 0.85), B = P(e, ib, -0.3, 0.85), A2 = P(e, ia, 0.3, 0.85), B2 = P(e, ib, 0.3, 0.85), A0 = P(e, ia, -0.3, 0), B0 = P(e, ib, -0.3, 0), A02 = P(e, ia, 0.3, 0), B02 = P(e, ib, 0.3, 0);
        G.struct.face(A2, B2, B, A, C.concrete); G.struct.face(B0, A0, A, B, C.concreteD); G.struct.face(A02, B02, B2, A2, C.concreteD);
        for (const sgn of [1, -1]) {
          const q = sgn * (ao + 0.7), r0 = P(e, ia, q, 0.45), r1 = P(e, ib, q, 0.45), t0 = P(e, ia, q, 0.8), t1 = P(e, ib, q, 0.8);
          if (sgn > 0) { G.struct.face(r0, r1, t1, t0, C.rail); G.struct.face(P(e, ib, q + 0.05, 0.45), P(e, ia, q + 0.05, 0.45), P(e, ia, q + 0.05, 0.8), P(e, ib, q + 0.05, 0.8), C.rail); }
          else { G.struct.face(r1, r0, t0, t1, C.rail); G.struct.face(P(e, ia, q - 0.05, 0.45), P(e, ib, q - 0.05, 0.45), P(e, ib, q - 0.05, 0.8), P(e, ia, q - 0.05, 0.8), C.rail); }
        }
        if (m % 2 === 0) {
          boxes.push(boxBetween(Pm(e, e.S[ia], 0, 0.45), Pm(e, e.S[ib], 0, 0.45), 0.3, 0.45));
          for (const sgn of [1, -1]) boxes.push(boxBetween(Pm(e, e.S[ia], sgn * (ao + 0.7), 0.5), Pm(e, e.S[ib], sgn * (ao + 0.7), 0.5), 0.12, 0.5));
        }
      }
    }
    // ---- lane markings
    if (!e.noMarks) markings(e, idx);
  }

  function boxBetween(A, B, hw, hh) {
    const dx = B[0] - A[0], dz = B[2] - A[2], len = Math.hypot(dx, dz) / 2 + 0.05;
    return { x: (A[0] + B[0]) / 2, y: (A[1] + B[1]) / 2, z: (A[2] + B[2]) / 2, hx: hw, hy: hh, hz: len, ry: Math.atan2(dx, dz) };
  }

  /** Paint strip at lateral q (width w) between arc lengths s0 and s1 (solid) or dashed (on/off). */
  function line(e, q, w, s0, s1, on = 0, off = 0) {
    const emitSeg = (a, b) => {
      const n = Math.max(1, Math.ceil((b - a) / 3)); let prev = null;
      for (let k = 0; k <= n; k++) {
        const s = a + ((b - a) * k) / n, p0 = Pm(e, s, q - w / 2, 0.012), p1 = Pm(e, s, q + w / 2, 0.012);
        if (!inTile(p0[0], p0[2]) && !inTile(p1[0], p1[2])) { prev = null; continue; }
        const v0 = G.mark.v(p0[0], p0[1], p0[2], 0, 1, 0, C.paint), v1 = G.mark.v(p1[0], p1[1], p1[2], 0, 1, 0, C.paint);
        if (prev) G.mark.quad(prev[0], prev[1], v1, v0); prev = [v0, v1];
      }
    };
    if (!on) { emitSeg(s0, s1); return; }
    for (let s = s0 + ((((-s0) % (on + off)) + (on + off)) % (on + off)); s < s1; s += on + off) { const a = Math.max(s, s0), b = Math.min(s + on, s1); if (b - a > 0.2) { const mid = Pm(e, (a + b) / 2, q, 0); if (inTile(mid[0], mid[2])) emitSeg(a, b); } }
  }
  function markings(e, idx) {
    const sp = e.spec, hw = sp.width / 2, ca = clearance(e.a) + 0.5, cb = clearance(e.b) + 0.5;
    const s0 = Math.max(e.S[idx[0]], ca, 0), s1 = Math.min(e.S[idx[idx.length - 1]], e.length - cb);
    if (s1 - s0 < 2) return;
    // skip elevated spans for dashes? Markings continue over bridges, they sit on the deck.
    switch (e.type) {
      case 'street': line(e, 0, 0.14, s0, s1, 3, 9); break;
      case 'arterial': line(e, -0.12, 0.12, s0, s1); line(e, 0.12, 0.12, s0, s1); line(e, -3.5, 0.12, s0, s1, 3, 6); line(e, 3.5, 0.12, s0, s1, 3, 6); line(e, -hw + 0.3, 0.14, s0, s1); line(e, hw - 0.3, 0.14, s0, s1); break;
      case 'rural': line(e, 0, 0.12, s0, s1, 3, 9); line(e, -hw + 0.3, 0.12, s0, s1); line(e, hw - 0.3, 0.12, s0, s1); break;
      case 'village': line(e, 0, 0.12, s0, s1, 2, 6); break;
      case 'highway': for (const sgn of [1, -1]) { line(e, sgn * 2.35, 0.2, s0, s1); line(e, sgn * 5.75, 0.15, s0, s1, 3, 9); line(e, sgn * 9.45, 0.2, s0, s1); } break;
      case 'ramp': line(e, -hw + 0.4, 0.14, Math.max(s0, 18), Math.min(s1, e.length - 18)); line(e, hw - 0.4, 0.14, Math.max(s0, 18), Math.min(s1, e.length - 18)); break;
      case 'ring': line(e, 0, 0.12, s0, s1, 1.2, 3); break;
      default: break;
    }
  }

  // ---- junction discs, roundabout islands, zebra crossings, lamps, signs ------------------------------------------------------------------------
  const ringsDone = new Set();
  for (const nd of net.nodes) {
    if (!inTile(nd.x, nd.z)) continue;
    if (nd.kind === 'junction' && nd.edges.length >= 3) {
      let m = 0, ty = null; for (const e of nd.edges) { m = Math.max(m, e.spec.width / 2); ty = ty ?? e; }
      const R = m + 1.2, n = 18, c = G.asphalt.v(nd.x, nd.y + 0.004, nd.z, 0, 1, 0, C.asphalt);
      const ring = []; for (let k = 0; k < n; k++) { const a = (k / n) * Math.PI * 2; ring.push(G.asphalt.v(nd.x + Math.cos(a) * R, nd.y + 0.004, nd.z + Math.sin(a) * R, 0, 1, 0, C.asphalt)); }
      for (let k = 0; k < n; k++) { G.asphalt.tri(c, ring[(k + 1) % n], ring[k]); phys.pos.push(nd.x, nd.y + 0.004, nd.z, nd.x + Math.cos(((k + 1) % n / n) * Math.PI * 2) * R, nd.y + 0.004, nd.z + Math.sin(((k + 1) % n / n) * Math.PI * 2) * R, nd.x + Math.cos((k / n) * Math.PI * 2) * R, nd.y + 0.004, nd.z + Math.sin((k / n) * Math.PI * 2) * R); const b0 = phys.pos.length / 3 - 3; phys.idx.push(b0, b0 + 1, b0 + 2); }
      // zebra crossings on city / suburb streets
      for (const e of nd.edges) {
        if (e.type !== 'street' && e.type !== 'arterial') continue;
        const at = e.a === nd ? 1 : -1, sz = clearance(nd) - 2.2; if (sz < 4 || sz > e.length - 6) continue;
        const sc = at > 0 ? sz : e.length - sz, hwE = e.spec.width / 2;
        for (let qq = -hwE + 1.0; qq <= hwE - 1.0; qq += 1.2) { const a = Pm(e, sc - 1.5, qq - 0.3, 0.013), b = Pm(e, sc - 1.5, qq + 0.3, 0.013), c2 = Pm(e, sc + 1.5, qq + 0.3, 0.013), d = Pm(e, sc + 1.5, qq - 0.3, 0.013); if (inTile(a[0], a[2])) G.mark.face(a, d, c2, b, C.paint); }
      }
    }
    if (nd.kind === 'roundabout') { // zebra on each arm leaving the ring
      for (const e of nd.edges) {
        if (e.type === 'ring' || e.type === 'ramp') continue;
        const at = e.a === nd ? 1 : -1, sc = at > 0 ? 12 : e.length - 12, hwE = e.spec.width / 2;
        for (let qq = -hwE + 1.0; qq <= hwE - 1.0; qq += 1.2) { const a = Pm(e, sc - 1.5, qq - 0.3, 0.013), b = Pm(e, sc - 1.5, qq + 0.3, 0.013), c2 = Pm(e, sc + 1.5, qq + 0.3, 0.013), d = Pm(e, sc + 1.5, qq - 0.3, 0.013); G.mark.face(a, d, c2, b, C.paint); }
      }
    }
  }
  for (const e of net.edges) {
    if (!e.roundabout || !e.island) continue; const key = `${e.island.cx},${e.island.cz}`;
    if (ringsDone.has(key) || !inTile(e.island.cx, e.island.cz)) continue; ringsDone.add(key);
    const { cx, cz, R } = e.island, y = e.a.y, rin = R - 4.5 - 0.7, n = 40;
    const rim = [], cen = G.asphalt.v(cx, y + 0.22, cz, 0, 1, 0, C.grass);
    for (let k = 0; k < n; k++) { const a = (k / n) * Math.PI * 2; rim.push([Math.cos(a), Math.sin(a)]); }
    const vin = rim.map(([c, s]) => G.asphalt.v(cx + c * (rin - 0.5), y + 0.22, cz + s * (rin - 0.5), 0, 1, 0, C.grass));
    const vrt = rim.map(([c, s]) => G.asphalt.v(cx + c * rin, y + 0.22, cz + s * rin, 0, 1, 0, C.kerb)), vrb = rim.map(([c, s]) => G.asphalt.v(cx + c * rin, y + 0.0, cz + s * rin, c, 0, s, C.kerb));
    for (let k = 0; k < n; k++) { const k1 = (k + 1) % n; G.asphalt.tri(cen, vin[k1], vin[k]); G.asphalt.quad(vin[k], vin[k1], vrt[k1], vrt[k]); G.asphalt.quad(vrt[k], vrt[k1], vrb[k1], vrb[k]); }
    boxes.push({ cyl: true, x: cx, y: y + 0.1, z: cz, r: rin, hy: 0.12 });
  }

  // ---- street lamps and speed-limit signs ----------------------------------------------------------------------------------------------------------
  for (const e of net.edges) {
    const mode = e.lamps ?? (e.city ? 'city' : e.type === 'arterial' ? 'both' : e.type === 'village' ? 'one' : e.type === 'street' ? 'one' : e.type === 'highway' ? 'median' : null);
    if (mode) {
      const step = mode === 'median' ? 48 : mode === 'ring' ? 22 : mode === 'one' ? 46 : mode === 'city' ? 44 : 38, hwL = e.spec.width / 2 + (e.spec.sidewalk ?? 0.8) - 0.6;
      for (let s = 18, k = 0; s < e.length - 14; s += step, k++) {
        const a = e.at(s); if (e.elev[e.idx(s)]) continue; if (!inTile(a.x, a.z)) continue;
        if (e.city && (clearance(e.a) > 5 && s < clearance(e.a) || clearance(e.b) > 5 && s > e.length - clearance(e.b))) continue;
        if (mode === 'median') lamps.push({ x: a.x, y: a.y + 0.85, z: a.z, ax: -Math.cos(a.psi), az: Math.sin(a.psi), arms: 2, h: 10, reach: 3.2 });
        else if (mode === 'both') { const sg = k % 2 ? 1 : -1; lamps.push({ x: a.x - Math.cos(a.psi) * hwL * sg, z: a.z + Math.sin(a.psi) * hwL * sg, y: a.y + 0.14, ax: Math.cos(a.psi) * sg, az: -Math.sin(a.psi) * sg, arms: 1, h: 8.5, reach: 1.8 }); }
        else if (mode === 'ring') { lamps.push({ x: a.x - Math.cos(a.psi) * (hwL + 0.4), z: a.z + Math.sin(a.psi) * (hwL + 0.4), y: a.y + 0.15, ax: Math.cos(a.psi), az: -Math.sin(a.psi), arms: 1, h: 8, reach: 1.6 }); }
        else { const sg = k % 2 ? 1 : -1, qq = e.city ? sg * (e.spec.width / 2 + 0.7) : sg * hwL; lamps.push({ x: a.x - Math.cos(a.psi) * qq, z: a.z + Math.sin(a.psi) * qq, y: a.y + (e.city ? 0.15 : 0.12), ax: Math.cos(a.psi) * sg, az: -Math.sin(a.psi) * sg, arms: 1, h: 7.5, reach: 1.4 }); }
      }
    }
    if (e.city || e.roundabout || e.type === 'service' && false) continue;
    for (const [s, dir] of [[16, 1], [e.length - 16, -1]]) {
      const a = e.at(s); if (!inTile(a.x, a.z) || e.elev[e.idx(s)]) continue; if (e.length < 80) continue;
      const q = dir > 0 ? e.spec.width / 2 + (e.spec.sidewalk ?? 0) + (e.spec.shoulder ?? 0) + 1.6 : -(e.spec.width / 2 + (e.spec.sidewalk ?? 0) + (e.spec.shoulder ?? 0) + 1.6) - (e.type === 'highway' ? 1.5 : 0);
      if (e.type === 'highway' && dir < 0) { /* westbound sign on the opposite side */ }
      signs.push({ x: a.x - Math.cos(a.psi) * q, z: a.z + Math.sin(a.psi) * q, y: a.y, psi: dir > 0 ? a.psi : a.psi + Math.PI, val: e.limit });
    }
  }
  const out = { asphalt: G.asphalt, mark: G.mark, phys, boxes, lamps, signs, piers, empty: G.asphalt.empty && G.mark.empty };
  void wrapPi; void tileOf; void zebras; void up;
  return out;
}
