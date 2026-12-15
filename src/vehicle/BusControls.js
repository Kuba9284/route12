/**
 * Driver-operated bus functions that are not part of the drivetrain model itself:
 * ignition/start sequence, lights, indicators, wipers, doors, horn, parking lever.
 * It owns the *state*; the 3D model and the cockpit controls only display / request changes.
 */
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

export const LIGHT_MODES = ['off', 'position', 'low'];
export const WIPER_MODES = ['off', 'int', 'slow', 'fast'];

export class BusControls {
  constructor({ powertrain, vehicle, model }) {
    this.pt = powertrain;
    this.veh = vehicle;
    this.model = model;
    this.lightMode = 0; // index into LIGHT_MODES
    this.high = false;
    this.indicator = 'off'; // 'off' | 'left' | 'right'
    this.hazard = false;
    this.wiperMode = 0;
    this.horn = false;
    this.parking = true;
    this.doorTarget = { front: 0, rear: 0 };
    this.doorPos = { front: 0, rear: 0 };
    this.doorLockout = 0;
    this.starting = false; // auto-start sequence active
    this._startT = 0;
    this._blink = 0;
    this._blinkOn = false;
    this._wiperPhase = 0; // 0..1 sweep progress
    this._wiperPause = 0;
    this._wiperActive = false;
    this.events = [];
    this.message = ''; this.messageT = 0;
  }

  say(text) { this.message = text; this.messageT = 3.0; }
  emit(e) { this.events.push(e); }
  drainEvents() { const e = this.events; this.events = []; return e; }

  // ---- Engine / ignition ---------------------------------------------------
  /** F key: off -> ignition on + (after self-test) auto-crank; running -> shut down. */
  toggleEngine() {
    const e = this.pt.engine;
    if (e.state === 'running') { this.stopEngine(); return; }
    if (this.starting) { this.cancelStart(); return; }
    this.pt.setIgnition(true);
    this.starting = true; this._startT = 0;
    this.say('Ignition on – self-test…');
  }
  stopEngine() {
    this.cancelStart();
    this.pt.setIgnition(false);
    this.say('Engine off');
  }
  cancelStart() { this.starting = false; this.pt.setStarter(false); }
  ignitionOnly() { // for the cockpit key switch later
    this.pt.setIgnition(!this.pt.engine.ignition);
  }

  // ---- Lights ----------------------------------------------------------------
  cycleLights() { this.lightMode = (this.lightMode + 1) % LIGHT_MODES.length; this.say(`Lights: ${LIGHT_MODES[this.lightMode]}`); }
  toggleHigh() { this.high = !this.high; this.say(this.high ? 'High beam' : 'Low beam'); }
  setIndicator(side) { // pressing the active side cancels
    this.hazard = this.hazard; // unchanged
    this.indicator = this.indicator === side ? 'off' : side;
    this._blink = 0; this._blinkOn = this.indicator !== 'off';
  }
  toggleHazard() { this.hazard = !this.hazard; this._blink = 0; this._blinkOn = true; this.say(this.hazard ? 'Hazard lights' : 'Hazards off'); }
  cycleWipers() { this.wiperMode = (this.wiperMode + 1) % WIPER_MODES.length; this._wiperPause = 0; // a new setting takes effect immediately
    this.say(`Wipers: ${WIPER_MODES[this.wiperMode]}`); }

  // ---- Parking lever ---------------------------------------------------------
  toggleParking() { this.parking = !this.parking; this.say(this.parking ? 'Parking brake applied' : 'Parking brake released'); }

  // ---- Doors -----------------------------------------------------------------
  toggleDoor(which) {
    const speed = Math.abs(this.veh.speed);
    if (speed > 1.0 && this.doorTarget[which] === 0) { this.say('Doors locked while moving'); this.emit('door_denied'); return false; }
    if (this.pt.air.supply < 3.0) { this.say('Not enough air pressure for doors'); this.emit('door_denied'); return false; }
    this.doorTarget[which] = this.doorTarget[which] ? 0 : 1;
    this.emit(this.doorTarget[which] ? 'door_open' : 'door_close');
    return true;
  }
  get anyDoorOpen() { return this.doorPos.front > 0.02 || this.doorPos.rear > 0.02; }

  // ---- Per-step update ---------------------------------------------------------
  update(dt) {
    const e = this.pt.engine;
    // Auto-start: wait for the dash self-test to finish, then crank until the engine fires.
    if (this.starting) {
      this._startT += dt;
      if (e.state === 'running') { this.cancelStart(); this.say('Engine running'); }
      else if (!e.ignition) { this.cancelStart(); }
      else if (this._startT > 2.6 && this._startT < 10.0) this.pt.setStarter(true);
      else if (this._startT >= 10.0) { this.cancelStart(); this.say('Start failed'); }
    }
    this.messageT = Math.max(0, this.messageT - dt);

    // Doors: pneumatic motion (~1.4 s), auto-close if the bus rolls away
    if (Math.abs(this.veh.speed) > 2.5) { this.doorTarget.front = 0; this.doorTarget.rear = 0; }
    for (const k of ['front', 'rear']) {
      const d = this.doorTarget[k] - this.doorPos[k];
      this.doorPos[k] += clamp(d, -dt / 1.2, dt / 1.4);
    }
    this.veh.doorInterlock = this.anyDoorOpen;

    // Indicators
    const blinking = this.hazard || this.indicator !== 'off';
    this._blink += dt;
    if (this._blink >= 0.35) { this._blink -= 0.35; this._blinkOn = blinking ? !this._blinkOn : false; }
    if (!blinking) this._blinkOn = false;
    const wasOn = this._lastBlinkOn; this._lastBlinkOn = this._blinkOn;
    if (wasOn !== undefined && wasOn !== this._blinkOn && blinking) this.emit(this._blinkOn ? 'indicator_on' : 'indicator_off');

    // Wipers
    this._updateWipers(dt);

    // Feed vehicle
    this.veh.setInput({ parking: this.parking });
  }

  _updateWipers(dt) {
    const mode = WIPER_MODES[this.wiperMode];
    const wet = this.pt.engine.ignition; // wipers only work with ignition on
    if (!wet || mode === 'off') {
      if (this._wiperPhase > 0) { this._wiperPhase = Math.max(0, this._wiperPhase - dt * 1.4); }
      this._wiperActive = false;
      this._wiperPause = 0;
      return;
    }
    const speed = mode === 'fast' ? 1.5 : mode === 'slow' ? 0.9 : 0.9; // sweeps per second-ish
    if (!this._wiperActive) {
      this._wiperPause -= dt;
      if (this._wiperPause <= 0) { this._wiperActive = true; this._wiperDir = 1; }
    }
    if (this._wiperActive) {
      this._wiperPhase += this._wiperDir * dt * speed;
      if (this._wiperPhase >= 1) { this._wiperPhase = 1; this._wiperDir = -1; }
      if (this._wiperPhase <= 0 && this._wiperDir === -1) {
        this._wiperPhase = 0;
        if (mode === 'int') { this._wiperActive = false; this._wiperPause = 3.5; }
        else this._wiperDir = 1;
      }
    }
  }

  /** Push current state onto the 3D model (call per render frame). */
  applyToModel({ brakeLit, reversing }) {
    const m = this.model;
    const mode = LIGHT_MODES[this.lightMode];
    const pwr = this.pt.engine.ignition;
    const low = pwr && mode === 'low';
    m.lights.set({
      drl: this.pt.engine.state === 'running' && mode === 'off',
      position: pwr && mode !== 'off',
      low,
      high: low && this.high,
      brake: brakeLit,
      reverse: reversing,
      indL: this.hazard || this.indicator === 'left',
      indR: this.hazard || this.indicator === 'right',
      interior: pwr ? 1 : 0,
    });
    m.lights.setIndicatorPhase(this._blinkOn);
    m.doors.front.setOpen(this.doorPos.front);
    m.doors.rear.setOpen(this.doorPos.rear);
    m.wipers.set(this._wiperPhase);
  }
}
