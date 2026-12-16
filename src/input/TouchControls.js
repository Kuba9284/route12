import { wheelStep, steerFromDegrees, wheelReturn, pedalFromY, touchUnit, MAX_WHEEL_DEG } from './touchMath.js';
import './touch.css';

const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const WHEEL_SVG = `<svg viewBox="-50 -50 100 100" aria-hidden="true"><circle r="44" fill="none" stroke="#14171a" stroke-width="12"/><circle r="44" fill="none" stroke="#3a4148" stroke-width="9"/>
<path d="M-44 0H-12M44 0H12M0 12V44" stroke="#2a3036" stroke-width="9" stroke-linecap="round"/><circle r="13" fill="#2f353b" stroke="#0b0d0f" stroke-width="2"/><rect x="-3" y="-47" width="6" height="14" rx="2" fill="#3ddc6a"/></svg>`;

/**
 * On-screen controls for phones and tablets. Buttons send the same KeyboardEvents as the real keys (using the driver's
 * key bindings), so every game command works unchanged; the steering wheel and the two pedals are analog and write
 * `driver.analog`. Each finger is tracked by its own pointer id, so steering, pedals and a button can be used together.
 */
export class TouchControls {
  /**
   * @param {HTMLElement} root  overlay parent (#ui-root)
   * @param {{keys:object, analog:object|null}} driver  DriverInput
   * @param {{size?:number}} opts
   */
  constructor(root, driver, { size = 1 } = {}) {
    this.driver = driver; this.size = size; this.wheelDeg = 0; this.holding = false; this.moreOpen = false;
    driver.analog = { throttle: 0, brake: 0, steer: 0 };
    this.el = el('div', 'tc-root'); root.appendChild(this.el);
    this.buttons = new Map();
    this._build();
    this.rotate = el('div', 'tc-rotate'); this.rotate.innerHTML = '<div><b>Rotate your phone</b><br>Route 12 is played in landscape.</div>'; root.appendChild(this.rotate);
    this._layout = () => this.layout(); this._layout(); window.addEventListener('resize', this._layout); window.addEventListener('orientationchange', this._layout);
    for (const t of ['gesturestart', 'gesturechange']) document.addEventListener(t, (e) => e.preventDefault());
    this.el.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  setSize(size) { this.size = size; this.layout(); }
  layout() {
    const w = window.innerWidth, h = window.innerHeight;
    this.el.style.setProperty('--u', `${touchUnit(w, h, this.size).toFixed(1)}px`);
    this.rotate.classList.toggle('show', h > w * 1.05);
  }

  /** Send a key through the normal keyboard path. */
  _key(code, down) { if (code) window.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup', { code, bubbles: true })); }
  _code(name) { return this.driver.keys[name] ?? name; }

  /** A button that holds its key while a finger is on it. */
  _btn(parent, label, name, cls = '', { raw = false } = {}) {
    const b = el('button', `tc-btn ${cls}`, label); b.type = 'button'; b.dataset.key = name;
    const ids = new Set();
    const code = () => (raw ? name : this._code(name));
    b.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); b.setPointerCapture?.(e.pointerId); ids.add(e.pointerId); b.classList.add('down'); if (ids.size === 1) this._key(code(), true); });
    const up = (e) => { if (!ids.delete(e.pointerId)) return; if (!ids.size) { b.classList.remove('down'); this._key(code(), false); } };
    b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up); b.addEventListener('lostpointercapture', up);
    parent.appendChild(b); this.buttons.set(name, b); return b;
  }

  _build() {
    const r = this.el;
    // top bar
    const top = el('div', 'tc-top-left'); this._btn(top, 'II', 'Escape', 'small', { raw: true }); this._btn(top, 'CAM', 'camera', 'small'); this._btn(top, 'MAP', 'map', 'small'); r.appendChild(top);
    const tr = el('div', 'tc-top-right');
    const more = el('button', 'tc-btn small', 'MORE'); more.type = 'button'; more.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); this.toggleMore(); }); tr.appendChild(more); this.moreBtn = more;
    const fs = el('button', 'tc-btn small', 'FULL'); fs.type = 'button'; fs.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); this.toggleFullscreen(); }); tr.appendChild(fs);
    r.appendChild(tr);
    this.morePanel = el('div', 'tc-more'); this.morePanel.hidden = true;
    for (const [label, name] of [['LIGHTS', 'lights'], ['HIGH', 'highBeam'], ['HAZARD', 'hazard'], ['WIPERS', 'wipers'], ['DOOR 1', 'doorFront'], ['DOOR 2', 'doorRear'], ['RESET', 'recover'], ['WEATHER', 'KeyY'], ['AUTO', 'KeyU'], ['A-MODE', 'KeyV']]) this._btn(this.morePanel, label, name, 'small', { raw: name.startsWith('Key') && name.length === 4 });
    r.appendChild(this.morePanel);
    // centre quick row
    const mid = el('div', 'tc-mid');
    this._btn(mid, '<', 'indLeft', 'ind'); this._btn(mid, 'ENG', 'engine', 'eng'); this._btn(mid, 'PARK', 'parking', 'park'); this._btn(mid, 'HORN', 'horn', 'horn'); this._btn(mid, '>', 'indRight', 'ind');
    r.appendChild(mid);
    // gear row
    const gears = el('div', 'tc-gears');
    for (const [l, n] of [['P', 'gearP'], ['R', 'gearR'], ['N', 'gearN'], ['D', 'gearD']]) this._btn(gears, l, n, 'gear');
    r.appendChild(gears);
    // wheel
    const wheel = el('div', 'tc-wheel'); wheel.innerHTML = WHEEL_SVG; this.wheel = wheel; this.wheelSvg = wheel.firstElementChild; r.appendChild(wheel);
    let drag = null;
    wheel.addEventListener('pointerdown', (e) => {
      e.preventDefault(); e.stopPropagation(); if (drag) return; wheel.setPointerCapture?.(e.pointerId);
      const b = wheel.getBoundingClientRect(); drag = { id: e.pointerId, cx: b.left + b.width / 2, cy: b.top + b.height / 2 };
      drag.a = Math.atan2(e.clientY - drag.cy, e.clientX - drag.cx); this.holding = true;
    });
    wheel.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const a = Math.atan2(e.clientY - drag.cy, e.clientX - drag.cx);
      this.wheelDeg = wheelStep(this.wheelDeg, drag.a, a); drag.a = a; this._applyWheel(); // incremental: no wrap at half a turn
    });
    const end = (e) => { if (drag && e.pointerId === drag.id) { drag = null; this.holding = false; } };
    wheel.addEventListener('pointerup', end); wheel.addEventListener('pointercancel', end); wheel.addEventListener('lostpointercapture', end);
    // pedals
    const pedals = el('div', 'tc-pedals'); r.appendChild(pedals);
    for (const [name, label] of [['brake', 'BRAKE'], ['throttle', 'GAS']]) {
      const p = el('div', `tc-pedal ${name}`); const fill = el('i'); p.append(fill, el('span', null, label)); pedals.appendChild(p);
      let id = null; const set = (e) => { const b = p.getBoundingClientRect(); const v = pedalFromY(e.clientY, b.top, b.height); this.driver.analog[name] = v; fill.style.height = `${v * 100}%`; };
      p.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); if (id !== null) return; id = e.pointerId; p.setPointerCapture?.(e.pointerId); p.classList.add('down'); set(e); });
      p.addEventListener('pointermove', (e) => { if (e.pointerId === id) set(e); });
      const rel = (e) => { if (e.pointerId !== id) return; id = null; p.classList.remove('down'); this.driver.analog[name] = 0; fill.style.height = '0%'; };
      p.addEventListener('pointerup', rel); p.addEventListener('pointercancel', rel); p.addEventListener('lostpointercapture', rel);
    }
  }

  _applyWheel() {
    this.wheelSvg.style.transform = `rotate(${this.wheelDeg.toFixed(1)}deg)`;
    this.driver.analog.steer = steerFromDegrees(this.wheelDeg);
  }
  toggleMore(v = !this.moreOpen) { this.moreOpen = v; this.morePanel.hidden = !v; this.moreBtn.classList.toggle('on', v); }
  toggleFullscreen() {
    const d = document, e = d.documentElement;
    if (d.fullscreenElement) d.exitFullscreen?.(); else (e.requestFullscreen?.({ navigationUI: 'hide' }) ?? Promise.resolve()).then(() => screen.orientation?.lock?.('landscape').catch(() => {})).catch(() => {});
  }

  /** Per frame: spring the wheel back and light the buttons that reflect state. st: see DriveScene. */
  update(dt, st = {}) {
    if (!this.holding && this.wheelDeg !== 0) { this.wheelDeg = wheelReturn(this.wheelDeg, dt); this._applyWheel(); }
    const on = (name, v) => this.buttons.get(name)?.classList.toggle('on', !!v);
    on('engine', st.engineOn); on('parking', st.parking); on('hazard', st.hazard); on('indLeft', st.indLeft); on('indRight', st.indRight);
    on('lights', st.lights); on('highBeam', st.high); on('wipers', st.wipers); on('doorFront', st.doorFront); on('doorRear', st.doorRear);
    on('KeyU', st.autopilot);
    for (const g of ['P', 'R', 'N', 'D']) on(`gear${g}`, st.selector === g);
  }

  /** Release everything (pause menu, scene change). */
  releaseAll() { this.driver.analog.throttle = 0; this.driver.analog.brake = 0; this.driver.analog.steer = 0; this.wheelDeg = 0; this._applyWheel(); }
  setVisible(v) { this.el.style.display = v ? '' : 'none'; }
  destroy() { window.removeEventListener('resize', this._layout); window.removeEventListener('orientationchange', this._layout); this.el.remove(); this.rotate.remove(); this.driver.analog = null; }
}
