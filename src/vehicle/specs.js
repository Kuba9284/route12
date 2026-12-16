/**
 * Engine and driveline data. Torque curves are full-load, in Nm vs rpm.
 * `inertia` = crank + heavy flywheel + clutch/converter pump, kg*m^2 (a bus flywheel is several times a car's: the engine
 * revs and falls slowly). `pumping` = closed-throttle drag (Nm at 1500 rpm) from pumping and compression losses.
 */
const rpm2rad = (r) => (r * Math.PI) / 30;

export const ENGINES = {
  small: {
    id: 'small', name: 'SD-6.7', label: 'Small diesel', displacement: 6.7, cylinders: 6,
    idleRpm: 650, maxRpm: 2500, inertia: 8.0, pumping: 112, starterTorque: 300,
    torque: [[500, 610], [650, 810], [800, 1060], [1000, 1275], [1200, 1380], [1400, 1420], [1600, 1405], [1800, 1335], [2000, 1205], [2200, 1015], [2400, 785], [2600, 550]],
    friction: { c0: 45, c1: 0.045 }, bsfc: 218, idleFuelBase: 0.0,
    turbo: { lag: 1.0, min: 0.86 },
    sound: { fundamental: 1.0, roughness: 0.55, turbo: 0.5, gain: 0.8 },
  },
  standard: {
    id: 'standard', name: 'SD-7.7', label: 'Standard diesel', displacement: 7.7, cylinders: 6,
    idleRpm: 650, maxRpm: 2400, inertia: 11.0, pumping: 162, starterTorque: 340,
    torque: [[500, 810], [650, 1130], [800, 1420], [1000, 1670], [1200, 1810], [1400, 1840], [1600, 1800], [1800, 1725], [2000, 1610], [2200, 1390], [2400, 1075], [2600, 665]],
    friction: { c0: 55, c1: 0.055 }, bsfc: 212,
    turbo: { lag: 0.9, min: 0.87 },
    sound: { fundamental: 0.9, roughness: 0.45, turbo: 0.7, gain: 1.0 },
  },
  powerful: {
    id: 'powerful', name: 'SD-10.8', label: 'Powerful diesel', displacement: 10.8, cylinders: 6,
    idleRpm: 600, maxRpm: 2300, inertia: 15.5, pumping: 238, starterTorque: 480,
    torque: [[500, 1305], [600, 1740], [800, 2390], [1000, 2830], [1200, 2970], [1400, 2970], [1600, 2800], [1800, 2540], [2000, 2175], [2200, 1670], [2400, 1015], [2600, 550]],
    friction: { c0: 75, c1: 0.075 }, bsfc: 206,
    turbo: { lag: 0.75, min: 0.89 },
    sound: { fundamental: 0.8, roughness: 0.35, turbo: 0.9, gain: 1.2 },
  },
};

export const ENGINE_ORDER = ['small', 'standard', 'powerful'];

export const DRIVELINE = {
  gears: [3.43, 2.01, 1.42, 1.0, 0.83, 0.59],
  reverse: 4.84,
  finalDrive: 6.2,
  efficiency: 0.93,
  wheelRadius: 0.52,
  shiftTime: 0.55,
  engageTime: 0.9,
};

/** Peak power (W), peak torque (Nm) and their rpm, derived from the curve. */
export function engineSummary(spec) {
  let pw = 0, pwRpm = 0, tq = 0, tqRpm = 0;
  for (const [r, t] of spec.torque) {
    const p = t * rpm2rad(r);
    if (r <= spec.maxRpm && p > pw) { pw = p; pwRpm = r; }
    if (r <= spec.maxRpm && t > tq) { tq = t; tqRpm = r; }
  }
  return { peakPowerW: pw, peakPowerKw: pw / 1000, peakPowerHp: pw / 745.7, peakPowerRpm: pwRpm, peakTorque: tq, peakTorqueRpm: tqRpm };
}
export { rpm2rad };
