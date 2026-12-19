// Inspect generated geometry in the same 1280 x 720 logical coordinates as
// the stage. This is a projection check, not a 3D motion-capture measurement.
'use strict';
const fs = require('node:fs');
const { keyboard, coord, black } = require('./keyboard');
const { buildCrystal } = require('./crystal');
const { project } = require('./piano-camera');

function inspect(data) {
  if (data.keyboardSource || data.hands === 'simple' || !data.wrists)
    throw new Error('Pass a crystal-hand timeline with generated fingerings.');
  const board = keyboard(data, 1);
  const { sample, camera } = buildCrystal(data, board, 1);
  const motion = {};
  const ranges = {};
  let clipped = 0;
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
    const view = camera(t);
    let clip = false;
    for (const [index, arm] of arms.entries()) {
      const range = (ranges[arm.hand] ??= {
        min: Infinity,
        max: -Infinity,
        points: [],
        squaredJerk: 0,
        count: 0,
        peakAcceleration: 0,
      });
      range.min = Math.min(range.min, arm.wristY);
      range.max = Math.max(range.max, arm.wristY);
      // Measure the palm before camera motion. Differences are per frame, so
      // compare the same time span, key range and frame rate across versions.
      const pts = range.points;
      pts.unshift(arm);
      if (pts.length >= 3) {
        const accel = (k) => arm[k] - 2 * pts[1][k] + pts[2][k];
        range.peakAcceleration = Math.max(
          range.peakAcceleration,
          Math.hypot(accel('px'), accel('py')),
        );
      }
      if (pts.length === 4) {
        const jerk = (k) => arm[k] - 3 * pts[1][k] + 3 * pts[2][k] - pts[3][k];
        range.squaredJerk += jerk('px') ** 2 + jerk('py') ** 2;
        range.count++;
        pts.pop();
      }
      if (last) {
        const prev = last[index];
        const speed =
          (Math.hypot(
            arm.px + arm.wristX - prev.px - prev.wristX,
            arm.py + arm.wristY - prev.py - prev.wristY,
          ) *
            data.fps) /
          board.width;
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
        const [sx, sy] = project(view, x, y);
        const [cx, cy] = project(view, center, y);
        const deviation = Math.hypot(sx - cx, sy - cy);
        if (sx < 0 || sx >= 1280 || sy < 0 || sy >= 276) clip = true;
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
    if (clip) {
      if (!clipped) record(t, 'pressed fingertip outside camera');
      clipped++;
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
  for (const [hand, r] of Object.entries(ranges)) {
    motion[hand] = {
      wristRelativeYRangePx: +(r.max - r.min).toFixed(2),
      palmPeakAccelerationPxPerFrame2: +r.peakAcceleration.toFixed(3),
      palmJerkRmsPxPerFrame3: +Math.sqrt(r.squaredJerk / Math.max(1, r.count)).toFixed(3),
    };
  }
  return {
    attacks,
    missing,
    contactFramesByFinger: contacts,
    maxProjectedKeyErrorPx: +error.toFixed(4),
    thumbProximityFrames: crowded,
    peakWristKeysPerSecond: +peak.toFixed(2),
    peakTime: +peakTime.toFixed(3),
    clippedContactFrames: clipped,
    fps: data.fps,
    motion,
    issues,
  };
}
if (require.main === module) {
  const result = inspect(JSON.parse(fs.readFileSync(process.argv[2], 'utf8')));
  console.log(JSON.stringify(result, null, 2));
}
module.exports = { inspect };
