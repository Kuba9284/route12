import * as THREE from 'three';
import { Environment } from '../world/Environment.js';
import { buildTestRoad } from '../world/TestRoad.js';
import { createBusModel } from '../bus/BusModel.js';

/** Showroom/viewer: static bus on the test pad with an orbit camera. Used to verify the exterior. */
export function buildViewerScene(game) {
  const { renderer } = game;
  const env = new Environment(renderer);
  buildTestRoad(renderer.scene, game.physics);
  renderer.camera.fov = 38; renderer.camera.updateProjectionMatrix();
  const bus = createBusModel();
  renderer.scene.add(bus.root);

  const target = new THREE.Vector3(0, 1.4, 0);
  const orbit = { yaw: 0.9, pitch: 0.18, dist: 17, auto: true, target };
  const canvas = renderer.canvas;
  let drag = null;
  canvas.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY }; orbit.auto = false; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener('pointerup', () => { drag = null; });
  canvas.addEventListener('pointermove', (e) => {
    if (!drag) return;
    orbit.yaw -= (e.clientX - drag.x) * 0.005;
    orbit.pitch = THREE.MathUtils.clamp(orbit.pitch + (e.clientY - drag.y) * 0.004, -0.1, 1.3);
    drag = { x: e.clientX, y: e.clientY };
  });
  canvas.addEventListener('wheel', (e) => { orbit.dist = THREE.MathUtils.clamp(orbit.dist * (1 + e.deltaY * 0.001), 3, 60); }, { passive: true });

  const place = () => {
    const c = renderer.camera;
    c.position.set(
      target.x + Math.sin(orbit.yaw) * Math.cos(orbit.pitch) * orbit.dist,
      target.y + Math.sin(orbit.pitch) * orbit.dist,
      target.z + Math.cos(orbit.yaw) * Math.cos(orbit.pitch) * orbit.dist,
    );
    c.lookAt(target);
  };
  game.addSystem({
    render: (_a, dt) => {
      if (orbit.auto) orbit.yaw += dt * 0.2;
      place();
      env.follow(new THREE.Vector3(0, 0, 0));
    },
  });

  return {
    env, bus, orbit,
    view(name) {
      orbit.auto = false;
      const v = {
        front34: { yaw: 0.65, pitch: 0.16, dist: 15, t: [0, 1.4, 0] },
        rear34: { yaw: Math.PI + 0.65, pitch: 0.16, dist: 15, t: [0, 1.4, 0] },
        side: { yaw: Math.PI / 2, pitch: 0.05, dist: 20, t: [0, 1.4, 0] },
        front: { yaw: 0, pitch: 0.08, dist: 9, t: [0, 1.6, 5] },
        rear: { yaw: Math.PI, pitch: 0.08, dist: 9, t: [0, 1.4, -5] },
        wheel: { yaw: 1.25, pitch: 0.1, dist: 4.2, t: [1.0, 0.6, 3.3] },
        rearWheel: { yaw: 1.25, pitch: 0.1, dist: 4.2, t: [0.94, 0.6, -2.6] },
        doors: { yaw: 1.2, pitch: 0.12, dist: 8, t: [1.2, 1.4, 2.2] },
        interior: { yaw: 1.5, pitch: 0.28, dist: 5.2, t: [0.9, 1.5, -1.0] },
        under: { yaw: 1.35, pitch: -0.04, dist: 3.4, t: [0.5, 0.55, -2.6] },
        roof: { yaw: 0.6, pitch: 0.7, dist: 11, t: [0, 3.0, -2.0] },
      }[name];
      if (!v) throw new Error(`unknown view ${name}`);
      orbit.yaw = v.yaw; orbit.pitch = v.pitch; orbit.dist = v.dist; target.set(...v.t);
    },
  };
}
