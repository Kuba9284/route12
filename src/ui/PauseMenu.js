import { el, buildControlsPanel, buildSettingsPanel } from './panels.js';

/** In-game pause menu. Pauses the simulation (game.paused) and offers resume, settings, controls, restart and quit. */
export class PauseMenu {
  constructor(root, { game, canOpen = () => true, onRestart, onQuit }) {
    this.game = game; this.canOpen = canOpen; this.onRestart = onRestart; this.onQuit = onQuit;
    this.el = el('div', 'menu-root pause-root'); this.el.hidden = true; root.appendChild(this.el);
    this.page = 'main'; this.open = false;
    window.addEventListener('keydown', (e) => {
      if (e.code !== 'Escape' || e.repeat) return;
      if (!this.open) { if (this.canOpen()) { this.show(); e.preventDefault(); } return; }
      if (this.page !== 'main') this.go('main'); else this.hide();
      e.preventDefault();
    });
    document.addEventListener('visibilitychange', () => { if (document.hidden && !this.open && this.canOpen()) this.show(); });
  }

  show() { this.open = true; this.game.paused = true; this.el.hidden = false; this.go('main'); }
  hide() { this.open = false; this.game.paused = false; this.el.hidden = true; this.el.replaceChildren(); }
  toggle() { this.open ? this.hide() : this.show(); }

  go(page) {
    this.page = page; this.el.replaceChildren(); this.el.appendChild(el('div', 'pause-dim'));
    let focus;
    if (page === 'main') {
      const plate = el('div', 'plate menu-main pause-main'); plate.appendChild(el('h2', null, 'Paused'));
      const slab = (text, fn, cls, tag) => { const b = el('button', `slab ${cls ?? ''}`, text); if (tag) b.appendChild(el('span', 'tag', tag)); b.onclick = fn; b.dataset.action = text.toLowerCase().replace(/\W+/g, '-'); plate.appendChild(b); return b; };
      focus = slab('Resume', () => this.hide(), 'go', 'Esc');
      slab('Settings', () => this.go('settings')); slab('Controls', () => this.go('controls'));
      slab('Restart drive', () => this.onRestart?.(), '', 'Reload'); slab('Quit to menu', () => this.onQuit?.());
      this.el.appendChild(plate);
    } else if (page === 'settings') { const p = buildSettingsPanel(this.game.settings, () => this.go('main'), 'keys settings pause-wide'); this.el.appendChild(p.plate); focus = p.focus; }
    else { const p = buildControlsPanel(() => this.go('main'), 'keys pause-wide'); this.el.appendChild(p.plate); focus = p.focus; }
    focus?.focus({ preventScroll: true });
  }
}
