import * as THREE from 'three';

const wrapPi = (a) => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };

/** True when `ang` lies in the arc swept from `prev` to `cur` (the shorter way round). Pure, unit tested. */
export function sweepContains(prev, cur, ang) {
  const d = wrapPi(cur - prev), r = wrapPi(ang - prev);
  return d >= 0 ? r >= 0 && r <= d : r <= 0 && r >= d;
}

/**
 * Raindrops / snow melt on the windscreen. Drops live in the 3D glass plane (so they stay put when the driver
 * looks around), are drawn on a 2D canvas over the game, slide down when large, and are wiped away by the sweep
 * of the real wiper blades of the bus model (projected into screen space).
 */
export class WindscreenFX {
  constructor(root, { panes, wipers, camera }) {
    this.canvas = document.createElement('canvas'); this.canvas.className = 'windscreen-fx';
    Object.assign(this.canvas.style, { position: 'fixed', inset: '0', width: '100%', height: '100%', pointerEvents: 'none', zIndex: 2 });
    root.appendChild(this.canvas); this.g = this.canvas.getContext('2d');
    this.panes = panes; this.wipers = wipers; this.camera = camera;
    this.drops = []; this.acc = 0; this.prev = new Map(); this.enabled = true; this.max = 420;
    this._v = new THREE.Vector3(); this._p = new THREE.Vector3(); this.scale = 0.5;
    this.resize(); this._rs = () => this.resize(); window.addEventListener('resize', this._rs);
  }
  resize() { this.canvas.width = Math.max(2, Math.round(innerWidth * this.scale)); this.canvas.height = Math.max(2, Math.round(innerHeight * this.scale)); }
  clear() { this.drops.length = 0; }

  project(world) { const v = this._v.copy(world).project(this.camera); return v.z > 1 ? null : { x: (v.x * 0.5 + 0.5) * this.canvas.width, y: (0.5 - v.y * 0.5) * this.canvas.height, z: v.z }; }

  update(dt, { rain = 0, snow = 0, speed = 0, visible = true, wiperActive = true }) {
    const g = this.g, W = this.canvas.width, H = this.canvas.height;
    g.clearRect(0, 0, W, H);
    this.canvas.style.display = visible ? '' : 'none';
    if (!visible) { return; }
    this.camera.updateMatrixWorld();
    // spawn
    const rate = (rain * 110 + snow * 22) * (1 + Math.min(speed, 25) / 30);
    this.acc += rate * dt;
    while (this.acc >= 1 && this.drops.length < this.max) {
      this.acc -= 1; const pane = Math.floor(Math.random() * this.panes.length);
      this.drops.push({ pane, u: Math.random() - 0.5, v: (Math.random() - 0.5), r: 0.0018 + Math.random() ** 2.2 * 0.0075, age: 0 });
    }
    this.acc = Math.min(this.acc, 3);
    // wiper sweep in screen space
    const sweeps = [];
    this.wipers.forEach((w, i) => {
      w.pivot.localToWorld(this._p.set(0, 0, 0)); const P = this.project(this._p.clone());
      w.arm.localToWorld(this._p.set(0.9, 0, 0)); const T = this.project(this._p.clone());
      if (!P || !T) return;
      const ang = Math.atan2(T.y - P.y, T.x - P.x), len = Math.hypot(T.x - P.x, T.y - P.y);
      const prev = this.prev.get(i); this.prev.set(i, ang);
      if (prev !== undefined && wiperActive) sweeps.push({ P, prev, ang, len });
    });
    // update + draw
    const f = H / (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2));
    const keep = [];
    for (const d of this.drops) {
      const pane = this.panes[d.pane];
      d.age += dt;
      if (d.r > 0.0055) d.v -= dt * (d.r - 0.0045) * 14; // big drops run down the glass
      if (d.v < -0.5) continue;
      const h = pane.userData.h, w = pane.userData.w;
      pane.localToWorld(this._p.set(d.u * w, d.v * h, 0.002));
      const s = this.project(this._p.clone()); if (!s || s.x < -20 || s.x > W + 20 || s.y < -20 || s.y > H + 20) { keep.push(d); continue; }
      let wiped = false;
      for (const sw of sweeps) {
        const dx = s.x - sw.P.x, dy = s.y - sw.P.y;
        if (Math.hypot(dx, dy) < sw.len * 1.03 && sweepContains(sw.prev, sw.ang, Math.atan2(dy, dx))) { wiped = true; break; }
      }
      if (wiped) continue;
      keep.push(d);
      const dist = Math.max(0.3, this.camera.position.distanceTo(this._p)), rpx = Math.max(0.8, (d.r * f) / dist * (H / H));
      const a = Math.min(1, d.age * 4);
      g.fillStyle = `rgba(170,195,215,${0.16 * a})`; g.beginPath(); g.arc(s.x, s.y, rpx, 0, 6.2832); g.fill();
      g.strokeStyle = `rgba(20,30,40,${0.35 * a})`; g.lineWidth = Math.max(0.6, rpx * 0.22); g.beginPath(); g.arc(s.x, s.y, rpx, 0.2, 3.1); g.stroke();
      g.fillStyle = `rgba(255,255,255,${0.55 * a})`; g.beginPath(); g.arc(s.x - rpx * 0.3, s.y - rpx * 0.35, Math.max(0.5, rpx * 0.28), 0, 6.2832); g.fill();
    }
    this.drops = keep;
  }
  destroy() { window.removeEventListener('resize', this._rs); this.canvas.remove(); }
}
