import test from 'node:test';
import assert from 'node:assert/strict';
import { FixedStepLoop } from '../src/core/FixedStepLoop.js';

function simulate(fps, seconds, step = 1 / 120) {
  let ticks = 0;
  const loop = new FixedStepLoop({ step, onStep: () => { ticks++; } });
  const frames = Math.round(fps * seconds);
  for (let i = 0; i < frames; i++) loop.advance(1 / fps);
  return { loop, ticks };
}

for (const fps of [30, 60, 75, 144, 240]) {
  test(`simulation time matches real time at ${fps} fps`, () => {
    const { loop, ticks } = simulate(fps, 10);
    // Within one step of 10 s of real time.
    assert.ok(Math.abs(loop.simTime - 10) <= loop.step + 1e-9, `simTime=${loop.simTime}`);
    assert.ok(Math.abs(ticks - 1200) <= 1, `ticks=${ticks}`);
    assert.ok(loop.alpha >= 0 && loop.alpha < 1);
  });
}

test('identical simulation result regardless of frame rate (determinism of step count)', () => {
  const a = simulate(30, 5).ticks;
  const b = simulate(144, 5).ticks;
  assert.ok(Math.abs(a - b) <= 1);
});

test('long hitch is clamped, no spiral of death', () => {
  let ticks = 0;
  const loop = new FixedStepLoop({ step: 1 / 120, maxFrameTime: 0.25, maxSubSteps: 10, onStep: () => ticks++ });
  loop.advance(5);
  assert.ok(ticks <= 10);
  assert.ok(loop.droppedTime > 0);
  assert.ok(loop.accumulator < loop.step);
});

test('NaN and negative frame times advance nothing', () => {
  let ticks = 0;
  const loop = new FixedStepLoop({ step: 1 / 60, onStep: () => ticks++ });
  loop.advance(NaN);
  loop.advance(-1);
  assert.equal(ticks, 0);
  assert.equal(loop.simTime, 0);
});

test('non-finite frame time (Infinity) is ignored and leaves state finite', () => {
  let ticks = 0;
  const loop = new FixedStepLoop({ step: 1 / 60, maxFrameTime: 0.1, maxSubSteps: 100, onStep: () => ticks++ });
  loop.advance(Infinity);
  // Infinity is not finite -> treated as 0, so nothing runs and no NaN leaks into state.
  assert.equal(ticks, 0);
  assert.ok(Number.isFinite(loop.accumulator));
});

test('constructor validates arguments', () => {
  assert.throws(() => new FixedStepLoop({ step: 0, onStep() {} }), RangeError);
  assert.throws(() => new FixedStepLoop({ step: 1 / 60 }), TypeError);
});
