import * as THREE from 'three';
import { box, cyl } from './geom.js';
import { ClusterModel, LAMP_IDS } from '../ui/ClusterModel.js';
import { Gauge, LAMP_DEFS, lampTexture, canvasTexture } from '../cockpit/Gauge.js';
import { iconTexture } from '../cockpit/Icons.js';

const D2R = Math.PI / 180;
const std = (color, rough = 0.7, metal = 0, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, ...extra });

function patternTexture(w, h, draw, repeat = [1, 1]) {
  const { tex } = canvasTexture(w, h, draw); tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.repeat.set(...repeat); return tex;
}

/**
 * Slot layout of the driver's controls, laid out like a modern low-floor city-bus cab (dash fascia in local metres:
 * x = toward the driver's right, y = up the sloped fascia). `id`s that the scene binds to the simulation are listed in
 * DriveScene; the rest are fitted but not connected in this version (their tooltip says so).
 */
const SLOTS = [
  // left bank 1 (upper): lights and wipers
  { id: 'high', icon: 'beam', label: 'High beam', led: 0x4d86ff, x: -0.338, y: -0.055 }, { id: 'wipers', icon: 'wiper', label: 'Wipers', led: 0x39ff6a, x: -0.314, y: -0.055 },
  { id: 'washer', icon: 'washer', label: 'Screen wash', x: -0.289, y: -0.055 }, { id: 'fog', icon: 'fog', label: 'Fog lights', led: 0x39ff6a, x: -0.265, y: -0.055 },
  // left bank 2 (two rows)
  { id: 'indL', icon: 'indL', label: 'Left indicator', led: 0x39ff6a, x: -0.371, y: -0.108 }, { id: 'indR', icon: 'indR', label: 'Right indicator', led: 0x39ff6a, x: -0.346, y: -0.108 },
  { id: 'heat', icon: 'heat', label: 'Heating', led: 0xffa000, x: -0.322, y: -0.108 }, { id: 'fan', icon: 'fan', label: 'Fan', led: 0x39ff6a, x: -0.297, y: -0.108 },
  { id: 'decA', icon: 'vent', label: 'Ventilation', x: -0.371, y: -0.131 }, { id: 'decB', icon: 'light', label: 'Instrument lighting', x: -0.346, y: -0.131 },
  { id: 'decC', icon: 'heat', label: 'Floor heating', x: -0.322, y: -0.131 }, { id: 'decD', icon: 'ac', label: 'Climate', x: -0.297, y: -0.131 },
  // right bank A: four tall rockers
  { id: 'ign', icon: 'key', label: 'Ignition', led: 0x39ff6a, x: 0.223, y: 0.040, w: 0.020, h: 0.034 }, { id: 'start', icon: 'start', label: 'Start', led: 0x39ff6a, x: 0.247, y: 0.040, w: 0.020, h: 0.034 },
  { id: 'kneel', icon: 'kneel', label: 'Kneeling', led: 0xffa000, x: 0.271, y: 0.040, w: 0.020, h: 0.034 }, { id: 'ramp', icon: 'ramp', label: 'Ramp', led: 0xffa000, x: 0.295, y: 0.040, w: 0.020, h: 0.034 },
  // right bank B
  { id: 'shUp', icon: 'plus', label: 'Upshift', x: 0.331, y: 0.048, w: 0.024, h: 0.024 }, { id: 'shDn', icon: 'minus', label: 'Downshift', x: 0.360, y: 0.048, w: 0.024, h: 0.024 },
  { id: 'mic', icon: 'mic', label: 'Driver microphone', led: 0x39ff6a, x: 0.389, y: 0.048, w: 0.024, h: 0.024 }, { id: 'decE', icon: 'vent', label: 'Ventilation', x: 0.418, y: 0.048, w: 0.024, h: 0.024 },
  // gear selector keys
  { id: 'gearD', icon: 'D', label: 'D', led: 0xffb000, x: 0.343, y: -0.021, w: 0.019, h: 0.019, key: true }, { id: 'gearN', icon: 'N', label: 'N', led: 0xffb000, x: 0.364, y: -0.021, w: 0.019, h: 0.019, key: true },
  { id: 'gearR', icon: 'R', label: 'R', led: 0xffb000, x: 0.385, y: -0.021, w: 0.019, h: 0.019, key: true }, { id: 'gearP', icon: 'P', label: 'P', led: 0xffb000, x: 0.406, y: -0.021, w: 0.019, h: 0.019, key: true },
  // lower switch row with the red hazard button in the middle
  { id: 'ac', icon: 'ac', label: 'Air conditioning', led: 0x39ff6a, x: 0.249, y: -0.075 }, { id: 'mirrorHeat', icon: 'mirror', label: 'Mirror heating', led: 0xffa000, x: 0.276, y: -0.075 },
  { id: 'demist', icon: 'heat', label: 'Demister', led: 0xffa000, x: 0.303, y: -0.075 }, { id: 'pax', icon: 'pax', label: 'Passenger info', x: 0.330, y: -0.075 },
  { id: 'hazard', icon: 'hazard', label: 'Hazard lights', led: 0xff3a1a, x: 0.357, y: -0.075, w: 0.030, h: 0.030, red: true },
  { id: 'sos', icon: 'sos', label: 'Emergency call', x: 0.390, y: -0.075 }, { id: 'sun', icon: 'sun', label: 'Interior lighting', led: 0xffa000, x: 0.417, y: -0.075 },
  { id: 'apMode', icon: 'apmode', label: 'Autopilot mode', led: 0x39ff6a, x: 0.444, y: -0.075 }, { id: 'ap', icon: 'ap', label: 'Autopilot', led: 0x39ff6a, x: 0.471, y: -0.075 },
  // round door buttons: red, lit while the door is open, blinking while it moves or a passenger asks
  { id: 'blankL', icon: 'blank', label: 'Spare', round: true, x: 0.300, y: -0.122 }, { id: 'doorF', icon: 'door1', label: 'Front door', led: 0xff2a14, round: true, red: true, x: 0.339, y: -0.122 },
  { id: 'doorR', icon: 'door2', label: 'Rear door', led: 0xff2a14, round: true, red: true, x: 0.396, y: -0.122 }, { id: 'blankR', icon: 'blank', label: 'Spare', round: true, x: 0.435, y: -0.122 },
];

/** Driver's cab: floor, seat, pedals, sloped dash fascia with cluster, wheel, switch gear, left console. */
export function createCockpit(M, { redlineRpm = 2400 } = {}) {
  const group = new THREE.Group();
  group.name = 'Cockpit';
  const X = 0.72; // driver's lateral position (+X is the bus's left)

  // ---- materials (solid colours; a few procedural canvas patterns for fabric / vinyl / mesh) ----------------
  // ONE black for the whole dash (slab, top pad, bolster, console, trim); `trim` is only used for tiny details such as vent louvres.
  const dashBlack = std(0x101112, 0.62, 0.08), dashLight = dashBlack, dashMid = dashBlack, dashDark = dashBlack, black = std(0x101112, 0.6, 0.05), soft = std(0x1d1e20, 0.95), trim = std(0x26282b, 0.6, 0.2);
  const floorMat = std(0xffffff, 0.8, 0, { map: patternTexture(256, 256, (g, w, h) => {
    for (let i = 0; i < 8; i++) { const v = 38 + ((i * 53) % 17); g.fillStyle = `rgb(${v},${v},${v + 2})`; g.fillRect(0, (i * h) / 8, w, h / 8); g.fillStyle = '#0d0d0e'; g.fillRect(0, (i * h) / 8, w, 2);
      for (let k = 0; k < 40; k++) { g.fillStyle = `rgba(0,0,0,${0.05 + ((k * 7 + i) % 5) * 0.02})`; g.fillRect(((k * 97 + i * 31) % w), (i * h) / 8 + 2 + ((k * 13) % (h / 8 - 3)), 20 + (k % 5) * 14, 1); } } }, [2, 2]) });
  const fabric = std(0xffffff, 0.97, 0, { map: patternTexture(64, 64, (g, w, h) => { g.fillStyle = '#26282b'; g.fillRect(0, 0, w, h); g.fillStyle = '#9a9ea3'; for (let y = 4; y < h; y += 8) for (let x = ((y / 8) % 2) * 4 + 2; x < w; x += 8) { g.beginPath(); g.arc(x, y, 1.1, 0, 6.3); g.fill(); } }, [3, 3]) });
  const meshMat = std(0xffffff, 0.6, 0.3, { map: patternTexture(64, 64, (g, w, h) => { g.fillStyle = '#0c0d0e'; g.fillRect(0, 0, w, h); g.strokeStyle = '#2a2c2f'; g.lineWidth = 3; for (let i = -h; i < w; i += 8) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i + h, h); g.stroke(); g.beginPath(); g.moveTo(i + h, 0); g.lineTo(i, h); g.stroke(); } }, [6, 6]) });

  // ---- floor, footwell and dash body ---------------------------------------------------------------------
  box(group, floorMat, 1.32, 0.30, 1.55, 0.62, 0.55, 5.02);
  box(group, dashMid, 1.36, 0.58, 0.64, 0.58, 0.99, 5.63, { radius: 0.03 }); // dash body below the fascia
  box(group, dashLight, 1.36, 0.05, 0.38, 0.58, 1.45, 5.74, { radius: 0.02 }); // dash top pad up to the windscreen
  box(group, dashMid, 0.36, 0.34, 0.50, 0.26, 1.02, 5.06, { radius: 0.03 }); // right knee bolster
  const grille = new THREE.Mesh(new THREE.PlaneGeometry(0.30, 0.42), meshMat); grille.position.set(0.26, 1.205, 5.06); grille.rotation.x = -Math.PI / 2 + 0.25; group.add(grille);
  box(group, dashMid, 0.05, 1.3, 0.12, 1.22, 1.9, 5.75); // A-pillar trim

  // ---- sloped fascia: a single black slab (one extruded, rounded silhouette) with a raised hood over the cluster --------------
  const fOuter = new THREE.Group(); fOuter.position.set(X, 1.42, 5.50); fOuter.rotation.y = Math.PI; group.add(fOuter);
  const F = new THREE.Group(); F.rotation.x = -0.63; fOuter.add(F); // local +z = face normal, toward the driver's eyes
  {
    const xl = -0.435, xr = 0.555, yb = -0.19, ys = 0.07, yp = 0.172, rc = 0.03;
    const sh = new THREE.Shape();
    sh.moveTo(xl + rc, yb); sh.lineTo(xr - rc, yb); sh.quadraticCurveTo(xr, yb, xr, yb + rc);
    sh.lineTo(xr, ys); sh.bezierCurveTo(xr, 0.125, xr - 0.09, yp, xr - 0.27, yp);
    sh.lineTo(xl + 0.27, yp); sh.bezierCurveTo(xl + 0.09, yp, xl, 0.125, xl, ys);
    sh.lineTo(xl, yb + rc); sh.quadraticCurveTo(xl, yb, xl + rc, yb);
    const depth = 0.05, bevel = 0.012;
    const geo = new THREE.ExtrudeGeometry(sh, { depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 3, curveSegments: 28 });
    geo.translate(0, 0, -(depth + bevel));
    const slabMesh = new THREE.Mesh(geo, dashBlack); slabMesh.receiveShadow = true; slabMesh.castShadow = false; F.add(slabMesh);
  }
  const slab = (w, h, d, x, y, z, mat, r = 0.012) => box(F, mat, w, h, d, x, y, z, { radius: r, seg: 2, cast: false });
  // Instrument cluster: no separate housing, the big dials sit directly on the black dash with satin-chrome rings, a framed colour
  // display between them and the warning lamps underneath.
  const chrome = std(0xc4c9cf, 0.35, 0.5);
  const cl = new THREE.Group(); cl.position.set(0, 0.0, 0.003); F.add(cl);
  const dial = (radius, extra, x, y, needles = 1, needleColors = [0xf4f4ee]) => { const gg = new Gauge({ radius, needles, needleColors, dial: extra }); gg.group.position.set(x, y, 0.002); cl.add(gg.group); return gg; };
  const speed = dial(0.068, { min: 0, max: 120, major: 20, minor: 5, fontScale: 0.085, texts: [{ text: 'km/h', y: 0.14, size: 0.07 }], zones: [{ from: 0.84, to: 1.0, color: '#b3261e' }] }, -0.127, 0.016);
  const tacho = dial(0.068, { min: 0, max: 3000, major: 500, minor: 100, labelFn: (v) => String(v / 100), fontScale: 0.09, texts: [{ text: '1/min x100', y: 0.14, size: 0.058 }],
    zones: [{ from: (redlineRpm - 100) / 3000, to: 1.0, color: '#b3261e' }, { from: 0.17, to: 0.5, color: '#2e7d3b' }] }, 0.127, 0.016);
  const fuel = dial(0.0175, { min: 0, max: 1, major: 0.5, minor: 0.25, label: false, texts: [{ text: 'E', x: -0.27, y: 0.32, size: 0.22 }, { text: 'F', x: 0.27, y: 0.32, size: 0.22 }, { text: '⛽', y: -0.28, size: 0.24 }], zones: [{ from: 0, to: 0.12, color: '#b3261e' }] }, -0.127, -0.027);
  const coolant = dial(0.0175, { min: 40, max: 120, major: 40, minor: 20, label: false, texts: [{ text: 'C', x: -0.27, y: 0.32, size: 0.22 }, { text: 'H', x: 0.27, y: 0.32, size: 0.22 }, { text: '°C', y: -0.28, size: 0.22 }], zones: [{ from: 0.8, to: 1.0, color: '#b3261e' }] }, 0.127, -0.027);
  const gauges = [speed, tacho, coolant, fuel];
  // Colour display between the dials (supply-air bars are shown here: there is no separate air gauge on this cluster)
  const TFT_W = 256, TFT_H = 312, TFT_K = 2; // drawn at 2x for a crisp picture
  const tft = canvasTexture(TFT_W * TFT_K, TFT_H * TFT_K, (g) => g.scale(TFT_K, TFT_K));
  const tftMat = new THREE.MeshLambertMaterial({ color: 0x000000, map: tft.tex, emissive: 0xffffff, emissiveMap: tft.tex, emissiveIntensity: 0 });
  const TW = 0.074, TH = TW * TFT_H / TFT_W, TY = 0.022;
  const tftBezel = new THREE.Mesh(new THREE.PlaneGeometry(TW + 0.008, TH + 0.008), std(0x050607, 0.4, 0.3)); tftBezel.position.set(0, TY, 0.0015); cl.add(tftBezel);
  const tftMesh = new THREE.Mesh(new THREE.PlaneGeometry(TW, TH), tftMat); tftMesh.position.set(0, TY, 0.003); cl.add(tftMesh);
  for (const [w, h, x, y] of [[TW + 0.016, 0.004, 0, TY + TH / 2 + 0.006], [TW + 0.016, 0.004, 0, TY - TH / 2 - 0.006], [0.004, TH + 0.016, -TW / 2 - 0.006, TY], [0.004, TH + 0.016, TW / 2 + 0.006, TY]])
    box(cl, chrome, w, h, 0.006, x, y, 0.003, { radius: 0.0015, seg: 2, cast: false });
  // Warning lamps: two rows of six below the display
  const lampMats = {};
  LAMP_IDS.forEach((id, i) => {
    const def = LAMP_DEFS[id], { tex } = lampTexture(def);
    const mat = new THREE.MeshLambertMaterial({ color: 0x3a3a3a, map: tex, emissive: def.color, emissiveMap: tex, emissiveIntensity: 0 });
    const col = i % 6, row = Math.floor(i / 6);
    const m = new THREE.Mesh(new THREE.PlaneGeometry(0.0165, 0.0124), mat); m.position.set((col - 2.5) * 0.0185, -0.0425 - row * 0.0155, 0.002); cl.add(m); lampMats[id] = mat;
  });
  // chrome accent strip under the cluster, like a trim line across the dash
  box(F, chrome, 0.40, 0.0035, 0.004, 0, -0.0125 - 0.0, 0.0025, { radius: 0.001, seg: 2, cast: false }).position.set(0.0, -0.083, 0.003);
  let tftSig = '';
  const drawTft = (d, ctx, power, blink, air, auto) => {
    const sig = power ? `${d.gear}|${d.clock}|${d.line}|${d.warn}|${d.warn ? blink : ''}|${Math.round(ctx.kmh)}|${ctx.doorF}|${ctx.doorR}|${Math.round(air[0] * 24)}|${Math.round(air[1] * 24)}|${d.line === 'SELF TEST'}|${auto ?? ''}` : 'off';
    if (sig === tftSig) return; tftSig = sig;
    const g = tft.g; g.setTransform(TFT_K, 0, 0, TFT_K, 0, 0); g.fillStyle = '#08121c'; g.fillRect(0, 0, TFT_W, TFT_H);
    if (!power) { tft.tex.needsUpdate = true; return; }
    const grad = g.createLinearGradient(0, 0, 0, TFT_H); grad.addColorStop(0, '#0d2236'); grad.addColorStop(1, '#06101a'); g.fillStyle = grad; g.fillRect(0, 28, TFT_W, TFT_H - 28);
    g.fillStyle = d.warn ? (blink ? '#b3261e' : '#5a1511') : auto ? '#1d6b35' : '#1c2b38'; g.fillRect(0, 0, TFT_W, 30);
    g.fillStyle = '#e8f0f4'; g.textBaseline = 'middle'; g.textAlign = 'left'; g.font = '600 20px "DejaVu Sans", Arial, sans-serif'; g.fillText(d.warn || (auto ? 'AUTOPILOT' : 'Vehicle'), 8, 16);
    g.textAlign = 'right'; g.fillText(d.clock, TFT_W - 8, 16);
    // bus pictogram (doors turn red while open)
    g.save(); g.translate(28, 40); g.strokeStyle = '#d9e6ee'; g.lineWidth = 4; g.fillStyle = '#143247';
    g.beginPath(); g.roundRect(0, 0, 200, 62, 9); g.fill(); g.stroke();
    g.fillStyle = '#7fb9d6'; for (let i = 0; i < 4; i++) g.fillRect(14 + i * 34, 10, 26, 22);
    g.fillStyle = ctx.doorF ? '#ff4a30' : '#39d36a'; g.fillRect(172, 8, 16, 46); g.fillStyle = ctx.doorR ? '#ff4a30' : '#39d36a'; g.fillRect(64, 36, 20, 18);
    g.fillStyle = '#d9e6ee'; g.beginPath(); g.arc(46, 64, 11, 0, 6.3); g.arc(160, 64, 11, 0, 6.3); g.fill(); g.restore();
    // supply-air bars (two circuits)
    g.textBaseline = 'middle'; g.font = '600 16px "DejaVu Sans", Arial, sans-serif'; g.textAlign = 'left';
    [[0, 128], [1, 148]].forEach(([i, y]) => {
      const v = air[i]; g.fillStyle = '#8fb3c6'; g.fillText(i ? '2' : '1', 14, y + 6);
      g.fillStyle = '#10202c'; g.fillRect(34, y, 150, 12);
      g.fillStyle = v < 0.55 ? '#ff4a30' : '#39d36a'; g.fillRect(34, y, 150 * Math.max(0, Math.min(1, v)), 12);
      g.fillStyle = '#cfe0e8'; for (let k = 1; k < 5; k++) g.fillRect(34 + k * 30 - 1, y, 2, 12);
    });
    g.fillStyle = '#8fb3c6'; g.textAlign = 'left'; g.fillText('bar', 194, 144);
    g.fillStyle = '#e8f0f4'; g.textAlign = 'left'; g.font = '700 64px "DejaVu Sans Mono", monospace'; g.fillText(d.gear, 14, 205);
    g.textAlign = 'right'; g.font = '700 64px "DejaVu Sans Mono", monospace'; g.fillText(String(Math.round(ctx.kmh)), TFT_W - 14, 205);
    g.font = '600 20px "DejaVu Sans", Arial, sans-serif'; g.fillStyle = '#8fb3c6'; g.fillText('km/h', TFT_W - 14, 245);
    g.textAlign = 'center'; g.fillStyle = auto ? '#6dff9a' : d.line === 'SELF TEST' ? '#ffb000' : '#e8f0f4'; g.font = '600 26px "DejaVu Sans", Arial, sans-serif'; g.fillText(auto || d.line, TFT_W / 2, 288);
    tft.tex.needsUpdate = true;
  };

  // Round vents
  const vent = (x, y, r) => {
    const g = new THREE.Group(); g.position.set(x, y, 0.004); F.add(g);
    const ring = cyl(g, chrome, r * 1.06, r * 1.08, 0.014, 0, 0, 0.008, 'z', 40); ring.castShadow = false;
    const ring2 = cyl(g, dashBlack, r, r * 1.04, 0.02, 0, 0, 0.01, 'z', 40); ring2.castShadow = false;
    const core = cyl(g, black, r * 0.8, r * 0.8, 0.024, 0, 0, 0.012, 'z', 40); core.castShadow = false;
    for (let i = -3; i <= 3; i++) box(g, trim, r * 1.3 * Math.sqrt(1 - Math.pow(i / 3.6, 2)), 0.0032, 0.010, 0, i * r * 0.22, 0.026, { cast: false });
    cyl(g, trim, r * 0.16, r * 0.16, 0.03, 0, 0, 0.026, 'z', 20);
  };
  vent(-0.348, 0.006, 0.042); vent(0.474, 0.006, 0.042);

  // ---- switch gear -----------------------------------------------------------------------------------------------
  const controls = [];
  const makeButton = (s) => {
    const w = s.w ?? 0.022, h = s.h ?? 0.022;
    const grp = new THREE.Group(); grp.position.set(s.x, s.y, 0.004); F.add(grp);
    const capMat = new THREE.MeshStandardMaterial({ color: s.red ? 0x5c0f0c : 0x17181a, emissive: 0x000000, roughness: 0.5, metalness: 0.1 });
    const iconMat = new THREE.MeshLambertMaterial({ color: s.red ? 0xffd5cc : 0x6b6f73, map: iconTexture(s.icon), emissive: s.led ?? 0x000000, emissiveMap: iconTexture(s.icon), emissiveIntensity: 0 });
    const well = s.round ? cyl(grp, dashBlack, 0.0215, 0.023, 0.006, 0, 0, 0, 'z', 32) : box(grp, black, w + 0.004, h + 0.004, 0.006, 0, 0, 0, { radius: 0.002, seg: 2, cast: false });
    const capG = new THREE.Group(); capG.position.z = 0.009; grp.add(capG);
    let cap, ring = null, ringMat = null;
    if (s.round) {
      cap = cyl(capG, capMat, 0.0155, 0.0165, 0.012, 0, 0, 0, 'z', 32); cap.castShadow = false;
      ringMat = new THREE.MeshStandardMaterial({ color: 0x2a2020, emissive: s.led ?? 0x000000, emissiveIntensity: 0, roughness: 0.4 });
      ring = new THREE.Mesh(new THREE.TorusGeometry(0.0185, 0.0026, 10, 40), ringMat); ring.position.z = 0.002; capG.add(ring);
    } else cap = box(capG, capMat, w, h, 0.012, 0, 0, 0, { radius: 0.002, seg: 2, cast: false });
    const iconSize = s.key ? Math.min(w, h) * 0.9 : Math.min(w, h) * 0.78;
    const icon = new THREE.Mesh(new THREE.PlaneGeometry(iconSize, iconSize), iconMat); icon.position.z = 0.0066; capG.add(icon);
    const ctl = { kind: 'button', capG, iconMat, ringMat, capMat, glow: !!s.red, ledColor: s.led ?? 0xff3a1a, hits: [cap, well], hover: false, pressed: false, base: 0.009, def: { id: s.id, label: s.label, get: () => false, tooltip: () => `${s.label} (not connected in this version)`, press() {} } };
    for (const m of ctl.hits) m.userData.control = ctl;
    controls.push(ctl); return ctl;
  };
  const byId = {};
  for (const s of SLOTS) byId[s.id] = makeButton(s);
  // Small warm cab light above the driver (switched by the 'interior lighting' button)
  const cabLight = new THREE.PointLight(0xffe3b8, 0, 3.4, 1.4); cabLight.position.set(X + 0.15, 2.36, 5.0); group.add(cabLight);
  // Ceiling lamp fixture: its lens glows by itself, so the cab light is plainly visible in daylight too
  const cabLampMat = new THREE.MeshStandardMaterial({ color: 0x2a2724, emissive: 0xffe0aa, emissiveIntensity: 0, roughness: 0.5 });
  box(group, trim, 0.20, 0.014, 0.075, X + 0.15, 2.455, 5.0, { radius: 0.004, cast: false });
  box(group, cabLampMat, 0.17, 0.008, 0.055, X + 0.15, 2.447, 5.0, { radius: 0.003, cast: false });

  // Light rotary (A / 0 / parking / low beam) on the left of the cluster
  {
    const grp = new THREE.Group(); grp.position.set(-0.261, 0.027, 0.004); F.add(grp);
    const marks = patternTexture(128, 128, (g) => { g.fillStyle = 'rgba(0,0,0,0)'; g.clearRect(0, 0, 128, 128); g.fillStyle = '#e8e8e2'; g.font = '700 17px "DejaVu Sans", Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
      [['0', -45], ['P', 0], ['L', 45]].forEach(([t, a]) => g.fillText(t, 64 + Math.sin(a * D2R) * 50, 64 - Math.cos(a * D2R) * 50)); });
    const lab = new THREE.Mesh(new THREE.PlaneGeometry(0.085, 0.085), new THREE.MeshStandardMaterial({ map: marks, transparent: true, roughness: 0.6, color: 0xffffff, depthWrite: false })); lab.position.z = -0.002; grp.add(lab);
    const base = cyl(grp, chrome, 0.026, 0.028, 0.008, 0, 0, 0.002, 'z', 32); base.castShadow = false;
    const knob = new THREE.Group(); knob.position.z = 0.006; grp.add(knob);
    const capMat = new THREE.MeshStandardMaterial({ color: 0x1a1b1d, roughness: 0.5, metalness: 0.3, emissive: 0, });
    const body = cyl(knob, capMat, 0.020, 0.022, 0.016, 0, 0, 0.008, 'z', 32); body.castShadow = false;
    box(knob, new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 0.3 }), 0.003, 0.014, 0.003, 0, 0.009, 0.0165, { cast: false });
    const ctl = { kind: 'rotary', knob, angle: 0, angles: [-45, 0, 45], capMat, hits: [body, base], hover: false, pressed: false, def: { id: 'lights', label: 'Lights', get: () => 0, tooltip: () => 'Lights (not connected)', press() {} } };
    for (const m of ctl.hits) m.userData.control = ctl;
    controls.push(ctl); byId.lights = ctl;
  }

  // ---- left side console (driver's left, at hip height) --------------------------------------------------------------
  const sideTilt = 0.5, nrm = new THREE.Vector3(-Math.sin(sideTilt), Math.cos(sideTilt), 0), yAx = new THREE.Vector3(0, 0, 1), xAx = new THREE.Vector3().crossVectors(yAx, nrm);
  const side = new THREE.Group(); side.position.set(1.15, 1.02, 4.78); side.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(xAx, yAx, nrm)); group.add(side);
  box(side, dashMid, 0.32, 0.60, 0.16, 0, 0, -0.08, { radius: 0.015, seg: 2 });
  box(side, dashDark, 0.30, 0.58, 0.01, 0, 0, 0.002, { radius: 0.01, seg: 2 });
  const SIDE = [
    ['vent', 'Ventilation'], ['fan', 'Fan'], ['heat', 'Heating'], ['ac', 'Air conditioning'],
    ['mirror', 'Mirror heating'], ['sun', 'Cab lighting'], ['washer', 'Washer'], ['fog', 'Fog lights'],
    ['pax', 'Passenger info'], ['mic', 'Microphone'], ['sos', 'Emergency call'], ['kneel', 'Kneeling'],
  ];
  SIDE.forEach(([icon, label], i) => {
    const grp = new THREE.Group(); grp.position.set(-0.098 + (i % 4) * 0.065, 0.235 - Math.floor(i / 4) * 0.055, 0.004); side.add(grp);
    const capMat = new THREE.MeshStandardMaterial({ color: 0x17181a, roughness: 0.55 });
    const cap = box(grp, capMat, 0.05, 0.04, 0.012, 0, 0, 0.006, { radius: 0.003, seg: 2, cast: false });
    const im = new THREE.MeshStandardMaterial({ color: 0x6b6f73, map: iconTexture(icon), emissive: 0, roughness: 0.5 });
    const ic = new THREE.Mesh(new THREE.PlaneGeometry(0.034, 0.034), im); ic.position.z = 0.0124; grp.add(ic);
    const ctl = { kind: 'static', hits: [cap], hover: false, pressed: false, capMat, def: { id: `side${i}`, label, tooltip: () => `${label} (not connected in this version)`, press() {} } };
    cap.userData.control = ctl; controls.push(ctl);
  });
  for (const x of [-0.06, 0.06]) { // mirror / seat adjusters
    const base = cyl(side, dashDark, 0.03, 0.032, 0.008, x, 0.055, 0.006, 'z', 24); const kn = cyl(side, black, 0.022, 0.025, 0.02, x, 0.055, 0.02, 'z', 24);
    box(side, new THREE.MeshStandardMaterial({ color: 0xe8e8e2 }), 0.003, 0.016, 0.003, x, 0.065, 0.031, { cast: false });
    const ctl = { kind: 'static', hits: [kn, base], hover: false, pressed: false, capMat: black, def: { id: `knob${x}`, label: 'Mirror adjust', tooltip: () => 'Mirror adjustment (not connected in this version)', press() {} } };
    kn.userData.control = ctl; base.userData.control = ctl; controls.push(ctl);
  }
  // Parking-brake lever (functional) with its slot and sticker
  const sticker = new THREE.Mesh(new THREE.PlaneGeometry(0.07, 0.1), new THREE.MeshStandardMaterial({ map: patternTexture(64, 96, (g, w, h) => { g.fillStyle = '#e9e9e4'; g.fillRect(0, 0, w, h); g.strokeStyle = '#111'; g.lineWidth = 3; g.beginPath(); g.moveTo(14, 70); g.lineTo(14, 16); g.moveTo(8, 24); g.lineTo(14, 14); g.lineTo(20, 24); g.moveTo(8, 62); g.lineTo(14, 72); g.lineTo(20, 62); g.stroke();
    g.font = '700 22px sans-serif'; g.fillStyle = '#111'; g.fillText('P', 34, 30); g.strokeRect(30, 10, 26, 28); g.fillStyle = '#c0261d'; g.font = '700 14px sans-serif'; g.fillText('(P)', 32, 66); }), roughness: 0.7 }));
  sticker.position.set(-0.07, -0.15, 0.0045); side.add(sticker);
  box(side, black, 0.05, 0.12, 0.008, 0.045, -0.15, 0.005, { radius: 0.01, seg: 2 });
  const lever = new THREE.Group(); lever.position.set(0.045, -0.15, 0.012); side.add(lever);
  cyl(lever, black, 0.007, 0.007, 0.07, 0, 0, 0.035, 'z', 12);
  const grip = new THREE.Mesh(new THREE.SphereGeometry(0.02, 18, 14), std(0x0f1011, 0.5, 0.1)); grip.scale.set(1, 0.8, 1.3); grip.position.z = 0.085; lever.add(grip);
  { const ctl = { kind: 'lever', lever, angle: 0, hits: [grip, lever.children[0]], hover: false, pressed: false, capMat: grip.material, def: { id: 'park', label: 'Parking brake', get: () => true, tooltip: () => 'Parking brake lever (not connected)', press() {} } };
    for (const m of ctl.hits) m.userData.control = ctl; controls.push(ctl); byId.park = ctl; }
  { // red guarded switch (decor)
    box(side, dashDark, 0.06, 0.05, 0.01, 0.04, -0.255, 0.005, { radius: 0.005, seg: 2 });
    const sw = box(side, std(0xc0261d, 0.5), 0.045, 0.028, 0.014, 0.04, -0.255, 0.016, { radius: 0.004, seg: 2, cast: false });
    const ctl = { kind: 'static', hits: [sw], hover: false, pressed: false, capMat: sw.material, def: { id: 'redSwitch', label: 'Battery master', tooltip: () => 'Battery master switch (not connected in this version)', press() {} } };
    sw.userData.control = ctl; controls.push(ctl); }
  // Driver microphone on a gooseneck
  { const pts = [[1.23, 1.12, 4.98], [1.235, 1.45, 4.98], [1.22, 1.72, 5.02], [1.13, 1.86, 5.08], [1.03, 1.86, 5.0]].map((p) => new THREE.Vector3(...p));
    const tube = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 24, 0.0065, 8), black); group.add(tube);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.014, 12, 10), black); head.position.copy(pts[4]); group.add(head); }

  // ---- steering wheel (4 spokes, button pods on the upper spokes) ------------------------------------------------------
  const wheelTilt = new THREE.Group(); wheelTilt.position.set(X, 1.38, 4.99);
  wheelTilt.rotation.order = 'YXZ'; wheelTilt.rotation.y = Math.PI; wheelTilt.rotation.x = -55 * D2R; group.add(wheelTilt); // face toward the driver, rim top leaning away
  const spinner = new THREE.Group(); wheelTilt.add(spinner);
  const rimMat = std(0x1c1d20, 0.75);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.235, 0.02, 12, 56), rimMat); rim.castShadow = true; spinner.add(rim);
  for (const a of [14, 166, 243, 297]) {
    const upper = a < 90 || (a > 90 && a < 180);
    const len = 0.19, sp = new THREE.Mesh(new THREE.BoxGeometry(len, upper ? 0.04 : 0.032, 0.022), rimMat);
    sp.position.set(Math.cos(a * D2R) * (0.07 + len / 2), Math.sin(a * D2R) * (0.07 + len / 2), -0.004); sp.rotation.z = a * D2R; sp.castShadow = true; spinner.add(sp);
    if (upper) { // control pod
      const pod = box(spinner, std(0x141516, 0.6), 0.075, 0.06, 0.026, Math.cos(a * D2R) * 0.17, Math.sin(a * D2R) * 0.17 + 0.012, 0.012, { radius: 0.01, seg: 2, cast: false });
      for (const [dx, dy] of [[0, 0], [-0.02, 0.014], [0.02, 0.014], [0, -0.016]]) cyl(pod, std(0x2a2c2f, 0.5), 0.0075, 0.0075, 0.006, dx, dy, 0.016, 'z', 12);
    }
  }
  const hornPad = box(spinner, std(0x1c1d20, 0.7), 0.17, 0.125, 0.05, 0, 0, 0.012, { radius: 0.03, seg: 4 });
  const emblem = cyl(spinner, std(0xc9ccd0, 0.3, 0.9), 0.026, 0.026, 0.004, 0, 0, 0.039, 'z', 28); emblem.castShadow = false;
  cyl(spinner, std(0x1c1d20, 0.7), 0.018, 0.018, 0.005, 0, 0, 0.0415, 'z', 20).castShadow = false;
  const col = cyl(group, dashDark, 0.05, 0.065, 0.5, X, 1.15, 5.15, 'y', 16); col.rotation.x = -35 * D2R;

  // ---- navigation tablet on a stalk (top right of the dash) ------------------------------------------------------------
  const NAV_W = 512, NAV_H = 336;
  const nav = canvasTexture(NAV_W, NAV_H, (g) => { g.fillStyle = '#000'; g.fillRect(0, 0, NAV_W, NAV_H); });
  const navMat = new THREE.MeshLambertMaterial({ color: 0x000000, map: nav.tex, emissive: 0xffffff, emissiveMap: nav.tex, emissiveIntensity: 0 });
  const navPos = new THREE.Vector3(X - 0.40, 1.73, 5.62);
  const navGroup = new THREE.Group(); navGroup.position.copy(navPos);
  navGroup.quaternion.setFromRotationMatrix(new THREE.Matrix4().lookAt(new THREE.Vector3(X, 2.06, 4.62), navPos, new THREE.Vector3(0, 1, 0)));
  group.add(navGroup);
  box(navGroup, black, 0.285, 0.20, 0.03, 0, 0, -0.012, { radius: 0.01 });
  const navScreen = new THREE.Mesh(new THREE.PlaneGeometry(0.26, 0.26 * NAV_H / NAV_W), navMat); navScreen.position.z = 0.004; navGroup.add(navScreen);
  cyl(group, dashDark, 0.012, 0.012, 0.3, X - 0.40, 1.58, 5.64, 'y', 10);

  // ---- seat ---------------------------------------------------------------------------------------------------------------
  box(group, M.seatFrame, 0.5, 0.36, 0.5, X, 0.88, 4.34);
  box(group, fabric, 0.52, 0.12, 0.54, X, 1.12, 4.34, { radius: 0.04 });
  const back = box(group, fabric, 0.5, 0.76, 0.12, X, 1.56, 4.08, { radius: 0.05 }); back.rotation.x = -0.12;
  box(group, fabric, 0.30, 0.2, 0.10, X, 2.04, 4.02, { radius: 0.04 });
  for (const sx of [-1, 1]) box(group, soft, 0.05, 0.05, 0.3, X + sx * 0.3, 1.3, 4.3, { radius: 0.015 });

  // ---- pedals -------------------------------------------------------------------------------------------------------------
  const pedalMat = std(0x1a1c1e, 0.8, 0.4);
  const mkPedal = (x, w, h) => { const pivot = new THREE.Group(); pivot.position.set(x, 0.78, 5.30); group.add(pivot);
    const pad = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.03), pedalMat); pad.position.set(0, -h / 2 + 0.04, 0); pad.castShadow = true; pivot.add(pad); return pivot; };
  const brakePedal = mkPedal(X + 0.10, 0.20, 0.20), accelPedal = mkPedal(X - 0.16, 0.10, 0.26);
  brakePedal.rotation.x = 0.55; accelPedal.rotation.x = 0.55;

  const model = new ClusterModel();
  let blinkPhase = 0;
  const D2 = (a) => a * D2R;

  return {
    group, model, gauges, lampMats, steerSpinner: spinner, hornPad, controls, byId, cabLight, cabLampMat,
    nav: { g: nav.g, tex: nav.tex, w: NAV_W, h: NAV_H, mat: navMat, mesh: navScreen },
    /** Attach simulation behaviour to a control slot: {get, led, press, release, tooltip, angles}. */
    bind(id, b) {
      const c = byId[id]; if (!c) throw new Error(`no control slot '${id}'`);
      Object.assign(c.def, b); if (b.angles) c.angles = b.angles; c.bound = true;
    },
    update(dt, snap, ctx) {
      model.update(dt, snap, ctx);
      const f = model.f;
      speed.set(0, f.speed); tacho.set(0, f.tacho); coolant.set(0, f.coolant); fuel.set(0, f.fuel);
      const bl = model.power ? (ctx.night ? 0.8 : 1.0) : 0;
      for (const g of gauges) g.backlight(bl);
      for (const id of LAMP_IDS) lampMats[id].emissiveIntensity = model.lamps[id] ? 2.4 : 0;
      tftMat.emissiveIntensity = model.power ? 1.15 : 0;
      blinkPhase += dt;
      drawTft(model.power ? model.display : { gear: '', clock: '', line: '', warn: '' }, { kmh: ctx.kmh, doorF: ctx.doorFront, doorR: ctx.doorRear }, model.power, Math.floor(blinkPhase * 2) % 2 === 0, [f.airPrimary, f.airSecondary], ctx.autoText ?? null);
      spinner.rotation.z = -ctx.steeringWheel;
      accelPedal.rotation.x = 0.55 - 0.30 * (ctx.throttle ?? 0); brakePedal.rotation.x = 0.55 - 0.30 * (ctx.brake ?? 0);
      // switch gear follows its simulated state
      const k = 1 - Math.exp(-30 * dt);
      for (const c of controls) {
        const d = c.def, v = d.get ? d.get() : false;
        if (c.kind === 'button') {
          const on = d.led ? d.led() : !!v;
          c.capG.position.z += ((c.pressed || (v && !c.def.momentary) ? c.base - 0.0035 : c.base) - c.capG.position.z) * k;
          c.iconMat.emissiveIntensity = on ? 2.4 : 0; if (c.ringMat) c.ringMat.emissiveIntensity = on ? 2.6 : 0;
          c.lit = on;
        } else if (c.kind === 'rotary') { const t = D2(c.angles[v] ?? 0); c.angle += (t - c.angle) * k; c.knob.rotation.z = -c.angle; }
        else if (c.kind === 'lever') { const t = v ? 0 : -0.95; c.angle += (t - c.angle) * k; c.lever.rotation.x = c.angle; }
        if (c.capMat) {
          // red buttons (doors, hazard) light their whole cap, not just the icon
          if (c.hover) { c.capMat.emissive.setHex(0x2f5f78); c.capMat.emissiveIntensity = 1.0; }
          else if (c.glow && c.lit) { c.capMat.emissive.setHex(c.ledColor); c.capMat.emissiveIntensity = 1.0; }
          else { c.capMat.emissive.setHex(0x000000); c.capMat.emissiveIntensity = 0; }
        }
      }
    },
  };
}
