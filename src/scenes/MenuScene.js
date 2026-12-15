import * as THREE from 'three';
import { Environment } from '../world/Environment.js';
import { buildTestRoad } from '../world/TestRoad.js';
import { createBusModel } from '../bus/BusModel.js';

/** 3D backdrop for the menus: the bus on a pad with a slowly drifting camera that changes view per menu page. */
export function buildMenuScene(game) {
  const { renderer } = game;
  const env = new Environment(renderer);
  env.setSun(24, 125);
  buildTestRoad(renderer.scene, game.physics);
  const bus = createBusModel();
  renderer.scene.add(bus.root);
  bus.root.updateMatrixWorld(true);

  // Camera views per page (yaw 0 = looking at the front from +Z; target in bus space).
  const VIEWS = {
    main: { yaw: 0.72, pitch: 0.13, dist: 15.5, t: [0, 1.5, 0], shift: 0.2 },
    vehicle: { yaw: Math.PI + 0.62, pitch: 0.2, dist: 13, t: [0, 1.6, -3.5], shift: 0.2 },
    settings: { yaw: -0.6, pitch: 0.12, dist: 14, t: [0, 1.4, 0], shift: 0.0 },
    controls: { yaw: 1.25, pitch: 0.1, dist: 9.5, t: [0.9, 1.4, 2.0], shift: 0.0 },
  };
  const cur = { ...VIEWS.main, t: new THREE.Vector3(...VIEWS.main.t) };
  let want = VIEWS.main, drift = 0, shift = want.shift;
  const target = new THREE.Vector3(...want.t);

  renderer.camera.fov = 36; renderer.camera.updateProjectionMatrix();
  const shortest = (from, to) => { let d = (to - from) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; return d; };

  game.addSystem({
    render(_a, dt) {
      const k = 1 - Math.exp(-2.2 * dt);
      drift += dt * 0.07;
      cur.yaw += shortest(cur.yaw, want.yaw + Math.sin(drift) * 0.25) * k;
      cur.pitch += (want.pitch - cur.pitch) * k; cur.dist += (want.dist - cur.dist) * k;
      cur.t.lerp(target.set(...want.t), k); shift += (want.shift - shift) * k;
      const c = renderer.camera;
      c.position.set(cur.t.x + Math.sin(cur.yaw) * Math.cos(cur.pitch) * cur.dist, cur.t.y + Math.sin(cur.pitch) * cur.dist, cur.t.z + Math.cos(cur.yaw) * Math.cos(cur.pitch) * cur.dist);
      c.lookAt(cur.t);
      // Push the bus to the right so the menu panel on the left never covers it.
      const w = window.innerWidth, h = window.innerHeight;
      if (shift > 0.001) c.setViewOffset(w, h, -w * shift, 0, w, h); else c.clearViewOffset();
      env.follow(new THREE.Vector3(0, 0, 0));
    },
  });

  return { env, bus, view(page) { want = VIEWS[page] ?? VIEWS.main; }, VIEWS };
}
