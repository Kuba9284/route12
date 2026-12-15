import { engineCard, engineCurve, TIME_PRESETS, WEATHER_CHOICES } from './MenuModel.js';
import { el, buildControlsPanel, buildSettingsPanel } from './panels.js';
import { ENGINE_ORDER } from '../vehicle/specs.js';

function drawCurve(canvas, id, maxRpmAll, maxTqAll, maxKwAll) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2), W = 300, H = 120;
  canvas.width = W * dpr; canvas.height = H * dpr;
  const g = canvas.getContext('2d'); g.scale(dpr, dpr);
  g.fillStyle = '#0c1013'; g.fillRect(0, 0, W, H);
  const pad = { l: 6, r: 6, t: 8, b: 16 }, pw = W - pad.l - pad.r, ph = H - pad.t - pad.b;
  g.strokeStyle = '#1c2429'; g.lineWidth = 1; g.beginPath();
  for (let i = 0; i <= 4; i++) { const y = pad.t + (ph * i) / 4; g.moveTo(pad.l, y); g.lineTo(W - pad.r, y); }
  for (let r = 500; r <= maxRpmAll; r += 500) { const x = pad.l + (pw * (r - 400)) / (maxRpmAll - 400); g.moveTo(x, pad.t); g.lineTo(x, H - pad.b); }
  g.stroke();
  g.fillStyle = '#5c666d'; g.font = '9px sans-serif'; g.textAlign = 'center';
  for (let r = 500; r <= maxRpmAll; r += 500) g.fillText(String(r), pad.l + (pw * (r - 400)) / (maxRpmAll - 400), H - 4);
  const cv = engineCurve(id, 50), X = (rpm) => pad.l + (pw * (rpm - 400)) / (maxRpmAll - 400);
  const line = (key, max, color) => { g.strokeStyle = color; g.lineWidth = 2; g.beginPath(); cv.forEach((p, i) => { const x = X(p.rpm), y = pad.t + ph * (1 - p[key] / max); i ? g.lineTo(x, y) : g.moveTo(x, y); }); g.stroke(); };
  line('torque', maxTqAll, '#ffb02e'); line('kw', maxKwAll, '#4aa8ff');
}

/** DOM menu: main page, vehicle setup (engine + transmission) and the controls reference. */
export class MenuUI {
  constructor(root, model, { onLaunch, onPage } = {}) {
    this.root = root; this.model = model; this.onLaunch = onLaunch; this.onPage = onPage;
    this.el = el('div', 'menu-root'); root.appendChild(this.el);
    this.cards = {};
    this._onKey = (e) => this.key(e);
    window.addEventListener('keydown', this._onKey);
    model.on(() => this.render());
    this.render();
  }

  destroy() { window.removeEventListener('keydown', this._onKey); this.el.remove(); }

  key(e) {
    if (this.launching) return;
    const m = this.model;
    if (e.code === 'Escape') { if (m.back()) e.preventDefault(); return; }
    if (m.page === 'vehicle') {
      if (e.code === 'ArrowLeft') { m.cycleEngine(-1); e.preventDefault(); }
      else if (e.code === 'ArrowRight') { m.cycleEngine(1); e.preventDefault(); }
      else if (e.code === 'KeyT') { m.toggleTransmission(); e.preventDefault(); }
      else if (e.code === 'Enter' && document.activeElement?.tagName !== 'BUTTON') { this.launch(); e.preventDefault(); }
    } else if (m.page === 'main' && (e.code === 'ArrowDown' || e.code === 'ArrowUp')) {
      const bs = [...this.el.querySelectorAll('.menu-main .slab:not([disabled])')]; const i = bs.indexOf(document.activeElement);
      bs[(i + (e.code === 'ArrowDown' ? 1 : -1) + bs.length) % bs.length]?.focus(); e.preventDefault();
    }
  }

  launch() {
    if (this.launching) return; this.launching = true;
    this.el.querySelector('.menu-loading')?.classList.add('show');
    this.onLaunch?.(this.model);
  }

  render() {
    const m = this.model; this.el.replaceChildren(); this.cards = {};
    this.el.classList.toggle('compact', m.page !== 'main');
    this.el.appendChild(el('div', 'menu-vignette'));
    const title = el('div', 'title-block'); const h = el('h1'); const logo = el('img', 'title-logo'); logo.alt = ''; logo.src = new URL('icon.svg', document.baseURI).href; h.append(logo, 'ROUTE', el('span', null, '12')); title.append(h, el('p', null, 'City bus driving simulator')); this.el.appendChild(title);
    if (m.page === 'main') this.renderMain();
    else if (m.page === 'vehicle') this.renderVehicle();
    else if (m.page === 'settings') this.renderSettings();
    else this.renderControls();
    const loading = el('div', 'menu-loading', 'Loading…'); this.el.appendChild(loading); if (this.launching) loading.classList.add('show');
    this.onPage?.(m.page);
  }

  renderMain() {
    const m = this.model, plate = el('div', 'plate menu-main'); plate.appendChild(el('h2', null, 'Main menu'));
    const slab = (text, cls, fn, tag, disabled) => { const b = el('button', `slab ${cls ?? ''}`, text); if (tag) b.appendChild(el('span', 'tag', tag)); if (disabled) b.disabled = true; else b.onclick = fn; plate.appendChild(b); return b; };
    const first = slab('Drive', 'go', () => m.go('vehicle'), 'Vehicle setup');
    slab('Controls', '', () => m.go('controls'), 'Key list');
    slab('Settings', '', () => m.go('settings'), 'Graphics · gameplay · camera');
    this.el.appendChild(plate);
    this.el.appendChild(Object.assign(el('div', 'menu-foot'), { innerHTML: '<kbd>↑</kbd> <kbd>↓</kbd> select &nbsp; <kbd>Enter</kbd> confirm &nbsp; <kbd>Esc</kbd> back' }));
    first.focus({ preventScroll: true });
  }

  renderVehicle() {
    const m = this.model, plate = el('div', 'plate setup');
    const head = el('div', 'setup-head'); head.append(el('h2', null, 'Vehicle setup'), el('span', 'sub', 'Choose engine and transmission')); plate.appendChild(head);
    const cards = ENGINE_ORDER.map(engineCard);
    const maxRpm = Math.max(...cards.map((c) => c.maxRpm)), maxTq = Math.max(...cards.map((c) => c.peakTorque)) * 1.08, maxKw = Math.max(...cards.map((c) => c.peakKw)) * 1.08;
    const body = el('div', 'setup-body');
    for (const c of cards) {
      const b = el('button', `card${m.engine === c.id ? ' sel' : ''}`); b.dataset.engine = c.id; b.appendChild(el('span', 'led'));
      b.append(el('div', 'nm', c.name), el('div', 'lb', c.label), el('p', 'bl', c.blurb));
      const cv = el('canvas'); b.appendChild(cv); drawCurve(cv, c.id, maxRpm, maxTq, maxKw);
      const dl = el('dl', 'spec');
      const row = (k, v) => { dl.append(el('dt', null, k), el('dd', null, v)); };
      row('Displacement', `${c.displacement.toFixed(1)} l · ${c.cylinders} cyl`); row('Idle / max', `${c.idleRpm} / ${c.maxRpm} rpm`);
      row('Peak power', `${c.peakKw} kW (${c.peakHp} hp)`); row('Peak torque', `${c.peakTorque} Nm @ ${c.peakTorqueRpm}`);
      b.appendChild(dl);
      const lg = el('div', 'legend'); lg.innerHTML = '<span><i style="background:#ffb02e"></i>Torque</span><span><i style="background:#4aa8ff"></i>Power</span>'; b.appendChild(lg);
      b.onclick = () => m.selectEngine(c.id); b.ondblclick = () => this.launch();
      body.appendChild(b); this.cards[c.id] = b;
    }
    plate.appendChild(body);
    const tb = el('div', 'trans-box'); tb.appendChild(el('div', 'lab', 'Transmission'));
    const rk = el('div', 'rocker');
    for (const [id, label] of [['automatic', 'Automatic'], ['manual', 'Manual']]) { const b = el('button', m.transmission === id ? 'on' : '', label); b.dataset.trans = id; b.onclick = () => m.setTransmission(id); rk.appendChild(b); }
    tb.appendChild(rk);
    tb.appendChild(el('div', 'lab tlab', 'Time of day'));
    const tr = el('div', 'rocker');
    for (const t of TIME_PRESETS) { const b = el('button', Math.abs(m.startHour - t.hour) < 0.01 ? 'on' : '', t.label); b.dataset.time = t.id; b.onclick = () => m.setStartHour(t.hour); tr.appendChild(b); }
    tb.appendChild(tr);
    tb.appendChild(el('div', 'lab', 'Weather'));
    const wr = el('div', 'rocker');
    for (const w of WEATHER_CHOICES) { const b = el('button', m.weather === w.id ? 'on' : '', w.label.replace('Freezing rain', 'Ice')); b.dataset.weather = w.id; b.onclick = () => m.setWeather(w.id); wr.appendChild(b); }
    tb.appendChild(wr);
    plate.appendChild(tb);
    const act = el('div', 'setup-actions');
    const back = el('button', 'slab', 'Back'); back.onclick = () => m.back();
    const go = el('button', 'slab go', 'Start driving'); go.dataset.action = 'launch'; go.onclick = () => this.launch();
    act.append(back, go); plate.appendChild(act);
    this.el.appendChild(plate);
    this.el.appendChild(Object.assign(el('div', 'menu-foot'), { innerHTML: '<kbd>←</kbd> <kbd>→</kbd> engine &nbsp; <kbd>T</kbd> transmission &nbsp; <kbd>Enter</kbd> start &nbsp; <kbd>Esc</kbd> back' }));
  }

  renderControls() {
    const p = buildControlsPanel(() => this.model.back());
    this.el.appendChild(p.plate); p.focus.focus({ preventScroll: true });
  }

  renderSettings() {
    const p = buildSettingsPanel(this.model.settings, () => this.model.back());
    this.el.appendChild(p.plate); p.focus.focus({ preventScroll: true });
  }
}
