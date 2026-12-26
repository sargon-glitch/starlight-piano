// Synthetic timing fixtures. Exercise the actual renderer projection, including
// shutter samples that do not fall on the video frame grid.
'use strict';
const assert = require('node:assert/strict');
const { keyboard } = require('../scripts/keyboard');
const { buildCrystal } = require('../scripts/crystal');
const { inspect } = require('../scripts/check-hands');
const cases = require(process.argv[2]);
const player = (d) => buildCrystal(d, keyboard(d, 1), 1);

function continuous(p, t) {
  const left = p.sample(t - 1e-6),
    right = p.sample(t + 1e-6);
  for (const [i, arm] of left.entries()) {
    assert(Math.abs(arm.px - right[i].px) < 0.1, 'palm jumped at ' + t);
    for (const f of arm.fingers) {
      const g = right[i].fingers[f.j];
      assert(Math.hypot(f.x - g.x, f.y - g.y) < 0.1, 'tip jumped at ' + t);
    }
  }
}

for (const data of cases.octaves) {
  const p = player(data);
  const [a, b] = data.events;
  for (const t of [a.start, a.end]) continuous(p, t);
  const fingers = p.sample(a.start)[0].fingers;
  for (const e of [a, b]) assert.equal(fingers[e.finger - 1].pitch, e.pitch);
  const d = inspect(data);
  assert.equal(d.wideChords.count, 0);
  assert(d.metacarpal.maxLength < 1);
}

for (const data of cases.leaps) {
  const saved = JSON.stringify(data);
  const p = player(data);
  const low = player({ ...data, fps: 30, frames: Math.ceil(data.frames / 2) });
  const d = inspect(data);
  assert.equal(d.attacks, 8);
  assert.equal(d.attackContacts, d.attacks);
  assert.equal(d.clippedAttackContacts + d.clippedContactFrames + d.missing, 0);
  assert.equal(d.maxProjectedKeyErrorPx, 0);
  assert.equal(d.metacarpal.onsetSamples, 40);
  assert(d.metacarpal.maxLength < 1);
  // The 240 Hz correction produced >290 px/frame² for the left-hand case.
  assert(d.motion[data.events[0].hand].palmPeakAccelerationPxPerFrame2 < 210);
  assert(d.peakWristKeysPerSecond < 230);
  assert(d.issues.some(([, msg]) => msg === 'review fast wrist leap'));
  for (const e of data.events) {
    continuous(p, e.start);
    const at = p.sample(e.start);
    assert.equal(at[0].fingers[e.finger - 1].pitch, e.pitch);
    assert.deepEqual(low.sample(e.start), at);
    p.sample(e.end + 0.1);
    assert.deepEqual(p.sample(e.start), at);
  }
  assert.equal(JSON.stringify(data), saved);
}

// This entire chord occurs between frames. The attack audit must still see it.
const short = inspect(cases.short);
assert.equal(short.contactFramesByFinger, 0);
assert.equal(short.attackContacts, 3);
assert.equal(short.metacarpal.onsetSamples, 10);
assert.equal(short.bones.onsetSamples, 28);
assert.equal(short.maxProjectedKeyErrorPx, 0);
assert(short.bones.maxRelativeError < 1e-9);

// Report the original span, including the pitch that could not be assigned.
const wide = inspect(cases.wide);
assert.equal(wide.missing, 1);
assert.deepEqual(wide.wideChords, {
  count: 1,
  examples: [{ time: 0.201, hand: 'L', pitches: [40, 60], span: 20 }],
});
const ninth = inspect(cases.ninth);
assert.equal(ninth.wideChords.count, 1);
assert(ninth.metacarpal.maxLength < ninth.metacarpal.review);
assert.equal(ninth.missing, 0);
const over = inspect(cases.over);
assert(over.metacarpal.maxLength > over.metacarpal.limit);
assert.equal(over.issues.filter(([, msg]) => msg.startsWith('check metacarpal stretch')).length, 1);
