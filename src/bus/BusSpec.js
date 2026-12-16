/**
 * Single source of truth for the first bus. Model, physics and cockpit all read
 * from here so dimensions can never drift apart.
 * Axes (right-handed): +Y up, +Z forward, so the bus's LEFT side is +X and its RIGHT side is -X.
 * Passenger doors are on the right (-X, kerb side in right-hand traffic); the driver sits on the left (+X).
 * Origin: ground level, centre of the body.
 */
export const BUS = Object.freeze({
  id: 'city12',
  name: 'CITY 12 LF',
  length: 12.0,
  width: 2.55,
  height: 3.05,
  floorTop: 0.40,
  wheelRadius: 0.52,
  wheelWidth: 0.30,
  axles: {
    front: { z: 3.30, track: 2.04, steered: true, driven: false },
    rear: { z: -2.60, track: 1.88, steered: false, driven: true, dual: true },
  },
  mass: 11500,
  cgHeight: 1.05,
  cgZ: -0.36, // ~38 % of weight on the front axle
  driverEye: { x: 0.72, y: 2.06, z: 4.62 },
  doors: {
    front: { z0: 3.98, z1: 5.28 },
    rear: { z0: -1.78, z1: -0.48 },
  },
});

export const WHEEL_IDS = ['FL', 'FR', 'RL', 'RR'];

/** Contact-patch centres relative to the body origin (ground level). */
export function wheelMounts() {
  const { front, rear } = BUS.axles;
  return {
    FL: { x: front.track / 2, z: front.z, front: true, left: true },
    FR: { x: -front.track / 2, z: front.z, front: true, left: false },
    RL: { x: rear.track / 2, z: rear.z, front: false, left: true },
    RR: { x: -rear.track / 2, z: rear.z, front: false, left: false },
  };
}

/** Suspension / tyre / brake tuning (axle-appropriate approximation of an air-sprung city bus). */
export const TUNING = Object.freeze({
  mountHeight: 0.92, // spring top above ground at design ride height
  restLength: 0.40, // suspension length at design load
  droop: 0.12, // extra extension beyond design length
  bump: 0.16, // compression travel before the bump stop
  frontShare: 0.38,
  dampingRatio: 0.32,
  reboundFactor: 1.35,
  bumpStopK: 1.2e6,
  antiRoll: { front: 60000, rear: 90000 }, // N/m of compression difference
  maxSteer: 0.80, // rad (centre-line) at the road wheels at walking pace: ~55 deg on the inner wheel through the Ackermann geometry, like a real city bus
  steerSpeedScale: 9.0, // m/s where steering authority halves-ish
  steeringWheelLock: 15.708, // steering-wheel rotation (rad, 900 deg) each way at full lock: 5 turns lock to lock, like a real city bus (720-900 deg)
  steerRate: 2.0, // input smoothing, 1/s
  steerReturn: 3.0,
  brakeTorqueFront: 13000,
  brakeTorqueRear: 15300,
  parkTorqueRear: 14000,
  wheelInertia: 7.0, // kg m^2 per wheel (dual rear tyres counted)
  crr: 0.008,
  dragCd: 0.65,
  frontalArea: 8.2,
  airDensity: 1.2,
  tyre: { Bx: 9, Cx: 1.55, By: 9.5, Cy: 1.5 },
  rollInertia: 3.2e4, // kgm^2 (body roll)
});
