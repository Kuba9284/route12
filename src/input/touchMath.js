/** Pure maths for the on-screen controls. */
export const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
/** Steering-wheel lock in degrees each way (1.75 turns each way: 3.5 turns lock to lock like a real bus). */
export const MAX_WHEEL_DEG = 630;

/** Smallest signed difference between two angles in radians. */
export function angleDelta(a, b) { let d = b - a; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d; }

/**
 * Wheel angle (degrees, clockwise positive) after the finger moves from angle a0 to a1 (radians, around the wheel centre),
 * given the current wheel angle. It works on the small step between two pointer events, so the wheel keeps turning past
 * a half turn (and several full turns) instead of wrapping back to straight; it stops at +-maxDeg.
 */
export function wheelStep(deg, a0, a1, maxDeg = MAX_WHEEL_DEG) { return clamp(deg + (angleDelta(a0, a1) * 180) / Math.PI, -maxDeg, maxDeg); }

/** Wheel degrees -> steer command -1..1 with a slight centre dead-zone so the bus tracks straight. */
export function steerFromDegrees(deg, maxDeg = MAX_WHEEL_DEG, dead = 0.03) {
  const v = clamp(deg / maxDeg, -1, 1); const m = Math.abs(v);
  return m < dead ? 0 : Math.sign(v) * (m - dead) / (1 - dead);
}

/** Spring the wheel back to centre; returns the new angle. */
export function wheelReturn(deg, dt, rate = 600) { const step = rate * dt; return Math.abs(deg) <= step ? 0 : deg - Math.sign(deg) * step; }

/** Vertical position on a pedal (top = full, bottom = light touch) -> 0..1. */
export function pedalFromY(y, top, height, min = 0.25) { return clamp(min + (1 - min) * (1 - (y - top) / Math.max(1, height)), min, 1); }

/** Base unit in px for the touch layout: scales with the short side of the screen and the user's size setting. */
export function touchUnit(w, h, size = 1) { return clamp((Math.min(w, h) / 9) * size, 30, 74); }
