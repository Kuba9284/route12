import * as THREE from 'three';
import { BUS } from '../bus/BusSpec.js';

export const CAMERA_MODES = ['cockpit', 'chase', 'front', 'rear', 'side', 'free'];

const COCKPIT_PITCH = -0.27;
const V = () => new THREE.Vector3();
const FLIP = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
const damp = (a, b, lambda, dt) => THREE.MathUtils.lerp(a, b, 1 - Math.exp(-lambda * dt));

/**
 * Camera modes relative to the bus pose. Every mode is a smooth function of the interpolated pose,
 * so the camera never jitters against the vehicle. Mouse drag looks around (cockpit) / orbits (chase, free).
 */
export class CameraRig {
  constructor(camera, canvas) {
    this.camera = camera;
    this.mode = 'chase';
    this.look = { yaw: 0, pitch: COCKPIT_PITCH }; // cockpit look offsets (default: looking slightly down at the dash)
    this.defaultFov = 75; this.mouseSens = 1;
    this.cockpitFov = 75;
    this.orbit = { yaw: 0, pitch: 0.0, dist: 1 };
    this.free = { pos: new THREE.Vector3(0, 6, -20), yaw: 0, pitch: -0.2 };
    this._pos = V(); this._quat = new THREE.Quaternion();
    this._smoothPos = V(); this._smoothInit = false;
    this._tmp = V(); this._tmp2 = V(); this._fwd = V();
    this.speedFov = true;
    this._drag = null;
    this.keys = null;
    // Pointer handling works for mouse and touch: one pointer looks around, two pointers pinch to zoom, and a pointer that
    // belongs to an on-screen control (steering wheel, pedal ...) never moves the camera.
    this._pointers = new Map(); this._pinch = 0;
    canvas.addEventListener('pointerdown', (e) => {
      if (this.dragFilter && !this.dragFilter(e)) return;
      this._pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (!this._drag) this._drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
      this._pinch = 0;
    });
    const up = (e) => {
      this._pointers.delete(e.pointerId); this._pinch = 0;
      if (this._drag && this._drag.id === e.pointerId) {
        const rest = [...this._pointers.entries()][0];
        this._drag = rest ? { id: rest[0], x: rest[1].x, y: rest[1].y } : null;
      }
    };
    window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
    window.addEventListener('pointermove', (e) => {
      const pt = this._pointers.get(e.pointerId); if (!pt) return;
      pt.x = e.clientX; pt.y = e.clientY;
      if (this._pointers.size >= 2) {
        const [p1, p2] = [...this._pointers.values()]; const d = Math.hypot(p1.x - p2.x, p1.y - p2.y);
        if (this._pinch) this._zoom((this._pinch - d) * 1.2);
        this._pinch = d; return;
      }
      if (!this._drag || this._drag.id !== e.pointerId) return;
      const dx = e.clientX - this._drag.x, dy = e.clientY - this._drag.y;
      this._drag.x = e.clientX; this._drag.y = e.clientY;
      if (this.mode === 'cockpit') {
        this.look.yaw = THREE.MathUtils.clamp(this.look.yaw - dx * 0.004 * this.mouseSens, -2.4, 2.4);
        this.look.pitch = THREE.MathUtils.clamp(this.look.pitch - dy * 0.004 * this.mouseSens, -1.2, 0.9);
      } else if (this.mode === 'free') {
        this.free.yaw -= dx * 0.004 * this.mouseSens; this.free.pitch = THREE.MathUtils.clamp(this.free.pitch - dy * 0.004 * this.mouseSens, -1.4, 1.4);
      } else {
        this.orbit.yaw -= dx * 0.005 * this.mouseSens; this.orbit.pitch = THREE.MathUtils.clamp(this.orbit.pitch + dy * 0.004 * this.mouseSens, -0.2, 1.1);
      }
    });
    canvas.addEventListener('wheel', (e) => this._zoom(e.deltaY), { passive: true });
    canvas.addEventListener('dblclick', () => { this.look.yaw = 0; this.look.pitch = COCKPIT_PITCH; this.cockpitFov = this.defaultFov; this.orbit.yaw = 0; this.orbit.pitch = 0; });
  }

  /** Wheel notch or pinch: narrower/wider field of view in the cockpit, closer/farther orbit otherwise. */
  _zoom(delta) {
    if (this.mode === 'cockpit') { this.cockpitFov = THREE.MathUtils.clamp(this.cockpitFov + delta * 0.03, 35, 95); return; }
    this.orbit.dist = THREE.MathUtils.clamp(this.orbit.dist * (1 + delta * 0.001), 0.6, 2.5);
  }

  /** Apply user settings: default cockpit FOV (also used by the 'forward' preset) and mouse sensitivity. */
  configure({ fov, mouse }) {
    const wasDefault = Math.abs(this.cockpitFov - this.defaultFov) < 0.01;
    this.defaultFov = fov; this.mouseSens = mouse;
    if (wasDefault) this.cockpitFov = fov;
  }

  /** Cockpit look presets: head yaw/pitch (rad) and field of view. */
  lookPreset(name) {
    const P = { forward: [0, COCKPIT_PITCH, this.defaultFov], cluster: [0, -0.5, 46], panel: [-0.52, -0.55, 38], nav: [-0.38, -0.3, 38], wheel: [0, -1.05, 62], side: [1.15, -1.1, 55] }[name];
    if (!P) return;
    this.set('cockpit'); [this.look.yaw, this.look.pitch, this.cockpitFov] = P;
  }

  set(mode) {
    if (!CAMERA_MODES.includes(mode)) throw new Error(`unknown camera ${mode}`);
    if (mode === 'free' && this.mode !== 'free') {
      this.free.pos.copy(this.camera.position);
      const e = new THREE.Euler().setFromQuaternion(this.camera.quaternion, 'YXZ');
      this.free.yaw = e.y; this.free.pitch = e.x;
    }
    this.mode = mode; this._smoothInit = false;
    this.orbit.yaw = 0; this.orbit.pitch = 0;
  }
  cycle() { this.set(CAMERA_MODES[(CAMERA_MODES.indexOf(this.mode) + 1) % CAMERA_MODES.length]); return this.mode; }

  /** @param pos,quat interpolated model pose; speed in m/s */
  update(pos, quat, speed, dt, freeInput) {
    const cam = this.camera;
    const local = (x, y, z, out = this._tmp) => out.set(x, y, z).applyQuaternion(quat).add(pos);
    let fov = 60;
    switch (this.mode) {
      case 'cockpit': {
        const e = BUS.driverEye;
        local(e.x, e.y, e.z, cam.position);
        const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(this.look.pitch, this.look.yaw, 0, 'YXZ'));
        cam.quaternion.copy(quat).multiply(FLIP).multiply(q); // three.js cameras look down -Z; the bus faces +Z
        fov = this.cockpitFov;
        break;
      }
      case 'chase': {
        const d = 17 * this.orbit.dist;
        const yawWorld = new THREE.Euler().setFromQuaternion(quat, 'YXZ').y + this.orbit.yaw;
        const h = 5.2 + this.orbit.pitch * 12;
        const target = this._tmp2.set(pos.x - Math.sin(yawWorld) * d, pos.y + h, pos.z - Math.cos(yawWorld) * d);
        if (!this._smoothInit) { this._smoothPos.copy(target); this._smoothInit = true; }
        else { this._smoothPos.x = damp(this._smoothPos.x, target.x, 7, dt); this._smoothPos.y = damp(this._smoothPos.y, target.y, 7, dt); this._smoothPos.z = damp(this._smoothPos.z, target.z, 7, dt); }
        cam.position.copy(this._smoothPos);
        cam.lookAt(pos.x + Math.sin(yawWorld) * 6, pos.y + 1.6, pos.z + Math.cos(yawWorld) * 6);
        fov = 58 + Math.min(14, Math.abs(speed) * 0.5);
        break;
      }
      case 'front': {
        local(0.0, 1.0, BUS.length / 2 + 4.5 * this.orbit.dist, cam.position);
        const t = local(0, 1.8, 0, this._tmp2);
        cam.lookAt(t); fov = 58;
        break;
      }
      case 'rear': {
        local(0.0, 1.9, -BUS.length / 2 - 4.5 * this.orbit.dist, cam.position);
        cam.lookAt(local(0, 1.8, 20, this._tmp2)); fov = 62;
        break;
      }
      case 'side': {
        local(-11.5 * this.orbit.dist, 1.9, 0.5, cam.position); // door (kerb) side
        cam.lookAt(local(0, 1.5, 0.5, this._tmp2)); fov = 50;
        break;
      }
      case 'free': {
        const f = this.free;
        if (freeInput) {
          const sp = (freeInput.fast ? 40 : 10) * dt;
          const fwd = this._fwd.set(0, 0, -1).applyEuler(new THREE.Euler(f.pitch, f.yaw, 0, 'YXZ'));
          const right = this._tmp.set(1, 0, 0).applyEuler(new THREE.Euler(0, f.yaw, 0));
          f.pos.addScaledVector(fwd, freeInput.fwd * sp).addScaledVector(right, freeInput.right * sp);
          f.pos.y += freeInput.up * sp;
        }
        cam.position.copy(f.pos);
        cam.quaternion.setFromEuler(new THREE.Euler(f.pitch, f.yaw, 0, 'YXZ'));
        fov = 60;
        break;
      }
    }
    if (Math.abs(cam.fov - fov) > 0.01) { cam.fov = damp(cam.fov, fov, 6, dt); cam.updateProjectionMatrix(); }
  }
}
