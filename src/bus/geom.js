import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

export function box(parent, mat, w, h, d, x = 0, y = 0, z = 0, opts = {}) {
  const g = opts.radius ? new RoundedBoxGeometry(w, h, d, opts.seg ?? 3, opts.radius) : new THREE.BoxGeometry(w, h, d);
  const m = new THREE.Mesh(g, mat);
  m.position.set(x, y, z);
  m.castShadow = opts.cast ?? true;
  m.receiveShadow = opts.receive ?? true;
  parent.add(m);
  return m;
}

export function cyl(parent, mat, rTop, rBot, h, x = 0, y = 0, z = 0, axis = 'y', seg = 20) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(rTop, rBot, h, seg), mat);
  if (axis === 'x') m.rotation.z = Math.PI / 2;
  if (axis === 'z') m.rotation.x = Math.PI / 2;
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}

/** Extrude a side silhouette defined in (z, y) so it can be placed on the bus flank. */
export function sidePanel(shape, thickness, mat) {
  const g = new THREE.ExtrudeGeometry(shape, { depth: thickness, bevelEnabled: false, curveSegments: 14 });
  // Shape x -> bus z, shape y -> bus y, extrude depth -> bus x
  g.rotateY(-Math.PI / 2); // (x,y,z) -> (-z? ) keep mapping: shape x becomes world z
  const m = new THREE.Mesh(g, mat);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}
