import test from 'node:test';
import assert from 'node:assert/strict';
import { WeatherModel, PRESETS, WEATHER_IDS, grip } from '../src/world/WeatherModel.js';

const run = (w, secs, dt = 0.5) => { for (let t = 0; t < secs; t += dt) w.update(dt, 12); };

test('presets are well-formed and cover the documented set', () => {
  for (const id of WEATHER_IDS) { const p = PRESETS[id]; assert.ok(p.label); for (const k of ['cloud', 'rain', 'snow', 'fog']) assert.ok(p[k] >= 0 && p[k] <= 1, `${id}.${k}`); assert.ok(!(p.rain > 0 && p.snow > 0)); }
  assert.deepEqual(WEATHER_IDS, ['clear', 'cloudy', 'rain', 'storm', 'fog', 'snow', 'freezing']);
  assert.throws(() => new WeatherModel().set('hail'));
});

test('transitions are smooth and monotone, rain wets the road, dry spell dries it again', () => {
  const w = new WeatherModel('clear'); w.set('rain');
  let prev = 0; for (let i = 0; i < 60; i++) { w.update(1, 12); assert.ok(w.rain >= prev - 1e-9 && w.rain - prev <= 0.05); prev = w.rain; }
  assert.ok(w.rain > 0.5 && w.cloud > 0.8);
  run(w, 120); assert.ok(w.wetness > 0.9); assert.equal(w.surface, 'wet'); assert.ok(Math.abs(w.gripScale - 0.62) < 0.05, `wet grip ${w.gripScale}`);
  w.set('clear'); run(w, 60); assert.ok(w.rain < 0.05);
  const wetNow = w.wetness; run(w, 400); assert.ok(w.wetness < wetNow * 0.5, 'dries'); run(w, 800); assert.equal(w.wetness, 0);
  assert.equal(w.gripScale, 1);
});

test('snow settles when freezing, grip drops to ~0.3, then melts in warm weather', () => {
  const w = new WeatherModel('clear'); w.set('snow'); run(w, 200, 1);
  assert.ok(w.snowCover > 0.9, `cover ${w.snowCover}`); assert.equal(w.surface, 'snow'); assert.ok(Math.abs(w.gripScale - 0.3) < 0.06);
  assert.equal(w.precipitation, 'snow');
  w.set('clear'); run(w, 1500, 1); assert.ok(w.snowCover < 0.1, `melted ${w.snowCover}`);
});

test('freezing rain glazes the road to ice grip, much worse than wet', () => {
  const w = new WeatherModel('clear'); w.set('freezing'); run(w, 400, 1);
  assert.ok(w.ice > 0.9 && w.surface === 'ice'); assert.ok(w.gripScale < 0.2);
  assert.ok(grip({ wetness: 1, snowCover: 0, ice: 0 }) > w.gripScale * 3);
});

test('dynamic mode changes weather on its own, deterministic per seed, never picking snow or ice', () => {
  const seq = (seed) => { const w = new WeatherModel('clear', { seed, transition: 20 }); w.setDynamic(true); const seen = []; for (let i = 0; i < 4000; i++) { w.update(1, 12); if (seen[seen.length - 1] !== w.target) seen.push(w.target); } return seen; };
  const a = seq(7), b = seq(7), c = seq(8);
  assert.deepEqual(a, b); assert.ok(a.length > 5, `changes ${a.length}`); assert.ok(!a.includes('snow') && !a.includes('freezing'));
  assert.notDeepEqual(a, c);
});

test('storm produces lightning flashes that decay; temperature has a daily swing', () => {
  const w = new WeatherModel('storm'); let flashes = 0, was = 0;
  for (let i = 0; i < 600; i++) { w.update(0.1, 12); if (w.flash > 0.9 && was <= 0.9) flashes++; was = w.flash; }
  assert.ok(flashes >= 2, `flashes ${flashes}`);
  const c = new WeatherModel('clear'); c.update(0, 15); const warm = c.temperature; c.update(0, 3); assert.ok(warm > c.temperature + 3);
});
