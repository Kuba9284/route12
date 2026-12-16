import * as THREE from 'three';

/** Procedural switch/lamp pictograms (white on black, 96x96). Emissive-mapped so lit switches glow like the real ones. */
const S = 96;
const P = {
  beam: (g) => { g.beginPath(); g.ellipse(34, 48, 14, 22, 0, -Math.PI / 2, Math.PI / 2, true); g.stroke(); for (let i = -2; i <= 2; i++) { g.beginPath(); g.moveTo(52, 48 + i * 11); g.lineTo(84, 48 + i * 11); g.stroke(); } },
  fog: (g) => { g.beginPath(); g.ellipse(34, 48, 14, 22, 0, -Math.PI / 2, Math.PI / 2, true); g.stroke(); for (let i = -2; i <= 2; i++) { g.beginPath(); g.moveTo(52, 48 + i * 11); g.bezierCurveTo(62, 40 + i * 11, 72, 56 + i * 11, 84, 48 + i * 11); g.stroke(); } },
  wiper: (g) => { g.beginPath(); g.arc(48, 74, 38, Math.PI * 1.15, Math.PI * 1.85); g.stroke(); g.beginPath(); g.moveTo(48, 74); g.lineTo(66, 28); g.stroke(); },
  washer: (g) => { g.beginPath(); g.arc(48, 74, 38, Math.PI * 1.15, Math.PI * 1.85); g.stroke(); for (const x of [32, 48, 64]) { g.beginPath(); g.arc(x, 30, 3, 0, 6.3); g.fill(); } },
  indL: (g) => arrow(g, -1), indR: (g) => arrow(g, 1),
  hazard: (g) => { g.lineWidth = 9; g.beginPath(); g.moveTo(48, 12); g.lineTo(88, 80); g.lineTo(8, 80); g.closePath(); g.stroke(); g.lineWidth = 5; g.beginPath(); g.moveTo(48, 34); g.lineTo(70, 70); g.lineTo(26, 70); g.closePath(); g.stroke(); },
  door1: (g) => door(g, '1'), door2: (g) => door(g, '2'),
  key: (g) => { g.beginPath(); g.arc(32, 48, 16, 0, 6.3); g.stroke(); g.beginPath(); g.moveTo(48, 48); g.lineTo(86, 48); g.lineTo(86, 62); g.moveTo(72, 48); g.lineTo(72, 60); g.stroke(); },
  start: (g) => { g.beginPath(); g.arc(48, 52, 26, -Math.PI * 0.35, Math.PI * 1.35, true); g.stroke(); g.beginPath(); g.moveTo(48, 12); g.lineTo(48, 50); g.stroke(); },
  stop: (g) => { g.beginPath(); g.rect(24, 24, 48, 48); g.stroke(); },
  kneel: (g) => { g.strokeRect(8, 40, 80, 22); g.beginPath(); g.arc(26, 66, 8, 0, 6.3); g.arc(70, 66, 8, 0, 6.3); g.stroke(); g.beginPath(); g.moveTo(48, 8); g.lineTo(48, 32); g.moveTo(38, 24); g.lineTo(48, 34); g.lineTo(58, 24); g.stroke(); },
  ramp: (g) => { g.beginPath(); g.arc(42, 24, 8, 0, 6.3); g.fill(); g.beginPath(); g.moveTo(42, 34); g.lineTo(42, 58); g.lineTo(62, 58); g.lineTo(70, 82); g.moveTo(42, 46); g.lineTo(60, 46); g.stroke(); g.beginPath(); g.arc(40, 66, 16, 0.6, 5.2); g.stroke(); },
  sos: (g) => text(g, 'SOS', 30), pax: (g) => { g.beginPath(); g.arc(32, 22, 8, 0, 6.3); g.arc(66, 34, 6, 0, 6.3); g.fill(); g.beginPath(); g.moveTo(32, 32); g.lineTo(32, 62); g.moveTo(20, 46); g.lineTo(44, 46); g.moveTo(66, 42); g.lineTo(66, 66); g.stroke(); },
  mirror: (g) => { g.beginPath(); g.ellipse(48, 48, 28, 36, 0, 0, 6.3); g.stroke(); g.beginPath(); g.moveTo(34, 38); g.lineTo(62, 58); g.stroke(); },
  heat: (g) => { for (const x of [26, 48, 70]) { g.beginPath(); g.moveTo(x, 80); g.bezierCurveTo(x - 14, 62, x + 14, 44, x, 24); g.stroke(); } },
  fan: (g) => { g.beginPath(); g.arc(48, 48, 6, 0, 6.3); g.fill(); for (let i = 0; i < 3; i++) { g.save(); g.translate(48, 48); g.rotate(i * 2.094); g.beginPath(); g.ellipse(0, -22, 9, 17, 0, 0, 6.3); g.stroke(); g.restore(); } },
  ac: (g) => { for (let i = 0; i < 3; i++) { g.save(); g.translate(48, 48); g.rotate(i * 1.047); g.beginPath(); g.moveTo(0, -34); g.lineTo(0, 34); g.stroke(); g.restore(); } },
  light: (g) => { g.beginPath(); g.arc(48, 48, 14, 0, 6.3); g.stroke(); for (let i = 0; i < 8; i++) { g.save(); g.translate(48, 48); g.rotate(i * Math.PI / 4); g.beginPath(); g.moveTo(0, -22); g.lineTo(0, -34); g.stroke(); g.restore(); } },
  ap: (g) => { g.beginPath(); g.arc(48, 46, 30, 0, 6.3); g.stroke(); g.beginPath(); g.arc(48, 46, 8, 0, 6.3); g.stroke(); g.beginPath(); g.moveTo(18, 46); g.lineTo(40, 46); g.moveTo(56, 46); g.lineTo(78, 46); g.moveTo(48, 54); g.lineTo(48, 76); g.stroke(); },
  apmode: (g) => { g.beginPath(); g.arc(48, 62, 34, Math.PI * 1.1, Math.PI * 1.9); g.stroke(); g.beginPath(); g.moveTo(48, 62); g.lineTo(68, 34); g.stroke(); g.beginPath(); g.arc(48, 62, 5, 0, 6.3); g.fill(); },
  plus: (g) => text(g, '+', 70), minus: (g) => text(g, '–', 70), blank: () => {},
  sun: (g) => P.light(g), mic: (g) => { g.strokeRect(36, 12, 24, 40); g.beginPath(); g.arc(48, 52, 22, 0, Math.PI); g.moveTo(48, 74); g.lineTo(48, 88); g.stroke(); },
  vent: (g) => { for (const y of [28, 48, 68]) { g.beginPath(); g.moveTo(14, y); g.lineTo(82, y); g.stroke(); } },
  D: (g) => text(g, 'D', 74), N: (g) => text(g, 'N', 74), R: (g) => text(g, 'R', 74), P: (g) => text(g, 'P', 74),
};
function arrow(g, s) { g.beginPath(); g.moveTo(48 + s * 38, 48); g.lineTo(48 - s * 6, 48 - 30); g.lineTo(48 - s * 6, 48 - 12); g.lineTo(48 - s * 38, 48 - 12); g.lineTo(48 - s * 38, 48 + 12); g.lineTo(48 - s * 6, 48 + 12); g.lineTo(48 - s * 6, 48 + 30); g.closePath(); g.fill(); }
function door(g, n) { g.strokeRect(14, 12, 44, 72); g.beginPath(); g.moveTo(36, 12); g.lineTo(36, 84); g.stroke(); g.beginPath(); g.moveTo(62, 48); g.lineTo(88, 48); g.moveTo(78, 38); g.lineTo(88, 48); g.lineTo(78, 58); g.stroke(); text(g, n, 36, 76, 24); }
function text(g, t, size, x = 48, y = 52) { g.font = `700 ${size}px "DejaVu Sans", Arial, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(t, x, y); }

const cache = new Map();
export function iconTexture(name) {
  if (cache.has(name)) return cache.get(name);
  const c = document.createElement('canvas'); c.width = c.height = S * 2; // 2x supersampled
  const g = c.getContext('2d'); g.scale(2, 2); g.fillStyle = '#000'; g.fillRect(0, 0, S, S);
  g.strokeStyle = g.fillStyle = '#fff'; g.lineWidth = 7; g.lineCap = g.lineJoin = 'round';
  (P[name] ?? P.blank)(g);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 16;
  cache.set(name, t); return t;
}
export const ICON_NAMES = Object.keys(P);
