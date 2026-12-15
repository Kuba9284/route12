export class DebugOverlay {
  constructor(root, game) {
    this.game = game;
    this.el = document.createElement('div');
    this.el.className = 'debug-overlay';
    root.appendChild(this.el);
    this.visible = true;
  }
  toggle() { this.visible = !this.visible; this.el.style.display = this.visible ? '' : 'none'; }
  render() {
    if (!this.visible) return;
    const g = this.game;
    const info = g.renderer.info.render;
    this.el.textContent =
      `BUS SIM  M1 scaffold\n` +
      `render  ${g.stats.fps.toFixed(0)} fps  (${g.stats.frameMs.toFixed(1)} ms)\n` +
      `physics ${(1 / g.loop.step).toFixed(0)} Hz fixed  steps/frame ${g.stats.stepsLastFrame}\n` +
      `sim t   ${g.loop.simTime.toFixed(2)} s   alpha ${g.loop.alpha.toFixed(2)}\n` +
      `dropped ${g.loop.droppedTime.toFixed(2)} s\n` +
      `draws   ${info.calls}  tris ${info.triangles}  res ${Math.round((g.renderer.dynamicScale ?? 1) * g.settings.get('graphics.resolutionScale') * 100)}%\n` +
      `[F3] toggle overlay`;
  }
}
