import * as THREE from 'three';
import { BUS } from './BusSpec.js';
import { box, cyl } from './geom.js';

/** Passenger saloon: visible through the windows. Cockpit is built separately. */
export function buildInterior(M) {
  const group = new THREE.Group();
  group.name = 'Interior';
  const HALF = BUS.width / 2;
  const FLOOR = BUS.floorTop;

  // Raised rear platform (over the engine / drive axle)
  const PLAT_Z0 = -5.5, PLAT_Z1 = -3.0, PLAT_H = 0.34;
  box(group, M.floorGrey, 2.4, PLAT_H, PLAT_Z1 - PLAT_Z0, 0, FLOOR + PLAT_H / 2, (PLAT_Z0 + PLAT_Z1) / 2);
  box(group, M.ceilingWhite, 2.4, 1.9, 0.08, 0, 1.55, -5.6); // rear bulkhead
  // Wheel-arch housings inside the saloon: hollow shells (roof + inner wall + end caps) around each wheel.
  for (const [az, innerX] of [[BUS.axles.front.z, 0.80], [BUS.axles.rear.z, 0.58]]) {
    const top = 1.14, depth = 1.5;
    for (const sx of [-1, 1]) {
      const w = HALF - 0.10 - innerX;
      box(group, M.seatFrame, w, 0.06, depth, sx * (innerX + w / 2), top, az, { radius: 0.02 });
      box(group, M.seatFrame, 0.05, top - FLOOR, depth, sx * innerX, FLOOR + (top - FLOOR) / 2, az);
      for (const dz of [-depth / 2, depth / 2]) box(group, M.seatFrame, w, top - FLOOR, 0.04, sx * (innerX + w / 2), FLOOR + (top - FLOOR) / 2, az + dz);
    }
  }

  // Seats (instanced): forward-facing singles along both walls
  const seats = [];
  const leftZ = [2.35, 1.65, 0.95, 0.25, -0.45, -1.15, -3.55, -4.25, -4.95];
  const rightZ = [2.35, 1.65, 0.95, 0.25, -3.55, -4.25, -4.95];
  for (const z of leftZ) seats.push({ x: 0.92, z }); // driver side (+X): continuous
  for (const z of rightZ) seats.push({ x: -0.92, z }); // door side (-X): gaps at the doors
  seats.push({ x: -0.40, z: -3.55 }, { x: -0.40, z: -4.25 }, { x: 0.40, z: -3.55 }, { x: 0.40, z: -4.25 }, { x: -0.40, z: -4.95 }, { x: 0.40, z: -4.95 });

  const baseGeo = new THREE.BoxGeometry(0.44, 0.09, 0.46);
  const backGeo = new THREE.BoxGeometry(0.44, 0.56, 0.07);
  const legGeo = new THREE.BoxGeometry(0.06, 0.34, 0.40);
  const bases = new THREE.InstancedMesh(baseGeo, M.seatFabric, seats.length);
  const backs = new THREE.InstancedMesh(backGeo, M.seatFabric2, seats.length);
  const legs = new THREE.InstancedMesh(legGeo, M.seatFrame, seats.length);
  const m4 = new THREE.Matrix4();
  seats.forEach((s, i) => {
    const lift = s.z < PLAT_Z1 + 0.1 ? PLAT_H : 0;
    const y = FLOOR + lift + 0.46;
    m4.makeTranslation(s.x, y, s.z); bases.setMatrixAt(i, m4);
    m4.makeTranslation(s.x, y + 0.32, s.z - 0.21); backs.setMatrixAt(i, m4);
    m4.makeTranslation(s.x, y - 0.22, s.z); legs.setMatrixAt(i, m4);
  });
  for (const im of [bases, backs, legs]) { im.castShadow = true; im.receiveShadow = true; group.add(im); }

  // Ceiling light strips (driven by interior light switch)
  for (const sx of [-0.55, 0.55]) box(group, M.interiorLight, 0.16, 0.02, 10.6, sx, 2.48, -0.4, { cast: false });
  // Handrails and poles
  for (const sx of [-0.45, 0.45]) cyl(group, M.poleYellow, 0.018, 0.018, 10.4, sx, 2.25, -0.4, 'z', 8);
  for (const z of [3.0, 1.1, -0.9, -2.7]) {
    cyl(group, M.poleYellow, 0.02, 0.02, 1.85, 0.0, 1.47, z, 'y', 10);
  }
  // Interior side lining so the cabin does not look hollow from outside
  for (const sx of [-1, 1]) box(group, M.ceilingWhite, 0.03, 0.55, 9.8, sx * (HALF - 0.12), 1.34, -0.9, { cast: false });

  return { group, seatCount: seats.length };
}
