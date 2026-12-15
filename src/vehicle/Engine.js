import { rpm2rad } from './specs.js';

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const RAD2RPM = 30 / Math.PI;

function interp(table, x) {
  // Below the first point a fuelled diesel still makes useful torque (it can spool up from cranking speed), tapering to 0 at standstill.
  if (x <= table[0][0]) return table[0][1] * (x <= 0 ? 0 : 0.6 + 0.4 * Math.min(1, x / table[0][0]));
  for (let i = 1; i < table.length; i++) {
    if (x <= table[i][0]) {
      const [x0, y0] = table[i - 1]; const [x1, y1] = table[i];
      return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
    }
  }
  return table[table.length - 1][1];
}

/**
 * Diesel engine + 24 V electrics + thermal model.
 * States: off | cranking | running. Ignition is tracked here so the dash self-test lives with the engine.
 */
export class Engine {
  constructor(spec, { ambient = 15, fuelLiters = 180, tankLiters = 250 } = {}) {
    this.spec = spec;
    this.ambient = ambient;
    this.state = 'off';
    this.ignition = false;
    this.starter = false;
    this.omega = 0;
    this.throttle = 0; // actuator position 0..1
    this.boost = 0;
    this.idleIntegral = 0;
    this.limiterCut = false;
    this.crankTime = 0;
    this.runTime = 0; // seconds since the engine fired
    this.spooled = false; // true once the engine has run up past 400 rpm after firing (stall protection is lenient until then)
    this.selfTest = 0; // seconds since ignition on
    this.coolant = ambient;
    this.oilTemp = ambient;
    this.oilPressure = 0;
    this.fan = false;
    this.fuel = fuelLiters;
    this.tank = tankLiters;
    this.fuelRate = 0; // L/h
    this.indicatedTorque = 0;
    this.frictionTorque = 0;
    this.pumpingTorque = 0; // closed-throttle drag
    this.netTorqueOut = 0; // torque available at the crank after friction (excl. load)
    this.voltage = 25.2;
    this.batterySoc = 0.92;
    this.events = [];
    this.loadFraction = 0;
    this.totalFuelUsed = 0;
  }

  get rpm() { return this.omega * RAD2RPM; }
  fullTorque(rpm) { return interp(this.spec.torque, rpm); }

  setIgnition(on) {
    if (on === this.ignition) return;
    this.ignition = on;
    if (on) { this.selfTest = 0; this.events.push('ignition_on'); }
    else {
      this.starter = false;
      this.selfTest = 0;
      if (this.state !== 'off') this.events.push('shutdown');
      this.state = 'off';
    }
  }

  /** Hold true to engage the starter motor. Only works with ignition on and engine not running. */
  setStarter(held) {
    this.starter = !!held && this.ignition && this.state !== 'running';
    if (this.starter && this.state === 'off') { this.state = 'cranking'; this.crankTime = 0; this.events.push('starter_start'); }
    if (!held && this.state === 'cranking') { this.state = 'off'; this.events.push('starter_stop'); }
  }

  _frictionTorque(rpm) {
    const f = this.spec.friction;
    const cold = 1 + 0.6 * clamp((60 - this.oilTemp) / 60, 0, 1);
    return (f.c0 + f.c1 * rpm) * cold * (rpm > 20 ? 1 : rpm / 20);
  }

  /**
   * @param {number} dt
   * @param {{throttle:number, loadTorque:number, vehicleSpeed?:number, ambient?:number}} io
   */
  update(dt, io) {
    const { throttle: pedal, loadTorque, vehicleSpeed = 0 } = io;
    if (io.ambient !== undefined) this.ambient = io.ambient;
    const spec = this.spec;
    const rpm = this.rpm;
    if (this.ignition) this.selfTest += dt;

    // --- battery / alternator ---------------------------------------------
    let vTarget = this.ignition ? 24.1 : 25.2;
    if (this.state === 'cranking') vTarget = 17.2 + 4.8 * this.batterySoc;
    if (this.state === 'running' && rpm > 500) vTarget = 27.8;
    vTarget += (this.batterySoc - 0.9) * 2;
    this.voltage += (vTarget - this.voltage) * clamp(dt * 6, 0, 1);
    if (this.state === 'cranking') this.batterySoc = Math.max(0, this.batterySoc - dt * 0.0012);
    else if (this.state === 'running' && rpm > 500) this.batterySoc = Math.min(1, this.batterySoc + dt * 0.0002);
    else if (this.ignition) this.batterySoc = Math.max(0, this.batterySoc - dt * 0.00006);

    const fric = this._frictionTorque(rpm);
    this.frictionTorque = fric;
    let Tind = 0;
    let torqueStarter = 0;
    this.fuelRate = 0;

    if (this.state === 'cranking') {
      this.crankTime += dt;
      const vFactor = clamp(this.voltage / 24, 0.5, 1.1);
      torqueStarter = this.spec.starterTorque * vFactor * Math.max(0, 1 - rpm / 320);
      const coldDelay = 0.6 + 1.6 * clamp((15 - this.oilTemp) / 40, 0, 1);
      if (rpm > 140 && this.crankTime > coldDelay && this.fuel > 0.05 && this.batterySoc > 0.02) {
        this.state = 'running';
        this.starter = false;
        this.idleIntegral = 0.05;
        this.runTime = 0; this.spooled = false;
        this.events.push('engine_fired');
      }
    }

    if (this.state === 'running') {
      this.runTime += dt;
      // Idle target rises when cold (fast idle)
      const idleTarget = spec.idleRpm + Math.max(0, 60 - this.coolant) * 3.0;
      const err = idleTarget - rpm;
      this.idleIntegral = clamp(this.idleIntegral + err * 0.0006 * dt, 0, 0.6);
      const idleCmd = clamp(0.003 * err + this.idleIntegral, 0, 1);
      const overrun = pedal <= 0.01 && rpm > idleTarget + 140;
      let demand = overrun ? 0 : Math.max(pedal, idleCmd);
      if (this.fuel <= 0.01) demand = 0;
      // Throttle actuator (smoke-limited rise)
      const rate = demand > this.throttle ? 7 : 12;
      this.throttle += clamp(demand - this.throttle, -rate * dt, rate * dt);
      // Turbo
      const boostTarget = this.throttle * clamp((rpm - 850) / 650, 0, 1);
      const tc = boostTarget > this.boost ? spec.turbo.lag : 0.4;
      this.boost += (boostTarget - this.boost) * clamp(dt / tc, 0, 1);
      const turboFactor = spec.turbo.min + (1 - spec.turbo.min) * this.boost;
      // Governor / limiter
      let gov = clamp((spec.maxRpm - rpm) / 120, 0, 1);
      if (rpm > spec.maxRpm + 40) this.limiterCut = true;
      if (rpm < spec.maxRpm - 20) this.limiterCut = false;
      if (this.limiterCut) gov = 0;
      // Cold engine torque penalty
      const coldPenalty = 1 - 0.08 * clamp((50 - this.coolant) / 50, 0, 1);
      Tind = this.throttle * this.fullTorque(rpm) * turboFactor * gov * coldPenalty;
      const pInd = Math.max(0, Tind) * this.omega;
      const gPerS = (pInd * spec.bsfc) / 3.6e6;
      this.fuelRate = (gPerS * 3600) / 835;
      const used = (this.fuelRate / 3600) * dt;
      this.fuel = Math.max(0, this.fuel - used);
      this.totalFuelUsed += used;
      if (this.fuel <= 0) this.events.push('fuel_out');
    } else {
      this.throttle += (0 - this.throttle) * clamp(dt * 8, 0, 1);
      this.boost += (0 - this.boost) * clamp(dt * 2, 0, 1);
    }

    // Closed-throttle drag: lets a heavy flywheel wind down over a few seconds instead of coasting for ever.
    this.pumpingTorque = this.state !== 'cranking' ? (1 - this.throttle) * (spec.pumping ?? 0) * clamp(rpm / 1500, 0, 1.6) : 0;
    this.indicatedTorque = Tind;
    this.netTorqueOut = Tind - fric - this.pumpingTorque;
    const net = Tind - fric - this.pumpingTorque - loadTorque + torqueStarter;
    this.omega = Math.max(0, this.omega + (net / spec.inertia) * dt);
    if (this.state !== 'running' && this.omega < 0.5 && this.state !== 'cranking') this.omega = 0;

    if (this.state === 'running') {
      if (this.rpm > 400) this.spooled = true;
      if (this.rpm < 220 && this.runTime > (this.spooled ? 1.2 : 4)) { this.state = 'off'; this.events.push('stall'); }
      this.loadFraction = clamp((Tind) / Math.max(1, this.fullTorque(this.rpm)), 0, 1);
    } else this.loadFraction = 0;

    this._thermal(dt, vehicleSpeed, Tind);
    this._oil(dt);
  }

  _thermal(dt, speed, Tind) {
    const mech = Math.max(0, Tind) * this.omega;
    const running = this.state === 'running';
    const q = running ? 0.30 * mech + 0.10 * this.frictionTorque * this.omega + 6500 : 0;
    const thermoOpen = clamp((this.coolant - 80) / 10, 0, 1);
    if (this.coolant > 95) this.fan = true;
    if (this.coolant < 90) this.fan = false;
    const g = 60 + 700 * thermoOpen + (this.fan ? 500 : 0) * thermoOpen + 28 * speed * thermoOpen;
    const C = 6e4;
    this.coolant += ((q - g * (this.coolant - this.ambient)) / C) * dt;
    this.oilTemp += ((this.coolant + 8 - this.oilTemp) * 0.004 + 0) * dt * 6;
    this.oilTemp = Math.max(this.ambient - 1, this.oilTemp);
  }

  _oil(dt) {
    const visc = 1 + 1.4 * clamp((70 - this.oilTemp) / 70, 0, 1);
    const target = this.rpm < 20 ? 0 : Math.min(5.5, (0.6 + this.rpm * 0.0021) * visc);
    this.oilPressure += (target - this.oilPressure) * clamp(dt * (target > this.oilPressure ? 3 : 1.2), 0, 1);
    if (this.oilPressure < 0.005) this.oilPressure = 0;
  }

  drainEvents() { const e = this.events; this.events = []; return e; }
}
