'use strict';
const assert = require('node:assert/strict');
const { keyboard } = require('../scripts/keyboard');
const { buildCrystal, glassSurface } = require('../scripts/crystal');
const piece = require(process.argv[2]);

// Measure only the depth and reflection layers. Key light and electrical
// effects can otherwise hide a sharp ridge where the thumb joins the palm.
for (const ratio of [1, 1.5]) {
  const w = 1280 * ratio,
    h = 276 * ratio;
  const depth = new Float32Array(w * h),
    glints = new Float32Array(w * h),
    scratch = new Float32Array(w * h);
  const read = (layer, x, y) => layer[Math.round(x * ratio) + Math.round(y * ratio) * w];
  const ringPeak = (finger) => {
    const [x, y, , r] = finger.path[2];
    let peak = 0;
    for (let i = -Math.floor(r); i <= r; i++)
      for (let j = -Math.floor(r); j <= r; j++) peak = Math.max(peak, read(glints, x + i, y + j));
    return peak;
  };
  const rig = buildCrystal(piece, keyboard(piece, ratio), ratio);
  for (const t of [0.075, 0.575]) {
    for (const arm of rig.sample(t)) {
      const [thumb, index] = arm.fingers;
      const saved = structuredClone(thumb.path);
      glassSurface(arm, ratio, depth, scratch, glints, w, h);
      assert.deepEqual(thumb.path, saved, 'surface shaping changed joint positions');
      assert.equal(ringPeak(thumb), 0, 'thumb root has an artificial rim');
      assert(ringPeak(index) > 0, 'other knuckles lost their reflections');
      const [x, y] = thumb.path[2];
      let previous;
      for (let i = -10; i <= 10; i++) {
        const h = read(depth, x - arm.dir * i * arm.s * 0.04, y) / (arm.s * ratio);
        assert(Math.abs(h) < 2, 'gap in the thumb web');
        if (previous !== undefined)
          assert(Math.abs(previous - h) < 0.09, 'abrupt ridge at the thumb joint');
        previous = h;
      }
    }
  }
}
