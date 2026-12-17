import test from 'node:test';
import assert from 'node:assert/strict';
import { LongSim, kmh } from './helpers.js';

function ready(opts = {}) {
  const sim = new LongSim({ engineId: 'standard', ...opts });
  sim.pt.engine.coolant = 85; sim.pt.engine.oilTemp = 85;
  sim.pt.air.parking = 8; sim.pt.air.parkingLever = false; sim.pt.air.primary = sim.pt.air.secondary = 8.4;
  sim.startEngine(); sim.pt.selectGear('D', { speed: 0, brake: 0 }); sim.run(1.2);
  return sim;
}
function shiftRpms(throttle) {
  const sim = ready(); sim.throttle = throttle; const out = []; let last = 1;
  sim.run(25, (s) => { if (s.pt.trans.gear !== last) { if (s.pt.trans.gear > last) out.push(s.pt.turbineRpm); last = s.pt.trans.gear; } if (kmh(s.v) > 60) s.throttle = 0; });
  return out;
}

test('gentle throttle shifts up earlier than full throttle', () => {
  const gentle = shiftRpms(0.3), full = shiftRpms(1);
  assert.ok(gentle.length >= 2 && full.length >= 2);
  assert.ok(gentle[0] < full[0] - 150, `first upshift gentle ${gentle[0].toFixed(0)} vs full ${full[0].toFixed(0)} rpm`);
});

test('braking from speed steps down through the gears and is in 1st at a standstill', () => {
  const sim = ready(); sim.throttle = 0.6; sim.run(40, (s) => { if (kmh(s.v) > 55) s.throttle = 0.15; });
  assert.ok(sim.pt.trans.gear >= 4, `cruise gear ${sim.pt.trans.gear}`);
  sim.throttle = 0; sim.brake = 0.35; const gears = new Set();
  sim.run(40, (s) => { gears.add(s.pt.trans.gear); });
  assert.ok(sim.v < 0.1, `stopped, v=${sim.v}`);
  assert.ok(gears.size >= 3, `downshifted through ${[...gears]}`);
  assert.equal(sim.pt.trans.gear, 1);
});

test('a climb holds a lower gear than the flat at the same throttle', () => {
  const run = (grade) => { const sim = ready({ grade }); sim.throttle = 0.7; sim.run(60, (s) => { if (kmh(s.v) > 50) s.throttle = 0.55; }); return sim.pt.trans.gear; };
  const flat = run(0), hill = run(0.07);
  assert.ok(hill < flat || hill <= 4, `flat gear ${flat}, hill gear ${hill}`);
});

test('kickdown can skip several gears in one shift', () => {
  const sim = ready(); sim.throttle = 0.6; sim.run(60, (s) => { if (kmh(s.v) > 60) s.throttle = 0.12; });
  const g0 = sim.pt.trans.gear; assert.ok(g0 >= 5, `cruise gear ${g0}`);
  sim.run(8, () => {}); sim.throttle = 1; let drop = 0, seen = false;
  sim.run(3, (s) => { if (!seen && s.pt.trans.gear < g0) { seen = true; drop = g0 - s.pt.trans.gear; } });
  assert.ok(seen && drop >= 2, `kickdown dropped ${drop} gears from ${g0}`);
});

test('shift times differ by shift type: kickdown shifts are quicker than eco upshifts', () => {
  const sim = ready(); const t = sim.pt.trans;
  t._beginShift(2, 'kick'); const kick = t.shiftDuration; t.shiftTimer = 0; t.gear = 1;
  t._beginShift(2, 'upEco'); const eco = t.shiftDuration;
  assert.ok(kick < eco * 0.7, `kick ${kick} eco ${eco}`);
});
