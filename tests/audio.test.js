import test from 'node:test';
import assert from 'node:assert/strict';
import { engineVoice, tyreVoice, windVoice, rainVoice, interiorMix, firingHz, faderGain, wiperReversal, thunderDelay, thunderGain, smoothK } from '../src/audio/audioMath.js';
import { SETTING_GROUPS } from '../src/settings/SettingsSchema.js';

test('firing frequency of a six cylinder four-stroke is 3 per revolution', () => {
  assert.equal(firingHz(1000, 6), 50);
  assert.equal(firingHz(600, 6), 30);
  assert.equal(firingHz(-5, 6), 0);
});
test('engine voice: silent when stopped, pitch and brightness rise with rpm and load', () => {
  const off = engineVoice({ rpm: 0, state: 'off' });
  assert.equal(off.gain, 0);
  const idle = engineVoice({ rpm: 650, throttle: 0, load: 0.1, state: 'running' });
  const rev = engineVoice({ rpm: 2000, throttle: 1, load: 0.9, boost: 1, state: 'running' });
  assert.ok(rev.fire > idle.fire * 2.9 && rev.gain > idle.gain && rev.cutoff > idle.cutoff * 2);
  assert.ok(rev.turboGain > 0.03 && idle.turboGain < 0.005);
  const crank = engineVoice({ rpm: 200, state: 'cranking' });
  assert.ok(crank.starterGain > 0 && crank.gain > 0 && idle.starterGain === 0);
  assert.equal(engineVoice({ rpm: 40, state: 'off' }).gain, 0); // spin-down tail ends
});
test('tyre voice: grows with speed, squeals only when slipping, wet adds hiss, snow mutes', () => {
  const still = tyreVoice({ speed: 0 }), fast = tyreVoice({ speed: 20 });
  assert.equal(still.roarGain, 0); assert.ok(fast.roarGain > 0.3);
  assert.equal(fast.squealGain, 0); assert.ok(tyreVoice({ speed: 15, slip: true }).squealGain > 0.1);
  assert.equal(tyreVoice({ speed: 2, slip: true }).squealGain, 0);
  assert.ok(tyreVoice({ speed: 20, wetness: 1 }).hissGain > 0.2 && fast.hissGain === 0);
  assert.ok(tyreVoice({ speed: 20, snow: 1 }).roarGain < fast.roarGain);
  assert.ok(tyreVoice({ speed: 20, surface: 'grass' }).roarGain > fast.roarGain);
});
test('wind and rain', () => {
  assert.ok(windVoice({ speed: 25 }).gain > windVoice({ speed: 5 }).gain * 5);
  assert.ok(windVoice({ speed: 0, wind: 12 }).gain > 0);
  assert.equal(rainVoice({ rain: 0 }).gain, 0); assert.ok(rainVoice({ rain: 1 }).gain > rainVoice({ rain: 0.3 }).gain);
});
test('cab mix: only inside, an open front door lets the outside in', () => {
  assert.equal(interiorMix({ cameraInterior: false }), 0);
  assert.equal(interiorMix({ cameraInterior: true, doorOpen: 0 }), 1);
  assert.ok(interiorMix({ cameraInterior: true, doorOpen: 1 }) < 0.5);
});
test('fader curve, smoothing, wiper reversals, thunder timing', () => {
  assert.equal(faderGain(0), 0); assert.ok(faderGain(1) === 1 && faderGain(0.5) < 0.5);
  assert.ok(smoothK(1 / 60, 0.1) > 0 && smoothK(10, 0.1) > 0.99);
  assert.equal(wiperReversal(0.5, 0.99), 'top'); assert.equal(wiperReversal(0.5, 0.02), 'rest'); assert.equal(wiperReversal(0.2, 0.4), null); assert.equal(wiperReversal(null, 0.5), null);
  assert.ok(thunderDelay(0) >= 0.25 && thunderDelay(1) <= 3.5 && thunderGain(0.3) > thunderGain(3));
});
test('settings screen has a slider for each audio bus', () => {
  const g = SETTING_GROUPS.find((x) => x.id === 'audio');
  assert.deepEqual(g.rows.map((r) => r.path), ['audio.master', 'audio.engine', 'audio.environment', 'audio.interior', 'audio.effects']);
});
