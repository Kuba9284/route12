import { ENGINES, DRIVELINE } from './specs.js';
import { Engine } from './Engine.js';
import { Transmission } from './Transmission.js';
import { AirSystem } from './AirSystem.js';

const RAD2RPM = 30 / Math.PI;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

/**
 * Engine + transmission + air system, stepped together.
 * The vehicle supplies driven-wheel speed and brake demand each step and applies `wheelTorque` to the wheels.
 */
export class Powertrain {
  constructor({ engineId = 'standard', transmissionMode = 'automatic', ambient = 15, startAir = 2.0, fuelLiters = 180 } = {}) {
    this.spec = ENGINES[engineId];
    if (!this.spec) throw new Error(`Unknown engine "${engineId}"`);
    this.engine = new Engine(this.spec, { ambient, fuelLiters });
    this.trans = new Transmission(this.spec, { mode: transmissionMode });
    this.air = new AirSystem({ startPressure: startAir });
    this.wheelTorque = 0; // Nm at the driven axle (both wheels combined), + = forward
    this.turbineRpm = 0; this._v0 = 0; this.accel = 0;
    this.events = [];
  }

  setIgnition(on) { this.engine.setIgnition(on); }
  setStarter(held) { this.engine.setStarter(held); }
  selectGear(sel, ctx) { return this.trans.requestSelector(sel, ctx); }

  /**
   * @param {number} dt
   * @param {{throttle:number, brake:number, wheelOmega:number, speed:number, ambient?:number}} io
   *   wheelOmega: mean driven-wheel angular speed, rad/s, + = forward
   */
  step(dt, io) {
    const { throttle, brake, wheelOmega, speed } = io;
    const ratio = this.trans.ratioTotal;
    const wt = wheelOmega * ratio; // turbine / input-shaft speed, rad/s (positive when driving the engine's way)
    this.turbineRpm = Math.abs(wt) * RAD2RPM * (ratio === 0 ? 0 : 1);
    // Longitudinal acceleration (low-passed) tells the gearbox about climbs / load
    this.accel += (clamp((speed - this._v0) / Math.max(dt, 1e-4), -12, 12) - this.accel) * Math.min(1, dt / 0.35); this._v0 = speed;
    // Shift schedule runs on the forward-equivalent turbine rpm
    this.trans.update(dt, { throttle, brake, speed: Math.abs(speed), accel: this.accel, turbineRpm: this.turbineRpm, engineRpm: this.engine.rpm });

    const { pump, turbine } = this.trans.coupling(this.engine.omega, wt, dt);
    this.engine.update(dt, { throttle, loadTorque: pump, vehicleSpeed: Math.abs(speed), ambient: io.ambient });
    this.wheelTorque = turbine * ratio * DRIVELINE.efficiency;

    this.air.update(dt, { engineRpm: this.engine.rpm, engineRunning: this.engine.state === 'running', brakePedal: brake });
    this.events.push(...this.engine.drainEvents(), ...this.trans.drainEvents(), ...this.air.drainEvents());
  }

  /** Pure query: axle torque the powertrain would deliver at a given driven-wheel speed (no state change). */
  torqueAtWheelOmega(wheelOmega) {
    const ratio = this.trans.ratioTotal;
    if (ratio === 0) return 0;
    const { turbine } = this.trans.coupling(this.engine.omega, wheelOmega * ratio, 1 / 120);
    return turbine * ratio * DRIVELINE.efficiency;
  }

  drainEvents() { const e = this.events; this.events = []; return e; }

  /** Flat read-only view for gauges, audio and the HUD. */
  snapshot() {
    const e = this.engine, t = this.trans, a = this.air;
    const test = e.ignition && e.selfTest < 2.5;
    const running = e.state === 'running';
    return {
      ignition: e.ignition, engineState: e.state, selfTest: test, rpm: e.rpm, throttle: e.throttle,
      load: e.loadFraction, torque: e.indicatedTorque, power: Math.max(0, e.indicatedTorque * e.omega),
      coolant: e.coolant, oilPressure: e.oilPressure, fuelLevel: e.fuel, fuelFraction: e.fuel / e.tank, fuelRate: e.fuelRate,
      voltage: e.voltage, fan: e.fan, boost: e.boost,
      selector: t.selector, gear: t.gear, gearLabel: t.displayGear, shifting: t.shifting, lockup: t.lockup, engage: t.engage, mode: t.mode,
      airPrimary: a.primary, airSecondary: a.secondary, airParking: a.parking, airAccessory: a.accessory,
      brakeFront: a.brakeChamber.front, brakeRear: a.brakeChamber.rear, compressor: a.compressorRunning,
      parkingLever: a.parkingLever, parkingForce: a.parkingBrakeForce,
      warnings: {
        oil: e.ignition && e.oilPressure < 0.8, charge: e.ignition && e.voltage < 26.0 && !(running && e.rpm > 500),
        air: e.ignition && a.lowWarning, temp: e.coolant > 105, fuel: e.ignition && e.fuel / e.tank < 0.12,
        parking: a.parkingApplied, check: test,
      },
    };
  }
}
