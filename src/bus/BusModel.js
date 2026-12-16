import * as THREE from 'three';
import { BUS, WHEEL_IDS, wheelMounts } from './BusSpec.js';
import { createBusMaterials } from './Materials.js';
import { box, cyl, sidePanel } from './geom.js';
import { buildInterior } from './BusInterior.js';

const HALF_W = BUS.width / 2;
const R = BUS.wheelRadius;
const SKIRT_Y0 = 0.28;
const SKIRT_Y1 = 1.06;
const BAND_Y1 = 2.52; // top of window band
const DOOR_X = -1; // passenger doors are on the bus's right = -X (right-handed world, +Z forward)

/** Side skirt silhouette in (z, y) with semicircular wheel-arch notches. */
function skirtShape(z0, z1, arches) {
  const s = new THREE.Shape();
  s.moveTo(z0, SKIRT_Y0);
  for (const a of arches) {
    if (a.z - a.r < z0 || a.z + a.r > z1) continue;
    const phi1 = Math.asin(-(a.cy - SKIRT_Y0) / a.r);
    const dz = a.r * Math.cos(phi1);
    s.lineTo(a.z - dz, SKIRT_Y0);
    s.absarc(a.z, a.cy, a.r, Math.PI - phi1, phi1, true);
  }
  s.lineTo(z1, SKIRT_Y0);
  s.lineTo(z1, SKIRT_Y1);
  s.lineTo(z0, SKIRT_Y1);
  s.closePath();
  return s;
}

function buildWheel(M, dual) {
  const spin = new THREE.Group();
  const outward = new THREE.Group(); // mirrored for left-hand wheels
  spin.add(outward);

  const prof = [];
  const add = (r, a) => prof.push(new THREE.Vector2(r, a));
  add(0.29, -0.15); add(0.40, -0.16); add(0.47, -0.155); add(0.505, -0.13);
  add(0.52, -0.105); add(0.512, -0.07); add(0.52, -0.045); add(0.52, 0.045);
  add(0.512, 0.07); add(0.52, 0.105); add(0.505, 0.13); add(0.47, 0.155);
  add(0.40, 0.16); add(0.29, 0.15);
  const tireGeo = new THREE.LatheGeometry(prof, 36);
  tireGeo.rotateZ(Math.PI / 2); // lathe axis Y -> X

  const makeSingle = (xOff, showRim) => {
    const g = new THREE.Group();
    g.position.x = xOff;
    const tire = new THREE.Mesh(tireGeo, M_cache.rubber);
    tire.castShadow = true; tire.receiveShadow = true;
    g.add(tire);
    // Rim disc, dished
    cyl(g, M_cache.steel, 0.29, 0.29, 0.10, 0.04, 0, 0, 'x', 28);
    if (showRim) {
      cyl(g, M_cache.darkSteel, 0.20, 0.20, 0.02, 0.10, 0, 0, 'x', 24);
      cyl(g, M_cache.aluminium, 0.10, 0.12, 0.07, 0.12, 0, 0, 'x', 20);
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * Math.PI * 2;
        cyl(g, M_cache.aluminium, 0.016, 0.016, 0.04, 0.14, Math.cos(a) * 0.17, Math.sin(a) * 0.17, 'x', 8);
      }
    }
    return g;
  };

  if (dual) {
    outward.add(makeSingle(0.16, true));
    outward.add(makeSingle(-0.16, false));
  } else {
    outward.add(makeSingle(0, true));
  }
  return { spin, outward };
}

let M_cache = null;

export function createBusModel() {
  const M = (M_cache = createBusMaterials());
  const root = new THREE.Group();
  root.name = 'BusRoot';
  const body = new THREE.Group();
  body.name = 'BusBody';
  root.add(body);

  // ---- Chassis & floor -------------------------------------------------
  box(body, M.chassis, 2.2, 0.16, 11.6, 0, 0.30, 0);
  box(body, M.floorGrey, 2.46, 0.06, 11.84, 0, BUS.floorTop - 0.03, 0, { radius: 0.01 });

  // ---- Side skirts (teal) with wheel arches ---------------------------
  const arches = [
    { z: BUS.axles.front.z, cy: R, r: 0.68 },
    { z: BUS.axles.rear.z, cy: R, r: 0.68 },
  ];
  const fullSegs = [[-6.0, 6.0]]; // driver side (+X): continuous
  const doorSegs = [
    [-6.0, BUS.doors.rear.z0],
    [BUS.doors.rear.z1, BUS.doors.front.z0],
    [BUS.doors.front.z1, 6.0],
  ];
  for (const [z0, z1] of fullSegs) { // panel extrudes toward -X from its x: place at +HALF_W
    const p = sidePanel(skirtShape(z0, z1, arches), 0.07, M.bodyTeal);
    p.position.x = HALF_W;
    body.add(p);
  }
  for (const [z0, z1] of doorSegs) {
    const p = sidePanel(skirtShape(z0, z1, arches), 0.07, M.bodyTeal);
    p.position.x = -HALF_W + 0.07;
    body.add(p);
  }
  // White beltline above the skirt
  for (const sx of [-1, 1]) {
    const segs = sx < 0 ? doorSegs : fullSegs;
    for (const [z0, z1] of segs) {
      box(body, M.bodyWhite, 0.09, 0.10, z1 - z0, sx * (HALF_W - 0.02), SKIRT_Y1 + 0.05, (z0 + z1) / 2, { radius: 0.02 });
    }
  }

  // Wheel-arch liners
  for (const a of arches) {
    for (const sx of [-1, 1]) {
      const liner = new THREE.Mesh(new THREE.CylinderGeometry(0.69, 0.69, 0.46, 24, 1, true, 0, Math.PI), M.linerDark);
      liner.rotation.z = Math.PI / 2;
      liner.position.set(sx * (HALF_W - 0.26), a.cy, a.z);
      body.add(liner);
    }
  }

  // ---- Window band: pillars + glass ------------------------------------
  const glassBands = [];
  const pushBand = (sx, z0, z1) => {
    const len = z1 - z0;
    const pane = new THREE.Mesh(new THREE.PlaneGeometry(len, BAND_Y1 - SKIRT_Y1 - 0.1), M.glass);
    pane.rotation.y = sx > 0 ? Math.PI / 2 : -Math.PI / 2;
    pane.position.set(sx * (HALF_W - 0.03), (SKIRT_Y1 + 0.1 + BAND_Y1) / 2, (z0 + z1) / 2);
    pane.renderOrder = 2;
    body.add(pane);
    glassBands.push(pane);
    const n = Math.max(1, Math.round(len / 1.25));
    for (let i = 0; i <= n; i++) {
      const z = z0 + (len * i) / n;
      box(body, M.bodyWhite, 0.10, BAND_Y1 - SKIRT_Y1 - 0.1, 0.09, sx * (HALF_W - 0.04), (SKIRT_Y1 + 0.1 + BAND_Y1) / 2, z);
    }
    box(body, M.plasticBlack, 0.06, 0.04, len, sx * (HALF_W - 0.04), BAND_Y1 - 0.02, (z0 + z1) / 2);
  };
  pushBand(1, -5.9, 5.9);
  pushBand(-1, -5.9, BUS.doors.rear.z0);
  pushBand(-1, BUS.doors.rear.z1, BUS.doors.front.z0);
  pushBand(-1, BUS.doors.front.z1, 5.9);

  // ---- Roof ------------------------------------------------------------
  box(body, M.bodyWhite, BUS.width, 0.5, 11.96, 0, 2.77, 0, { radius: 0.14, seg: 4 });
  box(body, M.ceilingWhite, 2.4, 0.04, 11.7, 0, BAND_Y1 - 0.02, 0, { cast: false });
  // Roof equipment: AC unit, hatches, antenna, vents
  box(body, M.aluminium, 1.7, 0.30, 3.2, 0, 3.17, -3.6, { radius: 0.08 });
  for (let i = 0; i < 4; i++) box(body, M.darkSteel, 1.2, 0.02, 0.18, 0, 3.33, -2.6 - i * 0.6 - 1.2 + 0.9);
  box(body, M.aluminium, 0.9, 0.10, 0.9, 0, 3.07, 1.0, { radius: 0.03 });
  box(body, M.aluminium, 0.9, 0.10, 0.9, 0, 3.07, 3.3, { radius: 0.03 });
  cyl(body, M.plasticBlack, 0.015, 0.02, 0.5, 0.55, 3.25, 0.2);
  box(body, M.plasticBlack, 0.35, 0.07, 0.18, -0.55, 3.05, -1.0, { radius: 0.02 });

  // ---- Front fascia -----------------------------------------------------
  box(body, M.bodyTeal, BUS.width - 0.02, 0.80, 0.14, 0, 0.67, 5.95, { radius: 0.05 });
  box(body, M.plasticBlack, BUS.width - 0.04, 0.22, 0.28, 0, 0.30, 5.98, { radius: 0.08 }); // bumper
  box(body, M.plasticBlack, 1.4, 0.26, 0.04, 0, 0.62, 6.03, { radius: 0.02 }); // grille
  for (let i = 0; i < 5; i++) box(body, M.darkSteel, 1.3, 0.012, 0.03, 0, 0.53 + i * 0.05, 6.055);
  box(body, M.bodyWhite, BUS.width - 0.02, 0.20, 0.14, 0, 1.15, 5.93, { radius: 0.04 });
  // Windscreen: two panes + centre post, A-pillars, header
  const WS_Y0 = 1.25, WS_Y1 = 2.52, WS_TILT = -0.10;
  const windscreen = [];
  for (const sx of [-1, 1]) {
    const pane = new THREE.Mesh(new THREE.PlaneGeometry(1.18, WS_Y1 - WS_Y0), M.glass);
    pane.position.set(sx * 0.62, (WS_Y0 + WS_Y1) / 2, 5.93);
    pane.rotation.x = WS_TILT;
    pane.renderOrder = 2; pane.userData.w = 1.18; pane.userData.h = WS_Y1 - WS_Y0;
    windscreen.push(pane);
    body.add(pane);
    box(body, M.bodyWhite, 0.10, WS_Y1 - WS_Y0, 0.12, sx * (HALF_W - 0.06), (WS_Y0 + WS_Y1) / 2, 5.90);
  }
  box(body, M.plasticBlack, 0.06, WS_Y1 - WS_Y0, 0.08, 0, (WS_Y0 + WS_Y1) / 2, 5.92);
  box(body, M.bodyWhite, BUS.width - 0.02, 0.24, 0.20, 0, 2.62, 5.88, { radius: 0.05 });
  const dest = box(body, M.destSign, 1.5, 0.16, 0.03, 0, 2.74, 5.995, { cast: false });
  box(body, M.plasticBlack, 1.56, 0.20, 0.025, 0, 2.74, 5.985, { cast: false });
  dest.renderOrder = 3;
  if (typeof document !== 'undefined') { // lit LED text: the route number and destination
    const c = document.createElement('canvas'); c.width = 512; c.height = 56; const g = c.getContext('2d');
    g.fillStyle = '#000'; g.fillRect(0, 0, 512, 56); g.textBaseline = 'middle';
    g.fillStyle = '#ffffff'; g.font = '700 46px "DejaVu Sans Mono", Menlo, Consolas, monospace'; g.fillText('12', 16, 30);
    g.font = '700 30px "DejaVu Sans Mono", Menlo, Consolas, monospace'; g.fillText('CITY CENTRE', 112, 31);
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
    M.destSign.emissiveMap = tex; M.destSign.emissive.set(0xffa31a); M.destSign.needsUpdate = true;
  }

  // Front lighting units + indicators
  const front = { head: [], drl: [], ind: [], pos: [] };
  for (const sx of [-1, 1]) {
    box(body, M.plasticBlack, 0.46, 0.22, 0.10, sx * 0.95, 0.95, 6.0, { radius: 0.04 });
    front.head.push(box(body, M.lensHead, 0.34, 0.12, 0.02, sx * 0.95, 0.99, 6.055, { radius: 0.02, cast: false }));
    front.drl.push(box(body, M.lensDrl, 0.34, 0.025, 0.02, sx * 0.95, 0.86, 6.055, { cast: false }));
    front.ind.push(box(body, M.lensIndicator, 0.16, 0.18, 0.02, sx * 1.17, 0.95, 6.035, { radius: 0.02, cast: false }));
    front.pos.push(box(body, M.lensDrl, 0.05, 0.05, 0.02, sx * 0.72, 0.99, 6.055, { cast: false }));
    // side repeaters
    box(body, M.lensIndicator, 0.02, 0.05, 0.14, sx * (HALF_W + 0.002), 0.92, 5.55, { cast: false });
  }
  // Front indicator repeaters share material with the main indicators.

  // ---- Rear -------------------------------------------------------------
  box(body, M.bodyWhite, BUS.width - 0.02, 1.62, 0.12, 0, 1.78, -5.96, { radius: 0.04 });
  box(body, M.bodyTeal, BUS.width - 0.02, 0.80, 0.14, 0, 0.67, -5.95, { radius: 0.05 });
  box(body, M.plasticBlack, BUS.width - 0.04, 0.22, 0.28, 0, 0.30, -5.98, { radius: 0.08 });
  const rearWin = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 0.7), M.glassDark);
  rearWin.rotation.y = Math.PI;
  rearWin.position.set(0, 2.05, -6.03);
  body.add(rearWin);
  // Engine louvres on the rear
  for (let i = 0; i < 7; i++) box(body, M.plasticBlack, 1.3, 0.025, 0.04, 0, 1.2 + i * 0.07, -6.03);
  // Tail lights
  const rear = { brake: [], tail: [], ind: [], rev: [] };
  for (const sx of [-1, 1]) {
    box(body, M.plasticBlack, 0.20, 0.72, 0.08, sx * 1.12, 1.15, -6.04, { radius: 0.03 });
    rear.brake.push(box(body, M.lensBrake, 0.12, 0.20, 0.02, sx * 1.12, 1.33, -6.09, { cast: false }));
    rear.tail.push(box(body, M.lensTail, 0.12, 0.18, 0.02, sx * 1.12, 1.12, -6.09, { cast: false }));
    rear.ind.push(box(body, M.lensIndicator, 0.12, 0.14, 0.02, sx * 1.12, 0.94, -6.09, { cast: false }));
    rear.rev.push(box(body, M.lensReverse, 0.10, 0.08, 0.02, sx * 0.92, 0.80, -6.04, { cast: false }));
  }
  // Licence plate (flat canvas-drawn label is the only image in the exterior)
  {
    const c = document.createElement('canvas'); c.width = 256; c.height = 64;
    const g = c.getContext('2d');
    g.fillStyle = '#f2f2f0'; g.fillRect(0, 0, 256, 64);
    g.fillStyle = '#1a3d9c'; g.fillRect(0, 0, 28, 64);
    g.fillStyle = '#e8e8e8'; g.font = 'bold 14px sans-serif'; g.fillText('PL', 5, 40);
    g.fillStyle = '#111'; g.font = 'bold 40px monospace'; g.fillText('WB 4C12', 38, 46);
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
    const plate = new THREE.Mesh(new THREE.PlaneGeometry(0.52, 0.13), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.4 }));
    plate.rotation.y = Math.PI;
    plate.position.set(0, 0.72, -6.095);
    body.add(plate);
    box(body, M.plasticBlack, 0.56, 0.17, 0.02, 0, 0.72, -6.08);
  }
  // Exhaust tailpipe + air intake grille
  cyl(body, M.steel, 0.05, 0.05, 0.34, -0.85, 0.46, -5.98, 'z', 16);
  cyl(body, M.darkSteel, 0.035, 0.035, 0.05, -0.85, 0.46, -6.15, 'z', 12);
  for (let i = 0; i < 9; i++) box(body, M.plasticBlack, 0.02, 0.035, 1.3, HALF_W + 0.005, 1.35 + i * 0.1, -4.2, { cast: false });
  box(body, M.plasticBlack, 0.015, 1.0, 1.4, HALF_W - 0.01, 1.78, -4.2, { cast: false });

  // ---- Mirrors -----------------------------------------------------------
  // A real bus mirror: a housing whose glass faces rearward and a little inward (toward the driver), carried on two arms
  // that join the FRONT of the housing, so no arm ever crosses the glass.
  const mirrors = {};
  const rod = (parent, mat, r, a, b) => { // cylinder between two points (parent space)
    const d = new THREE.Vector3().subVectors(b, a), len = d.length();
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 10), mat); m.castShadow = false;
    m.position.copy(a).addScaledVector(d, 0.5); m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()); parent.add(m); return m;
  };
  for (const [id, sx] of [['left', 1], ['right', -1]]) {
    const g = new THREE.Group();
    g.position.set(sx * (HALF_W - 0.05), 2.12, 5.78);
    body.add(g);
    const phi = sx * 0.45; // housing turned inward: glass normal = (-sin phi, 0, -cos phi)
    const head = new THREE.Group();
    head.position.set(sx * 0.46, -0.14, -0.10);
    head.rotation.y = phi;
    g.add(head);
    box(head, M.plasticBlack, 0.24, 0.52, 0.09, 0, 0, 0, { radius: 0.03 });
    const glass = new THREE.Mesh(new THREE.PlaneGeometry(0.205, 0.46), M.mirrorGlass);
    glass.rotation.y = Math.PI; glass.position.set(0, 0, -0.0455);
    head.add(glass);
    // arm attachment points on the front face of the housing, in g-space
    const front = (y) => new THREE.Vector3(0, y, 0.05).applyEuler(head.rotation).add(head.position);
    rod(g, M.plasticBlack, 0.017, new THREE.Vector3(0, 0.10, 0.02), front(0.14));
    rod(g, M.plasticBlack, 0.013, new THREE.Vector3(0, -0.40, 0.02), front(-0.17));
    mirrors[id] = { group: head, glass };
  }

  // ---- Wipers ------------------------------------------------------------
  const wipers = [];
  const WIPER_REST = 0, WIPER_TOP = Math.PI * 0.5 - 0.35;
  for (const px of [0.28, -0.52]) {
    const pivot = new THREE.Group();
    pivot.position.set(px, 1.30, 5.985);
    pivot.rotation.x = WS_TILT;
    body.add(pivot);
    const arm = new THREE.Group();
    pivot.add(arm);
    cyl(pivot, M.plasticBlack, 0.03, 0.03, 0.05, 0, 0, 0, 'z', 10);
    box(arm, M.plasticBlack, 0.88, 0.018, 0.014, 0.44, 0, 0.012, { cast: false });
    box(arm, M.rubber, 0.78, 0.016, 0.012, 0.45, 0.025, 0.022, { cast: false }).rotation.z = 0;
    wipers.push({ arm, pivot });
  }
  const setWiper = (t) => {
    const a = WIPER_REST + (WIPER_TOP - WIPER_REST) * THREE.MathUtils.clamp(t, 0, 1);
    for (const w of wipers) w.arm.rotation.z = a;
  };
  setWiper(0);

  // ---- Suspension / axles ------------------------------------------------
  const mounts = wheelMounts();
  cyl(body, M.chassis, 0.07, 0.07, BUS.axles.front.track - 0.3, 0, R, BUS.axles.front.z, 'x', 14);
  cyl(body, M.chassis, 0.09, 0.09, BUS.axles.rear.track - 0.1, 0, R, BUS.axles.rear.z, 'x', 14);
  const diff = new THREE.Mesh(new THREE.SphereGeometry(0.22, 18, 12), M.darkSteel);
  diff.position.set(0, R, BUS.axles.rear.z + 0.05); diff.castShadow = true; body.add(diff);
  for (const sx of [-1, 1]) {
    for (const [az, hh] of [[BUS.axles.front.z, 0.9], [BUS.axles.rear.z, 0.95]]) {
      cyl(body, M.plasticBlack, 0.09, 0.09, 0.30, sx * (az === BUS.axles.front.z ? 0.62 : 0.60), hh - 0.15, az - 0.28, 'y', 14); // air spring
      cyl(body, M.steel, 0.022, 0.022, 0.42, sx * (az === BUS.axles.front.z ? 0.82 : 0.78), 0.60, az + 0.30, 'y', 8); // damper
    }
  }

  // ---- Doors -------------------------------------------------------------
  const doors = {};
  for (const [id, d] of Object.entries(BUS.doors)) {
    const width = d.z1 - d.z0;
    const leafW = width / 2 - 0.006;
    const leaves = [];
    for (const [hingeZ, dir, sign] of [[d.z0 + 0.003, 1, 1], [d.z1 - 0.003, -1, -1]]) {
      const hinge = new THREE.Group();
      hinge.position.set(DOOR_X * (HALF_W - 0.03), 0, hingeZ);
      body.add(hinge);
      box(hinge, M.bodyTeal, 0.05, 0.70, leafW, 0, 0.80, dir * leafW / 2, { radius: 0.01 });
      const glass = new THREE.Mesh(new THREE.PlaneGeometry(leafW, 1.42), M.glass);
      glass.rotation.y = Math.PI / 2; glass.position.set(0, 1.86, dir * leafW / 2); glass.renderOrder = 2;
      hinge.add(glass);
      box(hinge, M.bodyWhite, 0.06, 1.42, 0.05, 0, 1.86, dir * (leafW - 0.025));
      box(hinge, M.bodyWhite, 0.06, 1.42, 0.05, 0, 1.86, dir * 0.025);
      box(hinge, M.plasticBlack, 0.06, 0.05, leafW, 0, 2.58 - 0.1, dir * leafW / 2);
      leaves.push({ hinge, sign });
    }
    // Door frame + yellow grab rails
    box(body, M.bodyWhite, 0.10, 2.2, 0.08, DOOR_X * (HALF_W - 0.04), 1.5, d.z0 - 0.04);
    box(body, M.bodyWhite, 0.10, 2.2, 0.08, DOOR_X * (HALF_W - 0.04), 1.5, d.z1 + 0.04);
    box(body, M.bodyWhite, 0.10, 0.18, width + 0.16, DOOR_X * (HALF_W - 0.04), 2.52, (d.z0 + d.z1) / 2);
    box(body, M.floorGrey, 0.34, 0.05, width, DOOR_X * (HALF_W - 0.25), 0.30, (d.z0 + d.z1) / 2); // step
    for (const z of [d.z0 + 0.12, d.z1 - 0.12]) cyl(body, M.poleYellow, 0.02, 0.02, 2.0, DOOR_X * (HALF_W - 0.45), 1.42, z, 'y', 10);
    const state = { open: 0 };
    doors[id] = {
      state,
      setOpen(t) {
        state.open = THREE.MathUtils.clamp(t, 0, 1);
        const a = state.open * 1.45;
        for (const l of leaves) l.hinge.rotation.y = l.sign * a;
      },
    };
  }

  // ---- Wheels ------------------------------------------------------------
  const wheels = {};
  for (const id of WHEEL_IDS) {
    const m = mounts[id];
    const steer = new THREE.Group();
    steer.position.set(m.x, R, m.z);
    body.add(steer);
    const { spin, outward } = buildWheel(M, !m.front);
    outward.rotation.y = m.left ? 0 : Math.PI;
    steer.add(spin);
    wheels[id] = { steer, spin, mount: m, baseY: R };
  }

  // ---- Interior (visible through windows) ---------------------------------
  const interior = buildInterior(M);
  body.add(interior.group);

  // ---- Lighting rig --------------------------------------------------------
  const beams = new THREE.Group();
  body.add(beams);
  const mkSpot = (x, y, angle, dist, intensity) => {
    const s = new THREE.SpotLight(0xfff0d8, intensity, dist, angle, 0.55, 1.6);
    s.position.set(x, y, 5.95);
    s.target.position.set(x * 0.6, y - 0.9 - dist * 0.02, 5.95 + 30);
    s.castShadow = false;
    beams.add(s); beams.add(s.target);
    return s;
  };
  const low = [mkSpot(-0.95, 0.99, 0.62, 55, 0), mkSpot(0.95, 0.99, 0.62, 55, 0)];
  const high = [mkSpot(-0.7, 1.0, 0.38, 130, 0), mkSpot(0.7, 1.0, 0.38, 130, 0)];
  const LOW_I = 160, HIGH_I = 280;

  // Additive glow sprites on the lamps: they make lit lamps unmistakable in full daylight (a lit lens alone washes out against sun-lit paint).
  const glowTex = (() => {
    const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d');
    const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.18, 'rgba(255,255,255,0.65)'); gr.addColorStop(0.5, 'rgba(255,255,255,0.18)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 128, 128); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
  })();
  const mkGlow = (list, color, size, x, y, z) => {
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, toneMapped: false, opacity: 0 }));
    sp.position.set(x, y, z); sp.scale.setScalar(size); sp.renderOrder = 20; body.add(sp); list.push(sp);
  };
  const glow = { head: [], drl: [], tail: [], brake: [], rev: [] };
  for (const sx of [-1, 1]) {
    mkGlow(glow.head, 0xfff1cf, 1.0, sx * 0.95, 0.99, 6.12); mkGlow(glow.drl, 0xffffff, 0.55, sx * 0.95, 0.86, 6.1);
    mkGlow(glow.tail, 0xff3a2a, 0.6, sx * 1.12, 1.12, -6.14); mkGlow(glow.brake, 0xff2a1a, 0.9, sx * 1.12, 1.33, -6.14); mkGlow(glow.rev, 0xffffff, 0.5, sx * 0.92, 0.80, -6.09);
  }
  const setGlow = (list, o) => { for (const sp of list) { sp.material.opacity = o; sp.visible = o > 0.001; } };

  const lights = {
    state: { drl: false, position: false, low: false, high: false, brake: false, reverse: false, indL: false, indR: false, interior: 0 },
    /** 0 (dark) .. 1 (bright day): beams and lamps are driven harder in daylight so they stay clearly visible. */
    day: 0,
    set(patch) {
      Object.assign(this.state, patch);
      const s = this.state, k = 1 + 1.8 * this.day, kb = 1 + 0.4 * this.day;
      M.lensHead.emissiveIntensity = (s.high ? 5.0 : s.low ? 4.0 : 0) * k;
      M.lensDrl.emissiveIntensity = (s.drl || s.position || s.low || s.high ? 4.0 : 0) * k;
      M.lensTail.emissiveIntensity = (s.position || s.low || s.high ? 1.6 : 0) * k;
      M.lensBrake.emissiveIntensity = (s.brake ? 3.6 : (s.position || s.low || s.high ? 0.6 : 0)) * k;
      M.lensReverse.emissiveIntensity = (s.reverse ? 4.0 : 0) * k;
      M.interiorLight.emissiveIntensity = s.interior * 2.0;
      setGlow(glow.head, s.high ? 0.95 : s.low ? 0.8 : 0);
      setGlow(glow.drl, s.drl || s.position || s.low || s.high ? 0.7 : 0);
      setGlow(glow.tail, s.position || s.low || s.high ? 0.55 : 0);
      setGlow(glow.brake, s.brake ? 0.95 : 0);
      setGlow(glow.rev, s.reverse ? 0.8 : 0);
      for (const sp of low) sp.intensity = s.low && !s.high ? LOW_I * kb : 0;
      for (const sp of high) sp.intensity = s.high ? HIGH_I * kb : 0;
    },
    /** Indicators blink as a single material pair; call with phase on/off. */
    setIndicatorPhase(on) {
      const s = this.state;
      const left = s.indL && on, right = s.indR && on;
      // Left/right share a material; use per-side emissive via mesh clones.
      for (const [meshes, lit] of [[[...front.ind, ...rear.ind].filter((m) => m.position.x > 0), left], [[...front.ind, ...rear.ind].filter((m) => m.position.x < 0), right]]) {
        for (const m of meshes) {
          if (!m.userData.own) { m.material = m.material.clone(); m.userData.own = true; }
          m.material.emissiveIntensity = lit ? 3.0 : 0;
        }
      }
    },
  };
  lights.set({});
  lights.setIndicatorPhase(false);

  const destSign = { setOn(on) { M.destSign.emissiveIntensity = on ? 1.2 : 0.0; } };
  destSign.setOn(true);

  // The visible body is split into named handles the vehicle/cockpit systems drive.
  return {
    root, body, wheels, doors, wipers: { set: setWiper, list: wipers }, windscreen, lights, mirrors, interior, glassBands, destSign, materials: M,
    setSteerAngle(rad) { wheels.FL.steer.rotation.y = rad; wheels.FR.steer.rotation.y = rad; },
  };
}
