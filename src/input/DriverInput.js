/**
 * Keyboard -> driver commands. Pedals are smoothed so they feel like pedals, not switches.
 * Key bindings come from settings.controls (KeyboardEvent.code values).
 */
const approach = (v, target, rise, fall, dt) => {
  const r = target > v ? rise : fall;
  return v + Math.max(-r * dt, Math.min(r * dt, target - v));
};

export const DEFAULT_KEYS = {
  throttle: 'KeyW', brake: 'KeyS', left: 'KeyA', right: 'KeyD', parking: 'Space',
  engine: 'KeyF', gearR: 'KeyR', gearN: 'KeyN', gearP: 'KeyP', gearD: 'KeyG',
  shiftUp: 'ArrowUp', shiftDown: 'ArrowDown', camera: 'KeyC', horn: 'KeyH', lights: 'KeyL', highBeam: 'KeyB',
  indLeft: 'KeyQ', indRight: 'KeyZ', hazard: 'KeyX', wipers: 'KeyI', doorFront: 'KeyO', doorRear: 'KeyK',
  recover: 'Backspace', map: 'KeyM', interact: 'KeyE',
};

export class DriverInput {
  constructor(input, keys = DEFAULT_KEYS) {
    this.input = input;
    this.keys = { ...DEFAULT_KEYS, ...keys };
    this.throttle = 0; this.brake = 0; this.steer = 0;
    this.analog = null;   // on-screen controls: {throttle, brake, steer}, 0..1 / -1..1, or null
    this.override = null; // test hook: {throttle, brake, steer}
    this.locked = false;
  }
  pressed(name) { return this.input.wasPressed(this.keys[name]); }
  held(name) { return this.input.isDown(this.keys[name]); }

  /** Call once per fixed step. */
  update(dt) {
    const o = this.override ?? (this.locked ? { throttle: 0, brake: 0, steer: 0 } : null);
    const a = this.analog;
    const tThr = o ? o.throttle ?? 0 : Math.max(this.held('throttle') ? 1 : 0, a?.throttle ?? 0);
    const tBrk = o ? o.brake ?? 0 : Math.max(this.held('brake') ? 1 : 0, a?.brake ?? 0);
    const tSt = o ? o.steer ?? 0 : Math.max(-1, Math.min(1, (this.held('right') ? 1 : 0) - (this.held('left') ? 1 : 0) + (a?.steer ?? 0)));
    this.throttle = approach(this.throttle, tThr, 3.0, 5.0, dt);
    this.brake = approach(this.brake, tBrk, 4.0, 6.0, dt);
    this.steer = tSt; // the vehicle applies steering rate limiting itself
  }
}
