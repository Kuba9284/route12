import RAPIER from '@dimforge/rapier3d-compat';

/**
 * Thin wrapper over a Rapier world. Rapier is stepped manually by the fixed-step
 * loop (never from requestAnimationFrame directly) so physics is frame-rate independent.
 */
export class PhysicsWorld {
  static async create(gravity = { x: 0, y: -9.81, z: 0 }) {
    await RAPIER.init();
    return new PhysicsWorld(gravity);
  }

  constructor(gravity) {
    this.RAPIER = RAPIER;
    this.world = new RAPIER.World(gravity);
    this.world.timestep = 1 / 120;
  }

  setTimestep(dt) { this.world.timestep = dt; }
  step() { this.world.step(); }

  createGround(halfExtent = 200) {
    const body = this.world.createRigidBody(this.RAPIER.RigidBodyDesc.fixed());
    this.world.createCollider(this.RAPIER.ColliderDesc.cuboid(halfExtent, 0.5, halfExtent).setTranslation(0, -0.5, 0).setFriction(1), body);
    return body;
  }

  createBox({ x = 0, y = 0, z = 0, hx = 0.5, hy = 0.5, hz = 0.5, density = 1 }) {
    const body = this.world.createRigidBody(this.RAPIER.RigidBodyDesc.dynamic().setTranslation(x, y, z));
    this.world.createCollider(this.RAPIER.ColliderDesc.cuboid(hx, hy, hz).setDensity(density).setRestitution(0.1), body);
    return body;
  }
}
