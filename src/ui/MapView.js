import { drawMap, advanceBase, screenToWorld, bearingAndDistance, relativeBearing, compassDeg } from './MapRenderer.js';

const css = (el, o) => Object.assign(el.style, o);

/** Minimap (top-right), full-screen map (M) and the drawing for the in-cab navigation screen. */
export class MapView {
  constructor(root, data, opts = {}) {
    this.getRoute = opts.getRoute ?? (() => null); this.data = data; this.waypoint = null; this.state = { x: 0, z: 0, heading: 0, kmh: 0 };
    this._t = 0;
    // --- minimap
    this.mini = document.createElement('canvas'); this.mini.width = 230; this.mini.height = 230;
    css(this.mini, { position: 'fixed', right: '12px', top: '12px', width: '230px', height: '230px', borderRadius: '6px', border: '2px solid #2f3d44', boxShadow: '0 2px 12px #0008', zIndex: 4, pointerEvents: 'none' });
    this.miniVisible = false; this.mini.style.display = 'none';
    root.append(this.mini);
    // --- full map
    this.full = document.createElement('div');
    css(this.full, { position: 'fixed', inset: '3.5%', background: '#0b1317', border: '2px solid #2f3d44', borderRadius: '8px', zIndex: 7, display: 'none', boxShadow: '0 6px 40px #000c', overflow: 'hidden' });
    this.fullCanvas = document.createElement('canvas'); css(this.fullCanvas, { width: '100%', height: '100%', display: 'block', cursor: 'crosshair' });
    this.fullInfo = document.createElement('div');
    css(this.fullInfo, { position: 'absolute', left: '12px', top: '10px', font: '600 13px system-ui,sans-serif', color: '#cfe3ea', background: 'rgba(11,19,23,0.85)', padding: '6px 10px', borderRadius: '4px', pointerEvents: 'none', lineHeight: 1.5 });
    // Close / clear buttons so the map works on a phone (no M key, no right-click)
    const btnCss = { position: 'absolute', top: '10px', minWidth: '44px', height: '44px', padding: '0 14px', font: '700 15px system-ui,sans-serif', color: '#e8f2f6', background: 'rgba(24,36,42,0.92)', border: '1px solid #3b4d56', borderRadius: '8px', cursor: 'pointer', touchAction: 'manipulation' };
    this.closeBtn = document.createElement('button'); this.closeBtn.type = 'button'; this.closeBtn.textContent = '\u2715'; this.closeBtn.setAttribute('aria-label', 'Close map');
    css(this.closeBtn, { ...btnCss, right: '10px', fontSize: '20px' });
    this.clearBtn = document.createElement('button'); this.clearBtn.type = 'button'; this.clearBtn.textContent = 'Clear destination';
    css(this.clearBtn, { ...btnCss, right: '64px' });
    const stop = (e) => e.stopPropagation(); // keep taps on the buttons away from the map's own pointer handling
    for (const b of [this.closeBtn, this.clearBtn]) for (const t of ['pointerdown', 'pointerup', 'pointermove']) b.addEventListener(t, stop);
    this.closeBtn.addEventListener('click', () => this.toggleFull(false));
    this.clearBtn.addEventListener('click', () => this.setWaypoint(null));
    this.full.append(this.fullCanvas, this.fullInfo, this.clearBtn, this.closeBtn); root.append(this.full);
    this.fullOpen = false; this.fv = { cx: 0, cz: 0, scale: 0.22, rot: 0, w: 100, h: 100 }; this._drag = null; this._moved = 0;
    const c = this.fullCanvas;
    c.style.touchAction = 'none';
    this._ptrs = new Map(); this._pinch = 0;
    const dist = () => { const [a, b] = [...this._ptrs.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
    c.addEventListener('pointerdown', (e) => {
      this._ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY }); c.setPointerCapture(e.pointerId);
      if (this._ptrs.size === 1) { this._drag = { x: e.clientX, y: e.clientY }; this._moved = 0; } else { this._drag = null; this._moved = 99; this._pinch = dist(); }
    });
    c.addEventListener('pointermove', (e) => {
      this._mouse = this._local(e);
      if (!this._ptrs.has(e.pointerId)) return;
      this._ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this._ptrs.size >= 2) { const d = dist(); if (this._pinch > 0 && d > 0) this.fv.scale = Math.min(5, Math.max(0.05, this.fv.scale * (d / this._pinch))); this._pinch = d; return; } // pinch to zoom
      if (!this._drag) return;
      const dx = e.clientX - this._drag.x, dy = e.clientY - this._drag.y; this._moved += Math.abs(dx) + Math.abs(dy);
      this._drag = { x: e.clientX, y: e.clientY };
      this.fv.cx += dx / this.fv.scale; this.fv.cz += dy / this.fv.scale; // left on screen = +X: dragging right moves the view toward +X
    });
    const up = (e) => {
      const wasOne = this._ptrs.size === 1 && this._ptrs.has(e.pointerId);
      this._ptrs.delete(e.pointerId);
      if (wasOne && this._drag && this._moved < 8 && e.type === 'pointerup' && (e.button === 0 || e.pointerType === 'touch')) { const p = this._local(e); this.setWaypoint(screenToWorld(this._viewFor(), p.x, p.y)); }
      if (this._ptrs.size === 0) this._drag = null; else if (this._ptrs.size === 1) { const [r] = this._ptrs.values(); this._drag = { x: r.x, y: r.y }; this._moved = 99; }
      this._pinch = 0;
    };
    c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up);
    c.addEventListener('contextmenu', (e) => { e.preventDefault(); this.setWaypoint(null); });
    c.addEventListener('wheel', (e) => { e.preventDefault(); this.fv.scale = Math.min(5, Math.max(0.05, this.fv.scale * Math.exp(-e.deltaY * 0.0012))); }, { passive: false });
  }

  _local(e) { const r = this.fullCanvas.getBoundingClientRect(); return { x: (e.clientX - r.left) * (this.fullCanvas.width / r.width), y: (e.clientY - r.top) * (this.fullCanvas.height / r.height) }; }
  _viewFor() { return { ...this.fv, w: this.fullCanvas.width, h: this.fullCanvas.height }; }

  setWaypoint(wp) { this.waypoint = wp ? { x: wp.x, z: wp.z } : null; }
  toggleMini() { this.miniVisible = !this.miniVisible; this.mini.style.display = this.miniVisible ? 'block' : 'none'; return this.miniVisible; }
  toggleFull(force) {
    this.fullOpen = force ?? !this.fullOpen;
    this.full.style.display = this.fullOpen ? 'block' : 'none';
    if (this.fullOpen) { this.fv.cx = this.state.x; this.fv.cz = this.state.z; this._resize(); }
    return this.fullOpen;
  }
  _resize() { const r = this.full.getBoundingClientRect(); this.fullCanvas.width = Math.max(200, Math.round(r.width)); this.fullCanvas.height = Math.max(200, Math.round(r.height)); }

  waypointInfo() {
    if (!this.waypoint) return null;
    const { dist, bearing } = bearingAndDistance(this.state, this.waypoint);
    return { dist, rel: relativeBearing(this.state.heading, bearing) };
  }

  update(dt, state) {
    this.state = state; this._t += dt;
    if (!this.data._base?.done) advanceBase(this.data, 3); // paint the land-use raster in the background, a few ms per frame
    if (this._t < 0.1) return; this._t = 0;
    const route = this.getRoute();
    if (this.miniVisible) {
      const g = this.mini.getContext('2d');
      drawMap(g, { cx: state.x, cz: state.z, scale: Math.max(0.28, 0.9 - state.kmh * 0.0055), rot: state.heading, w: 230, h: 230 }, this.data, { ...state, waypoint: this.waypoint, route });
      g.fillStyle = '#cfe3ea'; g.font = '700 12px system-ui,sans-serif'; g.fillText(`${Math.round(compassDeg(state.heading))}°`, 8, 16);
    }
    if (this.fullOpen) {
      if (this.fullCanvas.width < 50) this._resize();
      const v = this._viewFor(); drawMap(this.fullCanvas.getContext('2d'), v, this.data, { ...state, waypoint: this.waypoint, route, labels: true, scaleBar: true, compass: true });
      const wi = this.waypointInfo();
      const m = this._mouse ? screenToWorld(v, this._mouse.x, this._mouse.y) : null;
      this.fullInfo.innerHTML = `MAP — drag: pan · wheel / pinch: zoom (whole 4.8 km map) · tap: set destination · M / Esc / ✕: close<br>` +
        `Bus E ${(-state.x).toFixed(0)} · N ${state.z.toFixed(0)} m · heading ${Math.round(compassDeg(state.heading))}° · ${Math.round(state.kmh)} km/h` +
        (wi ? `<br>Destination ${wi.dist < 1000 ? `${Math.round(wi.dist)} m` : `${(wi.dist / 1000).toFixed(2)} km`} (${wi.rel >= 0 ? 'right' : 'left'} ${Math.abs(Math.round(wi.rel * 57.3))}°)` : '<br>No destination set') +
        (m ? `<br>Cursor E ${(-m.x).toFixed(0)} · N ${m.z.toFixed(0)}` : '');
    }
  }

  /** Draw the in-cab navigation screen (heading-up map with a header strip). */
  drawNav(g, w, h) {
    const st = this.state, hdr = 44;
    g.save(); g.beginPath(); g.rect(0, hdr, w, h - hdr); g.clip(); g.translate(0, hdr);
    drawMap(g, { cx: st.x, cz: st.z, scale: Math.max(0.3, 0.75 - st.kmh * 0.004), rot: st.heading, w, h: h - hdr }, this.data, { ...st, waypoint: this.waypoint, route: this.getRoute() });
    g.restore();
    g.fillStyle = '#0b1317'; g.fillRect(0, 0, w, hdr);
    g.fillStyle = '#cfe3ea'; g.font = '700 26px "DejaVu Sans", Arial, sans-serif'; g.textBaseline = 'middle'; g.textAlign = 'left';
    g.fillText(`${Math.round(compassDeg(st.heading))}°`, 12, hdr / 2);
    g.textAlign = 'right';
    const wi = this.waypointInfo();
    if (wi) {
      g.fillStyle = '#38e1ff'; g.fillText(wi.dist < 1000 ? `${Math.round(wi.dist)} m` : `${(wi.dist / 1000).toFixed(1)} km`, w - 50, hdr / 2);
      g.save(); g.translate(w - 24, hdr / 2); g.rotate(wi.rel); g.beginPath(); g.moveTo(0, -15); g.lineTo(11, 11); g.lineTo(0, 5); g.lineTo(-11, 11); g.closePath(); g.fill(); g.restore();
    } else { g.fillStyle = '#7d8c93'; g.font = '600 16px "DejaVu Sans", Arial, sans-serif'; g.fillText('M: set destination', w - 12, hdr / 2); }
  }
}
