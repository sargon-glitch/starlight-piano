// Inspect generated geometry in the same 1280 x 720 logical coordinates as
// the stage. This is a projection check, not a 3D motion-capture measurement.
'use strict';
const fs = require('node:fs');
const { keyboard, coord, black } = require('./keyboard');
const { buildCrystal } = require('./crystal');

function inspect(data) {
  if (data.keyboardSource || data.hands === 'simple' || !data.wrists)
    throw new Error('Pass a crystal-hand timeline with generated fingerings.');
  const board = keyboard(data, 1);
  const { sample } = buildCrystal(data, board, 1);
  const issues = [];
  let attacks = 0,
    missing = 0,
    contacts = 0,
    error = 0,
    crowded = 0,
    peak = 0,
    peakTime = 0;
  let last;
  const start = data.start || 0;
  const record = (time, issue) => {
    if (issues.length < 12) issues.push([+time.toFixed(4), issue]);
  };
  for (const n of data.events) {
    if (n.start < start || n.start >= start + data.frames / data.fps) continue;
    attacks++;
    const arm = sample(n.start).find((a) => a.hand === n.hand);
    const finger = arm?.fingers[n.finger - 1];
    if (!finger || finger.pitch !== n.pitch || finger.down !== n.start) {
      missing++;
      record(n.start, 'unassigned attack ' + n.hand + ' ' + n.pitch);
    }
  }
  for (let i = 0; i < data.frames; i++) {
    const t = start + i / data.fps,
      arms = sample(t);
    for (const [index, arm] of arms.entries()) {
      if (last) {
        const prev = last[index];
        const speed = (Math.hypot(arm.px - prev.px, arm.py - prev.py) * data.fps) / board.width;
        if (speed > peak) {
          peak = speed;
          peakTime = t;
        }
      }
      for (const f of arm.fingers) {
        if (f.path.some((p) => p.some((k) => !Number.isFinite(k))))
          throw new Error('Non-finite finger geometry at ' + t);
        if (f.pitch === null) continue;
        contacts++;
        const [x, y] = f.path.at(-1);
        const center = board.x(coord(f.pitch), (y * 276) / 216);
        const deviation = Math.abs(x - center);
        error = Math.max(error, deviation);
        if (
          deviation > 0.05 ||
          x < 0 ||
          x > 1280 ||
          (black(f.pitch) ? y < 15 || y > 126 : y < 128 || y > 216)
        )
          record(t, 'check key ' + f.pitch);
      }
    }
    if (arms.length === 2) {
      const [a, b] = arms.map((h) => h.fingers[0].path.at(-1));
      if (Math.hypot(a[0] - b[0], a[1] - b[1]) < a[3] + b[3]) {
        if (!crowded) record(t, 'review thumb proximity in projection');
        crowded++;
      }
    }
    last = arms;
  }
  return {
    attacks,
    missing,
    contactFramesByFinger: contacts,
    maxProjectedKeyErrorPx: +error.toFixed(4),
    thumbProximityFrames: crowded,
    peakWristKeysPerSecond: +peak.toFixed(2),
    peakTime: +peakTime.toFixed(3),
    issues,
  };
}
if (require.main === module) {
  const result = inspect(JSON.parse(fs.readFileSync(process.argv[2], 'utf8')));
  console.log(JSON.stringify(result, null, 2));
}
module.exports = { inspect };
