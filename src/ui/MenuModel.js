import { ENGINES, ENGINE_ORDER, engineSummary } from '../vehicle/specs.js';
import { WEATHER_IDS, PRESETS } from '../world/WeatherModel.js';

export const WEATHER_CHOICES = WEATHER_IDS.map((id) => ({ id, label: PRESETS[id].label }));

export const PAGES = ['main', 'vehicle', 'controls', 'settings'];
export const TIME_PRESETS = [
  { id: 'morning', label: 'Morning', hour: 8 }, { id: 'noon', label: 'Noon', hour: 12 },
  { id: 'dusk', label: 'Dusk', hour: 17.75 }, { id: 'night', label: 'Night', hour: 23 },
];
export const TRANSMISSIONS = ['automatic', 'manual'];

const BLURB = {
  small: 'Light and frugal. Fine on the flat, slow on hills and with a full load.',
  standard: 'The balanced all-rounder for a typical city route.',
  powerful: 'Big-displacement pulling power for hills and heavy loads. Thirstier.',
};

/** Everything a menu card needs to show about an engine, derived from the same data the simulation uses. */
export function engineCard(id) {
  const spec = ENGINES[id];
  if (!spec) throw new Error(`unknown engine '${id}'`);
  const s = engineSummary(spec);
  return {
    id, name: spec.name, label: spec.label, blurb: BLURB[id] ?? '',
    displacement: spec.displacement, cylinders: spec.cylinders, idleRpm: spec.idleRpm, maxRpm: spec.maxRpm,
    peakKw: Math.round(s.peakPowerKw), peakHp: Math.round(s.peakPowerHp), peakPowerRpm: s.peakPowerRpm,
    peakTorque: Math.round(s.peakTorque), peakTorqueRpm: s.peakTorqueRpm, bsfc: spec.bsfc,
  };
}

/** Torque (Nm) and power (kW) over the usable rpm range, for the card's curve plot. */
export function engineCurve(id, steps = 40) {
  const spec = ENGINES[id]; const t = spec.torque; const out = [];
  const lo = t[0][0], hi = spec.maxRpm;
  for (let i = 0; i <= steps; i++) {
    const rpm = lo + ((hi - lo) * i) / steps;
    let k = 0; while (k < t.length - 2 && rpm > t[k + 1][0]) k++;
    const [r0, t0] = t[k], [r1, t1] = t[k + 1]; const f = Math.min(1, Math.max(0, (rpm - r0) / (r1 - r0)));
    const tq = t0 + (t1 - t0) * f;
    out.push({ rpm, torque: tq, kw: (tq * rpm * Math.PI) / 30 / 1000 });
  }
  return out;
}

export const CONTROLS_LIST = [
  ['Drive', [['W', 'Accelerate'], ['S', 'Brake / reverse pedal'], ['A / D', 'Steer left / right'], ['Space', 'Parking brake'], ['F', 'Engine start / stop'], ['G / R / N / P', 'Select Drive / Reverse / Neutral / Park'], ['Arrow Up / Down', 'Shift up / down (manual)'], ['H', 'Horn']]],
  ['Lights & signals', [['L', 'Lights (off / position / low)'], ['B', 'High beam'], ['Q / Z', 'Left / right indicator'], ['X', 'Hazard lights'], ['I', 'Wipers']]],
  ['Bus', [['O / K', 'Front / rear door'], ['Backspace', 'Reposition the bus'], ['Y', 'Cycle weather'], ['U', 'Autopilot on/off (drives to the map destination)'], ['V', 'Autopilot mode: Grandma / Relaxed / Normal / Sport / Max Verstappen'], ['Mouse', 'Click cockpit switches']]],
  ['Camera & map', [['C', 'Cycle camera'], ['1 – 6', 'Look presets (cockpit)'], ['M', 'Full map'], ['J', 'Minimap on / off'], ['F2 / F3', 'Telemetry / debug overlay']]],
];

/** Menu state: current page and the vehicle choice that will be launched. Pure logic, no DOM. */
export class MenuModel {
  constructor({ engine = 'standard', transmission = 'automatic', settings = null, startHour = 8, weather = 'clear' } = {}) {
    this.weather = PRESETS[weather] ? weather : 'clear';
    this.startHour = Number.isFinite(startHour) ? ((startHour % 24) + 24) % 24 : 8;
    this.settings = settings;
    this.page = 'main';
    this.engine = ENGINES[engine] ? engine : 'standard';
    this.transmission = TRANSMISSIONS.includes(transmission) ? transmission : 'automatic';
    this.listeners = new Set();
  }
  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  _emit() { for (const f of this.listeners) f(this); }
  go(page) { if (!PAGES.includes(page)) throw new Error(`unknown page '${page}'`); this.page = page; this._emit(); }
  back() { if (this.page === 'main') return false; this.page = 'main'; this._emit(); return true; }
  selectEngine(id) { if (!ENGINES[id]) throw new Error(`unknown engine '${id}'`); this.engine = id; this._emit(); }
  cycleEngine(dir) { const i = ENGINE_ORDER.indexOf(this.engine); this.engine = ENGINE_ORDER[(i + dir + ENGINE_ORDER.length) % ENGINE_ORDER.length]; this._emit(); return this.engine; }
  setTransmission(t) { if (!TRANSMISSIONS.includes(t)) throw new Error(`unknown transmission '${t}'`); this.transmission = t; this._emit(); }
  setStartHour(h) { if (!Number.isFinite(h)) throw new Error('bad hour'); this.startHour = ((h % 24) + 24) % 24; this._emit(); }
  setWeather(id) { if (!PRESETS[id]) throw new Error(`unknown weather '${id}'`); this.weather = id; this._emit(); }
  toggleTransmission() { this.setTransmission(this.transmission === 'automatic' ? 'manual' : 'automatic'); return this.transmission; }
  /** Query string that starts the drive scene with this configuration. */
  launchQuery(extra = {}) {
    const q = new URLSearchParams({ scene: 'drive', engine: this.engine, trans: this.transmission, time: String(this.startHour), weather: this.weather, cam: 'cockpit', ...extra });
    return `?${q.toString()}`;
  }
}
