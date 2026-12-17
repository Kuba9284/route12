import * as THREE from 'three';
import { BUS, WHEEL_IDS, wheelMounts, TUNING } from '../bus/BusSpec.js';
import { DRIVELINE } from './specs.js';

const R = BUS.wheelRadius;
const G = 9.81;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const _v = new THREE.Vector3();

/** Road-surface properties; the world supplies `surfaceAt(x, z)` and weather scales grip. */
export const SURFACES = {
  asphalt: { mu: 0.9, crr: 1.0, rough: 0.0 },
  roughAsphalt: { mu: 0.95, crr: 1.3, rough: 0.5 },
  gravel: { mu: 0.62, crr: 3.5, rough: 1.0 },
  grass: { mu: 0.5, crr: 5.0, rough: 0.8 },
  kerb: { mu: 0.9, crr: 1.5, rough: 0.2 },
};

export class Vehicle {
  /**
   * @param {{physics: import('../physics/PhysicsWorld.js').PhysicsWorld, powertrain: any, surfaceAt?: Function,
   *          position?: {x:number,y:number,z:number}, heading?: number}} opts
   */
  constructor({ physics, powertrain, surfaceAt = () => 'asphalt', position = { x: 0, y: 0, z: 0 }, heading = 0 }) {
    this.physics = physics;
    this.RAPIER = physics.RAPIER;
    this.pt = powertrain;
    this.surfaceAt = surfaceAt;
    this.gripScale = 1.0; // weather / surface wetness multiplier (set by the weather system)
    this.wind = new THREE.Vector3();
    this.assist = { abs: true, rollAssist: true, stability: 0.5 };
    this.cfg = { steerRateScale: 1, steerAssistK: 1 }; // set from the user settings

    // Chassis
    const RAPIER = this.RAPIER;
    const cgY = BUS.cgHeight, cgZ = BUS.cgZ;
    const desc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(position.x, position.y + cgY, position.z)
      .setRotation(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), heading))
      .setAdditionalMassProperties(BUS.mass, { x: 0, y: 0, z: 0 },
        { x: 142000, y: 140000, z: TUNING.rollInertia }, { x: 0, y: 0, z: 0, w: 1 })
      .setCanSleep(false)
      .setLinearDamping(0.0).setAngularDamping(0.15);
    this.body = physics.world.createRigidBody(desc);
    // Hull collider: 2.5 x 2.7 x 11.8, centred relative to the centre of gravity
    const hull = RAPIER.ColliderDesc.cuboid(BUS.width / 2 - 0.02, 1.3, 5.9)
      .setTranslation(0, 1.75 - cgY, -cgZ)
      .setDensity(0).setFriction(0.15).setRestitution(0.0);
    this.hull = physics.world.createCollider(hull, this.body);

    // Wheels
    this.mounts = wheelMounts();
    this.wheels = {};
    const t = TUNING;
    for (const id of WHEEL_IDS) {
      const m = this.mounts[id];
      const share = m.front ? t.frontShare : 1 - t.frontShare;
      const mass = (BUS.mass * share) / 2; // sprung mass carried by this wheel
      const Lmax = t.restLength + t.droop;
      const k = (mass * G) / t.droop;
      const c = 2 * t.dampingRatio * Math.sqrt(k * mass);
      this.wheels[id] = {
        id, mount: m, mass, k, cBump: c * 0.85, cReb: c * t.reboundFactor * 0.85,
        Lmax, Lmin: t.restLength - t.bump, L: t.restLength, prevL: t.restLength, omega: 0, spin: 0,
        grounded: false, normalForce: 0, contact: new THREE.Vector3(), kappa: 0, alpha: 0, absFactor: 1, absActive: false,
        steer: 0, fx: 0, fy: 0, surface: 'asphalt', compression: 0, sd: 0,
      };
    }

    // Driver inputs and state
    this.input = { throttle: 0, brake: 0, steer: 0, parking: true };
    this.steerAngle = 0; // centre-line road-wheel angle, rad
    this.steerInput = 0; // smoothed -1..1 (+ = right)
    this.steeringWheel = 0;
    this.speed = 0; // signed forward m/s
    this.state = { speed: 0, kmh: 0, roll: 0, pitch: 0, yaw: 0, lateralG: 0, longG: 0, absActive: false, onGround: true, slipping: false };
    this.lastVel = new THREE.Vector3();
    this.prev = { pos: new THREE.Vector3(), quat: new THREE.Quaternion() };
    this.curr = { pos: new THREE.Vector3(), quat: new THREE.Quaternion() };
    this._snapshot(); this.prev.pos.copy(this.curr.pos); this.prev.quat.copy(this.curr.quat);
    this.doorInterlock = false;
    this.events = [];
    this.time = 0;
  }

  setInput(i) { Object.assign(this.input, i); }

  /** Steering input (-1..1, + = right) that produces the given centre-line road-wheel angle at the given speed (inverse of the steering law). */
  steerInputFor(angle, speed = this.speed) {
    const authority = 1 / (1 + this.cfg.steerAssistK * (Math.abs(speed) / TUNING.steerSpeedScale) ** 2);
    return clamp(angle / (TUNING.maxSteer * (0.17 + 0.83 * authority)), -1, 1);
  }

  /** Respawn upright at a position/heading (arcade-friendly recovery). */
  recover(x, z, heading, groundY = 0) {
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), heading);
    this.body.setTranslation({ x, y: groundY + BUS.cgHeight + 0.15, z }, true);
    this.body.setRotation(q, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    for (const w of Object.values(this.wheels)) { w.omega = 0; w.L = TUNING.restLength; w.prevL = w.L; }
    this._snapshot(); this.prev.pos.copy(this.curr.pos); this.prev.quat.copy(this.curr.quat);
  }

  _snapshot() {
    const t = this.body.translation(), r = this.body.rotation();
    this.curr.pos.set(t.x, t.y, t.z);
    this.curr.quat.set(r.x, r.y, r.z, r.w);
  }

  /** Model origin (ground level, body centre) in world space for a given body pose. */
  static modelPose(pos, quat, outPos, outQuat) {
    outQuat.copy(quat);
    outPos.set(0, -BUS.cgHeight, -BUS.cgZ).applyQuaternion(quat).add(pos);
  }

  update(dt) {
    const body = this.body;
    const t = body.translation(), r = body.rotation();
    const pos = new THREE.Vector3(t.x, t.y, t.z);
    const quat = new THREE.Quaternion(r.x, r.y, r.z, r.w);
    const lv = body.linvel(), av = body.angvel();
    const vel = new THREE.Vector3(lv.x, lv.y, lv.z);
    const ang = new THREE.Vector3(av.x, av.y, av.z);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(quat);
    const fwdBody = new THREE.Vector3(0, 0, 1).applyQuaternion(quat);
    const rightBody = new THREE.Vector3(1, 0, 0).applyQuaternion(quat);
    const flat = new THREE.Vector3(fwdBody.x, 0, fwdBody.z).normalize();
    this.speed = vel.dot(flat);
    this.time += dt;
    const tune = TUNING;

    // ---- Steering ------------------------------------------------------
    const target = clamp(this.input.steer, -1, 1);
    const rate = (Math.abs(target) > 0.01 ? tune.steerRate : tune.steerReturn) * this.cfg.steerRateScale;
    this.steerInput += clamp(target - this.steerInput, -rate * dt, rate * dt);
    const sa = Math.abs(this.speed);
    const authority = 1 / (1 + this.cfg.steerAssistK * (sa / tune.steerSpeedScale) ** 2);
    this.steerAngle = this.steerInput * tune.maxSteer * (0.17 + 0.83 * authority); // full lock only at walking pace; the same lock as before at speed
    this.steeringWheel = this.steerInput * tune.steeringWheelLock;
    // Ackermann
    const L = BUS.axles.front.z - BUS.axles.rear.z;
    const track = BUS.axles.front.track;
    const dC = -this.steerAngle; // + input = right turn = rotation toward -X (about -Y); dC > 0 means a left turn
    let dL = dC, dRt = dC;
    if (Math.abs(dC) > 1e-4) {
      const Rt = L / Math.tan(Math.abs(dC));
      const inner = Math.atan(L / (Rt - track / 2)), outer = Math.atan(L / (Rt + track / 2));
      if (dC > 0) { dL = inner; dRt = outer; } else { dRt = -inner; dL = -outer; }
    }
    this.wheels.FL.steer = dL; this.wheels.FR.steer = dRt;

    // ---- Brakes (driver + parking) ------------------------------------
    let brakeDemand = clamp(this.input.brake, 0, 1);
    let throttle = clamp(this.input.throttle, 0, 1);
    if (this.doorInterlock) { throttle = 0; if (Math.abs(this.speed) < 1.5) brakeDemand = Math.max(brakeDemand, 0.6); }
    this.pt.air.setParkingLever(this.input.parking);

    // ---- Powertrain step (uses mean driven-wheel omega) ---------------
    const wOmegaMean = 0.5 * (this.wheels.RL.omega + this.wheels.RR.omega);
    this.pt.step(dt, { throttle, brake: brakeDemand, wheelOmega: wOmegaMean, speed: this.speed });
    const air = this.pt.air;
    const frontBrake = clamp(air.brakeChamber.front / air.maxBrakeBar, 0, 1);
    const rearBrake = clamp(air.brakeChamber.rear / air.maxBrakeBar, 0, 1);
    const parkFraction = air.parkingBrakeForce;
    const parkLock = this.pt.trans.selector === 'P';
    const driveSlope = this._driveSlope(wOmegaMean);
    const axleTorque = this.pt.wheelTorque;

    // ---- Wheel loop -----------------------------------------------------
    let anyAbs = false, anySlip = false, grounded = 0;
    const down = new THREE.Vector3().copy(up).negate();
    const wheelList = WHEEL_IDS.map((id) => this.wheels[id]);

    // Anti-roll bar needs both sides' compression first
    const comps = {};
    for (const w of wheelList) {
      const m = w.mount;
      // mount point in body coordinates relative to the model origin -> relative to CG
      const local = new THREE.Vector3(m.x, tune.mountHeight - BUS.cgHeight, m.z - BUS.cgZ);
      const origin = local.clone().applyQuaternion(quat).add(pos);
      w.origin = origin;
      const ray = new this.RAPIER.Ray(origin, down);
      const maxLen = w.Lmax + R;
      const hit = this.physics.world.castRayAndGetNormal(ray, maxLen, true, undefined, undefined, undefined, body);
      if (hit) {
        const len = hit.timeOfImpact - R;
        w.L = clamp(len, w.Lmin - 0.05, w.Lmax);
        w.grounded = true;
        w.contact.copy(origin).addScaledVector(down, hit.timeOfImpact);
        w.normal = new THREE.Vector3(hit.normal.x, hit.normal.y, hit.normal.z);
        if (w.normal.y < 0.3) w.normal.set(0, 1, 0);
      } else { w.L = w.Lmax; w.grounded = false; w.normal = new THREE.Vector3(0, 1, 0); }
      w.compression = w.Lmax - w.L;
      comps[w.id] = w.compression;
    }
    const arb = { front: (comps.FL - comps.FR) * tune.antiRoll.front, rear: (comps.RL - comps.RR) * tune.antiRoll.rear };

    // Body motion at wheel contact: v + w x r
    const cgWorld = pos;
    const surfaceMuBase = this.gripScale;
    for (const w of wheelList) {
      if (!w.grounded) { w.omega *= 1 - 0.2 * dt; w.spin += w.omega * dt; w.prevL = w.L; continue; }
      grounded++;
      const m = w.mount;
      // --- suspension force
      const vSusp = clamp((w.prevL - w.L) / dt, -3, 3); // compression speed (+ when compressing)
      let Fs = w.k * (w.Lmax - w.L) + (vSusp > 0 ? w.cBump : w.cReb) * vSusp;
      if (w.L < w.Lmin) Fs += tune.bumpStopK * (w.Lmin - w.L);
      const arbF = (m.front ? arb.front : arb.rear) * (m.left ? 1 : -1);
      Fs += arbF; // anti-roll bar: stiffens the more-compressed side
      const N = Math.max(0, Fs);
      w.normalForce = N;
      w.prevL = w.L;

      // --- contact frame
      const nrm = w.normal;
      const steerQ = new THREE.Quaternion().setFromAxisAngle(up, w.steer);
      const wf = fwdBody.clone().applyQuaternion(steerQ);
      wf.addScaledVector(nrm, -wf.dot(nrm)).normalize();
      const wr = new THREE.Vector3().crossVectors(nrm, wf).normalize();
      const rel = w.contact.clone().sub(cgWorld);
      const vp = vel.clone().add(new THREE.Vector3().crossVectors(ang, rel));
      const vlong = vp.dot(wf), vlat = vp.dot(wr);

      const surfName = this.surfaceAt(w.contact.x, w.contact.z);
      w.surface = surfName;
      const surf = SURFACES[surfName] ?? SURFACES.asphalt;
      const mu = Math.max(0.05, surf.mu * surfaceMuBase) * (1 - 0.08 * clamp(N / 40000 - 1, -0.5, 1));

      const absV = Math.abs(vlong);
      const kappaDen = Math.max(absV, 1.5);
      const kappa = (w.omega * R - vlong) / kappaDen;
      const alpha = Math.atan2(vlat, Math.max(absV, 1.0));
      w.kappa = kappa; w.alpha = alpha;
      const tyre = tune.tyre;
      let fx0 = Math.sin(tyre.Cx * Math.atan(tyre.Bx * kappa));
      let fy0 = -Math.sin(tyre.Cy * Math.atan(tyre.By * alpha));
      const mag = Math.hypot(fx0, fy0);
      if (mag > 1) { fx0 /= mag; fy0 /= mag; }
      let Fx0 = mu * N * fx0;
      let Fy = mu * N * fy0;
      // stability clamp: a single wheel may not remove more lateral momentum than its share in one step
      const share = BUS.mass / 4;
      const maxFy = (share * Math.abs(vlat)) / dt * 0.9;
      Fy = clamp(Fy, -maxFy, maxFy);

      // --- wheel rotational dynamics (semi-implicit)
      const driven = w.mount.front ? false : true;
      let Td = 0, sd = 0;
      if (driven) { Td = axleTorque * 0.5; sd = driveSlope * 0.25; }
      const sf = mu * N * (tyre.Bx * tyre.Cx * R / kappaDen) / (1 + (tyre.Bx * kappa) ** 2);
      const I = tune.wheelInertia;
      const den = I + dt * (-sd + R * sf);
      const num = Td - R * Fx0;
      let omegaFree = w.omega + (dt * num) / den;
      // brakes
      const baseBrake = m.front ? frontBrake * tune.brakeTorqueFront : rearBrake * tune.brakeTorqueRear;
      let Tb = baseBrake * w.absFactor + (m.front ? 0 : parkFraction * tune.parkTorqueRear);
      if (parkLock && !m.front) Tb = 1e6;
      if (this.assist.abs && baseBrake > 100) {
        if (kappa < -0.18 && absV > 2) { w.absFactor = Math.max(0.2, w.absFactor - dt * 18); w.absActive = true; anyAbs = true; }
        else { w.absFactor = Math.min(1, w.absFactor + dt * 7); w.absActive = w.absFactor < 0.95; if (w.absActive) anyAbs = true; }
      } else { w.absFactor = Math.min(1, w.absFactor + dt * 10); w.absActive = false; }
      const dB = (dt * Tb) / den;
      let omegaNew = omegaFree;
      if (omegaFree > 0) omegaNew = Math.max(0, omegaFree - dB);
      else if (omegaFree < 0) omegaNew = Math.min(0, omegaFree + dB);
      let Fx = Fx0 + sf * (omegaNew - w.omega);
      Fx = clamp(Fx, -mu * N, mu * N);
      w.omega = omegaNew;
      w.spin += w.omega * dt;
      if (Math.abs(kappa) > 0.25 && absV > 1) anySlip = true;
      w.fx = Fx; w.fy = Fy;

      // rolling resistance
      const crr = tune.crr * surf.crr * N * Math.tanh(vlong * 3);

      // --- apply forces at the contact point (as impulses)
      const F = new THREE.Vector3()
        .addScaledVector(nrm, Fs > 0 ? Math.max(0, Fs) : 0)
        .addScaledVector(wf, Fx - crr)
        .addScaledVector(wr, Fy);
      body.applyImpulseAtPoint(F.multiplyScalar(dt), w.contact, true);
    }

    // ---- Aerodynamic drag (with wind) -------------------------------------
    const vAir = vel.clone().sub(this.wind);
    const vAirLen = vAir.length();
    if (vAirLen > 0.01) {
      const drag = 0.5 * tune.airDensity * tune.dragCd * tune.frontalArea * vAirLen;
      body.applyImpulseAtPoint(vAir.multiplyScalar(-drag * dt), new THREE.Vector3(pos.x, pos.y + 0.4, pos.z), true);
    }

    // ---- Roll assist (arcade-friendly recovery) ----------------------------
    const rollAngle = Math.asin(clamp(rightBody.y, -1, 1));
    if (this.assist.rollAssist && Math.abs(rollAngle) > 0.30) {
      const excess = Math.abs(rollAngle) - 0.30;
      const torque = fwdBody.clone().multiplyScalar(Math.sign(rollAngle) * excess * 4.0e5 * dt);
      body.applyTorqueImpulse({ x: torque.x, y: torque.y, z: torque.z }, true);
    }

    // ---- State ----------------------------------------------------------------
    const euler = new THREE.Euler().setFromQuaternion(quat, 'YXZ');
    this.state.roll = -rollAngle;
    this.state.pitch = euler.x;
    this.state.yaw = euler.y;
    this.state.speed = this.speed;
    this.state.kmh = this.speed * 3.6;
    this.state.absActive = anyAbs;
    this.state.slipping = anySlip;
    this.state.onGround = grounded > 0;
    const acc = vel.clone().sub(this.lastVel).divideScalar(dt);
    this.state.longG = acc.dot(flat) / G;
    this.state.lateralG = acc.dot(new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), flat)) / G;
    this.lastVel.copy(vel);
  }

  /** d(axle torque)/d(mean driven-wheel omega), numerically from the powertrain, <= 0 in normal operation. */
  _driveSlope(omega) {
    const d = 0.5;
    const f = (w) => this.pt.torqueAtWheelOmega(w);
    const s = (f(omega + d) - f(omega - d)) / (2 * d);
    return Math.min(0, s);
  }

  /** Call once after the physics step. */
  capture() {
    this.prev.pos.copy(this.curr.pos); this.prev.quat.copy(this.curr.quat);
    this._snapshot();
  }

  /** Interpolated pose of the model origin (ground level, centre of the bus). */
  interpolatedPose(alpha, outPos, outQuat) {
    const p = new THREE.Vector3().lerpVectors(this.prev.pos, this.curr.pos, alpha);
    const q = new THREE.Quaternion().slerpQuaternions(this.prev.quat, this.curr.quat, alpha);
    Vehicle.modelPose(p, q, outPos, outQuat);
  }

  drainEvents() { const e = this.events; this.events = []; return e; }
}
