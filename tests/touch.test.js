import test from 'node:test';
import assert from 'node:assert/strict';
import { angleDelta, wheelStep, steerFromDegrees, wheelReturn, pedalFromY, touchUnit, MAX_WHEEL_DEG } from '../src/input/touchMath.js';
import { detectTouch, isPhoneSized, resolveTouchControls, applyMobileDefaults, MOBILE_PRESET } from '../src/core/Device.js';
import { Settings } from '../src/settings/Settings.js';
import { DriverInput } from '../src/input/DriverInput.js';

const mem = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }; };

test('wheel drag: angle difference wraps, clamps and maps to steering with a dead zone', () => {
  assert.ok(Math.abs(angleDelta(3.0, -3.0) - (2 * Math.PI - 6.0)) < 1e-9);
  assert.equal(Math.round(wheelStep(0, 0, Math.PI / 4)), 45);
  assert.equal(wheelStep(MAX_WHEEL_DEG - 5, 0, 1), MAX_WHEEL_DEG, 'stops at full lock');
  assert.equal(wheelStep(-MAX_WHEEL_DEG + 5, 0, -1), -MAX_WHEEL_DEG);
  assert.equal(steerFromDegrees(0), 0); assert.equal(steerFromDegrees(2), 0);
  assert.equal(steerFromDegrees(MAX_WHEEL_DEG), 1); assert.equal(steerFromDegrees(-MAX_WHEEL_DEG), -1);
  assert.ok(steerFromDegrees(MAX_WHEEL_DEG / 2) > 0.45 && steerFromDegrees(MAX_WHEEL_DEG / 2) < 0.52);
});
test('wheel springs back to centre without overshoot', () => {
  let d = 100; for (let i = 0; i < 60; i++) { const n = wheelReturn(d, 1 / 60); assert.ok(Math.abs(n) <= Math.abs(d)); d = n; }
  assert.equal(d, 0); assert.equal(wheelReturn(-3, 1), 0);
});
test('pedals: bottom is a light touch, top is full', () => {
  assert.equal(pedalFromY(200, 100, 100), 0.25); assert.equal(pedalFromY(100, 100, 100), 1);
  assert.ok(Math.abs(pedalFromY(150, 100, 100) - 0.625) < 1e-9); assert.equal(pedalFromY(-50, 100, 100), 1);
});
test('layout unit scales with the short side and is bounded', () => {
  assert.ok(touchUnit(844, 390) > 40 && touchUnit(844, 390) < 46); assert.equal(touchUnit(300, 200), 30); assert.equal(touchUnit(3000, 2000, 1.5), 74);
});
test('touch detection and the on/off/auto setting', () => {
  assert.equal(detectTouch({}), false); assert.equal(detectTouch({ coarse: true }), true); assert.equal(detectTouch({ maxTouchPoints: 5 }), true);
  assert.equal(resolveTouchControls('auto', true), true); assert.equal(resolveTouchControls('auto', false), false);
  assert.equal(resolveTouchControls('on', false), true); assert.equal(resolveTouchControls('off', true), false);
  assert.equal(resolveTouchControls('off', false, '1'), true); assert.equal(resolveTouchControls('on', true, '0'), false);
  assert.ok(isPhoneSized(844, 390) && !isPhoneSized(1280, 720));
});
test('phone preset is applied once, only on phones, and never again after the player changes it', () => {
  const s = new Settings(mem());
  assert.equal(applyMobileDefaults(s, { touchDevice: false, w: 1280, h: 720 }), false);
  assert.equal(applyMobileDefaults(s, { touchDevice: true, w: 1280, h: 800 }), false); // tablet/desktop touch: untouched
  assert.equal(s.get('graphics.resolutionScale'), 1);
  assert.equal(applyMobileDefaults(s, { touchDevice: true, w: 844, h: 390 }), true);
  for (const [k, v] of Object.entries(MOBILE_PRESET)) assert.equal(s.get(k), v);
  s.set('graphics.resolutionScale', 0.9);
  assert.equal(applyMobileDefaults(s, { touchDevice: true, w: 844, h: 390 }), false);
  assert.equal(s.get('graphics.resolutionScale'), 0.9);
});
test('analog touch input adds to the keyboard and is clamped', () => {
  const held = new Set(); const driver = new DriverInput({ isDown: (c) => held.has(c), wasPressed: () => false });
  driver.analog = { throttle: 0.6, brake: 0, steer: 0.5 };
  for (let i = 0; i < 240; i++) driver.update(1 / 120);
  assert.ok(Math.abs(driver.throttle - 0.6) < 1e-6 && driver.steer === 0.5 && driver.brake === 0);
  held.add('KeyD'); driver.update(1 / 120); assert.equal(driver.steer, 1);
  held.add('KeyA'); driver.update(1 / 120); assert.equal(driver.steer, 0.5);
});
test('touch settings exist with safe defaults', () => {
  const s = new Settings(mem()); assert.equal(s.get('gameplay.touchControls'), 'auto'); assert.equal(s.get('gameplay.touchSize'), 1); assert.equal(s.get('meta.mobileTuned'), false);
});

test('a drag of more than half a turn keeps turning the wheel instead of wrapping back to straight', () => {
  // finger circles the wheel centre in 10 degree steps for 2.8 turns
  let deg = 0, a = 0, prevDeg = 0;
  for (let i = 1; i <= 100; i++) { const na = (i * 10 * Math.PI) / 180; deg = wheelStep(deg, a, Math.atan2(Math.sin(na), Math.cos(na))); a = Math.atan2(Math.sin(na), Math.cos(na)); assert.ok(deg >= prevDeg, `step ${i}: ${deg} < ${prevDeg}`); prevDeg = deg; }
  assert.ok(deg > 880, `after 1000 degrees of finger travel the wheel shows ${deg}`);
  assert.ok(steerFromDegrees(deg) > 0.9);
});
