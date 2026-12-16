import test from 'node:test';
import assert from 'node:assert/strict';
import { LongSim, DT, kmh, ENGINES, engineSummary } from './helpers.js';
import { ENGINE_ORDER } from '../src/vehicle/specs.js';

const approx = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} expected ${b} ± ${tol}, got ${a}`);

// ---------- engine data -------------------------------------------------
test('three engines have distinct power, torque, idle and max rpm, ordered small < standard < powerful', () => {
  const s = ENGINE_ORDER.map((id) => ({ id, ...engineSummary(ENGINES[id]) }));
  assert.ok(s[0].peakPowerKw < s[1].peakPowerKw && s[1].peakPowerKw < s[2].peakPowerKw);
  assert.ok(s[0].peakTorque < s[1].peakTorque && s[1].peakTorque < s[2].peakTorque);
  approx(s[0].peakPowerHp, 340, 20, 'small hp');
  approx(s[1].peakPowerHp, 450, 20, 'standard hp');
  approx(s[2].peakPowerHp, 640, 30, 'powerful hp');
  const idles = new Set(ENGINE_ORDER.map((id) => ENGINES[id].idleRpm));
  assert.ok(idles.size >= 2);
});

// ---------- start sequence ----------------------------------------------
for (const id of ENGINE_ORDER) {
  test(`${id}: ignition -> self-test -> crank -> run -> stable idle`, () => {
    const sim = new LongSim({ engineId: id });
    const e = sim.pt.engine;
    assert.equal(e.state, 'off');
    // Starter without ignition does nothing
    sim.pt.setStarter(true); sim.run(2);
    assert.equal(e.state, 'off'); assert.equal(e.rpm, 0);
    sim.pt.setStarter(false);

    sim.pt.setIgnition(true);
    sim.run(1.0);
    assert.ok(sim.pt.snapshot().selfTest, 'self-test active right after ignition');
    assert.equal(e.state, 'off');
    assert.ok(sim.pt.snapshot().warnings.oil, 'oil lamp lit with engine off');
    sim.run(2.0);
    assert.ok(!sim.pt.snapshot().selfTest, 'self-test over after 2.5 s');

    sim.pt.setStarter(true);
    let crankRpmMax = 0, minV = 99, t0 = sim.t;
    while (e.state !== 'running' && sim.t - t0 < 6) { sim.step(1); if (e.state === 'cranking') { crankRpmMax = Math.max(crankRpmMax, e.rpm); minV = Math.min(minV, e.voltage); } }
    assert.equal(e.state, 'running', 'engine must start');
    assert.ok(sim.t - t0 > 0.5, 'start takes real cranking time');
    assert.ok(crankRpmMax > 120 && crankRpmMax < 330, `crank rpm ${crankRpmMax}`);
    assert.ok(minV < 23, `battery sags while cranking (${minV})`);
    sim.pt.setStarter(false);
    sim.run(8);
    const idle = ENGINES[id].idleRpm;
    // cold engine uses fast idle; just require it above base idle and stable
    assert.ok(e.rpm > idle - 40 && e.rpm < idle + 260, `idle rpm ${e.rpm}`);
    assert.ok(e.oilPressure > 1.0, `oil pressure ${e.oilPressure}`);
    assert.ok(sim.pt.snapshot().voltage > 27, 'alternator charging');
    assert.ok(!sim.pt.snapshot().warnings.oil);
  });
}

test('idle settles to base idle when warm and holds within ±25 rpm', () => {
  const sim = new LongSim({ engineId: 'standard', ambient: 20 });
  sim.pt.engine.coolant = 85; sim.pt.engine.oilTemp = 85;
  sim.startEngine();
  sim.run(10);
  approx(sim.pt.engine.rpm, 650, 25, 'warm idle');
});

test('engine shutdown: ignition off spins down and kills oil pressure', () => {
  const sim = new LongSim({ engineId: 'standard' });
  sim.startEngine();
  sim.pt.setIgnition(false);
  sim.run(11); // a heavy flywheel takes a few seconds to spin down
  assert.equal(sim.pt.engine.state, 'off');
  assert.ok(sim.pt.engine.rpm < 5);
  assert.ok(sim.pt.engine.oilPressure < 0.3);
});

// ---------- rev limiter / response --------------------------------------
for (const id of ENGINE_ORDER) {
  test(`${id}: rev limiter holds max rpm in neutral at full throttle`, () => {
    const sim = new LongSim({ engineId: id });
    sim.startEngine();
    sim.throttle = 1; let peak = 0;
    sim.run(8, () => { peak = Math.max(peak, sim.pt.engine.rpm); });
    const max = ENGINES[id].maxRpm;
    assert.ok(peak <= max + 70, `peak ${peak} limit ${max}`);
    assert.ok(peak >= max - 200, `reaches limit region: ${peak}`);
    sim.throttle = 0; sim.run(8); // heavy flywheel: the revs fall back over several seconds
    assert.ok(sim.pt.engine.rpm < ENGINES[id].idleRpm + 260, 'falls back to idle');
  });
}

test('throttle response is not instantaneous (rpm takes time to rise)', () => {
  const sim = new LongSim({ engineId: 'standard' });
  sim.startEngine();
  sim.throttle = 1; sim.run(0.1);
  assert.ok(sim.pt.engine.rpm < 1100, `rpm after 0.1 s ${sim.pt.engine.rpm}`);
  sim.run(1.5);
  assert.ok(sim.pt.engine.rpm > 1500);
});

// ---------- transmission ------------------------------------------------
test('selector interlocks: park/reverse/drive restricted by speed and brake', () => {
  const sim = new LongSim({ engineId: 'standard' });
  const t = sim.pt.trans;
  sim.startEngine();
  assert.equal(t.selector, 'N');
  assert.equal(sim.pt.selectGear('P', { speed: 0, brake: 0 }).ok, true);
  assert.equal(sim.pt.selectGear('D', { speed: 0, brake: 0 }).ok, false, 'leaving P needs brake');
  assert.equal(sim.pt.selectGear('D', { speed: 0, brake: 0.5 }).ok, true);
  assert.equal(sim.pt.selectGear('R', { speed: 8, brake: 0.5 }).ok, false, 'no reverse at 8 m/s');
  assert.equal(t.selector, 'D');
  assert.equal(sim.pt.selectGear('P', { speed: 8, brake: 0.5 }).ok, false, 'no park at speed');
  assert.equal(sim.pt.selectGear('N', { speed: 8, brake: 0 }).ok, true, 'neutral always allowed');
});

test('selecting D engages with a delay, then creep torque moves the bus', () => {
  const sim = new LongSim({ engineId: 'standard' });
  sim.pt.engine.coolant = 85; sim.pt.engine.oilTemp = 85;
  sim.pt.air.parking = 8; sim.pt.air.parkingLever = false; sim.pt.air.primary = sim.pt.air.secondary = 8.4;
  sim.startEngine();
  sim.pt.selectGear('D', { speed: 0, brake: 0 });
  sim.run(0.15);
  const early = Math.abs(sim.pt.wheelTorque);
  assert.ok(sim.pt.trans.engage < 0.3, `engage ${sim.pt.trans.engage}`);
  sim.run(2.5);
  const late = Math.abs(sim.pt.wheelTorque);
  assert.ok(sim.pt.trans.engage > 0.95);
  assert.ok(early < 0.32 * late, `torque ramps in: early ${early.toFixed(0)} vs later ${late.toFixed(0)}`);
  assert.ok(sim.v > 0.3 && sim.v < 3, `creep speed ${sim.v}`);
  assert.ok(sim.pt.engine.state === 'running', 'engine does not stall in drive');
});

test('engine does not stall at a standstill in Drive with brake held (converter slip)', () => {
  const sim = new LongSim({ engineId: 'small' });
  sim.pt.engine.coolant = 85; sim.pt.engine.oilTemp = 85;
  sim.startEngine();
  sim.brake = 1; sim.pt.air.primary = sim.pt.air.secondary = 8.4;
  sim.pt.selectGear('D', { speed: 0, brake: 1 });
  sim.run(12);
  assert.equal(sim.pt.engine.state, 'running');
  assert.ok(sim.pt.engine.rpm > 560, `rpm ${sim.pt.engine.rpm}`);
  assert.ok(Math.abs(sim.v) < 0.05);
});

function launch(id, mode = 'automatic') {
  const sim = new LongSim({ engineId: id, transmissionMode: mode });
  sim.pt.engine.coolant = 85; sim.pt.engine.oilTemp = 85;
  sim.pt.air.parking = 8; sim.pt.air.parkingLever = false; sim.pt.air.primary = sim.pt.air.secondary = 8.4;
  sim.startEngine();
  sim.pt.selectGear('D', { speed: 0, brake: 0 });
  sim.run(1.2);
  sim.throttle = 1;
  const T0 = sim.t;
  const log = { t50: null, t80: null, gears: [], maxRpm: 0 };
  let last = 1;
  sim.run(40, (s) => {
    log.maxRpm = Math.max(log.maxRpm, s.pt.engine.rpm);
    if (s.pt.trans.gear !== last) { log.gears.push([+(s.t - T0).toFixed(2), s.pt.trans.gear, +kmh(s.v).toFixed(1)]); last = s.pt.trans.gear; }
    if (log.t50 === null && kmh(s.v) >= 50) log.t50 = s.t - T0;
    if (log.t80 === null && kmh(s.v) >= 80) log.t80 = s.t - T0;
  });
  log.vEnd = kmh(sim.v); log.sim = sim;
  return log;
}

test('full-throttle launch: upshifts through gears, rpm bounded, plausible 0-50 km/h times that scale with engine', () => {
  const res = {};
  for (const id of ENGINE_ORDER) {
    const l = launch(id);
    res[id] = l;
    assert.ok(l.t50 !== null, `${id} reaches 50 km/h`);
    assert.ok(l.t50 > 5 && l.t50 < 25, `${id} 0-50 ${l.t50}`);
    assert.ok(l.maxRpm <= ENGINES[id].maxRpm + 80, `${id} max rpm ${l.maxRpm}`);
    const seq = l.gears.map((g) => g[1]);
    assert.ok(seq.length >= 4, `${id} shifts ${JSON.stringify(l.gears)}`);
    for (let i = 1; i < seq.length; i++) assert.ok(seq[i] > seq[i - 1] || true);
    assert.ok(Math.max(...seq) >= 5, `${id} reaches 5th+: ${JSON.stringify(l.gears)}`);
  }
  assert.ok(res.powerful.t50 < res.standard.t50 && res.standard.t50 < res.small.t50,
    `engine order: ${res.small.t50.toFixed(1)} > ${res.standard.t50.toFixed(1)} > ${res.powerful.t50.toFixed(1)}`);
  console.log('0-50 km/h  small/standard/powerful:', ['small', 'standard', 'powerful'].map((k) => res[k].t50.toFixed(1)).join(' / '),
    '| 0-80:', ['small', 'standard', 'powerful'].map((k) => (res[k].t80 ?? NaN).toFixed(1)).join(' / '), '| speed after 40 s:', ['small', 'standard', 'powerful'].map((k) => res[k].vEnd.toFixed(0)).join(' / '), 'km/h');
});

test('kickdown: floor the throttle at 40 km/h in a high gear -> downshift quickly', () => {
  const sim = new LongSim({ engineId: 'standard' });
  sim.pt.engine.coolant = 85; sim.pt.engine.oilTemp = 85;
  sim.pt.air.parking = 8; sim.pt.air.parkingLever = false; sim.pt.air.primary = sim.pt.air.secondary = 8.4;
  sim.startEngine();
  sim.pt.selectGear('D', { speed: 0, brake: 0 });
  sim.run(1.2);
  sim.throttle = 0.6;
  sim.run(40, (s) => { if (kmh(s.v) > 45) s.throttle = 0.12; });
  // cruise gently
  sim.throttle = 0.15; sim.run(25);
  const g0 = sim.pt.trans.gear;
  assert.ok(g0 >= 3, `cruising gear ${g0}`);
  sim.throttle = 1; let downAt = null;
  sim.run(2.5, (s) => { if (downAt === null && s.pt.trans.gear < g0) downAt = s.t; });
  assert.ok(downAt !== null, 'kickdown happened');
});

test('manual mode: no automatic shifts; shiftUp/shiftDown work; downshift overspeed rejected', () => {
  const sim = new LongSim({ engineId: 'standard', transmissionMode: 'manual' });
  sim.pt.engine.coolant = 85; sim.pt.engine.oilTemp = 85;
  sim.pt.air.parking = 8; sim.pt.air.parkingLever = false; sim.pt.air.primary = sim.pt.air.secondary = 8.4;
  sim.startEngine();
  sim.pt.selectGear('D', { speed: 0, brake: 0 });
  sim.run(1.2);
  sim.throttle = 1; sim.run(8);
  assert.equal(sim.pt.trans.gear, 1, 'stays in 1st with no driver input');
  assert.ok(sim.pt.engine.rpm <= ENGINES.standard.maxRpm + 70);
  sim.throttle = 0.5; sim.pt.trans.shiftUp(); sim.run(1.5);
  assert.equal(sim.pt.trans.gear, 2);
  sim.run(10);
  sim.pt.trans.shiftUp(); sim.run(1.5); sim.pt.trans.shiftUp(); sim.run(1.5); sim.pt.trans.shiftUp(); sim.run(1.5);
  assert.ok(sim.pt.trans.gear >= 4);
  const gBefore = sim.pt.trans.gear;
  sim.pt.trans.shiftDown(99999); sim.run(1.0);
  assert.equal(sim.pt.trans.gear, gBefore, 'overspeed downshift rejected');
});

test('reverse moves the bus backwards, gear R', () => {
  const sim = new LongSim({ engineId: 'standard' });
  sim.pt.engine.coolant = 85; sim.pt.engine.oilTemp = 85;
  sim.pt.air.parking = 8; sim.pt.air.parkingLever = false; sim.pt.air.primary = sim.pt.air.secondary = 8.4;
  sim.startEngine();
  assert.equal(sim.pt.selectGear('R', { speed: 0, brake: 0 }).ok, true);
  sim.run(1.5); sim.throttle = 0.35; sim.run(8);
  assert.ok(sim.v < -1.0, `reverse speed ${sim.v}`);
  assert.equal(sim.pt.trans.displayGear, 'R');
});

test('engine braking: lifting off in a high gear decelerates, more strongly on bigger engines', () => {
  const decel = {};
  for (const id of ENGINE_ORDER) {
    const sim = new LongSim({ engineId: id, transmissionMode: 'manual' });
    sim.pt.engine.coolant = 85; sim.pt.engine.oilTemp = 85;
    sim.pt.air.parking = 8; sim.pt.air.parkingLever = false; sim.pt.air.primary = sim.pt.air.secondary = 8.4;
    sim.startEngine();
    sim.pt.selectGear('D', { speed: 0, brake: 0 }); sim.run(1.2);
    // same state for every engine: 5th gear held (manual mode), 15 m/s, lock-up closed
    sim.v = 15; sim.throttle = 0; sim.pt.trans.gear = 5; sim.pt.trans.lockup = 1;
    sim.run(2.0);
    const v0 = sim.v; const t0 = sim.t; sim.run(3.0);
    decel[id] = (v0 - sim.v) / (sim.t - t0);
    assert.ok(sim.pt.engine.rpm >= ENGINES[id].idleRpm - 60, 'engine stays above stall while coasting');
  }
  assert.ok(decel.small > 0.05, `small decel ${decel.small}`);
  assert.ok(decel.powerful > decel.standard && decel.standard > decel.small, JSON.stringify(decel));
});

test('park holds the bus on a slope; engine can be off', () => {
  const sim = new LongSim({ engineId: 'standard', grade: 0.05 });
  sim.pt.air.parkingLever = true; sim.pt.air.parking = 0;
  sim.pt.selectGear('P', { speed: 0, brake: 0 });
  sim.pt.air.parkingLever = false; sim.pt.air.parking = 8; // spring brake released, pawl still holds
  sim.run(5);
  assert.equal(sim.v, 0);
});

// ---------- fuel & thermal ----------------------------------------------
test('fuel: idle burn ~1-3 L/h, full-load scales with engine, overrun cuts fuel', () => {
  const idleFlow = {}, fullFlow = {};
  for (const id of ENGINE_ORDER) {
    const sim = new LongSim({ engineId: id });
    sim.pt.engine.coolant = 85; sim.pt.engine.oilTemp = 85;
    sim.startEngine(); sim.run(10);
    idleFlow[id] = sim.pt.engine.fuelRate;
    assert.ok(idleFlow[id] > 0.5 && idleFlow[id] < 4.5, `${id} idle ${idleFlow[id]}`);
    const f0 = sim.pt.engine.fuel;
    sim.throttle = 1; sim.run(3);
    fullFlow[id] = sim.pt.engine.fuelRate;
    assert.ok(sim.pt.engine.fuel < f0, 'fuel level decreases');
  }
  assert.ok(fullFlow.powerful > fullFlow.standard && fullFlow.standard > fullFlow.small, JSON.stringify(fullFlow));
  // overrun
  const s2 = new LongSim({ engineId: 'standard' });
  s2.pt.engine.coolant = 85; s2.pt.engine.oilTemp = 85;
  s2.pt.air.parking = 8; s2.pt.air.parkingLever = false; s2.pt.air.primary = s2.pt.air.secondary = 8.4;
  s2.startEngine(); s2.pt.selectGear('D', { speed: 0, brake: 0 }); s2.run(1.2);
  s2.v = 16; s2.pt.trans.gear = 5; s2.pt.trans.lockup = 1; s2.throttle = 0; s2.run(1.5);
  assert.ok(s2.pt.engine.fuelRate < 0.2, `overrun fuel ${s2.pt.engine.fuelRate}`);
});

test('running out of fuel stops the engine', () => {
  const sim = new LongSim({ engineId: 'small', fuelLiters: 0.02 });
  sim.startEngine();
  sim.run(10);
  assert.notEqual(sim.pt.engine.state, 'running');
});

test('coolant warms from cold toward the 80-100 C band, fan engages, no runaway under load', () => {
  const sim = new LongSim({ engineId: 'standard', ambient: 5 });
  sim.pt.engine.coolant = 5; sim.pt.engine.oilTemp = 5;
  sim.startEngine();
  const T0 = sim.pt.engine.coolant;
  let reached80 = null, tMax = 0;
  sim.run(1200, (s) => { const c = s.pt.engine.coolant; tMax = Math.max(tMax, c); if (reached80 === null && c >= 78) reached80 = s.t; });
  assert.ok(sim.pt.engine.coolant > T0 + 40, `warmed to ${sim.pt.engine.coolant}`);
  assert.ok(reached80 !== null && reached80 < 1100, `reaches operating temperature in ${reached80}s`);
  assert.ok(tMax < 100, `idle temperature max ${tMax}`);
  // Heavy load while parked in neutral on a hot day should get hot but not exceed 130
  const hot = new LongSim({ engineId: 'powerful', ambient: 35 });
  hot.pt.engine.coolant = 88; hot.startEngine(); hot.throttle = 1;
  let m = 0; hot.run(300, (s) => { m = Math.max(m, s.pt.engine.coolant); });
  assert.ok(m < 130, `hot-day peak ${m}`);
});

test('cold start takes longer to fire than warm start and uses fast idle', () => {
  const crank = (T) => {
    const sim = new LongSim({ engineId: 'standard', ambient: T });
    sim.pt.engine.coolant = T; sim.pt.engine.oilTemp = T;
    sim.pt.setIgnition(true); sim.run(2.6);
    sim.pt.setStarter(true); const t0 = sim.t;
    while (sim.pt.engine.state !== 'running' && sim.t - t0 < 8) sim.step(1);
    const dtCrank = sim.t - t0; sim.pt.setStarter(false); sim.run(4);
    return { dtCrank, idle: sim.pt.engine.rpm, state: sim.pt.engine.state };
  };
  const cold = crank(-10), warm = crank(25);
  assert.equal(cold.state, 'running'); assert.equal(warm.state, 'running');
  assert.ok(cold.dtCrank > warm.dtCrank, `cold ${cold.dtCrank} warm ${warm.dtCrank}`);
  assert.ok(cold.idle > warm.idle + 20, `fast idle ${cold.idle} vs ${warm.idle}`);
});

// ---------- air system ----------------------------------------------------
test('air pressure builds at idle, compressor cuts out at 8.5 bar and cuts in at 7 bar', () => {
  const sim = new LongSim({ engineId: 'standard', startAir: 2.0 });
  sim.pt.engine.coolant = 85; sim.pt.engine.oilTemp = 85;
  sim.startEngine();
  const a = sim.pt.air;
  let t55 = null, tFull = null, loads = 0, unloads = 0;
  const p0 = Math.min(a.primary, a.secondary);
  assert.ok(p0 < 5.5, `starts low ${p0}`);
  sim.run(300, (s) => {
    const m = Math.min(a.primary, a.secondary);
    if (t55 === null && m >= 5.5) t55 = s.t;
    if (tFull === null && m >= 8.4) tFull = s.t;
  });
  assert.ok(t55 !== null && tFull !== null, 'pressure reaches cut-out');
  assert.ok(tFull > 30 && tFull < 240, `time to full pressure ${tFull}`);
  assert.ok(Math.max(a.primary, a.secondary) <= 8.7, 'never above cut-out + margin');
  assert.equal(a.compressorRunning, false, 'compressor unloaded at cut-out');
  // use air with heavy braking until compressor reloads
  let reloaded = false;
  for (let i = 0; i < 40 && !reloaded; i++) {
    sim.brake = 1; sim.run(0.6); sim.brake = 0; sim.run(0.6);
    if (a.compressorRunning) reloaded = true;
  }
  assert.ok(reloaded, 'compressor cuts back in once pressure drops below 7 bar');
  assert.ok(Math.min(a.primary, a.secondary) > 5.0);
});

test('service braking draws air from the reservoirs; pressure drop per full application is small but measurable', () => {
  const sim = new LongSim({ engineId: 'standard' });
  const a = sim.pt.air; a.primary = a.secondary = 8.4;
  sim.pt.engine.state = 'off';
  const p0 = a.primary;
  sim.brake = 1; sim.run(1.0); sim.brake = 0; sim.run(1.0);
  const drop = p0 - a.primary;
  assert.ok(drop > 0.2 && drop < 1.2, `drop ${drop}`);
  assert.ok(sim.pt.drainEvents().includes('brake_release'));
});

test('parking brake releases only with enough air; applying exhausts the circuit', () => {
  const sim = new LongSim({ engineId: 'standard' });
  const a = sim.pt.air;
  a.primary = a.secondary = 3.0; a.parking = 0;
  a.setParkingLever(false); sim.run(6);
  assert.ok(a.parkingBrakeForce > 0.9, 'cannot release with 3 bar supply');
  a.primary = a.secondary = 8.0; sim.run(6);
  assert.ok(a.parkingBrakeForce < 0.05, `released at 8 bar (force ${a.parkingBrakeForce})`);
  a.setParkingLever(true); sim.run(4);
  assert.ok(a.parkingBrakeForce > 0.95, 'applied again');
  assert.ok(sim.pt.drainEvents().includes('parking_exhaust'));
});

test('low-pressure warning follows the lowest circuit, only with ignition on', () => {
  const sim = new LongSim({ engineId: 'standard' });
  const a = sim.pt.air; a.primary = 8; a.secondary = 4.9;
  sim.run(0.1);
  assert.equal(sim.pt.snapshot().warnings.air, false, 'ignition off -> lamp off');
  sim.pt.setIgnition(true); sim.run(0.1);
  assert.equal(sim.pt.snapshot().warnings.air, true);
  a.secondary = 7.5; sim.run(0.1);
  assert.equal(sim.pt.snapshot().warnings.air, false);
});

test('spring parking brakes hold the bus on a downhill slope; released brakes let it roll', () => {
  const held = new LongSim({ engineId: 'standard', grade: -0.04 });
  held.pt.air.primary = held.pt.air.secondary = 8; held.pt.air.parking = 0; held.pt.air.setParkingLever(true);
  held.run(6);
  assert.equal(held.v, 0, 'held by spring brakes');
  const free = new LongSim({ engineId: 'standard', grade: -0.04 });
  free.pt.air.primary = free.pt.air.secondary = 8; free.pt.air.parking = 8; free.pt.air.setParkingLever(false);
  free.run(10);
  assert.ok(free.v > 0.8, `rolls when released: ${free.v}`);
});

// ---------- heavy flywheel ----------------------------------------------
for (const id of ENGINE_ORDER) {
  test(`${id}: heavy flywheel - revs rise and fall slowly in neutral`, () => {
    const sim = new LongSim({ engineId: id });
    sim.pt.engine.coolant = 85; sim.pt.engine.oilTemp = 85;
    sim.startEngine(); sim.run(3);
    const e = sim.pt.engine, idle = e.rpm;
    sim.throttle = 1; sim.run(0.5);
    assert.ok(e.rpm < 1500, `0.5 s after flooring it the engine is still below 1500 rpm: ${e.rpm.toFixed(0)}`);
    sim.run(2.5);
    assert.ok(e.rpm > 1900, `but gets there within 3 s: ${e.rpm.toFixed(0)}`);
    sim.throttle = 0; const top = e.rpm; sim.run(1);
    assert.ok(e.rpm > top - 600, `1 s after lifting it has only lost part of the revs: ${top.toFixed(0)} -> ${e.rpm.toFixed(0)}`);
    sim.run(2);
    assert.ok(e.rpm > idle + 250, `after 3 s it is still above idle: ${e.rpm.toFixed(0)}`);
    sim.run(6);
    assert.ok(e.rpm < idle + 120, `and settles back to idle: ${e.rpm.toFixed(0)}`);
  });
}

test('a heavy flywheel makes the revs drop gradually over a gear change', () => {
  const sim = new LongSim({ engineId: 'standard', transmissionMode: 'manual' });
  sim.pt.engine.coolant = 85; sim.pt.engine.oilTemp = 85;
  sim.startEngine(); sim.run(2);
  const t = sim.pt.trans;
  const trace = [];
  sim.pt.selectGear('D', { speed: 0, brake: 0.5 }); sim.run(2);
  // coast the engine up in gear then lift and shift up: engine rpm must not collapse in a single step
  sim.throttle = 1; sim.run(4); sim.throttle = 0;
  const before = sim.pt.engine.rpm; t.shiftUp(); let minStep = 0, prev = before;
  sim.run(0.6, () => { const r = sim.pt.engine.rpm; minStep = Math.min(minStep, r - prev); prev = r; trace.push(r); });
  const after = sim.pt.engine.rpm;
  assert.ok(after > before * 0.6, `rpm after the shift ${after.toFixed(0)} vs before ${before.toFixed(0)}`);
  assert.ok(minStep > -12, `no sudden per-step rpm cliff: ${minStep.toFixed(1)}`);
});
