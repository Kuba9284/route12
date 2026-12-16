import * as THREE from 'three';

const D2R = Math.PI / 180;

export function canvasTexture(w, h, draw) {
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const g = canvas.getContext('2d');
  draw(g, w, h);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 16; // dash textures are always made at full resolution, whatever the graphics setting
  return { tex, canvas, g };
}

/** Dial-face drawing: 270° sweep, start at lower-left. Everything is drawn procedurally (no image files). */
function drawDial(g, S, o) {
  const c = S / 2, R = S * 0.46;
  g.fillStyle = '#0b0d0f'; g.fillRect(0, 0, S, S);
  const grad = g.createRadialGradient(c, c, R * 0.1, c, c, R * 1.05);
  grad.addColorStop(0, '#1c2024'); grad.addColorStop(1, '#0a0c0e');
  g.fillStyle = grad; g.beginPath(); g.arc(c, c, R * 1.04, 0, Math.PI * 2); g.fill();
  const ang = (f) => (135 + f * 270) * D2R;
  const arc = (f0, f1, color, width, r = R * 0.9) => { g.strokeStyle = color; g.lineWidth = width; g.beginPath(); g.arc(c, c, r, ang(f0), ang(f1)); g.stroke(); };
  for (const z of o.zones ?? []) arc(z.from, z.to, z.color, S * 0.025, R * 0.8);
  // ticks
  const n = Math.round((o.max - o.min) / o.minor);
  for (let i = 0; i <= n; i++) {
    const v = o.min + i * o.minor, f = i / n;
    const major = Math.abs((v - o.min) / o.major - Math.round((v - o.min) / o.major)) < 1e-6;
    const a = ang(f), r1 = R * 0.93, r0 = major ? R * 0.78 : R * 0.85;
    g.strokeStyle = major ? '#f1f1ec' : '#9a9d98'; g.lineWidth = major ? S * 0.011 : S * 0.005;
    g.beginPath(); g.moveTo(c + Math.cos(a) * r0, c + Math.sin(a) * r0); g.lineTo(c + Math.cos(a) * r1, c + Math.sin(a) * r1); g.stroke();
    if (major && o.label !== false) {
      g.fillStyle = '#f1f1ec'; g.font = `600 ${Math.round(S * (o.fontScale ?? 0.075))}px "DejaVu Sans", Arial, sans-serif`;
      g.textAlign = 'center'; g.textBaseline = 'middle';
      const lv = o.labelFn ? o.labelFn(v) : String(v);
      g.fillText(lv, c + Math.cos(a) * R * 0.62, c + Math.sin(a) * R * 0.62);
    }
  }
  for (const t of o.texts ?? []) {
    g.fillStyle = t.color ?? '#c9ccc4'; g.font = `600 ${Math.round(S * (t.size ?? 0.06))}px "DejaVu Sans", Arial, sans-serif`;
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(t.text, c + (t.x ?? 0) * S, c + (t.y ?? 0) * S);
  }
}

export class Gauge {
  /** @param {{radius:number, dial:object, needleColor?:number, needles?:number}} o */
  constructor(o) {
    this.group = new THREE.Group();
    const { tex } = canvasTexture(1024, 1024, (g, S) => drawDial(g, S, o.dial));
    // Lambert: no specular, so sky and sun glare can't wash the printed dial out (an unlit dial face is simply dark)
    this.faceMat = new THREE.MeshLambertMaterial({ color: 0xffffff, map: tex, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0 });
    const face = new THREE.Mesh(new THREE.CircleGeometry(o.radius, 96), this.faceMat);
    face.receiveShadow = false; this.group.add(face);
    const bezel = new THREE.Mesh(new THREE.TorusGeometry(o.radius * 1.04, o.radius * 0.075, 14, 96), new THREE.MeshStandardMaterial({ color: 0xc4c9cf, roughness: 0.35, metalness: 0.5 }));
    bezel.position.z = 0.005; this.group.add(bezel);
    const cup = new THREE.Mesh(new THREE.CylinderGeometry(o.radius * 1.1, o.radius * 1.1, 0.008, 64), new THREE.MeshStandardMaterial({ color: 0x08090a, roughness: 0.5, metalness: 0.4 }));
    cup.rotation.x = Math.PI / 2; cup.position.z = -0.0065; this.group.add(cup);
    const glass = new THREE.Mesh(new THREE.CircleGeometry(o.radius * 1.0, 64), new THREE.MeshStandardMaterial({ color: 0xffffff, transparent: true, opacity: 0.06, roughness: 0.05, metalness: 0, depthWrite: false }));
    glass.position.z = 0.0105; this.group.add(glass);
    this.needles = [];
    const colors = o.needleColors ?? [0xff7a1a];
    for (let i = 0; i < (o.needles ?? 1); i++) {
      const pivot = new THREE.Group(); pivot.position.z = 0.004 + i * 0.002;
      const mat = new THREE.MeshStandardMaterial({ color: colors[i], emissive: colors[i], emissiveIntensity: 0.0, roughness: 0.5 });
      const len = o.radius * 0.84;
      const blade = new THREE.Mesh(new THREE.BoxGeometry(o.radius * 0.05, len, 0.003), mat);
      blade.position.y = len / 2 - o.radius * 0.12; pivot.add(blade);
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(o.radius * 0.1, o.radius * 0.1, 0.006, 20), new THREE.MeshStandardMaterial({ color: 0x111315, roughness: 0.4, metalness: 0.7 }));
      cap.rotation.x = Math.PI / 2; if (i === 0) this.group.add(cap);
      this.group.add(pivot);
      this.needles.push({ pivot, mat });
    }
  }
  set(i, frac) { this.needles[i].pivot.rotation.z = (135 - frac * 270) * D2R; }
  backlight(k) { this.faceMat.emissiveIntensity = 0.55 * k; for (const n of this.needles) n.mat.emissiveIntensity = 1.4 * k; }
}

export const LAMP_DEFS = {
  oil: { color: 0xff2a1a, text: 'OIL' }, charge: { color: 0xff2a1a, text: 'BAT' }, air: { color: 0xff2a1a, text: 'AIR' },
  parking: { color: 0xff2a1a, text: 'P' }, temp: { color: 0xff2a1a, text: 'TEMP' }, fuel: { color: 0xffa000, text: 'FUEL' },
  check: { color: 0xffa000, text: 'CHK' }, abs: { color: 0xffa000, text: 'ABS' }, high: { color: 0x2f6bff, icon: 'beam' },
  left: { color: 0x2aff5a, icon: 'left' }, right: { color: 0x2aff5a, icon: 'right' }, door: { color: 0xff2a1a, text: 'DOOR' },
};

export function lampTexture(def) {
  return canvasTexture(256, 192, (g) => {
    g.scale(2, 2); const w = 128, h = 96;
    g.fillStyle = '#08090a'; g.fillRect(0, 0, w, h);
    g.strokeStyle = '#ffffff'; g.fillStyle = '#ffffff'; g.lineWidth = 7; g.lineJoin = 'round';
    if (def.text) {
      g.font = `700 ${def.text.length > 3 ? 36 : 44}px "DejaVu Sans", Arial, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(def.text, w / 2, h / 2 + 2);
    } else if (def.icon === 'left' || def.icon === 'right') {
      const s = def.icon === 'left' ? -1 : 1; const cx = w / 2;
      g.beginPath(); g.moveTo(cx + s * 38, h / 2); g.lineTo(cx - s * 6, h / 2 - 30); g.lineTo(cx - s * 6, h / 2 - 12); g.lineTo(cx - s * 38, h / 2 - 12);
      g.lineTo(cx - s * 38, h / 2 + 12); g.lineTo(cx - s * 6, h / 2 + 12); g.lineTo(cx - s * 6, h / 2 + 30); g.closePath(); g.fill();
    } else if (def.icon === 'beam') {
      g.beginPath(); g.ellipse(w / 2 - 22, h / 2, 14, 24, 0, Math.PI * 1.5, Math.PI * 0.5, true); g.stroke();
      for (let i = -2; i <= 2; i++) { g.beginPath(); g.moveTo(w / 2 - 6, h / 2 + i * 11); g.lineTo(w / 2 + 40, h / 2 + i * 11); g.stroke(); }
    }
  });
}

