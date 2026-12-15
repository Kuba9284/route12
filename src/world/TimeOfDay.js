/** Pure maths for the 24 h clock and the lighting it implies. No three.js here so it can be unit tested. */
const D2R = Math.PI / 180;
export const LATITUDE = 52; // central Europe
export const DAY_OF_YEAR = 264; // late September: day and night about equal

export function wrapHours(h) { return ((h % 24) + 24) % 24; }

export function formatClock(hours, seconds = false) {
  const t = Math.floor(wrapHours(hours) * 3600);
  const hh = Math.floor(t / 3600), mm = Math.floor((t % 3600) / 60), ss = t % 60;
  const p = (n) => String(n).padStart(2, '0');
  return seconds ? `${p(hh)}:${p(mm)}:${p(ss)}` : `${p(hh)}:${p(mm)}`;
}

/** Sun elevation and azimuth (degrees; azimuth clockwise from north) for a local solar hour. */
export function sunPosition(hours, { latitude = LATITUDE, dayOfYear = DAY_OF_YEAR } = {}) {
  const dec = 23.44 * D2R * Math.sin(((2 * Math.PI) / 365) * (284 + dayOfYear));
  const H = (wrapHours(hours) - 12) * 15 * D2R;
  const lat = latitude * D2R;
  const sinEl = Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(H);
  const el = Math.asin(Math.max(-1, Math.min(1, sinEl)));
  const cosAz = (Math.sin(dec) - Math.sin(el) * Math.sin(lat)) / (Math.cos(el) * Math.cos(lat));
  let az = Math.acos(Math.max(-1, Math.min(1, cosAz))) / D2R;
  if (H > 0) az = 360 - az; // afternoon: west of south
  return { elevation: el / D2R, azimuth: az };
}

const clamp01 = (x) => Math.min(1, Math.max(0, x));
const smooth = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a + (b - a) * t;
const lerp3 = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

const FOG_DAY = [0.68, 0.76, 0.84], FOG_DUSK = [0.85, 0.62, 0.48], FOG_NIGHT = [0.004, 0.006, 0.014];
const HEMI_DAY = [0.74, 0.83, 0.93], HEMI_NIGHT = [0.1, 0.14, 0.26];
const SUN_HIGH = [1.0, 0.96, 0.88], SUN_LOW = [1.0, 0.62, 0.32];

/** Everything the renderer needs for a given sun elevation (degrees). Colours are linear-ish RGB triples 0..1. */
export function lightingFor(elev) {
  const day = smooth(-6, 14, elev);
  const dusk = Math.max(0, 1 - Math.abs(elev - 2) / 9); // strongest around sunrise/sunset
  const fog = lerp3(lerp3(FOG_NIGHT, FOG_DAY, day), FOG_DUSK, dusk * 0.55);
  return {
    day, dusk,
    sunIntensity: 3.0 * smooth(-1, 12, elev),
    sunColor: lerp3(SUN_LOW, SUN_HIGH, smooth(0, 28, elev)),
    hemiIntensity: lerp(0.12, 0.6, day),
    hemiColor: lerp3(HEMI_NIGHT, HEMI_DAY, day),
    envIntensity: lerp(0.05, 0.7, day),
    moonIntensity: 0.5 * (1 - smooth(-8, 4, elev)),
    fogColor: fog,
    skyHaze: clamp01(day * day + dusk * 0.6), // scales the sky shader's scattering so night is really dark
    lampLevel: clamp01((5 - elev) / 7), // street lamps fade in around dusk
    starLevel: clamp01((-4 - elev) / 8),
  };
}

/** The game clock. `scale` = game seconds per real second (1 = real time). */
export class DayClock {
  constructor(startHour = 8, scale = 1) { this.hours = wrapHours(startHour); this.scale = scale; this.days = 0; }
  tick(realDt) {
    const h = this.hours + (realDt * this.scale) / 3600;
    if (h >= 24) this.days += Math.floor(h / 24);
    this.hours = wrapHours(h);
  }
  set(hour) { this.hours = wrapHours(hour); }
  format(seconds = false) { return formatClock(this.hours, seconds); }
  get sun() { return sunPosition(this.hours); }
}
