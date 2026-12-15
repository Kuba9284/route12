/** Pure weather state machine: presets, smooth transitions, road wetness/snow/ice, grip and dynamic changes. */
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const lerp = (a, b, t) => a + (b - a) * t;

export const WEATHER_IDS = ['clear', 'cloudy', 'rain', 'storm', 'fog', 'snow', 'freezing'];

/** cloud 0..1 overcast, rain/snow 0..1 intensity, fog 0..1 density, wind m/s, temp °C (base). */
export const PRESETS = {
  clear: { label: 'Clear', cloud: 0.05, rain: 0, snow: 0, fog: 0, wind: 1.5, temp: 17 },
  cloudy: { label: 'Cloudy', cloud: 0.75, rain: 0, snow: 0, fog: 0.08, wind: 3, temp: 14 },
  rain: { label: 'Rain', cloud: 0.9, rain: 0.55, snow: 0, fog: 0.2, wind: 4, temp: 11 },
  storm: { label: 'Storm', cloud: 1.0, rain: 1.0, snow: 0, fog: 0.3, wind: 9, temp: 10 },
  fog: { label: 'Fog', cloud: 0.6, rain: 0, snow: 0, fog: 0.9, wind: 0.5, temp: 8 },
  snow: { label: 'Snow', cloud: 0.9, rain: 0, snow: 0.7, fog: 0.3, wind: 2.5, temp: -3 },
  freezing: { label: 'Freezing rain', cloud: 0.95, rain: 0.5, snow: 0, fog: 0.25, wind: 3, temp: -5 },
};

/** Transitions between these happen automatically in "dynamic" mode (no snow/ice: the fixed date is late September). */
const DYNAMIC_NEXT = {
  clear: [['clear', 0.35], ['cloudy', 0.5], ['fog', 0.15]],
  cloudy: [['clear', 0.3], ['cloudy', 0.15], ['rain', 0.45], ['fog', 0.1]],
  rain: [['cloudy', 0.4], ['rain', 0.15], ['storm', 0.2], ['clear', 0.25]],
  storm: [['rain', 0.7], ['cloudy', 0.3]],
  fog: [['clear', 0.4], ['cloudy', 0.5], ['fog', 0.1]],
};

export function grip({ wetness, snowCover, ice }) {
  const wet = 1 - 0.38 * wetness; // 0.62 fully wet
  const snow = 1 - 0.7 * snowCover; // 0.30 fully snow covered
  const glaze = 1 - 0.88 * ice; // 0.12 black ice
  return Math.min(wet, snow, glaze);
}

export function surfaceName(w) { return w.ice > 0.4 ? 'ice' : w.snowCover > 0.4 ? 'snow' : w.wetness > 0.4 ? 'wet' : 'dry'; }

export class WeatherModel {
  constructor(id = 'clear', { seed = 1, transition = 1 } = {}) {
    const p = PRESETS[id] ?? PRESETS.clear;
    this.id = PRESETS[id] ? id : 'clear'; this.target = this.id;
    this.cloud = p.cloud; this.rain = p.rain; this.snow = p.snow; this.fog = p.fog; this.wind = p.wind; this.baseTemp = p.temp;
    this.wetness = p.rain > 0 ? 1 : 0; this.snowCover = p.snow > 0 ? 1 : 0; this.ice = id === 'freezing' ? 1 : 0;
    this.flash = 0; this._flashT = 5;
    this.dynamic = false; this._dynT = 0; this._seed = seed >>> 0; this.transition = transition; // transition = speed multiplier (tests use large values)
    this.hours = 12;
  }

  _rnd() { this._seed = (this._seed * 1664525 + 1013904223) >>> 0; return this._seed / 4294967296; }

  set(id) { if (!PRESETS[id]) throw new Error(`unknown weather '${id}'`); this.target = id; }
  cycle() { const i = WEATHER_IDS.indexOf(this.target); this.set(WEATHER_IDS[(i + 1) % WEATHER_IDS.length]); return this.target; }
  setDynamic(on) { this.dynamic = !!on; this._dynT = 90 + this._rnd() * 120; }

  get temperature() { return this.baseTemp + 3 * Math.sin(((this.hours - 9) / 24) * Math.PI * 2); }
  get gripScale() { return grip(this); }
  get surface() { return surfaceName(this); }
  get precipitation() { return this.rain > 0.02 ? 'rain' : this.snow > 0.02 ? 'snow' : 'none'; }
  get label() { return PRESETS[this.target].label; }

  update(dt, hours = this.hours) {
    this.hours = hours;
    const k = this.transition;
    if (this.dynamic) {
      this._dynT -= dt * k;
      if (this._dynT <= 0) {
        const opts = DYNAMIC_NEXT[this.target] ?? DYNAMIC_NEXT.clear; let r = this._rnd(), pick = opts[opts.length - 1][0];
        for (const [id, p] of opts) { if (r < p) { pick = id; break; } r -= p; }
        this.target = pick; this._dynT = 150 + this._rnd() * 240; // 2.5 – 6.5 minutes per state
      }
    }
    const t = PRESETS[this.target];
    const step = (cur, tgt, secs) => cur + clamp(tgt - cur, -dt * k / secs, dt * k / secs);
    this.cloud = step(this.cloud, t.cloud, 40); this.fog = step(this.fog, t.fog, 60);
    this.rain = step(this.rain, t.rain, 25); this.snow = step(this.snow, t.snow, 25);
    this.wind += clamp(t.wind - this.wind, -dt * k * 0.3, dt * k * 0.3);
    this.baseTemp += clamp(t.temp - this.baseTemp, -dt * k * 0.2, dt * k * 0.2); // °C per second
    const temp = this.temperature;
    // Road surface: wets while it rains, dries slowly afterwards; snow settles when freezing and melts above ~1 °C; freezing rain glazes the road.
    if (this.rain > 0.03) this.wetness = clamp(this.wetness + dt * k * this.rain * 0.08, 0, 1);
    else this.wetness = clamp(this.wetness - dt * k * 0.004 * (1 + 2 * (1 - this.cloud)), 0, 1);
    if (this.snow > 0.03 && temp < 1.5) this.snowCover = clamp(this.snowCover + dt * k * this.snow * 0.03, 0, 1);
    else if (temp > 1) { const m = dt * k * 0.008 * (1 + 0.2 * temp); const before = this.snowCover; this.snowCover = clamp(this.snowCover - m, 0, 1); this.wetness = clamp(this.wetness + (before - this.snowCover) * 0.5, 0, 1); }
    if (this.rain > 0.03 && temp < 0.5) this.ice = clamp(this.ice + dt * k * this.rain * 0.06, 0, 1);
    else if (temp > 0.5) this.ice = clamp(this.ice - dt * k * 0.01, 0, 1);
    // Lightning flashes in a storm
    this.flash = Math.max(0, this.flash - dt * 4);
    if (this.rain > 0.85 && this.target === 'storm') { this._flashT -= dt; if (this._flashT <= 0) { this.flash = 1; this._flashT = 5 + this._rnd() * 10; } }
  }
}
