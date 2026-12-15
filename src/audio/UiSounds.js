/** Click and slider sounds for every menu button, delegated from the document so each screen gets them for free. */
export function attachUiSounds(audio, root = document) {
  if (!audio?.ctx) return () => {};
  let lastTick = 0;
  const down = (e) => { const b = e.target.closest?.('button, [role=button], .card, summary'); if (b && !b.disabled) audio.uiClick(); };
  const input = (e) => { if (e.target.matches?.('input[type=range]')) { const t = performance.now(); if (t - lastTick > 55) { lastTick = t; audio.uiTick(); } } };
  root.addEventListener('pointerdown', down, true); root.addEventListener('input', input, true);
  const key = (e) => { if (['Enter', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.code) && document.getElementById('ui-root')?.querySelector('.menu-root, .pause, .menu')) audio.uiTick(); };
  root.addEventListener('keydown', key, true);
  return () => { root.removeEventListener('pointerdown', down, true); root.removeEventListener('input', input, true); root.removeEventListener('keydown', key, true); };
}
