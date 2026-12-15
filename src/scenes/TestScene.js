import * as THREE from 'three';

/** Milestone-1 scene: proves renderer + Rapier + fixed-step + interpolation are wired together. */
export function buildTestScene(game) {
  const { scene } = game.renderer;

  scene.add(new THREE.HemisphereLight(0xcfe2f3, 0x2a2f2a, 0.9));
  const sun = new THREE.DirectionalLight(0xfff1d6, 2.4);
  sun.position.set(30, 50, 20);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -30, right: 30, top: 30, bottom: -30, near: 1, far: 150 });
  scene.add(sun);

  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(400, 400),
    new THREE.MeshStandardMaterial({ color: 0x3a3d40, roughness: 0.95 }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);
  game.physics.createGround(200);

  const grid = new THREE.GridHelper(60, 60, 0x555a60, 0x2c3034);
  grid.position.y = 0.01;
  scene.add(grid);

  const colors = [0xd9534f, 0xf0ad4e, 0x5bc0de, 0x5cb85c, 0xa78bfa];
  const boxes = [];
  for (let i = 0; i < 5; i++) {
    const body = game.physics.createBox({ x: (i - 2) * 1.6, y: 3 + i * 1.8, z: (i % 2) * 0.4, density: 1 });
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshStandardMaterial({ color: colors[i], roughness: 0.55, metalness: 0.1 }),
    );
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    game.addInterpolated(body, mesh);
    boxes.push(body);
  }
  return { boxes };
}
