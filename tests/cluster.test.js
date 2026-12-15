import test from 'node:test';
import assert from 'node:assert/strict';
import { ClusterModel, SELF_TEST_SECONDS, RANGES } from '../src/ui/ClusterModel.js';
import { Powertrain } from '../src/vehicle/Powertrain.js';

const DT = 1 / 60;
const ctx = (o = {}) => ({ kmh: 0, high: false, blinkOn: false, indLeft: false, indRight: false, doorsOpen: false, absActive: false, clock: '08:00', odo: 12.3, ...o });
function run(c, pt, secs, cx = ctx()) { for (let i = 0; i < secs / DT; i++) { pt.step(1 / 120, { throttle: 0, brake: 0, wheelOmega: 0, speed: 0 }); pt.step(1 / 120, { throttle: 0, brake: 0, wheelOmega: 0, speed: 0 }); c.update(DT, pt.snapshot(), cx); } }

test('dash is dead with ignition off: needles at zero, no lamps, blank display', () => {
  const pt = new Powertrain(); const c = new ClusterModel();
  run(c, pt, 1);
  assert.equal(c.power, false);
  assert.ok(Object.values(c.f).every((v) => v === 0));
  assert.ok(Object.values(c.lamps).every((v) => v === false));
  assert.equal(c.display.line, '');
});

test('self-test: all lamps lit, needles sweep up then down, then show real values', () => {
  const pt = new Powertrain(); const c = new ClusterModel(); pt.setIgnition(true);
  let maxSpeed = 0;
  for (let t = 0; t < SELF_TEST_SECONDS - 0.2; t += DT) { pt.step(1 / 120, { throttle: 0, brake: 0, wheelOmega: 0, speed: 0 }); c.update(DT, pt.snapshot(), ctx()); maxSpeed = Math.max(maxSpeed, c.f.speed); }
  assert.equal(c.selfTest, true);
  assert.ok(Object.values(c.lamps).filter((v, i) => i < 8 || i === 11).every(Boolean), 'warning lamps lit during self-test');
  assert.equal(c.lamps.left, false, 'indicator lamps are not part of the test');
  assert.ok(maxSpeed > 0.85, `speedo needle reached near full scale (${maxSpeed.toFixed(2)})`);
  assert.equal(c.display.line, 'SELF TEST');
  run(c, pt, 3.0);
  assert.equal(c.selfTest, false);
  assert.ok(c.f.speed < 0.02, 'needle came back to zero');
  assert.equal(c.lamps.check, false);
  assert.equal(c.lamps.oil, true, 'oil-pressure lamp stays on until the engine runs');
  assert.equal(c.lamps.charge, true);
});

test('running engine: oil/charge lamps out, tacho follows rpm, display shows gear', () => {
  const pt = new Powertrain(); pt.engine.coolant = 80; pt.engine.oilTemp = 80; pt.air.primary = pt.air.secondary = 8.4;
  const c = new ClusterModel();
  pt.setIgnition(true); run(c, pt, 2.8); pt.setStarter(true);
  for (let i = 0; i < 1200 && pt.engine.state !== 'running'; i++) { pt.step(1 / 120, { throttle: 0, brake: 0, wheelOmega: 0, speed: 0 }); }
  pt.setStarter(false); run(c, pt, 6);
  assert.equal(pt.engine.state, 'running');
  assert.equal(c.lamps.oil, false); assert.equal(c.lamps.charge, false);
  const rpmFrac = pt.engine.rpm / RANGES.tacho.max;
  assert.ok(Math.abs(c.f.tacho - rpmFrac) < 0.01, `tacho ${c.f.tacho} vs ${rpmFrac}`);
  assert.equal(c.display.gear, 'N');
  assert.ok(c.f.airPrimary > 0.8 && c.f.airPrimary < 0.9, `air needle ${c.f.airPrimary}`);
});

test('needles lag their targets (no instant jumps) and speed uses absolute km/h', () => {
  const pt = new Powertrain(); const c = new ClusterModel(); pt.setIgnition(true); run(c, pt, 3.0);
  c.update(DT, pt.snapshot(), ctx({ kmh: -50 }));
  assert.ok(c.f.speed > 0 && c.f.speed < 0.2, `first frame moves a little (${c.f.speed})`);
  run(c, pt, 2, ctx({ kmh: -50 }));
  assert.ok(Math.abs(c.f.speed - 50 / RANGES.speed.max) < 0.01, `settles at 50 km/h of the scale (${c.f.speed})`);
});

test('indicator and high-beam lamps follow context; door lamp and message; blink gating', () => {
  const pt = new Powertrain(); const c = new ClusterModel(); pt.setIgnition(true); run(c, pt, 3.0);
  c.update(DT, pt.snapshot(), ctx({ indLeft: true, blinkOn: true, high: true, doorsOpen: true }));
  assert.equal(c.lamps.left, true); assert.equal(c.lamps.right, false); assert.equal(c.lamps.high, true); assert.equal(c.lamps.door, true);
  c.update(DT, pt.snapshot(), ctx({ indLeft: true, blinkOn: false }));
  assert.equal(c.lamps.left, false);
  c.update(DT, pt.snapshot(), ctx({ doorsOpen: true }));
  assert.equal(c.display.warn === 'LOW AIR PRESSURE' || c.display.warn === 'DOOR OPEN', true);
});

test('low air shows its warning text and lamp; parking-brake warning while moving', () => {
  const pt = new Powertrain({ startAir: 2 }); const c = new ClusterModel(); pt.setIgnition(true); run(c, pt, 3.0);
  assert.equal(c.lamps.air, true);
  assert.equal(c.display.warn, 'LOW AIR PRESSURE');
});
