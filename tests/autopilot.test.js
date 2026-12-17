import test from 'node:test';
import assert from 'node:assert/strict';
import { makeRig, DT } from './vehicleHarness.js';
import { Autopilot, AP_MODES, AP_ORDER, planRoute, speedProfile, brakeForDecel } from '../src/vehicle/Autopilot.js';
import { buildRegionNet } from '../src/world/Layout.js';
import { Terrain } from '../src/world/Terrain.js';
import { BUS } from '../src/bus/BusSpec.js';

const TOWN = buildRegionNet().net; new Terrain(TOWN); // the real road graph (Terrain computes the road heights and the spatial index)
const onRoad = (x, z) => { let ok = false; TOWN.within(x, z, 20, (e, i, d) => { if (d <= e.spec.width / 2 + 0.3) ok = true; }); if (!ok) for (const nd of TOWN.nodes) if (Math.hypot(nd.x - x, nd.z - z) < 26 && nd.edges.length >= 3) ok = true; return ok; };
const start = { x: -3.2, z: -240, heading: 0, speed: 0 };

test('planner: every path point stays on the road, curvature stays inside the steering lock, across city, ring, village, ramp and highway', () => {
  const cases = [[{ x: -280, z: 140 }, 'normal'], [{ x: 280, z: 140 }, 'sport'], [{ x: -720, z: 5 }, 'normal'], [{ x: 1700, z: 125 }, 'relaxed'], [{ x: -1000, z: -1297 }, 'normal'], [{ x: -3, z: -400 }, 'grandma']];
  for (const [dest, mode] of cases) {
    const r = planRoute(start, dest, TOWN, AP_MODES[mode]); assert.ok(r.ok, `${JSON.stringify(dest)}: ${r.reason}`);
    const P = r.path;
    for (let i = 0; i < P.n; i++) assert.ok(onRoad(P.x[i], P.z[i]), `${JSON.stringify(dest)} point ${i} (${P.x[i].toFixed(1)}, ${P.z[i].toFixed(1)}) is off the road`);
    let maxK = 0; for (let i = 0; i < P.n; i++) maxK = Math.max(maxK, Math.abs(P.kappa[i]));
    assert.ok(maxK < 1 / 6.0, `${JSON.stringify(dest)}: tightest curvature radius ${1 / maxK} must stay inside the steering lock`);
    for (let i = 1; i < P.n; i++) assert.ok(Math.abs(P.kappa[i] - P.kappa[i - 1]) < 0.06, `${JSON.stringify(dest)}: curvature jump at ${i}`);
    assert.ok(P.distanceToDest < 8, `${JSON.stringify(dest)}: stops ${P.distanceToDest} m from the destination`);
  }
});

test('planner: a destination behind the bus is reached by going around, never by a U-turn on a street', () => {
  const r = planRoute({ x: -3.2, z: -100, heading: 0, speed: 0 }, { x: -3.2, z: -240 }, TOWN, AP_MODES.normal); assert.ok(r.ok);
  assert.ok(r.path.corners >= 3 && r.path.corners <= 12, `corners ${r.path.corners}`);
  assert.ok(r.path.endS > 400 && r.path.endS < 1800, `length ${r.path.endS}`);
});

test('planner: no route from off the road, and a clear message', () => {
  const r = planRoute({ x: 70, z: 70, heading: 0 }, { x: 0, z: 0 }, TOWN, AP_MODES.normal);
  assert.equal(r.ok, false); assert.match(r.reason, /road/);
});

test('speed profile: respects the lateral limit and stops at the end; modes are strictly faster in order', () => {
  const cap = { mass: BUS.mass * 1.1, powerW: 337000, mu: 0.9 };
  const times = [];
  for (const id of AP_ORDER) {
    const m = AP_MODES[id], r = planRoute(start, { x: 1700, z: 125 }, TOWN, m); assert.ok(r.ok);
    const v = speedProfile(r.path, m, 0, cap); let t = 0, lat = 0;
    for (let i = 0; i < r.path.n - 1; i++) { const vm = Math.max(0.3, (v[i] + v[i + 1]) / 2); t += r.path.ds / vm; lat = Math.max(lat, v[i] * v[i] * Math.abs(r.path.kappa[i])); assert.ok(v[i] <= m.vmax + 1e-6); }
    assert.ok(lat <= m.aLat * 1.05, `${id}: lateral accel ${lat.toFixed(2)} limit ${m.aLat}`);
    assert.ok(v[r.path.n - 1] < 0.05, 'ends at standstill');
    times.push(t);
  }
  for (let i = 1; i < times.length; i++) assert.ok(times[i] < times[i - 1], `mode ${AP_ORDER[i]} should be faster than ${AP_ORDER[i - 1]}: ${times.map((x) => x.toFixed(0))}`);
});

test('brake model: decel from pedal is monotonic', () => { assert.ok(brakeForDecel(1) < brakeForDecel(3) && brakeForDecel(3) < brakeForDecel(6)); assert.ok(brakeForDecel(20) <= 1); });

async function drive(mode, dest, maxT = 300) {
  const rig = await makeRig({ position: { x: start.x, y: 0.6, z: start.z } });
  rig.startEngine();
  const ctrl = { anyDoorOpen: false, parking: true, say() {} };
  const ap = new Autopilot({ vehicle: rig.veh, pt: rig.pt, controls: ctrl, town: TOWN, getWaypoint: () => dest });
  ap.setMode(mode); const e = ap.engage(); assert.ok(e.ok, e.reason);
  let maxE = 0, maxLat = 0, maxRoll = 0; const t0 = rig.t;
  while (ap.active && rig.t - t0 < maxT) {
    const o = ap.update(DT); rig.veh.setInput({ throttle: o.throttle, brake: o.brake, steer: o.steer, parking: false }); rig.step(1);
    maxE = Math.max(maxE, Math.abs(ap.info.eCross)); maxLat = Math.max(maxLat, Math.abs(rig.veh.state.lateralG) * 9.81); maxRoll = Math.max(maxRoll, Math.abs(rig.veh.state.roll) * 57.3);
  }
  rig.veh.setInput({ throttle: 0, brake: 0.6, steer: 0 }); rig.run(2);
  const t = rig.veh.body.translation(), q = rig.veh.body.rotation(), fz = 1 - 2 * (q.x * q.x + q.y * q.y), fx = 2 * (q.x * q.z + q.w * q.y), hl = Math.hypot(fx, fz);
  const cx = t.x - (fx / hl) * BUS.cgZ, cz = t.z - (fz / hl) * BUS.cgZ; // body centre
  return { state: ap.state, time: rig.t - t0, err: Math.hypot(cx - ap.path.destCentre.x, cz - ap.path.destCentre.z), maxE, maxLat, maxRoll };
}

test('drive: Normal mode takes a turn and stops with the bus centre on the destination', async () => {
  const r = await drive('normal', { x: -280, z: 140 });
  console.log(`  normal: ${r.time.toFixed(0)} s, stop error ${(r.err * 100).toFixed(0)} cm, max path error ${(r.maxE * 100).toFixed(0)} cm, lateral ${r.maxLat.toFixed(1)} m/s2`);
  assert.equal(r.state, 'arrived'); assert.ok(r.err < 0.3, `stop error ${r.err}`); assert.ok(r.maxE < 0.6, `path error ${r.maxE}`); assert.ok(r.maxLat < 2.6, `lateral ${r.maxLat}`);
});

test('drive: Max Verstappen is much quicker than Grandma and still precise, smooth and upright', async () => {
  const dest = { x: 140, z: 0 };
  const g = await drive('grandma', dest), m = await drive('max', dest);
  console.log(`  grandma ${g.time.toFixed(0)} s (stop ${(g.err * 100).toFixed(0)} cm), max ${m.time.toFixed(0)} s (stop ${(m.err * 100).toFixed(0)} cm, path error ${(m.maxE * 100).toFixed(0)} cm, ${m.maxLat.toFixed(1)} m/s2, roll ${m.maxRoll.toFixed(1)} deg)`);
  assert.equal(g.state, 'arrived'); assert.equal(m.state, 'arrived');
  assert.ok(m.time < g.time * 0.65, 'max is far quicker'); assert.ok(m.err < 0.35 && g.err < 0.4); assert.ok(m.maxE < 0.8); assert.ok(m.maxLat < 6 && m.maxRoll < 6);
  assert.ok(g.maxLat < 1.2, `grandma lateral ${g.maxLat}`);
});

test('engage refuses sensibly: no destination, engine off, doors open', async () => {
  const rig = await makeRig({ position: { x: start.x, y: 0.6, z: start.z } });
  const ctrl = { anyDoorOpen: false, parking: true, say() {} }; let wp = null;
  const ap = new Autopilot({ vehicle: rig.veh, pt: rig.pt, controls: ctrl, town: TOWN, getWaypoint: () => wp });
  assert.match(ap.engage().reason, /destination/); wp = { x: 0, z: 100 };
  assert.match(ap.engage().reason, /engine/); rig.startEngine();
  ctrl.anyDoorOpen = true; assert.match(ap.engage().reason, /doors/);
  ctrl.anyDoorOpen = false; assert.equal(ap.engage().ok, true);
});
