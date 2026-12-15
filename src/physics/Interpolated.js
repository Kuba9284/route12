import * as THREE from 'three';

/**
 * Binds a Rapier rigid body to a Three.js object and interpolates between the
 * previous and current physics poses for smooth rendering at any frame rate.
 */
export class Interpolated {
  constructor(body, object3d) {
    this.body = body;
    this.object = object3d;
    this.prevPos = new THREE.Vector3();
    this.currPos = new THREE.Vector3();
    this.prevQuat = new THREE.Quaternion();
    this.currQuat = new THREE.Quaternion();
    this._snapshot();
    this.prevPos.copy(this.currPos);
    this.prevQuat.copy(this.currQuat);
  }

  _snapshot() {
    const t = this.body.translation();
    const r = this.body.rotation();
    this.currPos.set(t.x, t.y, t.z);
    this.currQuat.set(r.x, r.y, r.z, r.w);
  }

  /** Call once after every fixed physics step. */
  capture() {
    this.prevPos.copy(this.currPos);
    this.prevQuat.copy(this.currQuat);
    this._snapshot();
  }

  /** Call once per rendered frame with the loop's alpha. */
  apply(alpha) {
    this.object.position.lerpVectors(this.prevPos, this.currPos, alpha);
    this.object.quaternion.slerpQuaternions(this.prevQuat, this.currQuat, alpha);
  }
}
