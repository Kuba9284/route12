import test from 'node:test';
import assert from 'node:assert/strict';
import { Settings, DEFAULT_SETTINGS } from '../src/settings/Settings.js';
import { ALL_ROWS, SETTING_GROUPS, sanitizeSetting, formatSetting } from '../src/settings/SettingsSchema.js';
import { graphicsPlan, gameplayConfig, SHADOW_SIZES } from '../src/settings/applySettings.js';

const mem = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)) }; };
const get = (o, p) => p.split('.').reduce((a, k) => a?.[k], o);

test('every schema row maps to a real setting of the right type with a default inside its range', () => {
  assert.ok(SETTING_GROUPS.length >= 3);
  for (const r of ALL_ROWS) {
    const d = get(DEFAULT_SETTINGS, r.path);
    assert.notEqual(d, undefined, r.path);
    if (r.type === 'slider') { assert.equal(typeof d, 'number'); assert.ok(d >= r.min && d <= r.max, `${r.path} default ${d}`); assert.equal(sanitizeSetting(r, d), d, `${r.path} default snaps to itself`); }
    if (r.type === 'toggle') assert.equal(typeof d, 'boolean');
    if (r.type === 'select') assert.ok(r.options.includes(d), r.path);
  }
});

test('sanitize clamps, snaps and rejects junk', () => {
  const row = ALL_ROWS.find((r) => r.path === 'graphics.resolutionScale');
  assert.equal(sanitizeSetting(row, 9), 1.5); assert.equal(sanitizeSetting(row, -1), 0.5); assert.equal(sanitizeSetting(row, 0.83), 0.85);
  const sel = ALL_ROWS.find((r) => r.type === 'select'); assert.equal(sanitizeSetting(sel, 'ultra'), sel.options[0]);
  assert.equal(formatSetting(row, 0.75), '75 %');
});

test('settings notify listeners and reset', () => {
  const s = new Settings(mem()); const seen = [];
  const off = s.onChange((p, v) => seen.push([p, v]));
  s.set('camera.fov', 90); s.reset(); off(); s.set('camera.fov', 60);
  assert.deepEqual(seen, [['camera.fov', 90], ['*', null]]);
  assert.equal(s.get('camera.fov'), 60);
});

test('graphics plan follows the settings; defaults reproduce the original tuning', () => {
  const s = new Settings(mem());
  let p = graphicsPlan(s); assert.equal(p.shadowSize, SHADOW_SIZES.high); assert.equal(p.fogFar, 600); assert.equal(p.cameraFar, 900);
  s.set('graphics.shadowQuality', 'off'); p = graphicsPlan(s); assert.equal(p.shadowsOn, false);
  s.set('graphics.drawDistance', 300); p = graphicsPlan(s); assert.ok(p.fogNear < p.fogFar && p.cameraFar > p.fogFar);
  const g = gameplayConfig(new Settings(mem())); assert.equal(g.steerRateScale, 1); assert.equal(g.steerAssistK, 1); assert.equal(g.assists, true);
});
