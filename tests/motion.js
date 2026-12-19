'use strict';
const assert = require('node:assert/strict');
const { createCanvas } = require('@napi-rs/canvas');
const { keyboard } = require('../scripts/keyboard');
const { buildCrystal } = require('../scripts/crystal');
const { motionCurve } = require('../scripts/phrasing');
const { cameraFor, project, DEPTH } = require('../scripts/piano-camera');
const { inspect } = require('../scripts/check-hands');
const piece = require(process.argv[2]);
const make = (data) => buildCrystal(data, keyboard(data, 1), 1);

// Constant acceleration is in the null space of the third-difference penalty.
const parabola = Array.from({ length: 64 }, (_, i) => 0.04 * i * i - 1.5 * i + 45);
const solved = motionCurve(parabola, 0.067);
solved.forEach((v, i) => assert(Math.abs(v - parabola[i]) < 1e-6));
const d = inspect(piece);
assert.equal(d.clippedContactFrames, 0);
assert(d.camera.peakAccelerationPxPerFrame2 > 0 && d.camera.peakAccelerationPxPerFrame2 < 0.65);
assert.deepEqual(inspect({ ...piece, steady: true }).camera, {
  peakAccelerationPxPerFrame2: 0,
  peakTime: null,
});
assert.equal(d.missing, 0);
assert.equal(d.maxProjectedKeyErrorPx, 0);
for (const range of Object.values(d.motion)) {
  assert(range.wristRelativeYRangePx > 8, 'wrist frozen relative to palm');
  assert(range.palmJerkRmsPxPerFrame3 < 0.36, 'a discontinuity in the palm trajectory');
}
const p = make(piece);
const locked = make({ ...piece, steady: true, current: false });
const low = make({
  ...piece,
  fps: 30,
  frames: piece.frames / 2,
  duration: piece.frames / piece.fps,
});
let minPan = Infinity,
  maxPan = -Infinity,
  last = null;
for (let i = 0; i < piece.frames; i++) {
  const t = i / piece.fps;
  const v = p.camera(t);
  minPan = Math.min(v.dx, minPan);
  maxPan = Math.max(v.dx, maxPan);
  assert(Math.abs(v.roll) <= 0.0081);
  if (last) assert(Math.abs(v.dx - last.dx) < 3, 'pan jump');
  last = v;
  // The overscanned image must cover all four edges even during banking.
  for (const x of [0, 1280])
    for (const y of [0, DEPTH]) {
      const [a, b] = project(v, x, y);
      assert(x === 0 ? a <= 0 : a >= 1280);
      assert(y === 0 ? b <= 0 : b >= 276);
    }
  if (i % 31 === 0) {
    assert.deepEqual(locked.camera(t), locked.camera(0));
    assert.deepEqual(locked.sample(t), p.sample(t));
    assert.deepEqual(low.sample(t), p.sample(t));
    assert.deepEqual(low.camera(t), v);
  }
}
assert(maxPan - minPan > 3, 'stationary camera');
const first = piece.events[0],
  time = first.start + 0.127;
const quiet = make({ ...piece, current: false });
function image(player, t) {
  const c = createCanvas(1280, 276).getContext('2d');
  player.show(
    c,
    t,
    piece.events.filter((e) => e.start <= t && e.end > t),
  );
  return Buffer.from(c.getImageData(0, 0, 1280, 276).data);
}
const pulse = image(p, time),
  muted = image(quiet, time);
let delta = 0;
for (let i = 0; i < pulse.length; i += 4) if (Math.abs(pulse[i] - muted[i]) > 14) delta++;
assert(delta > 36, 'missing attack current');
assert(delta < 14000, 'current covered unrelated keys');
assert(image(p, first.start - 0.02).equals(image(quiet, first.start - 0.02)), 'early spark');
image(p, d.peakTime);
assert(pulse.equals(image(p, time)), 'shutter or lighting depends on history');

// Exercise the lateral stop for a wide keyboard with fast contrary motion.
// Bound the change in pan velocity, even as framing runs out of overscan.
const hands = [-1, 1].map((side) => ({
  plan(t) {
    return {
      px: 640 + 230 * Math.cos(2 * t) + side * (246 + 122 * Math.sin(2 * t)),
      attack: 0,
      flex: 0,
    };
  },
}));
const wide = cameraFor(hands, { duration: 6.4, count: 35 });
let previous,
  previousSpeed,
  excursion = 0;
for (let i = 0; i < 384; i++) {
  const v = wide(i / 60);
  const speed = v.dx - previous;
  if (i > 1) assert(Math.abs(speed - previousSpeed) < 1.7, 'abrupt stop during camera move');
  previousSpeed = speed;
  previous = v.dx;
  excursion = Math.max(excursion, Math.abs(v.dx));
  for (const x of [0, 1280])
    for (const y of [0, DEPTH]) {
      const [a, b] = project(v, x, y);
      assert(x === 0 ? a <= 0 : a >= 1280);
      assert(y === 0 ? b <= 0 : b >= 276);
    }
}
assert(excursion > 200, 'wide framing no longer follows the hands');
