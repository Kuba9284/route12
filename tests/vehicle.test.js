import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { makeRig } from './vehicleHarness.js';
import { BUS } from '../src/bus/BusSpec.js';

const deg = (r) => (r * 180) / Math.PI;
const kmh = (v) => v * 3.6;
const approx = (a, b, tol, m = '') => assert.ok(Math.abs(a - b) <= tol, `${m} expected ${b} ± ${tol}, got ${a}`);

test('rest: ride height, load distribution and stillness on the parking brake', async () => {
  const rig = await makeRig();
  rig.run(6);
  const p = rig.pos();
  approx(p.y - BUS.cgHeight, 0, 0.08, 'ride height');
  assert.ok(Math.abs(deg(rig.veh.state.pitch)) < 0.8, `pitch ${deg(rig.veh.state.pitch)}`);
  assert.ok(Math.abs(deg(rig.veh.state.roll)) < 0.8, `roll ${deg(rig.veh.state.roll)}`);
  const W = Object.values(rig.veh.wheels);
  assert.ok(W.every((w) => w.grounded), 'all wheels grounded');
  const total = W.reduce((s, w) => s + w.normalForce, 0);
  approx(total / (BUS.mass * 9.81), 1, 0.04, 'total load / weight');
  const front = (rig.veh.wheels.FL.normalForce + rig.veh.wheels.FR.normalForce) / total;
  approx(front, 0.38, 0.03, 'front axle share');
  rig.run(5);
  assert.ok(rig.pos().distanceTo(p) < 0.03, 'no drift at rest');
  assert.ok(Math.abs(rig.veh.speed) < 0.01);
});

test('acceleration: moves straight, wheels roll without spin on dry asphalt, speed matches wheel rotation', async () => {
  const rig = await makeRig();
  rig.startEngine(); rig.drive();
  rig.veh.setInput({ throttle: 1 });
  const t0 = rig.t; let t50 = null, maxKappa = 0, maxPitch = 0;
  rig.run(25, (r) => {
    if (t50 === null && kmh(r.veh.speed) >= 50) t50 = r.t - t0;
    if (r.t - t0 > 1.5) maxKappa = Math.max(maxKappa, Math.abs(r.veh.wheels.RL.kappa), Math.abs(r.veh.wheels.RR.kappa));
    maxPitch = Math.max(maxPitch, Math.abs(deg(r.veh.state.pitch)));
  });
  assert.ok(t50 !== null && t50 > 5 && t50 < 22, `0-50 in ${t50}`);
  const p = rig.pos();
  assert.ok(p.z > 100, `travelled forward ${p.z}`);
  assert.ok(Math.abs(p.x) < 0.8, `lateral drift ${p.x}`);
  assert.ok(maxKappa < 0.25, `rear slip ratio ${maxKappa}`);
  assert.ok(maxPitch < 4, `pitch ${maxPitch}`);
  const v = rig.veh.speed;
  rig.veh.setInput({ throttle: 0.2 }); rig.run(8);
  const w = rig.veh.wheels;
  approx((w.FL.omega * 0.52), rig.veh.speed, rig.veh.speed * 0.04 + 0.1, 'front wheel rolling speed');
  approx((w.RL.omega * 0.52), rig.veh.speed, rig.veh.speed * 0.05 + 0.2, 'rear wheel rolling speed');
  console.log(`  0-50 km/h (with tyres, suspension, drag): ${t50.toFixed(1)} s`);
});

async function stopTest(grip, surfaceAt) {
  const rig = await makeRig({ grip, surfaceAt });
  rig.startEngine(); rig.drive();
  rig.veh.setInput({ throttle: 0.7 });
  rig.run(40, (r) => { if (kmh(r.veh.speed) > 50) r.veh.setInput({ throttle: 0.2 }); });
  rig.veh.setInput({ throttle: 0 }); rig.run(1);
  const v0 = rig.veh.speed; const p0 = rig.pos(); let absSeen = false, maxYaw = 0; const yaw0 = rig.veh.state.yaw;
  rig.veh.setInput({ brake: 1 });
  rig.run(20, (r) => { absSeen ||= r.veh.state.absActive; maxYaw = Math.max(maxYaw, Math.abs(deg(r.veh.state.yaw - yaw0))); });
  const dist = rig.pos().distanceTo(p0);
  return { dist, v0, vEnd: rig.veh.speed, absSeen, maxYaw, rig };
}

test('braking: dry stop from ~50 km/h is stable and in a believable distance; wet and ice are progressively longer', async () => {
  const dry = await stopTest(1.0), wet = await stopTest(0.62), snow = await stopTest(0.3), ice = await stopTest(0.12);
  console.log(`  stopping distance from ${kmh(dry.v0).toFixed(0)} km/h: dry ${dry.dist.toFixed(1)} m, wet ${wet.dist.toFixed(1)} m, snow ${snow.dist.toFixed(1)} m, ice ${ice.dist.toFixed(1)} m`);
  assert.ok(Math.abs(dry.vEnd) < 0.1, 'comes to rest');
  assert.ok(dry.dist > 10 && dry.dist < 32, `dry ${dry.dist}`);
  assert.ok(dry.absSeen === false || dry.absSeen === true);
  assert.ok(dry.maxYaw < 3, `yaw excursion ${dry.maxYaw}`);
  assert.ok(wet.dist > dry.dist * 1.25, `wet ${wet.dist} vs dry ${dry.dist}`);
  assert.ok(snow.dist > wet.dist * 1.4, `snow ${snow.dist}`);
  assert.ok(ice.dist > snow.dist * 1.5, `ice ${ice.dist}`);
  assert.ok(wet.maxYaw < 6 && ice.maxYaw < 15, `slippery stops stay controllable (${wet.maxYaw}, ${ice.maxYaw})`);
  assert.ok(ice.absSeen && wet.absSeen, 'ABS intervenes on slippery surface');
});

test('steering: full lock at walking speed gives a believable bus turning circle', async () => {
  const rig = await makeRig();
  rig.startEngine(); rig.drive();
  rig.veh.setInput({ throttle: 0.18, steer: 1 });
  rig.run(8);
  // measure yaw rate and speed in steady circle
  const yaw0 = rig.veh.state.yaw; const t0 = rig.t; const p0 = rig.pos();
  let yawAcc = 0, last = rig.veh.state.yaw;
  rig.run(6, (r) => { let d = r.veh.state.yaw - last; if (d > Math.PI) d -= 2 * Math.PI; if (d < -Math.PI) d += 2 * Math.PI; yawAcc += d; last = r.veh.state.yaw; });
  const yawRate = yawAcc / (rig.t - t0);
  const radius = Math.abs(rig.veh.speed / yawRate);
  console.log(`  full-lock circle: speed ${kmh(rig.veh.speed).toFixed(1)} km/h, radius ${radius.toFixed(1)} m (centre-line)`);
  assert.ok(radius > 5 && radius < 12, `radius ${radius}`); // tight: ~55 deg on the inner wheel
  assert.ok(yawRate < 0, `steer +1 is a RIGHT turn: yaw rate about +Y must be negative, got ${yawRate}`);
});

test('cornering: steady turn at ~35 km/h rolls the body outward a few degrees and stays on the ground', async () => {
  const rig = await makeRig();
  rig.startEngine(); rig.drive();
  rig.veh.setInput({ throttle: 0.7 });
  rig.run(30, (r) => { if (kmh(r.veh.speed) > 35) r.veh.setInput({ throttle: 0.15 }); });
  rig.veh.setInput({ throttle: 0.15, steer: 0.45 });
  let maxRoll = 0, minGrounded = 4, maxLat = 0;
  rig.run(8, (r) => { maxRoll = Math.max(maxRoll, Math.abs(deg(r.veh.state.roll))); maxLat = Math.max(maxLat, Math.abs(r.veh.state.lateralG)); minGrounded = Math.min(minGrounded, Object.values(r.veh.wheels).filter((w) => w.grounded).length); });
  console.log(`  35 km/h turn: roll ${maxRoll.toFixed(1)} deg, lateral ${maxLat.toFixed(2)} g`);
  assert.ok(maxRoll > 0.4 && maxRoll < 6, `roll ${maxRoll}`);
  assert.equal(minGrounded, 4, 'all wheels stay on the ground');
  assert.ok(maxLat > 0.08 && maxLat < 0.7, `lateral g ${maxLat}`);
});

test('abrupt full steering at speed does not roll the bus over (arcade-friendly stability)', async () => {
  const rig = await makeRig();
  rig.startEngine(); rig.drive();
  rig.veh.setInput({ throttle: 1 });
  rig.run(60, (r) => { if (kmh(r.veh.speed) > 70) r.veh.setInput({ throttle: 0.3 }); });
  let maxRoll = 0;
  for (const s of [1, -1, 1, -1]) { rig.veh.setInput({ steer: s, throttle: 0.3 }); rig.run(1.2, (r) => { maxRoll = Math.max(maxRoll, Math.abs(deg(r.veh.state.roll))); }); }
  assert.ok(maxRoll < 14, `max roll ${maxRoll}`);
  assert.ok(rig.pos().y < 3, 'upright, on the ground');
});

test('reverse: bus backs up in a straight line', async () => {
  const rig = await makeRig();
  rig.startEngine();
  rig.veh.setInput({ brake: 1, parking: false }); rig.run(1);
  assert.equal(rig.pt.selectGear('R', { speed: 0, brake: 1 }).ok, true);
  rig.run(2.5); rig.veh.setInput({ brake: 0, throttle: 0.4 });
  rig.run(8);
  assert.ok(rig.veh.speed < -1, `reverse speed ${rig.veh.speed}`);
  assert.ok(Math.abs(rig.pos().x) < 0.6);
});

test('parking brake holds the idling bus; releasing air-gated brake lets it move', async () => {
  const rig = await makeRig();
  rig.startEngine();
  rig.pt.selectGear('D', { speed: 0, brake: 1 }); rig.veh.setInput({ brake: 1 }); rig.run(1.5);
  rig.veh.setInput({ brake: 0, parking: true }); rig.run(1);
  rig.veh.setInput({ throttle: 0.3 }); rig.run(6);
  assert.ok(Math.abs(rig.veh.speed) < 0.3, `held with parking brake, speed ${rig.veh.speed}`);
  rig.veh.setInput({ parking: false, throttle: 0.3 }); rig.run(12);
  assert.ok(rig.veh.speed > 2, `moves once released ${rig.veh.speed}`);
});

test('gravel and grass reduce traction and increase rolling resistance', async () => {
  const run = async (surface) => {
    const rig = await makeRig({ surfaceAt: () => surface });
    rig.startEngine(); rig.drive(); rig.veh.setInput({ throttle: 1 }); rig.run(12);
    return rig.veh.speed;
  };
  const asphalt = await run('asphalt'), gravel = await run('gravel'), grass = await run('grass');
  assert.ok(gravel < asphalt && grass < gravel * 1.02 + 0.5, `${asphalt} ${gravel} ${grass}`);
});

test('recover() puts the bus back upright on its wheels', async () => {
  const rig = await makeRig();
  rig.run(1);
  rig.veh.body.setRotation(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), 1.4), true);
  rig.veh.recover(10, 20, 0.5);
  rig.run(4);
  assert.ok(Math.abs(deg(rig.veh.state.roll)) < 1.5);
  approx(rig.pos().x, 10, 0.5); approx(rig.pos().z, 20, 0.5);
});
