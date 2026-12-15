import * as THREE from 'three';

/** Flat test area: asphalt, kerbs, lane markings, grass. Replaced by the real city later. */
export function buildTestRoad(scene, physics) {
  const group = new THREE.Group();
  const asphalt = new THREE.MeshStandardMaterial({ color: 0x3b3e42, roughness: 0.92, metalness: 0.0 });
  const grass = new THREE.MeshStandardMaterial({ color: 0x4d6b3a, roughness: 1.0 });
  const paint = new THREE.MeshStandardMaterial({ color: 0x8f918c, roughness: 0.8 });
  const kerb = new THREE.MeshStandardMaterial({ color: 0x9a9d9f, roughness: 0.85 });

  const ground = new THREE.Mesh(new THREE.PlaneGeometry(2400, 2400), grass);
  ground.rotation.x = -Math.PI / 2; ground.position.y = -0.02; ground.receiveShadow = true;
  group.add(ground);

  // Wide paved apron (a test pad) plus a long road
  const pad = new THREE.Mesh(new THREE.BoxGeometry(220, 0.1, 220), asphalt);
  pad.position.set(0, -0.05, 0); pad.receiveShadow = true; group.add(pad);
  const road = new THREE.Mesh(new THREE.BoxGeometry(9, 0.1, 1800), asphalt);
  road.position.set(0, -0.05, 900); road.receiveShadow = true; group.add(road);

  // Dashed centre line (instanced)
  const dash = new THREE.InstancedMesh(new THREE.BoxGeometry(0.15, 0.01, 3), paint, 300);
  const m = new THREE.Matrix4();
  for (let i = 0; i < 300; i++) { m.makeTranslation(0, 0.002, 112 + i * 6); dash.setMatrixAt(i, m); }
  dash.receiveShadow = true; group.add(dash);
  // Pad grid lines for speed/scale reference
  const grid = new THREE.InstancedMesh(new THREE.BoxGeometry(0.12, 0.01, 220), paint, 21);
  for (let i = 0; i < 21; i++) { m.makeTranslation(-100 + i * 10, 0.003, 0); grid.setMatrixAt(i, m); }
  grid.receiveShadow = true; group.add(grid);
  const gridZ = new THREE.InstancedMesh(new THREE.BoxGeometry(220, 0.01, 0.12), paint, 21);
  for (let i = 0; i < 21; i++) { m.makeTranslation(0, 0.003, -100 + i * 10); gridZ.setMatrixAt(i, m); }
  gridZ.receiveShadow = true; group.add(gridZ);

  // Kerbs along the road
  for (const sx of [-1, 1]) {
    const k = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.16, 1800), kerb);
    k.position.set(sx * 4.65, 0.03, 900); k.receiveShadow = true; group.add(k);
  }
  scene.add(group);

  // Physics ground: big flat slab at y = 0
  physics.createGround(1200);
  return group;
}
