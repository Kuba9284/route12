const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

/**
 * Simplified commercial-vehicle air supply: governed compressor, primary (rear service),
 * secondary (front service) and parking (spring brake) circuits, and brake chambers.
 * Pressures are gauge bar.
 */
export class AirSystem {
  constructor({ startPressure = 2.0 } = {}) {
    this.cutOut = 8.5;
    this.cutIn = 7.0;
    this.minSafe = 5.5;
    this.primary = startPressure;
    this.secondary = startPressure;
    this.parking = 0; // spring brakes applied at rest
    this.accessory = startPressure;
    this.volumes = { primary: 45, secondary: 45, parking: 30, accessory: 15 };
    this.displacement = 0.95; // L of free air per engine rev
    this.loading = true;
    this.compressorRunning = false;
    this.brakeChamber = { front: 0, rear: 0 }; // bar
    this.parkingLever = true; // true = applied (lever up)
    this.events = [];
    this.lowWarning = false;
    this.maxBrakeBar = 6.5;
    this._relCd = 0;
  }

  get supply() { return Math.min(this.primary, this.secondary); }
  /** 0 = fully released, 1 = fully applied by spring force */
  get parkingBrakeForce() { return clamp(1 - this.parking / this.minSafe, 0, 1); }
  get parkingApplied() { return this.parkingBrakeForce > 0.02; }

  setParkingLever(applied) {
    if (applied === this.parkingLever) return;
    this.parkingLever = applied;
    this.events.push(applied ? 'parking_apply' : 'parking_release_attempt');
  }

  /**
   * @param {number} dt
   * @param {{engineRpm:number, engineRunning:boolean, brakePedal:number}} io
   */
  update(dt, { engineRpm, engineRunning, brakePedal }) {
    this._relCd = Math.max(0, this._relCd - dt);
    // Governor with hysteresis
    const minP = Math.min(this.primary, this.secondary, this.accessory);
    if (this.loading && Math.max(this.primary, this.secondary) >= this.cutOut) { this.loading = false; this.events.push('compressor_unload'); }
    if (!this.loading && minP <= this.cutIn) { this.loading = true; this.events.push('compressor_load'); }
    this.compressorRunning = engineRunning && this.loading;

    // Free-air delivery (L/s) split into circuits, filling the lowest first via protection valves
    if (this.compressorRunning) {
      const q = (this.displacement * engineRpm) / 60; // L/s free air
      let remaining = q * dt;
      const circuits = ['primary', 'secondary', 'accessory'].sort((a, b) => this[a] - this[b]);
      for (const c of circuits) {
        if (this[c] >= this.cutOut + 0.05) continue;
        const share = remaining / 3 + (c === circuits[0] ? remaining / 3 : 0);
        this[c] = Math.min(this.cutOut + 0.1, this[c] + share / this.volumes[c]);
      }
    }
    // Leakage
    const leak = 0.0007;
    this.primary = Math.max(0, this.primary - this.primary * leak * dt);
    this.secondary = Math.max(0, this.secondary - this.secondary * leak * dt);
    this.accessory = Math.max(0, this.accessory - this.accessory * leak * 1.4 * dt);

    // Service brake: chamber pressure follows pedal; filling draws from tank, releasing exhausts to atmosphere
    const target = clamp(brakePedal, 0, 1) * this.maxBrakeBar;
    for (const [key, tank] of [['rear', 'primary'], ['front', 'secondary']]) {
      const cap = Math.max(0, this[tank] - 0.3);
      const t = Math.min(target, cap);
      const cur = this.brakeChamber[key];
      const rate = t > cur ? 18 : 24; // bar/s
      const next = cur + clamp(t - cur, -rate * dt, rate * dt);
      if (next > cur) this[tank] = Math.max(0, this[tank] - (next - cur) * 0.085);
      if (next < cur - 0.15 && this._relCd <= 0) { this.events.push('brake_release'); this._relCd = 0.6; }
      this.brakeChamber[key] = next;
    }

    // Parking circuit: lever applied exhausts it; released fills from supply only when supply is adequate
    if (this.parkingLever) {
      if (this.parking > 0.05) { this.parking = Math.max(0, this.parking - 3.2 * dt); if (!this._parkExh) { this.events.push('parking_exhaust'); this._parkExh = true; } }
      else this._parkExh = false;
    } else {
      this._parkExh = false;
      const supply = this.supply;
      if (supply >= this.minSafe + 0.2 || (this.parking >= this.minSafe && supply > 3)) {
        const flow = (supply - this.parking) * 0.8 * dt;
        if (flow > 0) {
          const before = this.parking;
          this.parking = Math.min(supply, this.parking + flow);
          const used = (this.parking - before) * (this.volumes.parking / (this.volumes.primary + this.volumes.secondary));
          this.primary = Math.max(0, this.primary - used); this.secondary = Math.max(0, this.secondary - used);
        }
      }
      // Slow leak-down if supply collapsed
      if (supply < 3) this.parking = Math.max(0, this.parking - 0.05 * dt);
    }

    const wasLow = this.lowWarning;
    this.lowWarning = Math.min(this.primary, this.secondary) < this.minSafe;
    if (this.lowWarning && !wasLow) this.events.push('low_pressure');
  }

  drainEvents() { const e = this.events; this.events = []; return e; }
}
