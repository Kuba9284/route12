const STORAGE_KEY = 'bussim.settings.v1';

export const DEFAULT_SETTINGS = Object.freeze({
  graphics: {
    resolutionScale: 1.0,
    antialiasing: true,
    shadowQuality: 'high',
    ambientOcclusion: true,
    reflectionQuality: 'medium',
    drawDistance: 600,
    weatherParticles: 'high',
    adaptiveResolution: false,
    vsync: true,
  },
  gameplay: {
    steeringSensitivity: 1.0,
    steeringAssist: 0.5,
    engine: 'standard',
    transmission: 'automatic',
    drivingAssists: true,
    collisionAssist: true,
    trafficDensity: 'medium',
    timeSpeed: 1,
    startHour: 8,
    weatherBehavior: 'manual',
    weather: 'clear',
    touchControls: 'auto',
    touchSize: 1.0,
  },
  camera: { fov: 75, mouseSensitivity: 1.0, smoothing: 0.5, movementIntensity: 0.6 },
  meta: { mobileTuned: false },
  audio: { master: 0.8, engine: 1.0, environment: 0.8, interior: 0.8, effects: 1.0 },
});

function clone(o) { return JSON.parse(JSON.stringify(o)); }

/** Recursively merge `src` into a copy of `base`, keeping only keys (and types) that exist in `base`. */
export function mergeKnown(base, src) {
  const out = clone(base);
  if (!src || typeof src !== 'object') return out;
  for (const key of Object.keys(out)) {
    if (!(key in src)) continue;
    const b = out[key];
    const s = src[key];
    if (b && typeof b === 'object' && !Array.isArray(b)) out[key] = mergeKnown(b, s);
    else if (typeof s === typeof b) out[key] = s;
  }
  return out;
}

/** localStorage, or null when the browser blocks it (Safari private or 'block all cookies' modes throw on access). */
function safeStorage() { try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch { return null; } }

export class Settings {
  /** @param {Storage|null} storage injectable for tests */
  constructor(storage = safeStorage()) {
    this.storage = storage;
    this.data = clone(DEFAULT_SETTINGS);
    this.listeners = new Set();
    this.load();
  }

  load() {
    try {
      const raw = this.storage?.getItem(STORAGE_KEY);
      if (raw) this.data = mergeKnown(DEFAULT_SETTINGS, JSON.parse(raw));
    } catch (err) {
      console.warn('[Settings] could not load saved settings, using defaults', err);
      this.data = clone(DEFAULT_SETTINGS);
    }
  }

  save() {
    try { this.storage?.setItem(STORAGE_KEY, JSON.stringify(this.data)); }
    catch (err) { console.warn('[Settings] could not persist settings', err); }
  }

  /** Subscribe to changes: fn(path, value). Returns an unsubscribe function. */
  onChange(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  _emit(path, value) { for (const f of this.listeners) f(path, value); }

  get(path) { return path.split('.').reduce((o, k) => (o == null ? o : o[k]), this.data); }

  set(path, value) {
    const keys = path.split('.');
    const last = keys.pop();
    const target = keys.reduce((o, k) => o?.[k], this.data);
    if (!target || !(last in target)) throw new Error(`Settings: unknown key "${path}"`);
    target[last] = value;
    this.save();
    this._emit(path, value);
  }

  reset() { this.data = clone(DEFAULT_SETTINGS); this.save(); this._emit('*', null); }
}
