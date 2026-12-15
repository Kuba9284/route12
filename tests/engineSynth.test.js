import test from 'node:test';
import assert from 'node:assert/strict';
import { EngineSynth, engineWorkletSource } from '../src/audio/EngineSynth.js';

const FS = 44100;
function render(seconds, p, synth = new EngineSynth(FS, 6)) {
  const n = Math.round(seconds * FS), out = new Float32Array(n);
  for (let i = 0; i < n; i += 128) { const m = Math.min(128, n - i), sub = new Float32Array(m); synth.process(sub, m, p); out.set(sub, i); }
  return out;
}
const rms = (a, from = 0) => { let s = 0; for (let i = from; i < a.length; i++) s += a[i] * a[i]; return Math.sqrt(s / (a.length - from)); };

test('engine synth: finite, bounded and silent when the crank is still', () => {
  const idle = render(2, { rpm: 650, load: 0.1, throttle: 0.05, fired: 1 });
  for (const x of idle) { assert.ok(Number.isFinite(x)); assert.ok(Math.abs(x) <= 1); }
  assert.ok(rms(idle, FS) > 0.03, 'idle is audible');
  const still = render(1, { rpm: 0, load: 0, throttle: 0, fired: 0 });
  assert.ok(rms(still) < 1e-3, 'no sound when stopped');
  const wild = render(1, { rpm: 6000, load: 1, throttle: 1, fired: 1 });
  for (const x of wild) assert.ok(Number.isFinite(x) && Math.abs(x) <= 1);
});

test('engine synth: pulse rate equals the firing frequency (3 per revolution for 6 cylinders)', () => {
  const x = render(3, { rpm: 650, load: 0.1, throttle: 0.05, fired: 1 }), from = FS;
  const env = new Float32Array(x.length - from); let m = 0;
  for (let i = 0; i < env.length; i++) { let a = 0; for (let k = 0; k < 48; k++) a += Math.abs(x[from + Math.min(x.length - from - 1, i + k)]); env[i] = a / 48; m += env[i]; }
  m /= env.length; for (let i = 0; i < env.length; i++) env[i] -= m;
  let best = 0, bestLag = 0; const lo = Math.round(FS / 60), hi = Math.round(FS / 15);
  for (let lag = lo; lag < hi; lag++) { let c = 0; for (let i = 0; i + lag < env.length; i += 3) c += env[i] * env[i + lag]; if (c > best) { best = c; bestLag = lag; } }
  const hz = FS / bestLag;
  assert.ok(Math.abs(hz - 32.5) < 2.0, `dominant pulse rate ${hz.toFixed(1)} Hz`);
});

test('engine synth: fuelled engine is louder than a closed-throttle overrun, and a cranking engine is quietest', () => {
  const loud = rms(render(2, { rpm: 1800, load: 0.9, throttle: 1, fired: 1 }), FS);
  const overrun = rms(render(2, { rpm: 1800, load: 0, throttle: 0, fired: 1 }), FS);
  const crank = rms(render(2, { rpm: 200, load: 0, throttle: 0, fired: 0 }), FS);
  assert.ok(loud > overrun * 1.4, `loaded ${loud.toFixed(3)} vs overrun ${overrun.toFixed(3)}`);
  assert.ok(crank < overrun, `cranking ${crank.toFixed(3)} vs overrun ${overrun.toFixed(3)}`);
});

test('engine synth: idle is lumpy (cylinders differ), not a perfectly regular tone', () => {
  const x = render(4, { rpm: 650, load: 0.1, throttle: 0.05, fired: 1 }), per = Math.round(FS / 32.5), peaks = [];
  for (let s = FS; s + per < x.length; s += per) { let pk = 0; for (let i = s; i < s + per; i++) pk = Math.max(pk, Math.abs(x[i])); peaks.push(pk); }
  const mean = peaks.reduce((a, b) => a + b, 0) / peaks.length, sd = Math.sqrt(peaks.reduce((a, b) => a + (b - mean) ** 2, 0) / peaks.length);
  assert.ok(sd / mean > 0.03, `pulse-to-pulse variation ${(100 * sd / mean).toFixed(1)}%`);
  assert.ok(sd / mean < 0.5, 'but not chaotic');
});

test('engine synth: worklet source is self-contained and registers the processor', () => {
  const src = engineWorkletSource();
  assert.match(src, /registerProcessor\('route12-engine'/);
  // evaluate the class text in isolation: it must not depend on anything from this module
  const Cls = new Function(`return ${EngineSynth.toString()}`)();
  const out = new Float32Array(256); new Cls(FS, 6).process(out, 256, { rpm: 800, load: 0.2, throttle: 0.2, fired: 1 });
  assert.ok(out.every(Number.isFinite));
});
