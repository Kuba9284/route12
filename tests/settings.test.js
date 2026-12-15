import test from 'node:test';
import assert from 'node:assert/strict';
import { Settings, DEFAULT_SETTINGS, mergeKnown } from '../src/settings/Settings.js';

function memStorage(initial = {}) {
  const m = new Map(Object.entries(initial));
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), _m: m };
}

test('defaults load with empty storage', () => {
  const s = new Settings(memStorage());
  assert.deepEqual(s.data, DEFAULT_SETTINGS);
});

test('settings persist across instances', () => {
  const st = memStorage();
  const a = new Settings(st);
  a.set('camera.fov', 85);
  a.set('audio.master', 0.3);
  const b = new Settings(st);
  assert.equal(b.get('camera.fov'), 85);
  assert.equal(b.get('audio.master'), 0.3);
});

test('unknown keys and wrong types in stored data are ignored', () => {
  const st = memStorage({ 'bussim.settings.v1': JSON.stringify({ camera: { fov: 'wide', bogus: 1 }, evil: {} }) });
  const s = new Settings(st);
  assert.equal(s.get('camera.fov'), DEFAULT_SETTINGS.camera.fov);
  assert.equal(s.get('camera.bogus'), undefined);
  assert.equal(s.get('evil'), undefined);
});

test('corrupt JSON falls back to defaults', () => {
  const s = new Settings(memStorage({ 'bussim.settings.v1': '{not json' }));
  assert.deepEqual(s.data, DEFAULT_SETTINGS);
});

test('set rejects unknown keys', () => {
  const s = new Settings(memStorage());
  assert.throws(() => s.set('camera.nope', 1));
});

test('mergeKnown does not mutate base', () => {
  const base = { a: { b: 1 } };
  mergeKnown(base, { a: { b: 2 } });
  assert.equal(base.a.b, 1);
});
