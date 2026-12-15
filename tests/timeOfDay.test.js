import test from 'node:test';
import assert from 'node:assert/strict';
import { sunPosition, lightingFor, DayClock, formatClock, wrapHours } from '../src/world/TimeOfDay.js';

test('sun is highest around noon, due south, and below the horizon at midnight', () => {
  const noon = sunPosition(12); assert.ok(noon.elevation > 35 && noon.elevation < 42, `noon ${noon.elevation}`); assert.ok(Math.abs(noon.azimuth - 180) < 1);
  assert.ok(sunPosition(0).elevation < -30);
  assert.ok(sunPosition(6).azimuth > 80 && sunPosition(6).azimuth < 100, 'rises in the east'); assert.ok(sunPosition(18).azimuth > 260 && sunPosition(18).azimuth < 280, 'sets in the west');
  assert.ok(Math.abs(sunPosition(6.0).elevation) < 4 && Math.abs(sunPosition(18.0).elevation) < 4, 'about 12 h day at the equinox');
  let prev = -99; for (let h = 0; h <= 12; h += 0.5) { const e = sunPosition(h).elevation; assert.ok(e >= prev - 1e-9); prev = e; }
});

test('lighting ramps: bright by day, dark at night, lamps and stars only when dark', () => {
  const d = lightingFor(40), n = lightingFor(-30), t = lightingFor(1);
  assert.ok(d.sunIntensity > 2.9 && n.sunIntensity === 0);
  assert.ok(d.hemiIntensity > 0.55 && n.hemiIntensity < 0.15);
  assert.equal(d.lampLevel, 0); assert.equal(n.lampLevel, 1); assert.ok(t.lampLevel > 0.3 && t.lampLevel < 0.9);
  assert.equal(d.starLevel, 0); assert.equal(n.starLevel, 1);
  assert.ok(n.moonIntensity > 0.4 && d.moonIntensity < 0.05);
  assert.ok(lightingFor(2).dusk > 0.8, 'golden hour'); assert.ok(lightingFor(40).dusk === 0);
  for (let e = -40; e < 60; e++) { const a = lightingFor(e), b = lightingFor(e + 1); assert.ok(b.hemiIntensity >= a.hemiIntensity - 1e-9); assert.ok(b.lampLevel <= a.lampLevel + 1e-9); }
});

test('clock wraps midnight, counts days and scales time', () => {
  const c = new DayClock(23.5, 60); c.tick(60); // 60 s real = 1 h game
  assert.ok(Math.abs(c.hours - 0.5) < 1e-9); assert.equal(c.days, 1);
  assert.equal(formatClock(8.5), '08:30'); assert.equal(formatClock(-0.25), '23:45'); assert.equal(formatClock(12.5, true), '12:30:00');
  assert.equal(wrapHours(25), 1); assert.equal(new DayClock(8, 1).format(), '08:00');
  const r = new DayClock(8, 1); r.tick(3600); assert.ok(Math.abs(r.hours - 9) < 1e-9);
});
