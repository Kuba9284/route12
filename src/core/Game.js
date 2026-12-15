import * as THREE from 'three';
import { FixedStepLoop } from './FixedStepLoop.js';
import { EventBus } from './EventBus.js';
import { Renderer } from '../rendering/Renderer.js';
import { PhysicsWorld } from '../physics/PhysicsWorld.js';
import { Interpolated } from '../physics/Interpolated.js';
import { InputManager } from '../input/InputManager.js';

export const PHYSICS_STEP = 1 / 120;

/**
 * Top-level orchestrator. Owns the render loop and the fixed-step simulation.
 * Systems (vehicle, weather, traffic, ...) register an `update(dt)` for the
 * fixed step and an optional `render(alpha)` for per-frame interpolation.
 */
export class Game {
  static async create({ canvas, settings }) {
    const physics = await PhysicsWorld.create();
    return new Game({ canvas, settings, physics });
  }

  constructor({ canvas, settings, physics }) {
    this.settings = settings;
    this.physics = physics;
    this.events = new EventBus();
    this.input = new InputManager();
    this.renderer = new Renderer(canvas, settings);
    this.systems = [];
    this.interpolated = [];
    this.running = false;
    this.paused = false; // while true the simulation does not advance; rendering continues
    this._last = 0;
    this.stats = { fps: 0, frameMs: 0, stepsLastFrame: 0 };
    this._fpsAcc = 0; this._fpsFrames = 0;

    this.physics.setTimestep(PHYSICS_STEP);
    this.loop = new FixedStepLoop({ step: PHYSICS_STEP, onStep: (dt) => this._fixedUpdate(dt) });
    this._frame = this._frame.bind(this);
  }

  addSystem(system) { this.systems.push(system); return system; }

  addInterpolated(body, object3d) {
    const it = new Interpolated(body, object3d);
    this.interpolated.push(it);
    this.renderer.scene.add(object3d);
    return it;
  }

  start() {
    if (this.running) return;
    this.running = true;
    this._last = performance.now();
    requestAnimationFrame(this._frame);
  }

  stop() { this.running = false; }

  _fixedUpdate(dt) {
    for (const s of this.systems) s.update?.(dt);
    this.physics.step();
    for (const s of this.systems) s.postStep?.(dt);
    for (const it of this.interpolated) it.capture();
  }

  _frame(now) {
    if (!this.running) return;
    requestAnimationFrame(this._frame);
    const frameTime = (now - this._last) / 1000;
    this._last = now;

    this.stats.stepsLastFrame = this.paused ? 0 : this.loop.advance(Math.min(frameTime, 0.25));
    const alpha = this.loop.alpha;
    for (const it of this.interpolated) it.apply(alpha);
    for (const s of this.systems) s.render?.(alpha, frameTime);
    this.renderer.render();
    this.input.endFrame();

    this._fpsAcc += frameTime; this._fpsFrames++;
    if (this._fpsAcc >= 0.5) {
      this.stats.fps = this._fpsFrames / this._fpsAcc;
      this.stats.frameMs = (this._fpsAcc / this._fpsFrames) * 1000;
      this._fpsAcc = 0; this._fpsFrames = 0;
    }
  }
}

export { THREE };
