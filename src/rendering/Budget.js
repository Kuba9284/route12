import * as THREE from 'three';

/**
 * Render-cost helpers that keep the look but cut draw calls.
 *  - tuneShadowCasters: tiny parts and the whole cockpit stop casting sun shadows (they never show at the shadow-map
 *    resolution, but each one is an extra draw call in the shadow pass).
 *  - DetailLOD: switches off the many tiny cockpit parts (buttons, LEDs, screws) when the camera is far from the bus.
 *  - AdaptiveResolution: lowers the render scale when frames take too long and raises it again when there is headroom.
 */

const _s = new THREE.Vector3();
function worldRadius(mesh) {
  const g = mesh.geometry; if (!g) return 0;
  if (!g.boundingSphere) g.computeBoundingSphere();
  mesh.updateWorldMatrix(true, false); mesh.matrixWorld.decompose(new THREE.Vector3(), new THREE.Quaternion(), _s);
  return g.boundingSphere.radius * Math.max(_s.x, _s.y, _s.z);
}

/** Returns {before, after}: number of shadow casting meshes. */
export function tuneShadowCasters(root, { minRadius = 0.25, skipNames = ['Cockpit'] } = {}) {
  let before = 0, after = 0;
  root.updateMatrixWorld(true);
  const visit = (o, skip) => {
    const sk = skip || skipNames.includes(o.name);
    if (o.isMesh && !o.isInstancedMesh && o.castShadow) {
      before++;
      if (sk || worldRadius(o) < minRadius) o.castShadow = false; else after++;
    }
    for (const c of o.children) visit(c, sk);
  };
  visit(root, false);
  return { before, after };
}

export class DetailLOD {
  /** @param {THREE.Object3D} group parent of the small parts, @param {number} maxRadius parts smaller than this are "detail" */
  constructor(group, { maxRadius = 0.08, distance = 7 } = {}) {
    this.group = group; this.distance = distance; this.hidden = false; this.items = [];
    group.updateMatrixWorld(true);
    group.traverse((o) => { if (o.isMesh && !o.isInstancedMesh && o.visible && worldRadius(o) < maxRadius) this.items.push(o); });
    this._p = new THREE.Vector3();
  }
  get count() { return this.items.length; }
  /** Hysteresis of 15 % so parts do not flicker at the switching distance. */
  update(cameraPos, insideCab = false) {
    this.group.getWorldPosition(this._p);
    const d = this._p.distanceTo(cameraPos);
    const hide = !insideCab && d > this.distance * (this.hidden ? 0.85 : 1);
    if (hide === this.hidden) return;
    this.hidden = hide; for (const m of this.items) m.visible = !hide;
  }
}

/**
 * Frame-time controller. Feed it real frame times; it returns a render scale multiplier 0.5..1.
 * Drops quickly when slower than `slowMs` over the window, recovers slowly when faster than `fastMs`.
 */
export class AdaptiveResolution {
  constructor({ slowMs = 30, fastMs = 18, window = 1.5, min = 0.5, step = 0.1 } = {}) {
    Object.assign(this, { slowMs, fastMs, windowS: window, min, step });
    this.scale = 1; this._t = 0; this._sum = 0; this._n = 0; this._cool = 0;
  }
  reset() { this.scale = 1; this._t = this._sum = this._n = this._cool = 0; }
  /** @returns {boolean} true when the scale changed */
  push(dtSeconds) {
    if (dtSeconds <= 0 || dtSeconds > 1) return false; // ignore tab switches and stalls
    this._t += dtSeconds; this._sum += dtSeconds; this._n++;
    if (this._t < this.windowS) return false;
    const avg = (this._sum / this._n) * 1000; this._t = this._sum = this._n = 0;
    if (this._cool > 0) { this._cool--; }
    const before = this.scale;
    if (avg > this.slowMs && this.scale > this.min) { this.scale = Math.max(this.min, +(this.scale - this.step).toFixed(2)); this._cool = 2; }
    else if (avg < this.fastMs && this.scale < 1 && this._cool === 0) this.scale = Math.min(1, +(this.scale + this.step / 2).toFixed(2));
    return this.scale !== before;
  }
}
