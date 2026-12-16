import test from 'node:test';
import assert from 'node:assert/strict';
import { MenuModel, engineCard, engineCurve, CONTROLS_LIST, TIME_PRESETS } from '../src/ui/MenuModel.js';
import { ENGINE_ORDER, ENGINES } from '../src/vehicle/specs.js';

test('every engine has a consistent card', () => {
  for (const id of ENGINE_ORDER) {
    const c = engineCard(id);
    assert.equal(c.name, ENGINES[id].name);
    assert.ok(c.peakKw > 150 && c.peakKw < 600, `${id} power ${c.peakKw}`);
    assert.ok(Math.abs(c.peakHp / c.peakKw - 1.341) < 0.02);
    assert.ok(c.peakTorque > 500);
    assert.ok(c.blurb.length > 10);
  }
  const [a, b, c] = ENGINE_ORDER.map(engineCard);
  assert.ok(a.peakKw < b.peakKw && b.peakKw < c.peakKw, 'small < standard < powerful');
});

test('engine curve is monotone in rpm, ends at max rpm, power = torque * omega', () => {
  for (const id of ENGINE_ORDER) {
    const cv = engineCurve(id, 20);
    assert.equal(cv.length, 21);
    assert.equal(cv[20].rpm, ENGINES[id].maxRpm);
    for (let i = 1; i < cv.length; i++) assert.ok(cv[i].rpm > cv[i - 1].rpm);
    const p = cv[10]; assert.ok(Math.abs(p.kw - (p.torque * p.rpm * Math.PI) / 30000) < 1e-9);
    assert.ok(cv.every((x) => x.torque > 0));
  }
});

test('menu navigation and selections', () => {
  const m = new MenuModel();
  assert.deepEqual([m.page, m.engine, m.transmission], ['main', 'standard', 'automatic']);
  let calls = 0; m.on(() => calls++);
  m.go('vehicle'); assert.equal(m.page, 'vehicle');
  assert.equal(m.cycleEngine(1), 'powerful'); assert.equal(m.cycleEngine(1), 'small'); assert.equal(m.cycleEngine(-1), 'powerful');
  assert.equal(m.toggleTransmission(), 'manual'); assert.equal(m.toggleTransmission(), 'automatic');
  assert.equal(m.back(), true); assert.equal(m.back(), false);
  assert.ok(calls >= 6);
  assert.throws(() => m.go('nope')); assert.throws(() => m.selectEngine('v12')); assert.throws(() => m.setTransmission('cvt'));
});

test('invalid stored choices fall back to defaults; launch query round-trips', () => {
  const m = new MenuModel({ engine: 'v12', transmission: 'cvt' });
  assert.equal(m.engine, 'standard'); assert.equal(m.transmission, 'automatic');
  m.selectEngine('powerful'); m.setTransmission('manual');
  const q = new URLSearchParams(m.launchQuery());
  assert.equal(q.get('scene'), 'drive'); assert.equal(q.get('engine'), 'powerful'); assert.equal(q.get('trans'), 'manual'); assert.equal(q.get('cam'), 'cockpit');
});

test('controls list is non-empty and well-formed', () => {
  for (const [title, rows] of CONTROLS_LIST) { assert.ok(title); for (const [k, d] of rows) assert.ok(k && d); }
});

test('start time: presets, wrapping, and it is part of the launch query', () => {
  const m = new MenuModel({ startHour: 8 });
  assert.equal(m.startHour, 8); assert.ok(TIME_PRESETS.length >= 4 && TIME_PRESETS.every((t) => t.hour >= 0 && t.hour < 24));
  m.setStartHour(23); assert.equal(new URLSearchParams(m.launchQuery()).get('time'), '23');
  m.setStartHour(25.5); assert.equal(m.startHour, 1.5); assert.throws(() => m.setStartHour(NaN));
  assert.equal(new MenuModel({ startHour: NaN }).startHour, 8);
});

test('weather is chosen in the menu and passed to the game in the launch query', () => {
  const m = new MenuModel({ weather: 'snow' });
  assert.equal(m.weather, 'snow');
  m.setWeather('storm'); assert.equal(new URLSearchParams(m.launchQuery()).get('weather'), 'storm');
  assert.throws(() => m.setWeather('tornado'));
  assert.equal(new MenuModel({ weather: 'bogus' }).weather, 'clear');
});
