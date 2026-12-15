/** Device detection and the phone quality preset. Kept free of DOM globals (they are passed in) so it is unit tested. */

export const MOBILE_PRESET = Object.freeze({
  'graphics.resolutionScale': 0.65,
  'graphics.shadowQuality': 'low',
  'graphics.ambientOcclusion': false,
  'graphics.reflectionQuality': 'low',
  'graphics.drawDistance': 350,
  'graphics.adaptiveResolution': true,
  'graphics.weatherParticles': 'low',
});

/** True when the primary input is a touch screen. env: {coarse:boolean, maxTouchPoints:number}. */
export function detectTouch({ coarse = false, maxTouchPoints = 0 } = {}) { return !!coarse || maxTouchPoints > 0; }

/** A phone-sized screen: the short side is small. */
export function isPhoneSized(w, h) { return Math.min(w, h) <= 600; }

/**
 * Should on-screen controls be shown?  setting: 'auto' | 'on' | 'off'; query: '1' | '0' | null (URL override wins).
 */
export function resolveTouchControls(setting, touchDevice, query = null) {
  if (query === '1') return true;
  if (query === '0') return false;
  if (setting === 'on') return true;
  if (setting === 'off') return false;
  return !!touchDevice;
}

/** First run on a phone: apply the light preset once, without ever overwriting choices the player already made. */
export function applyMobileDefaults(settings, { touchDevice, w, h }) {
  if (!touchDevice || !isPhoneSized(w, h) || settings.get('meta.mobileTuned')) return false;
  for (const [path, value] of Object.entries(MOBILE_PRESET)) settings.set(path, value);
  settings.set('meta.mobileTuned', true);
  return true;
}

export function currentDevice(win = window) {
  return {
    touchDevice: detectTouch({ coarse: !!win.matchMedia?.('(pointer: coarse)').matches, maxTouchPoints: win.navigator?.maxTouchPoints ?? 0 }),
    w: win.innerWidth, h: win.innerHeight,
  };
}
