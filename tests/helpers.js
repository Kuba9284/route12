import { Powertrain } from '../src/vehicle/Powertrain.js';
import { DRIVELINE, ENGINES, engineSummary } from '../src/vehicle/specs.js';

export const DT = 1 / 120;
export const R = DRIVELINE.wheelRadius;

/** Minimal straight-line vehicle around a Powertrain: drag, rolling resistance, brakes, parking brake. */
export class LongSim {
  constructor(opts = {}) {
    this.pt = new Powertrain(opts);
    this.mass = opts.mass ?? 11500;
    this.v = 0;
    this.x = 0;
    this.t = 0;
    this.throttle = 0;
    this.brake = 0;
    this.grade = opts.grade ?? 0;
  }
  get wheelOmega() { return this.v / R; }
  step(n = 1) {
    for (let i = 0; i < n; i++) {
      const pt = this.pt;
      pt.step(DT, { throttle: this.throttle, brake: this.brake, wheelOmega: this.wheelOmega, speed: this.v });
      const aero = 0.5 * 1.2 * 0.65 * 8.0 * this.v * Math.abs(this.v);
      const roll = 0.008 * this.mass * 9.81 * Math.tanh(this.v * 3);
      const slope = this.mass * 9.81 * Math.sin(this.grade);
      const brakeF = (pt.air.brakeChamber.front + pt.air.brakeChamber.rear) / 13 * 0.5 * 80000;
      const parkF = pt.air.parkingBrakeForce * 60000;
      const holdF = pt.trans.selector === 'P' ? 90000 : 0;
      const resist = aero + roll + slope;
      const drive = pt.wheelTorque / R;
      // static holding: brakes cannot push the bus backwards
      let brakesTotal = brakeF + parkF + holdF;
      const meff = this.mass + 120;
      let a = (drive - resist) / meff;
      if (Math.abs(this.v) < 0.02 && Math.abs(drive - resist) <= brakesTotal) { this.v = 0; a = 0; }
      else {
        const dir = Math.sign(this.v || (drive - resist));
        a = (drive - resist - dir * brakesTotal) / meff;
        const vNext = this.v + a * DT;
        if (this.v !== 0 && Math.sign(vNext) !== Math.sign(this.v) && brakesTotal > Math.abs(drive - resist)) { this.v = 0; a = 0; }
      }
      this.v += a * DT;
      this.x += this.v * DT;
      this.t += DT;
    }
  }
  run(seconds, hook) {
    const n = Math.round(seconds / DT);
    for (let i = 0; i < n; i++) { this.step(1); if (hook) hook(this, i); }
  }
  /** Bring up the engine: ignition, wait for self-test, crank until running. */
  startEngine() {
    const e = this.pt.engine;
    this.pt.setIgnition(true);
    this.run(2.6);
    this.pt.setStarter(true);
    let guard = 0;
    while (e.state !== 'running' && guard++ < 6 * 120) this.step(1);
    this.pt.setStarter(false);
    this.run(5);
  }
}

export const kmh = (v) => v * 3.6;
export { ENGINES, engineSummary };
