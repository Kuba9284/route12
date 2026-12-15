/**
 * Pure-logic model of the instrument cluster (no rendering): maps live simulation data to needle positions,
 * warning-lamp states and the digital display contents, including the power-on self-test sweep.
 * The cockpit view only draws what this says, so it can be unit-tested without a GPU.
 */
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

export const RANGES = {
  speed: { min: 0, max: 120 }, // km/h
  tacho: { min: 0, max: 3000 }, // rpm
  air: { min: 0, max: 10 }, // bar
  coolant: { min: 40, max: 120 }, // °C
  fuel: { min: 0, max: 1 },
};
const LAG = { speed: 9, tacho: 14, airPrimary: 3, airSecondary: 3, coolant: 1.2, fuel: 1.5 };
export const SELF_TEST_SECONDS = 2.5;

export const LAMP_IDS = ['oil', 'charge', 'air', 'parking', 'temp', 'fuel', 'check', 'abs', 'high', 'left', 'right', 'door'];

export class ClusterModel {
  constructor() {
    this.selfT = -1; // seconds since power-on, -1 = off
    this.f = { speed: 0, tacho: 0, airPrimary: 0, airSecondary: 0, coolant: 0, fuel: 0 }; // displayed fractions 0..1
    this.lamps = Object.fromEntries(LAMP_IDS.map((l) => [l, false]));
    this.power = false;
    this.selfTest = false;
    this.display = { gear: '', clock: '', line: '', warn: '' };
    this._page = 0; this._pageT = 0;
  }

  /**
   * @param {number} dt
   * @param {object} snap powertrain.snapshot()
   * @param {{kmh:number, high:boolean, blinkOn:boolean, indLeft:boolean, indRight:boolean, doorsOpen:boolean,
   *          absActive:boolean, clock:string, odo:number}} ctx
   */
  update(dt, snap, ctx) {
    const power = !!snap.ignition;
    if (power && this.selfT < 0) this.selfT = 0;
    if (!power) this.selfT = -1;
    if (this.selfT >= 0) this.selfT += dt;
    this.power = power;
    this.selfTest = power && this.selfT < SELF_TEST_SECONDS;

    // Needle targets (fractions)
    const frac = (v, r) => clamp((v - r.min) / (r.max - r.min), 0, 1);
    let t;
    if (!power) t = { speed: 0, tacho: 0, airPrimary: 0, airSecondary: 0, coolant: 0, fuel: 0 };
    else if (this.selfTest) {
      const s = this.selfT, k = s < 1.2 ? s / 1.2 : 1 - (s - 1.2) / (SELF_TEST_SECONDS - 1.2);
      t = { speed: k, tacho: k, airPrimary: k, airSecondary: k, coolant: k, fuel: k };
    } else {
      t = {
        speed: frac(Math.abs(ctx.kmh), RANGES.speed), tacho: frac(snap.rpm, RANGES.tacho),
        airPrimary: frac(snap.airPrimary, RANGES.air), airSecondary: frac(snap.airSecondary, RANGES.air),
        coolant: frac(snap.coolant, RANGES.coolant), fuel: frac(snap.fuelFraction, RANGES.fuel),
      };
    }
    for (const k of Object.keys(this.f)) {
      const a = 1 - Math.exp(-LAG[k] * dt);
      this.f[k] += (t[k] - this.f[k]) * a;
      if (Math.abs(t[k] - this.f[k]) < 1e-4) this.f[k] = t[k];
    }

    // Lamps
    const w = snap.warnings;
    const st = this.selfTest;
    const L = this.lamps;
    L.oil = power && (st || w.oil);
    L.charge = power && (st || w.charge);
    L.air = power && (st || w.air);
    L.parking = power && (st || w.parking);
    L.temp = power && (st || w.temp);
    L.fuel = power && (st || w.fuel);
    L.check = power && st;
    L.abs = power && (st || !!ctx.absActive);
    L.high = power && !!ctx.high;
    L.left = power && !!ctx.indLeft && !!ctx.blinkOn;
    L.right = power && !!ctx.indRight && !!ctx.blinkOn;
    L.door = power && (st || !!ctx.doorsOpen);

    // Digital display
    const d = this.display;
    if (!power) { d.gear = ''; d.clock = ''; d.line = ''; d.warn = ''; return; }
    if (st) { d.gear = '--'; d.clock = ctx.clock; d.line = 'SELF TEST'; d.warn = ''; return; }
    d.gear = snap.gearLabel;
    d.clock = ctx.clock;
    this._pageT += dt;
    if (this._pageT > 3) { this._pageT = 0; this._page = (this._page + 1) % 4; }
    const pages = [
      `FUEL ${Math.round(snap.fuelFraction * 100)} %`,
      `BATT ${snap.voltage.toFixed(1)} V`,
      `OIL ${snap.oilPressure.toFixed(1)} bar`,
      `ODO ${ctx.odo.toFixed(1)} km`,
    ];
    d.line = pages[this._page];
    d.warn = w.air ? 'LOW AIR PRESSURE' : w.parking && Math.abs(ctx.kmh) > 3 ? 'PARKING BRAKE' : w.oil && snap.engineState === 'running' ? 'LOW OIL PRESSURE'
      : w.temp ? 'COOLANT HOT' : w.fuel ? 'LOW FUEL' : ctx.doorsOpen ? 'DOOR OPEN' : '';
  }
}
