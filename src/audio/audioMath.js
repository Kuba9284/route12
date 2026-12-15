/**
 * Pure mapping from simulation state to sound parameters. No Web Audio here, so it is unit tested in node.
 * All frequencies in Hz, gains are linear 0..1 before the bus faders.
 */
export const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
export const lerp = (a, b, t) => a + (b - a) * t;
export const smoothstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

/** Exponential smoothing factor for a frame of length dt with time constant tau. */
export const smoothK = (dt, tau) => 1 - Math.exp(-Math.max(0, dt) / Math.max(1e-4, tau));

/** UI fader 0..1 -> linear gain (gentle power curve, 0 stays 0). */
export const faderGain = (v) => Math.pow(clamp(Number(v) || 0, 0, 1.5), 1.7);

/** Firing frequency of a four-stroke engine: cylinders / 2 firings per revolution. */
export const firingHz = (rpm, cylinders = 6) => (Math.max(0, rpm) / 60) * (cylinders / 2);

/** Diesel engine voice. */
export function engineVoice({ rpm = 0, throttle = 0, load = 0, boost = 0, state = 'off', cylinders = 6, maxRpm = 2400 }) {
  const r = clamp(rpm / maxRpm, 0, 1.15);
  const running = state === 'running';
  const cranking = state === 'cranking';
  // Audible whenever the crank is turning; fades out with the spin-down after shut-down.
  const audible = smoothstep(60, 330, rpm);
  const effort = clamp(0.25 + 0.55 * load + 0.45 * throttle, 0, 1);
  return {
    fire: Math.max(4, firingHz(rpm, cylinders)),
    gain: audible * (cranking ? 0.5 : 0.28 + 0.5 * effort) * (0.7 + 0.3 * r),
    cutoff: 240 + 2800 * (0.15 + 0.85 * effort) * (0.45 + 0.55 * r),
    noiseGain: audible * (0.04 + 0.2 * effort) * (running ? 1 : 0.5),
    noiseFreq: 500 + 1700 * r,
    turboGain: running ? clamp(boost, 0, 1) ** 1.3 * 0.05 : 0,
    turboFreq: 1800 + clamp(boost, 0, 1) * 5200 + r * 800,
    starterGain: cranking ? 0.07 : 0,
    starterFreq: 260 + clamp(rpm, 0, 400) * 0.35,
  };
}

/** Tyre / road roar. surface: asphalt | kerb | grass. */
export function tyreVoice({ speed = 0, slip = false, surface = 'asphalt', wetness = 0, snow = 0 }) {
  const v = Math.abs(speed);
  const base = smoothstep(0.3, 4, v) * (0.12 + 0.55 * smoothstep(2, 22, v));
  const rough = surface === 'grass' ? 1.8 : surface === 'kerb' ? 1.25 : 1;
  const snowMute = 1 - 0.6 * clamp(snow, 0, 1);
  return {
    roarGain: base * rough * snowMute,
    roarFreq: 220 + v * 24 + (surface === 'grass' ? 120 : 0),
    rumbleGain: smoothstep(0.5, 12, v) * 0.45 * rough,
    hissGain: smoothstep(1, 18, v) * clamp(wetness, 0, 1) * 0.28 * (1 - 0.8 * clamp(snow, 0, 1)),
    squealGain: slip && v > 3 ? clamp(0.06 + v * 0.006, 0, 0.18) : 0,
    squealFreq: 720 + v * 14,
  };
}

/** Wind rushing past the body; wind is the weather's own speed in m/s. */
export function windVoice({ speed = 0, wind = 0 }) {
  const eff = Math.abs(speed) + wind * 0.6;
  return { gain: clamp((eff / 38) ** 2, 0, 1) * 0.7 + clamp(wind / 12, 0, 1) * 0.08, freq: 260 + eff * 22 };
}

export function rainVoice({ rain = 0, snow = 0, speed = 0 }) {
  const r = clamp(rain, 0, 1);
  return { gain: r ** 0.8 * 0.55 * (1 + clamp(Math.abs(speed) / 40, 0, 0.4)), roof: r ** 0.8 * 0.45, snowHush: clamp(snow, 0, 1) * 0.05 };
}

/** 0 = standing outside, 1 = inside the closed cab. Open front door lets the outside in. */
export function interiorMix({ cameraInterior = false, doorOpen = 0 }) {
  return cameraInterior ? clamp(1 - 0.55 * clamp(doorOpen, 0, 1), 0, 1) : 0;
}

/** Seconds between a lightning flash and its thunder (a distant strike is quieter and later). */
export function thunderDelay(rnd = Math.random()) { return 0.25 + rnd * 3.2; }
export function thunderGain(delay) { return clamp(1.1 - delay * 0.22, 0.3, 1); }

/** Detects the moment a wiper arm reverses (end of a sweep). */
export function wiperReversal(prev, cur, eps = 1e-3) {
  if (prev == null) return null;
  if (prev < 0.97 && cur >= 0.97) return 'top';
  if (prev > 0.03 && cur <= 0.03 + eps) return 'rest';
  return null;
}

/** Soft pseudo random generator so sound design is repeatable in tests. */
export function mulberry32(a) { return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
