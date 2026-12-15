/**
 * Fixed-step simulation loop with interpolated rendering.
 *
 * The simulation advances in constant `step` increments regardless of the
 * render frame rate. Leftover time is exposed as `alpha` (0..1) so renderers
 * can interpolate between the previous and current simulation state.
 *
 * Pure logic, no DOM or timing APIs: callers feed it elapsed time, which makes
 * it testable in Node.
 */
export class FixedStepLoop {
  /**
   * @param {object} opts
   * @param {number} [opts.step=1/120] fixed simulation step in seconds
   * @param {number} [opts.maxFrameTime=0.25] clamp for a single frame (avoids spiral of death)
   * @param {number} [opts.maxSubSteps=10] hard cap on steps per frame
   * @param {(dt:number)=>void} opts.onStep called once per fixed step
   */
  constructor({ step = 1 / 120, maxFrameTime = 0.25, maxSubSteps = 10, onStep }) {
    if (typeof onStep !== 'function') throw new TypeError('FixedStepLoop: onStep is required');
    if (!(step > 0)) throw new RangeError('FixedStepLoop: step must be > 0');
    this.step = step;
    this.maxFrameTime = maxFrameTime;
    this.maxSubSteps = maxSubSteps;
    this.onStep = onStep;
    this.accumulator = 0;
    this.alpha = 0;
    this.stepCount = 0;
    this.simTime = 0;
    this.droppedTime = 0;
  }

  /**
   * Advance by `frameTime` seconds of real time.
   * @returns {number} number of simulation steps executed
   */
  advance(frameTime) {
    if (!Number.isFinite(frameTime) || frameTime < 0) frameTime = 0;
    if (frameTime > this.maxFrameTime) {
      this.droppedTime += frameTime - this.maxFrameTime;
      frameTime = this.maxFrameTime;
    }
    this.accumulator += frameTime;

    let steps = 0;
    while (this.accumulator >= this.step && steps < this.maxSubSteps) {
      this.onStep(this.step);
      this.accumulator -= this.step;
      this.simTime += this.step;
      this.stepCount++;
      steps++;
    }
    if (steps === this.maxSubSteps && this.accumulator >= this.step) {
      // Could not catch up: discard the backlog rather than spiral.
      this.droppedTime += this.accumulator - (this.accumulator % this.step);
      this.accumulator %= this.step;
    }
    this.alpha = this.accumulator / this.step;
    return steps;
  }

  reset() {
    this.accumulator = 0;
    this.alpha = 0;
    this.stepCount = 0;
    this.simTime = 0;
    this.droppedTime = 0;
  }
}
