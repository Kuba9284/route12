import test from 'node:test';
import assert from 'node:assert/strict';
import { BusControls } from '../src/vehicle/BusControls.js';
import { DriverInput } from '../src/input/DriverInput.js';
import { Powertrain } from '../src/vehicle/Powertrain.js';

const DT = 1 / 120;
function rig({ speed = 0, air = 8 } = {}) {
  const pt = new Powertrain({ engineId: 'standard', ambient: 15 });
  pt.air.primary = pt.air.secondary = air;
  const veh = { speed, inputs: {}, doorInterlock: false, setInput(i) { Object.assign(this.inputs, i); } };
  const model = { lights: { last: null, set(s) { this.last = s; }, setIndicatorPhase(on) { this.phase = on; } }, doors: { front: { open: 0, setOpen(v) { this.open = v; } }, rear: { open: 0, setOpen(v) { this.open = v; } } }, wipers: { v: 0, set(v) { this.v = v; } } };
  const c = new BusControls({ powertrain: pt, vehicle: veh, model });
  const run = (s, hook) => { for (let i = 0; i < Math.round(s / DT); i++) { c.update(DT); pt.step(DT, { throttle: 0, brake: 0, wheelOmega: 0, speed: veh.speed }); hook?.(i); } };
  return { pt, veh, model, c, run };
}

test('engine start sequence: ignition, self-test, auto-crank, running', () => {
  const { pt, c, run } = rig();
  c.toggleEngine();
  assert.equal(pt.engine.ignition, true);
  run(1.0);
  assert.equal(pt.engine.state, 'off', 'must not crank during the dash self-test');
  run(12);
  assert.equal(pt.engine.state, 'running');
  assert.equal(c.starting, false);
});

test('toggleEngine while running shuts the engine down; pressing during start cancels it', () => {
  const { pt, c, run } = rig();
  c.toggleEngine(); run(12);
  c.toggleEngine();
  assert.equal(pt.engine.state, 'off');
  assert.equal(pt.engine.ignition, false);
  c.toggleEngine(); run(3.0); // cranking now
  c.toggleEngine();
  assert.equal(c.starting, false);
  assert.equal(pt.engine.state === 'cranking', false);
});

test('doors: refuse while moving, refuse with no air, pneumatic timing, interlock flag', () => {
  let r = rig({ speed: 5 });
  assert.equal(r.c.toggleDoor('front'), false);
  r = rig({ air: 1.0 });
  assert.equal(r.c.toggleDoor('front'), false);
  r = rig();
  assert.equal(r.c.toggleDoor('front'), true);
  r.run(0.6);
  assert.ok(r.c.doorPos.front > 0.3 && r.c.doorPos.front < 0.6, `mid-travel ${r.c.doorPos.front}`);
  assert.equal(r.veh.doorInterlock, true);
  r.run(1.2);
  assert.equal(r.c.doorPos.front, 1);
  r.c.toggleDoor('front'); r.run(1.5);
  assert.equal(r.c.doorPos.front, 0);
  assert.equal(r.veh.doorInterlock, false);
});

test('doors close automatically if the bus starts rolling', () => {
  const r = rig();
  r.c.toggleDoor('rear'); r.run(2);
  r.veh.speed = 3.0; r.run(2);
  assert.equal(r.c.doorPos.rear, 0);
});

test('indicators blink at ~1.4 Hz; second press cancels; hazard overrides both sides', () => {
  const r = rig();
  r.c.setIndicator('left');
  const states = [];
  r.run(2.0, () => states.push(r.c._blinkOn));
  const edges = states.filter((s, i) => i && s !== states[i - 1]).length;
  assert.ok(edges >= 5 && edges <= 7, `edges ${edges}`);
  r.c.setIndicator('left'); r.run(0.8);
  assert.equal(r.c._blinkOn, false);
  r.c.toggleHazard(); r.run(0.1);
  r.c.applyToModel({ brakeLit: false, reversing: false });
  assert.equal(r.model.lights.last.indL, true);
  assert.equal(r.model.lights.last.indR, true);
});

test('lights cycle off/position/low; high beam only with low beam; need ignition', () => {
  const r = rig();
  r.pt.setIgnition(true);
  r.c.cycleLights(); r.c.applyToModel({}); assert.equal(r.model.lights.last.position, true); assert.equal(r.model.lights.last.low, false);
  r.c.cycleLights(); r.c.toggleHigh(); r.c.applyToModel({}); assert.equal(r.model.lights.last.low, true); assert.equal(r.model.lights.last.high, true);
  r.c.cycleLights(); r.c.applyToModel({}); assert.equal(r.model.lights.last.position, false);
  r.c.cycleLights(); r.c.cycleLights(); r.pt.setIgnition(false); r.c.applyToModel({});
  assert.equal(r.model.lights.last.low, false, 'no power without ignition');
});

test('wipers: off, intermittent (sweep then pause), continuous; park when switched off', () => {
  const r = rig(); r.pt.setIgnition(true);
  r.c.cycleWipers(); // int
  let max = 0, zeroAfterMax = false;
  r.run(8, () => { max = Math.max(max, r.c._wiperPhase); if (max > 0.99 && r.c._wiperPhase === 0) zeroAfterMax = true; });
  assert.ok(max > 0.99 && zeroAfterMax, 'swept fully and returned to rest');
  r.c.cycleWipers(); r.c.cycleWipers(); // fast
  let sweeps = 0, prev = 0;
  r.run(4, () => { const p = r.c._wiperPhase; if (prev < 0.99 && p >= 0.99) sweeps++; prev = p; });
  assert.ok(sweeps >= 3 && sweeps <= 4, `fast wipers: ~1.3 s per cycle -> 3-4 sweeps in 4 s, got ${sweeps}`);
  r.c.cycleWipers(); r.run(2);
  assert.equal(r.c._wiperPhase, 0);
});

test('pedals ramp smoothly and release smoothly; steering is immediate target', () => {
  const keys = new Set();
  const input = { isDown: (c) => keys.has(c), wasPressed: () => false };
  const d = new DriverInput(input);
  keys.add('KeyW');
  for (let i = 0; i < 60; i++) d.update(DT); // 0.5 s
  assert.ok(d.throttle > 0.9 && d.throttle < 1.0001, `throttle ${d.throttle}`);
  keys.delete('KeyW'); d.update(DT);
  assert.ok(d.throttle > 0.9, 'does not drop instantly');
  for (let i = 0; i < 120; i++) d.update(DT);
  assert.equal(d.throttle, 0);
  keys.add('KeyA'); d.update(DT); assert.equal(d.steer, -1);
  keys.add('KeyD'); d.update(DT); assert.equal(d.steer, 0, 'both keys cancel');
  d.locked = true; keys.add('KeyW'); d.update(DT); assert.equal(d.steer, 0);
});
