'use strict';
const assert = require('node:assert/strict');
const { keyboard } = require('../scripts/keyboard');
const { buildCrystal } = require('../scripts/crystal');
const { PHALANGES } = require('../scripts/crystal-pose');
const data = require(process.argv[2]);
assert.deepEqual(
  PHALANGES.map((lengths) => lengths.length),
  [2, 3, 3, 3, 3],
);
// A compact excerpt and a score spanning more keys use different
// hand-to-key ratios. Check both at the actual onset and between frames.
for (const view of [data, { ...data, first: 20, count: 35 }]) {
  const p = buildCrystal(view, keyboard(view, 1), 1);
  assert.equal(data.events.filter((e) => e.finger === 1).length, 8);
  for (const event of data.events) {
    if (event.finger !== 1) continue;
    const arm = p.sample(event.start).find((h) => h.hand === event.hand);
    const thumb = arm.fingers[0];
    const [root, joint, tip] = thumb.path.slice(2);
    assert.equal(thumb.pitch, event.pitch);
    assert((tip[0] - joint[0]) * arm.dir > 0.07 * arm.s, 'thumb tip should turn inward');
    assert((root[0] - joint[0]) * arm.dir > 0.3 * arm.s, 'thumb knuckle should clear the palm');
    assert(tip[3] > arm.fingers[1].path.at(-1)[3], 'thumb pad too thin');
  }
  // Check unpressed and pressed fingers between frame times as well.
  for (let n = 0; n < data.frames; n += 3) {
    for (const arm of p.sample((n + 0.14) / data.fps)) {
      for (const f of arm.fingers) {
        const lengths = PHALANGES[f.j];
        const chain = f.path.slice(-1 - lengths.length);
        for (const [k, length] of lengths.entries()) {
          const [x, y, z] = chain[k],
            [a, b, c] = chain[k + 1];
          assert(Math.abs(Math.hypot(x - a, y - b, z - c) / arm.s - length) < 1e-10);
        }
      }
    }
  }
}
