// Inspect generated geometry in the same 1280 x 720 logical coordinates as
// the stage. This is a projection check, not a 3D motion-capture measurement.
'use strict';
const fs = require('node:fs');
const { keyboard, coord, black } = require('./keyboard');
const { buildCrystal } = require('./crystal');
const { PHALANGES } = require('./crystal-pose');
const { project } = require('./piano-camera');

// Group from the first attack per hand as in fingering.solve_hand, before
// clipping the timeline or discarding notes that could not get a finger.
function wideChords(events, start, end) {
  const latest = {},
    groups = [],
    examples = [];
  for (const n of events) {
    let group = latest[n.hand];
    if (!group || n.start - group[0].start > 0.025) {
      latest[n.hand] = group = [];
      groups.push(group);
    }
    group.push(n);
  }
  let count = 0;
  for (const group of groups) {
    if (group.length < 2 || !group.some((n) => n.start < end && n.end > start)) continue;
    const pitches = group.map((n) => n.pitch).sort((a, b) => a - b);
    const span = pitches.at(-1) - pitches[0];
    if (span <= 12) continue;
    count++;
    if (examples.length < 12)
      examples.push({ time: group[0].start, hand: group[0].hand, pitches, span });
  }
  return { count, examples };
}

function inspect(data) {
  if (data.keyboardSource || data.hands === 'simple' || !data.wrists)
    throw new Error('Pass a crystal-hand timeline with generated fingerings.');
  const board = keyboard(data, 1);
  const { sample, camera } = buildCrystal(data, board, 1);
  const motion = {};
  const ranges = {};
  let clipped = 0;
  const bones = { samples: 0, onsetSamples: 0, maxRelativeError: 0 };
  // The palm-to-knuckle segments are left out of the phalanx check, yet the
  // pose drags a knuckle out of the palm when a fingertip is out of reach.
  // Resting metacarpals are ~0.45 s (thumb) and ~0.74-0.78 s (digits 2-5).
  const metacarpal = {
    samples: 0,
    onsetSamples: 0,
    maxLength: 0,
    peakTime: null,
    peakFinger: null,
    review: 1.2,
    limit: 1.25,
  };
  const writtenFingering = { marked: 0, conflicts: 0 };
  const issues = [];
  let attacks = 0,
    missing = 0,
    contacts = 0,
    attackContacts = 0,
    clippedAttackContacts = 0,
    error = 0,
    crowded = 0,
    peak = 0,
    peakTime = 0;
  // Follow two fixed points on the keyboard. They reveal a change in
  // apparent speed during a zoom even when the camera centre is still.
  const trackers = [240, 1040].map((x) => ({ x, previous: null, velocity: null }));
  let maxSpeedChange = 0,
    peakCameraTime = null;
  let last;
  const start = data.start || 0;
  const end = start + data.frames / data.fps;
  const record = (time, issue) => {
    if (issues.length < 12 && !issues.some(([, text]) => text === issue))
      issues.push([+time.toFixed(6), issue]);
  };
  function checkGeometry(arm, t, view, onset) {
    const counter = onset ? 'onsetSamples' : 'samples';
    let clip = false;
    for (const f of arm.fingers) {
      if (f.path.some((p) => p.some((k) => !Number.isFinite(k))))
        throw new Error('Non-finite finger geometry at ' + t);
      // Exclude the palm patch and thumb metacarpal. Check all moving
      // and idle phalanges in 3D, before perspective and camera motion.
      const lengths = PHALANGES[f.j];
      for (const [k, length] of lengths.entries()) {
        const joint = f.path.length - lengths.length - 1 + k;
        const a = f.path[joint],
          b = f.path[joint + 1];
        const actual = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
        const deviation = Math.abs(actual / (arm.s * length) - 1);
        bones[counter]++;
        bones.maxRelativeError = Math.max(bones.maxRelativeError, deviation);
        if (deviation > 1e-9) record(t, 'check phalanx length ' + arm.hand + (f.j + 1));
      }
      // Thumb metacarpal runs from its base to the knuckle; the other
      // metacarpals run from the palm edge to the knuckle.
      const [root, knuckle] = f.j ? [f.path[0], f.path[1]] : [f.path[1], f.path[2]];
      const length =
        Math.hypot(knuckle[0] - root[0], knuckle[1] - root[1], knuckle[2] - root[2]) / arm.s;
      metacarpal[counter]++;
      if (length > metacarpal.maxLength) {
        metacarpal.maxLength = length;
        metacarpal.peakTime = +t.toFixed(6);
        metacarpal.peakFinger = arm.hand + (f.j + 1);
      }
      if (f.pitch === null || (onset && f.down !== t)) continue;
      if (onset) attackContacts++;
      else contacts++;
      const [x, y] = f.path.at(-1);
      const center = board.x(coord(f.pitch), (y * 276) / 216);
      const [sx, sy] = project(view, x, y);
      const [cx, cy] = project(view, center, y);
      const deviation = Math.hypot(sx - cx, sy - cy);
      if (sx < 0 || sx >= 1280 || sy < 0 || sy >= 276) {
        clip = true;
        if (onset) {
          clippedAttackContacts++;
          record(t, 'attack outside camera');
        }
      }
      error = Math.max(error, deviation);
      if (
        deviation > 0.05 ||
        x < 0 ||
        x > 1280 ||
        (black(f.pitch) ? y < 15 || y > 126 : y < 128 || y > 216)
      )
        record(t, 'check key ' + f.pitch);
    }
    return clip;
  }

  // plan() sorts by start. Check both hands once per distinct onset, even
  // for notes that begin and end between two rendered frames.
  let onsetTime, onsetArms;
  for (const n of data.events) {
    if (n.start < start || n.start >= end) continue;
    if (onsetTime !== n.start) {
      onsetTime = n.start;
      onsetArms = sample(onsetTime);
      const view = camera(onsetTime);
      for (const arm of onsetArms) checkGeometry(arm, onsetTime, view, true);
    }
    attacks++;
    if (n.writtenFinger != null) {
      writtenFingering.marked++;
      if (n.finger !== n.writtenFinger) {
        writtenFingering.conflicts++;
        record(n.start, 'check written fingering ' + n.hand + ' ' + n.pitch);
      }
    }
    const arm = onsetArms.find((a) => a.hand === n.hand);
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
    for (const marker of trackers) {
      const point = project(view, marker.x, 92);
      if (marker.previous) {
        const velocity = point.map((a, j) => a - marker.previous[j]);
        if (marker.velocity) {
          const change = Math.hypot(
            velocity[0] - marker.velocity[0],
            velocity[1] - marker.velocity[1],
          );
          if (change > maxSpeedChange) {
            maxSpeedChange = change;
            peakCameraTime = +(t - 1 / data.fps).toFixed(3);
          }
        }
        marker.velocity = velocity;
      }
      marker.previous = point;
    }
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
      if (checkGeometry(arm, t, view, false)) clip = true;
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
  if (metacarpal.maxLength > metacarpal.review) {
    const level = metacarpal.maxLength > metacarpal.limit ? 'check' : 'review';
    record(metacarpal.peakTime, level + ' metacarpal stretch ' + metacarpal.peakFinger);
  }
  if (peak > 80) record(peakTime, 'review fast wrist leap');
  return {
    attacks,
    attackContacts,
    clippedAttackContacts,
    wideChords: wideChords(data.events, start, end),
    missing,
    bones,
    metacarpal: { ...metacarpal, maxLength: +metacarpal.maxLength.toFixed(4) },
    writtenFingering,
    contactFramesByFinger: contacts,
    maxProjectedKeyErrorPx: +error.toFixed(4),
    thumbProximityFrames: crowded,
    peakWristKeysPerSecond: +peak.toFixed(2),
    peakTime: +peakTime.toFixed(3),
    clippedContactFrames: clipped,
    fps: data.fps,
    motion,
    camera: { peakAccelerationPxPerFrame2: +maxSpeedChange.toFixed(3), peakTime: peakCameraTime },
    issues,
  };
}

// A short sequence for checking the wrist before, at and after a shift.
// Use the same absolute frame times and key lights as the complete video.
function strip(data, requested, filename) {
  const { createCanvas } = require('@napi-rs/canvas');
  const { fps, frames } = data,
    start = data.start || 0;
  const center = Math.min(frames - 1, Math.round((requested - start) * fps));
  if (!Number.isFinite(requested) || requested < start || requested >= start + frames / fps)
    throw new Error(
      'Choose a time within the rendered interval, in seconds from the original recording.',
    );
  if (!/\.png$/i.test(filename)) throw new Error('The inspection strip requires a .png filename.');
  const stride = Math.min(Math.round(0.135 * fps), Math.floor((frames - 1) / 2));
  // Keep the requested sample in the strip even at the edge of an excerpt.
  const mid = center === 0 ? stride : center === frames - 1 ? center - stride : center;
  const indices = stride
    ? [Math.max(0, mid - stride), mid, Math.min(frames - 1, mid + stride)]
    : Array.from({ length: frames }, (_, i) => i);
  const player = buildCrystal(data, keyboard(data, 1), 1);
  const height = 322,
    picture = createCanvas(1280, height * indices.length);
  const ctx = picture.getContext('2d');
  const times = [];
  indices.forEach((index, row) => {
    const t = start + index / fps;
    times.push(+t.toFixed(4));
    const held = data.events.filter((e) => e.start <= t && (e.end > t || t - e.start < 1 / fps));
    ctx.save();
    ctx.translate(0, height * row);
    ctx.fillStyle = '#0b1125';
    ctx.fillRect(0, 0, 1280, 46);
    ctx.fillStyle = index === center ? '#ffce88' : '#b8d8ff';
    ctx.fillRect(0, 0, 5, 46);
    ctx.font = 'bold 21px sans-serif';
    ctx.fillText(t.toFixed(3) + ' s', 26, 31);
    ctx.textAlign = 'right';
    ctx.font = '17px sans-serif';
    ctx.fillText('FRAME   ' + (index + 1) + '   /   ' + fps + ' fps', 1254, 30);
    ctx.translate(0, 46);
    player.show(ctx, t, held);
    ctx.restore();
  });
  fs.writeFileSync(filename, picture.toBuffer('image/png'), { flag: 'wx' });
  return times;
}

if (require.main === module) {
  const [file, ...args] = process.argv.slice(2);
  if (!file || (args.length && (args[0] !== '--strip' || ![2, 3].includes(args.length)))) {
    throw new Error(
      'Usage: node scripts/check-hands.js timeline.json [--strip motion.png [seconds]]',
    );
  }
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  const result = inspect(data);
  if (args.length) {
    const t = args.length === 3 ? Number(args[2]) : result.peakTime || data.start || 0;
    result.stripTimes = strip(data, t, args[1]);
  }
  console.log(JSON.stringify(result, null, 2));
}
module.exports = { inspect };
