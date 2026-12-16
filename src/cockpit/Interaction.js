import * as THREE from 'three';

/**
 * Mouse picking for cockpit controls: hover highlight + tooltip, press / release forwarding.
 * Controls are plain objects { hits:Mesh[], def:{ label, tooltip(), press(), release?() }, hover, pressed }.
 * Meshes carry userData.control pointing back at their control.
 */
export class Interaction {
  constructor({ camera, canvas, root, getControls, enabled, onPress = null }) {
    this.camera = camera; this.canvas = canvas; this.getControls = getControls; this.enabled = enabled; this.onPress = onPress;
    this.ray = new THREE.Raycaster(); this.ray.layers.enable(1); /* the cockpit lives on layer 1 (see Renderer) */ this.ndc = new THREE.Vector2(); this.hovered = null; this.active = null; this.pointer = null;
    this.tip = document.createElement('div');
    Object.assign(this.tip.style, {
      position: 'fixed', pointerEvents: 'none', padding: '4px 9px', font: '600 13px system-ui, sans-serif', color: '#eaf2f4', background: 'rgba(8,12,14,0.88)',
      border: '1px solid #3a5560', borderRadius: '3px', whiteSpace: 'nowrap', opacity: 0, transition: 'opacity .12s', zIndex: 8,
    });
    root.append(this.tip);
    canvas.addEventListener('pointermove', (e) => { this.pointer = { x: e.clientX, y: e.clientY }; this._pick(); });
    canvas.addEventListener('pointerleave', () => { this._setHover(null); this.pointer = null; });
    // capture phase + stopImmediatePropagation so the camera's drag-look never sees a press that landed on a control
    canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !this.enabled()) return;
      this.pointer = { x: e.clientX, y: e.clientY }; this._pick();
      if (!this.hovered) return;
      e.stopImmediatePropagation();
      this.active = this.hovered; this.active.pressed = true; this.active.def.press?.(); this.onPress?.(this.active);
    }, true);
    window.addEventListener('pointerup', (e) => { this.release(); if (e.pointerType === 'touch') { this._setHover(null); this.pointer = null; } });
    window.addEventListener('blur', () => this.release());
  }
  release() { if (this.active) { this.active.pressed = false; this.active.def.release?.(); this.active = null; } }
  _setHover(c) {
    if (this.hovered === c) return;
    if (this.hovered) this.hovered.hover = false;
    this.hovered = c; if (c) c.hover = true;
    this.canvas.style.cursor = c ? 'pointer' : '';
    if (!c) this.tip.style.opacity = 0;
  }
  /** Ray-pick under the current pointer; call after the camera has moved too, since the view may have changed. */
  _pick() {
    if (!this.pointer || !this.enabled()) { this._setHover(null); return; }
    const r = this.canvas.getBoundingClientRect();
    this.ndc.set(((this.pointer.x - r.left) / r.width) * 2 - 1, -((this.pointer.y - r.top) / r.height) * 2 + 1);
    this.ray.setFromCamera(this.ndc, this.camera);
    const meshes = this.getControls().flatMap((c) => c.hits);
    const hit = this.ray.intersectObjects(meshes, false)[0];
    this._setHover(hit ? hit.object.userData.control : null);
  }
  update() {
    if (this.pointer && this.enabled()) this._pick(); else if (!this.enabled()) this._setHover(null);
    if (this.hovered && this.pointer) {
      const d = this.hovered.def;
      this.tip.textContent = d.tooltip ? d.tooltip() : d.label.replace('\n', ' ');
      this.tip.style.left = `${this.pointer.x + 16}px`; this.tip.style.top = `${this.pointer.y + 14}px`; this.tip.style.opacity = 1;
    }
  }
}
