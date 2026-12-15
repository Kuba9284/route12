/** Tracks keyboard state (by KeyboardEvent.code) and exposes edge-triggered presses. */
export class InputManager {
  constructor(target = window) {
    this.down = new Set();
    this.pressedThisFrame = new Set();
    target.addEventListener('keydown', (e) => {
      if (e.repeat) return;
      this.down.add(e.code);
      this.pressedThisFrame.add(e.code);
    });
    target.addEventListener('keyup', (e) => this.down.delete(e.code));
    window.addEventListener('blur', () => this.down.clear());
  }
  isDown(code) { return this.down.has(code); }
  wasPressed(code) { return this.pressedThisFrame.has(code); }
  endFrame() { this.pressedThisFrame.clear(); }
}
