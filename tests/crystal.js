'use strict';
const assert = require('node:assert/strict');
const { createCanvas } = require('@napi-rs/canvas');
const { keyboard, coord } = require('../scripts/keyboard');
const { buildCrystal } = require('../scripts/crystal');
const { inspect } = require('../scripts/check-hands');
const piece = require(process.argv[2]);
const report = inspect(piece);
assert.equal(report.missing, 0);
assert.equal(report.attacks, piece.events.length);
assert.equal(report.maxProjectedKeyErrorPx, 0);
assert.equal(report.thumbProximityFrames, 0);
assert(report.contactFramesByFinger > 0);
const board = keyboard(piece, 1);
const player = buildCrystal(piece, board, 1);
const at = player.sample(0.13);
for (const h of at) {
  assert.equal(h.fingers.length, 5);
  for (const f of h.fingers) {
    const [, root, pip, , tip] = f.path;
    if (f.j > 0) {
      assert(pip[1] < root[1]);
      assert(pip[1] < tip[1]);
    }
  }
}
const oct = piece.events.find((n) => n.pitch === 63 && n.hand === 'R');
if (!oct) {
  // Lookahead should not alter the pose when seeking backwards.
  player.sample(4.9);
  assert.deepEqual(at, player.sample(0.13));
  process.exit(0);
}
assert.equal(oct.finger, 1);
const right = (t) => player.sample(t).find((h) => h.hand === 'R');
function sampleAt(t) {
  const hand = right(t);
  for (const [index, pitch] of [
    [0, 63],
    [4, 75],
  ]) {
    const f = hand.fingers[index];
    assert.equal(f.pitch, pitch);
    const [x, y] = f.path.at(-1);
    assert(Math.abs(x - board.x(coord(pitch), (y * 276) / 216)) < 0.001);
    assert(y >= 17 && y < 125);
  }
}
sampleAt(oct.start);
sampleAt(oct.start + 0.23);
const gap = right(0.704).fingers[0];
assert.equal(gap.pitch, null);
assert(gap.path.at(-1)[2] > right(0.19).fingers[0].path.at(-1)[2]);
sampleAt(0.75);
assert.deepEqual(at, player.sample(0.13));
const output = [];
for (const ratio of [1, 1.5]) {
  const w = 1280 * ratio,
    h = 276 * ratio;
  const c = createCanvas(w, h).getContext('2d');
  const p = buildCrystal(piece, keyboard(piece, ratio), ratio);
  const time = 0.26;
  c.scale(ratio, ratio);
  p.show(
    c,
    time,
    piece.events.filter((n) => n.start <= time && n.end > time),
  );
  const frame = c.getImageData(0, 0, w, h).data;
  const change = [];
  for (const arm of p.sample(time)) {
    let high = 0;
    for (let y = 35; y < 220; y++)
      for (let x = Math.round(arm.px - 2.5 * arm.s); x < arm.px + 2.5 * arm.s; x++) {
        const i = 4 * (Math.round(y * ratio) * w + Math.round(x * ratio));
        const diff = frame[i] - frame[i + 2];
        if (arm.hand === 'L' ? diff > 35 : diff < -48) high++;
      }
    change.push(high);
    assert(high > 180, 'Missing warm / violet reflections at ' + ratio);
  }
  output.push(change);
}
// A double-applied output scale moves the hands out of frame at 1080p.
for (const i of [0, 1]) assert(Math.abs(output[1][i] / output[0][i] - 1) < 0.2);
