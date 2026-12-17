/**
 * The Route 12 region (about 4.8 x 4.8 km): a city with a street grid, suburbs, a ring road with four roundabouts, a dual-carriageway
 * highway (A12) with a roundabout interchange and overpass, rural roads, four villages, an industrial park, a river and a lake.
 * Written in map coordinates (E metres east of the centre, N metres north) and converted with W(): world x = -E, z = N.
 */
import { RoadNet, hermite } from './RoadNet.js';

export const W = (e, n) => [-e, n];
export const REGION = { half: 2400, cityLines: [-420, -280, -140, 0, 140, 280, 420], ringR: 750, suburbR: 640, roundR: 26 };
export const WATER_LEVEL = -2.2;
export const RIVER = { half: 22, pts: [[2400, 1700], [1800, 1100], [1350, 600], [1100, 150], [1085, -400], [1250, -1000], [1250, -1500], [1000, -1900], [600, -2400]].map(([e, n]) => W(e, n)) };
RIVER.line = hermite(RIVER.pts, { step: 12 });
export function riverDistance(x, z) {
  const P = RIVER.line; let best = 1e18;
  for (let i = 0; i < P.length - 1; i++) { const ax = P[i][0], az = P[i][1], vx = P[i + 1][0] - ax, vz = P[i + 1][1] - az, t = Math.max(0, Math.min(1, ((x - ax) * vx + (z - az) * vz) / (vx * vx + vz * vz || 1))); const d = (x - ax - vx * t) ** 2 + (z - az - vz * t) ** 2; if (d < best) best = d; }
  return Math.sqrt(best);
}
export const LAKE = (() => { const [x, z] = W(1900, -350); return { x, z, r: 235 }; })();

export const PLACES = [
  { id: 'city', name: 'Route 12 City', ...(() => { const [x, z] = W(0, 0); return { x, z }; })(), r: 600, kind: 'city' },
  { id: 'zielonka', name: 'Zielonka', ...(() => { const [x, z] = W(-1700, 120); return { x, z }; })(), r: 170, kind: 'village' },
  { id: 'gorki', name: 'Górki', ...(() => { const [x, z] = W(-2100, 1000); return { x, z }; })(), r: 150, kind: 'village' },
  { id: 'wzgorze', name: 'Wzgórze', ...(() => { const [x, z] = W(100, 2220); return { x, z }; })(), r: 170, kind: 'village' },
  { id: 'jeziorno', name: 'Jeziorno', ...(() => { const [x, z] = W(1760, 200); return { x, z }; })(), r: 180, kind: 'village' },
  { id: 'brzeziny', name: 'Brzeziny', ...(() => { const [x, z] = W(30, -2180); return { x, z }; })(), r: 150, kind: 'village' },
  { id: 'industry', name: 'Industrial Park', ...(() => { const [x, z] = W(0, -950); return { x, z }; })(), r: 330, kind: 'industry' },
];

const STREETS_X = ['ul. Długa', 'ul. Polna', 'ul. Kwiatowa', 'Aleja Główna', 'ul. Ogrodowa', 'ul. Leśna', 'ul. Szkolna'];
const STREETS_Z = ['ul. Słoneczna', 'ul. Krótka', 'ul. Parkowa', 'ul. Rynek', 'ul. Kolejowa', 'ul. Mostowa', 'ul. Wiosenna'];

/** @returns {{net: RoadNet, interchange: object}} */
export function buildRegionNet() {
  const net = new RoadNet();
  const L = REGION.cityLines, RR = REGION.roundR, PI = Math.PI;

  // ---- city grid ----------------------------------------------------------------------------------------------
  const gn = (i, j) => net.node(L[i], L[j]);
  for (let i = 0; i < L.length; i++) for (let j = 0; j < L.length - 1; j++) {
    net.road('street', STREETS_X[i], gn(i, j), gn(i, j + 1), [], { city: true, straight: true });
    net.road('street', STREETS_Z[i], gn(j, i), gn(j + 1, i), [], { city: true, straight: true });
  }

  // ---- ring road roundabouts --------------------------------------------------------------------------------------
  const RN = net.roundabout('Obwodnica', 0, 750, RR, [PI, 0, PI / 2, -PI / 2], { city: true });
  const RS = net.roundabout('Obwodnica', 0, -750, RR, [0, PI, PI / 2, -PI / 2], { city: true });
  const RW = net.roundabout('Obwodnica', 750, 0, RR, [-PI / 2, PI / 2, 0, PI], { city: true });
  const RE = net.roundabout('Obwodnica', -750, 0, RR, [PI / 2, -PI / 2, 0, PI], { city: true });
  const rd = 750 * Math.SQRT1_2;
  net.road('arterial', 'Obwodnica', RN.at(PI / 2), RW.at(0), [[rd, rd]], { tanA: PI / 2, tanB: PI, lamps: 'both' });
  net.road('arterial', 'Obwodnica', RW.at(PI), RS.at(PI / 2), [[rd, -rd]], { tanA: PI, tanB: -PI / 2, lamps: 'both' });
  net.road('arterial', 'Obwodnica', RS.at(-PI / 2), RE.at(PI), [[-rd, -rd]], { tanA: -PI / 2, tanB: 0, lamps: 'both' });
  net.road('arterial', 'Obwodnica', RE.at(0), RN.at(-PI / 2), [[-rd, rd]], { tanA: 0, tanB: PI / 2, lamps: 'both' });

  // ---- suburbs: a street circle fed by the extended grid lines ---------------------------------------------------------
  const SR = REGION.suburbR, ext = [-280, -140, 0, 140, 280];
  const circ = []; // nodes on the suburb circle with their angle
  const addCirc = (x, z) => { const n = net.node(x, z); circ.push({ n, ang: Math.atan2(z, -x) }); return n; };
  for (const a of ext) {
    const t = Math.sqrt(SR * SR - a * a), ia = L.indexOf(a);
    // north-south lines (x = a)
    const nN = addCirc(a, t), nS = addCirc(a, -t), nW = addCirc(t, a), nE = addCirc(-t, a);
    const typ = a === 0 ? 'arterial' : 'street';
    net.road(typ, STREETS_X[ia], gn(ia, 6), nN, [], { straight: true }); net.road(typ, STREETS_X[ia], gn(ia, 0), nS, [], { straight: true });
    net.road(typ, STREETS_Z[ia], gn(6, ia), nW, [], { straight: true }); net.road(typ, STREETS_Z[ia], gn(0, ia), nE, [], { straight: true });
  }
  // radials from the suburb circle to the ring roundabouts
  net.road('arterial', 'Aleja Główna', net.node(0, SR), RN.at(PI), [], { straight: true }); net.road('arterial', 'Aleja Główna', net.node(0, -SR), RS.at(0), [], { straight: true });
  net.road('arterial', 'ul. Rynek', net.node(SR, 0), RW.at(-PI / 2), [], { straight: true }); net.road('arterial', 'ul. Rynek', net.node(-SR, 0), RE.at(PI / 2), [], { straight: true });
  circ.sort((p, q) => p.ang - q.ang);
  for (let i = 0; i < circ.length; i++) {
    const A = circ[i], B = circ[(i + 1) % circ.length]; let a1 = B.ang; if (a1 <= A.ang) a1 += 2 * PI;
    const pts = []; const n = Math.max(2, Math.ceil(((a1 - A.ang) * SR) / 2));
    for (let k = 0; k <= n; k++) { const a = A.ang + ((a1 - A.ang) * k) / n; pts.push([-SR * Math.cos(a), SR * Math.sin(a)]); }
    net.addPoly('street', 'Okrężna', A.n, B.n, pts, { tags: { suburb: true } });
  }

  // ---- the road to the highway + industrial park ----------------------------------------------------------------------------------
  const IN = net.roundabout('Węzeł Północ', 0, -1110, RR, [0, PI, PI / 2, -PI / 2]);
  const IS = net.roundabout('Węzeł Południe', 0, -1490, RR, [0, PI, PI / 2, -PI / 2]);
  const J = net.node(0, -950);
  net.road('arterial', 'DK 12', RS.at(PI), J, [], { straight: true, lamps: 'both' });
  net.road('arterial', 'DK 12', J, IN.at(0), [], { straight: true, lamps: 'both' });
  net.road('service', 'ul. Przemysłowa', J, net.node(-330, -950), [[-150, -950]].map(([e, n]) => W(e, n)), { straight: false, tags: { industrial: true } });
  net.road('service', 'ul. Magazynowa', J, net.node(330, -950), [[150, -950]].map(([e, n]) => W(e, n)), { tags: { industrial: true } });

  // ---- highway A12 -----------------------------------------------------------------------------------------------------------------------------------
  const hwPts = [[-2400, -980], [-1800, -1180], [-1100, -1285], [-700, -1300], [0, -1300], [700, -1300], [1100, -1275], [1800, -1130], [2400, -1250]].map(([e, n]) => W(e, n));
  const hwDense = hermite(hwPts, { step: 1 });
  const W1 = net.node(...W(-520, -1300)), E1 = net.node(...W(520, -1300));
  const cut = (poly, x) => { let k = 0, bd = 1e9; poly.forEach((p, i) => { const d = Math.abs(p[0] - x); if (d < bd) { bd = d; k = i; } }); return k; };
  const k1 = cut(hwDense, W1.x), k2 = cut(hwDense, E1.x);
  // eastbound (+) runs toward -X; nodes: far west end, W1, E1, far east end
  const hwA = net.node(...hwPts[0]), hwB = net.node(...hwPts[hwPts.length - 1]);
  hwA.kind = hwB.kind = 'end';
  const Hw1 = net.addPoly('highway', 'A12', hwA, W1, hwDense.slice(0, k1 + 1), { lamps: 'median', tags: { name2: 'Autostrada A12' } });
  const Hw2 = net.addPoly('highway', 'A12', W1, E1, hwDense.slice(k1, k2 + 1), { lamps: 'median' });
  const Hw3 = net.addPoly('highway', 'A12', E1, hwB, hwDense.slice(k2), { lamps: 'median' });
  // interchange ramps (one-way)
  const laneZ = 7.6;
  const T = -PI / 2; // eastbound heading (toward -X)
  const R1 = net.road('ramp', 'zjazd A12', W1, IS.at(PI / 2), [], { tanA: T, tanB: T, pa: [W1.x, -1300 - laneZ] });
  const R2 = net.road('ramp', 'wjazd A12', IS.at(-PI / 2), E1, [], { tanA: T, tanB: T, pb: [E1.x, -1300 - laneZ] });
  const R3 = net.road('ramp', 'zjazd A12', E1, IN.at(-PI / 2), [], { tanA: PI / 2, tanB: PI / 2, pa: [E1.x, -1300 + laneZ] });
  const R4 = net.road('ramp', 'wjazd A12', IN.at(PI / 2), W1, [], { tanA: PI / 2, tanB: PI / 2, pb: [W1.x, -1300 + laneZ] });
  // turn rules at the highway junction nodes
  const de = RoadNet.de;
  net.restrict(W1, R1, [[de(Hw1, 1), de(R1, 1)]]); net.restrict(W1, R4, [[de(R4, 1), de(Hw1, -1)]]);
  net.restrict(E1, R2, [[de(R2, 1), de(Hw3, 1)]]); net.restrict(E1, R3, [[de(Hw3, -1), de(R3, 1)]]);
  // the overpass between the two roundabouts
  const deck = net.road('arterial', 'DK 12', IN.at(PI), IS.at(0), [], { straight: true, lamps: 'both' });
  const hwMid = Hw2;
  net.lift(deck, deck.length / 2, 30, (y) => hwMid.at(hwMid.length / 2).y + 6.4 - y, 150, 'overpass');
  // country road south to Brzeziny
  const bz = net.road('rural', 'DW 713', IS.at(PI), net.node(...W(30, -2180)), [W(-30, -1750), W(60, -2000)], { tanA: PI });
  net.road('rural', 'DW 713', net.node(...W(30, -2180)), net.node(...W(0, -2380)), [W(15, -2300)], {});
  void bz;

  // ---- rural roads and villages -------------------------------------------------------------------------------------------------------------------
  const vn = (e, n, o) => net.node(...W(e, n), o);
  // west: ring -> Zielonka -> Gorki -> hills -> Wzgorze
  const zA = vn(-1620, 110), zB = vn(-1790, 135), gA = vn(-2090, 880), gB = vn(-2110, 1110), wA = vn(-300, 2200), wB = vn(100, 2220);
  const wC = vn(300, 2230);
  net.road('rural', 'DW 712', RW.at(PI / 2), zA, [W(-1100, -30), W(-1400, 60)], { tanA: PI / 2 });
  net.road('village', 'ul. Główna', zA, zB, [W(-1700, 125)], { tags: { village: 'zielonka' } });
  net.road('rural', 'DW 712', zB, gA, [W(-1950, 280), W(-2050, 600)], {});
  net.road('village', 'ul. Główna', gA, gB, [W(-2105, 1000)], { tags: { village: 'gorki' } });
  net.road('rural', 'DW 712', gB, wA, [W(-1900, 1500), W(-1500, 1850), W(-900, 2060)], {});
  net.road('village', 'ul. Kościelna', wA, wB, [W(-100, 2215)], { tags: { village: 'wzgorze' } });
  net.road('village', 'ul. Kościelna', wB, wC, [], { tags: { village: 'wzgorze' }, straight: true });
  // north: ring -> Wzgorze
  net.road('rural', 'DW 714', RN.at(0), wB, [W(-60, 1100), W(-20, 1500), W(80, 1900)], { tanA: 0 });
  // east: ring -> river bridge -> Jeziorno
  const jA = vn(1650, 190), jB = vn(1900, 210);
  const r3 = net.road('rural', 'DW 715', RE.at(-PI / 2), jA, [W(1000, 40), W(1250, 120), W(1450, 170)], { tanA: -PI / 2 });
  net.road('village', 'ul. Nadjeziorna', jA, jB, [W(1760, 200)], { tags: { village: 'jeziorno' } });
  const jEnd = vn(2350, 330);
  net.road('rural', 'DW 715', jB, jEnd, [W(2150, 260)], {});
  jEnd.kind = 'end';

  for (const e of [r3, Hw3]) { // bridges over the river
    let bi = 0, bd = 1e9; for (let i = 0; i < e.n; i += 2) { const d = riverDistance(e.X[i], e.Z[i]); if (d < bd) { bd = d; bi = i; } }
    if (bd < RIVER.half) net.lift(e, e.S[bi], RIVER.half + 16, (y) => Math.max(0, WATER_LEVEL + 5.6 - y), e === Hw3 ? 140 : 80, 'bridge');
  }
  return { net, rings: { RN, RS, RW, RE, IN, IS }, edges: { Hw1, Hw2, Hw3, R1, R2, R3, R4, deck }, nodes: { W1, E1 } };
}
