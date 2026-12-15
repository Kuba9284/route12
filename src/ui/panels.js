import { CONTROLS_LIST } from './MenuModel.js';
import { SETTING_GROUPS, formatSetting, sanitizeSetting } from '../settings/SettingsSchema.js';

export const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

/** Key reference plate. */
export function buildControlsPanel(onBack, cls = 'keys') {
  const plate = el('div', `plate ${cls}`); plate.appendChild(el('h2', 'panel-title', 'Controls'));
  const grid = el('div', 'keys-grid');
  for (const [title, rows] of CONTROLS_LIST) {
    const sec = el('div'); sec.appendChild(el('h3', null, title));
    for (const [k, d] of rows) { const r = el('div', 'row'); r.append(el('kbd', null, k), el('span', null, d)); sec.appendChild(r); }
    grid.appendChild(sec);
  }
  plate.appendChild(grid);
  const br = el('div', 'back-row'); const b = el('button', 'slab', 'Back'); b.onclick = onBack; br.appendChild(b); plate.appendChild(br);
  return { plate, focus: b };
}

/** Settings plate: tabbed rows that write straight into Settings (the game applies them live). */
export function buildSettingsPanel(settings, onBack, cls = 'keys settings', startTab = 'graphics') {
  const plate = el('div', `plate ${cls}`); plate.appendChild(el('h2', 'panel-title', 'Settings'));
  const tabs = el('div', 'tabs'), body = el('div', 'srows'); plate.append(tabs, body);
  let tab = startTab;
  // Redrawing the rows after a click must not throw the scroll position away: remember it and put it back (a tab change starts at the top).
  const draw = (keepScroll = true) => {
    const sy = keepScroll ? [body.scrollTop, plate.scrollTop] : [0, 0];
    tabs.replaceChildren(); body.replaceChildren();
    for (const g of SETTING_GROUPS) { const t = el('button', `tab${g.id === tab ? ' on' : ''}`, g.label); t.dataset.tab = g.id; t.onclick = () => { tab = g.id; draw(false); }; tabs.appendChild(t); }
    const group = SETTING_GROUPS.find((g) => g.id === tab);
    for (const row of group.rows) {
      const r = el('div', 'srow'); r.dataset.path = row.path;
      const lab = el('div', 'slabel'); lab.append(el('span', null, row.label)); if (row.restart) lab.append(el('em', null, 'needs reload')); if (row.hint) lab.append(el('small', null, row.hint));
      const ctl = el('div', 'sctl'); const cur = settings.get(row.path);
      if (row.type === 'slider') {
        const inp = el('input'); inp.type = 'range'; inp.min = row.min; inp.max = row.max; inp.step = row.step; inp.value = cur;
        const val = el('span', 'sval', formatSetting(row, cur));
        inp.oninput = () => { const v = sanitizeSetting(row, inp.value); val.textContent = formatSetting(row, v); settings.set(row.path, v); };
        ctl.append(inp, val);
      } else if (row.type === 'select') {
        const rk = el('div', 'rocker');
        for (const o of row.options) { const b = el('button', o === cur ? 'on' : '', typeof o === 'string' ? o[0].toUpperCase() + o.slice(1) : `${o}×`); b.dataset.value = String(o); b.onclick = () => { settings.set(row.path, o); draw(); }; rk.appendChild(b); }
        ctl.appendChild(rk);
      } else {
        const rk = el('div', 'rocker');
        for (const [v, t] of [[false, 'Off'], [true, 'On']]) { const b = el('button', v === cur ? 'on' : '', t); b.dataset.value = String(v); b.onclick = () => { settings.set(row.path, v); draw(); }; rk.appendChild(b); }
        ctl.appendChild(rk);
      }
      r.append(lab, ctl); body.appendChild(r);
    }
    body.scrollTop = sy[0]; plate.scrollTop = sy[1];
  };
  draw();
  const foot = el('div', 'back-row sfoot');
  const reset = el('button', 'slab', 'Reset to defaults'); reset.onclick = () => { settings.reset(); draw(); };
  const back = el('button', 'slab', 'Back'); back.onclick = onBack;
  foot.append(reset, back); plate.appendChild(foot);
  plate.appendChild(el('p', 'snote', 'Traffic and pedestrian options will appear here once those systems exist.'));
  return { plate, focus: back };
}
