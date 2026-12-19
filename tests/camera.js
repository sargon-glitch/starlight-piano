'use strict';
const assert = require('node:assert/strict');
const { camera } = require('../scripts/floating');
const data = require(process.argv[2]);
const { notes, width } = data.ribbon;
const x = camera(notes, data.duration, data.fps, width);
let last = x(0);
for (let i = 0; i <= data.duration * data.fps; i++) {
  const now = x(i / data.fps);
  assert(Number.isFinite(now));
  assert(now >= last - 0.00001, 'camera moved backwards');
  assert(now - last < 22, 'camera jumped');
  last = now;
}
assert(last > x(0) + 100);
for (const n of notes) {
  const projected = 1.13 * (n[2] - x(n[0])) - 0.18 * (n[3] - 98);
  assert(projected >= 20 && projected < 1260, 'active note outside frame');
}
