import * as THREE from 'three';

const D2R = Math.PI / 180;
const W = 1.0, H = 0.54; // panel size (m)
const PXM = 1024; // label texture pixels per metre

function plateTexture(defs, sections) {
  const canvas = document.createElement('canvas'); canvas.width = PXM; canvas.height = Math.round(H * PXM);
  const g = canvas.getContext('2d');
  g.fillStyle = '#15181b'; g.fillRect(0, 0, canvas.width, canvas.height);
  const px = (x) => (x + W / 2) * PXM, py = (y) => (H / 2 - y) * PXM;
  g.strokeStyle = '#3b4249'; g.lineWidth = 2; g.fillStyle = '#9aa3a8'; g.font = '600 17px "DejaVu Sans", Arial, sans-serif'; g.textAlign = 'left'; g.textBaseline = 'middle';
  for (const s of sections) {
    g.strokeRect(px(s.x0), py(s.y1), (s.x1 - s.x0) * PXM, (s.y1 - s.y0) * PXM);
    g.fillStyle = '#6f7a81'; g.fillText(s.title, px(s.x0) + 8, py(s.y1) + 14); g.fillStyle = '#9aa3a8';
  }
  g.textAlign = 'center'; g.font = '700 19px "DejaVu Sans", Arial, sans-serif'; g.fillStyle = '#e3e6e2';
  for (const d of defs) {
    const lines = d.label.split('\n');
    lines.forEach((t, i) => g.fillText(t, px(d.x), py(d.y) + (d.labelDy ?? 40) + i * 20));
    if (d.marks) { // rotary position marks
      g.font = '600 14px "DejaVu Sans", Arial, sans-serif'; g.fillStyle = '#b9c0c4';
      d.marks.forEach((m, i) => { const a = d.angles[i] * D2R; g.fillText(m, px(d.x) + Math.sin(a) * 52, py(d.y) - Math.cos(a) * 46); });
      g.font = '700 19px "DejaVu Sans", Arial, sans-serif'; g.fillStyle = '#e3e6e2';
    }
  }
  const tex = new THREE.CanvasTexture(canvas); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
  return tex;
}

/**
 * Builds the right-hand switch panel from control definitions.
 * def: {id, kind:'button'|'rotary'|'pull', label, x, y, w?, h?, color?, ledColor?, angles?, marks?, get():number|boolean, led?():boolean,
 *       press(), release?(), tooltip(): string}
 */
export function createCabPanel(defs, sections) {
  const outer = new THREE.Group();
  const tilt = new THREE.Group(); tilt.rotation.x = -1.0; outer.add(tilt);
  const backing = new THREE.Mesh(new THREE.BoxGeometry(W + 0.04, H + 0.04, 0.04), new THREE.MeshStandardMaterial({ color: 0x0d0f11, roughness: 0.8 }));
  backing.position.z = -0.025; tilt.add(backing);
  const plate = new THREE.Mesh(new THREE.PlaneGeometry(W, H), new THREE.MeshStandardMaterial({ color: 0xffffff, map: plateTexture(defs, sections), roughness: 0.7 }));
  plate.position.z = -0.004; tilt.add(plate);

  const controls = [];
  const bodyMat = new THREE.MeshStandardMaterial({ color: 0x2a2e32, roughness: 0.5, metalness: 0.5 });
  for (const d of defs) {
    const grp = new THREE.Group(); grp.position.set(d.x, d.y, 0); tilt.add(grp);
    const ctl = { def: d, group: grp, hits: [], hover: false, pressed: false, anim: 0, angle: 0 };
    const capMat = new THREE.MeshStandardMaterial({ color: d.color ?? 0x383d42, emissive: 0x000000, roughness: 0.45, metalness: 0.2 });
    ctl.capMat = capMat;
    if (d.kind === 'button') {
      const w = d.w ?? 0.052, h = d.h ?? 0.036;
      const bezel = new THREE.Mesh(new THREE.BoxGeometry(w + 0.012, h + 0.012, 0.006), bodyMat); bezel.position.z = 0.003; grp.add(bezel);
      const cap = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.014), capMat); cap.position.z = 0.012; grp.add(cap); ctl.cap = cap; ctl.capZ = 0.012;
      const ledMat = new THREE.MeshStandardMaterial({ color: 0x1a1a1a, emissive: d.ledColor ?? 0x39ff6a, emissiveIntensity: 0, roughness: 0.4 });
      const led = new THREE.Mesh(new THREE.BoxGeometry(w * 0.6, 0.006, 0.004), ledMat); led.position.set(0, h / 2 - 0.007, 0.0205); cap.parent.add(led); ctl.led = led; ctl.ledMat = ledMat; ctl.ledBase = led.position.z;
      ctl.hits.push(cap, bezel);
    } else if (d.kind === 'rotary') {
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.036, 0.008, 28), bodyMat); base.rotation.x = Math.PI / 2; base.position.z = 0.004; grp.add(base);
      const knob = new THREE.Group(); knob.position.z = 0.008; grp.add(knob); ctl.knob = knob;
      const body = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.03, 0.022, 28), capMat); body.rotation.x = Math.PI / 2; body.position.z = 0.011; knob.add(body);
      const mark = new THREE.Mesh(new THREE.BoxGeometry(0.004, 0.022, 0.003), new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 0.25 })); mark.position.set(0, 0.011, 0.0235); knob.add(mark);
      ctl.hits.push(body, base);
    } else if (d.kind === 'pull') {
      const sleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.01, 16), bodyMat); sleeve.rotation.x = Math.PI / 2; sleeve.position.z = 0.005; grp.add(sleeve);
      const mover = new THREE.Group(); grp.add(mover); ctl.mover = mover;
      const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.04, 12), bodyMat); stem.rotation.x = Math.PI / 2; stem.position.z = 0.02; mover.add(stem);
      const head = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.026, 0.02, 24), capMat); head.rotation.x = Math.PI / 2; head.position.z = 0.045; mover.add(head);
      ctl.hits.push(head, stem, sleeve);
    }
    for (const m of ctl.hits) m.userData.control = ctl;
    controls.push(ctl);
  }

  /** Animate visuals toward the simulated state. */
  function update(dt) {
    for (const c of controls) {
      const d = c.def, v = d.get();
      const k = 1 - Math.exp(-30 * dt);
      if (d.kind === 'button') {
        const down = c.pressed || !!v;
        const target = down ? 0.0055 : 0.012;
        c.cap.position.z += (target - c.cap.position.z) * k;
        c.ledMat.emissiveIntensity = (d.led ? d.led() : !!v) ? 2.2 : 0;
      } else if (d.kind === 'rotary') {
        const target = (d.angles[v] ?? 0) * D2R;
        c.angle += (target - c.angle) * k; c.knob.rotation.z = -c.angle;
      } else if (d.kind === 'pull') {
        const target = v ? 0.03 : 0;
        c.mover.position.z += (target - c.mover.position.z) * k;
      }
      c.capMat.emissive.setHex(c.hover ? 0x2f5f78 : 0x000000);
      c.capMat.emissiveIntensity = c.hover ? 1.0 : 0;
    }
  }
  return { group: outer, tilt, controls, update };
}
