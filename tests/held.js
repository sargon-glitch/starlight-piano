'use strict';
const assert = require('node:assert/strict');
const { keyboard } = require('../scripts/keyboard');
const { createRig } = require('../scripts/crystal-pose');
const data = require(process.argv[2]);
const rig = createRig(data, keyboard(data, 1));
const [thumb, little] = data.events;
const hand = (t) => rig.sample(t)[0].fingers;
assert.equal(hand(0)[0].pitch, thumb.pitch);
assert.equal(hand(little.start)[4].pitch, little.pitch);
if (Math.abs(thumb.pitch - little.pitch) > 12) {
  // A two-octave leap must release the original note despite its long tail.
  assert.equal(hand(little.start)[0].pitch, null);
} else {
  const [x, y] = hand(0)[0].path.at(-1);
  for (let i = 0; i / data.fps < thumb.end; i++) {
    const f = hand(i / data.fps)[0];
    assert.equal(f.pitch, thumb.pitch);
    const [tx, ty] = f.path.at(-1);
    assert(Math.hypot(tx - x, ty - y) < 1e-9, 'held thumb moved off its contact point');
  }
  assert.equal(hand(thumb.end)[0].pitch, null);
}
