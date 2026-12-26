// The same mirrored hand in every shot. Screen x is along the keyboard, y is
// toward the player and z is toward the camera. Geometry is in white-key units.
'use strict';
const { planArm } = require('./phrasing');
const { black, coord } = require('./keyboard');
const { upper } = require('./hands');
const { abs, min, max, sin, PI } = Math;
const sat = (x) => max(0, min(1, x));
const mix = (a, b, k) => a + (b - a) * k;
function smooth(t) {
  t = sat(t);
  return t * t * (3 - 2 * t);
}
// Zero velocity and acceleration at both ends of a point-to-point reach.
function reachCurve(t) {
  t = sat(t);
  return t * t * t * (10 + t * (-15 + 6 * t));
}
const model = Object.freeze({
  // First metacarpal, then index through little finger.
  roots: [
    [-1.057, 0.976],
    [-1.138, 0.061],
    [-0.313, -0.052],
    [0.524, 0.022],
    [1.236, 0.26],
  ],
  fan: [-2.475, -1.05, -0.121, 0.904, 2.07],
  curl: [0.22, -0.364, -0.59, -0.357, 0.06],
  thickness: [1.028, 0.952, 0.966, 0.898, 0.767],
});
const travel = (dt, d) => min(0.418, 0.151 + 0.035 * d, (0.8 + 0.16 * smooth((d - 2) / 4)) * dt);

// C1 soft maximum for idle fingers coming into each other’s reach.
function positive(x, width) {
  return x > width ? x : x < -width ? 0 : (x + width) ** 2 / (4 * width);
}

function tracks(data, hand) {
  const path = data.wrists[hand];
  if (!path.length) return null;
  const dir = hand === 'R' ? 1 : -1;
  const digits = Array.from({ length: 5 }, () => []);
  for (const e of data.events) {
    if (e.hand !== hand || !e.finger) continue;
    const list = digits[e.finger - 1];
    // Legato and sustain can outlast the physical contact. Only shorten the
    // motion track. Preserve original key lights, pedal, audio and score.
    let off = e.end;
    // In white-key units the neutral digits span -2 to +2. Allow a
    // little over an octave across the outer pair when fully open.
    const rest = dir * (e.finger - 3);
    const from = max(0, upper(path, e.start, 0) - 1);
    for (let k = from + 1; k < path.length && path[k][0] < off + 0.4; k++) {
      const [t, x] = path[k],
        [last, prior] = path[k - 1];
      // A reachable held key can anchor the hand while other fingers play.
      // Use the planner's 15 ms tolerance. Re-strikes still lift below.
      if (t + 0.015 < off && abs(coord(e.pitch) - x - rest) <= 1.75) continue;
      const d = abs(x - prior);
      const lead = travel(t - last, d) * smooth((d - 0.36) / 1.9);
      if (lead && t - lead < off) {
        off = min(off, max(e.start + 0.045, t - lead));
        break;
      }
    }
    const last = list.at(-1);
    if (last) {
      const distance = abs(coord(e.pitch) - coord(last.pitch));
      const free = distance === 0 ? 0.093 : min(0.302, 0.138 + 0.035 * distance);
      last.off = min(
        last.off,
        e.start - min(free, (distance === 0 ? 0.38 : 0.64) * (e.start - last.start)),
      );
    }
    list.push({ ...e, off, raised: black(e.pitch) });
  }
  return { hand, dir, curve: wristCurve(path, digits), digits };
}

// The DP wrist values are comfortable centers, not mandatory key contacts.
// Find the quietest path within the lateral reach of each voicing. This is a
// bounded tridiagonal least-squares problem on the *score*, ahead of playback.
function wristCurve(points, digits) {
  const controls = points.map(([t, x]) => ({
    t,
    x,
    rest: x,
    slack: 1.08,
    lo: Infinity,
    hi: -Infinity,
  }));
  for (const notes of digits)
    for (const e of notes) {
      const n = controls[max(0, upper(points, e.start, 0) - 1)];
      n.lo = min(n.lo, coord(e.pitch));
      n.hi = max(n.hi, coord(e.pitch));
      if (e.finger > 1 && e.finger < 5) n.slack = min(n.slack, 0.76);
    }
  for (const a of controls) {
    a.slack = min(a.slack, 1.13 - 0.9 * smooth((a.hi - a.lo - 1) / 6));
  }
  for (let pass = 0; pass < 10; pass++) {
    for (let i = 0; i < controls.length; i++) {
      const k = pass % 2 ? controls.length - i - 1 : i;
      const a = controls[k];
      let total = a.rest,
        weight = 1;
      for (const b of [controls[k - 1], controls[k + 1]]) {
        if (!b) continue;
        const w = min(2.2, 0.042 / (a.t - b.t) ** 2);
        total += w * b.x;
        weight += w;
      }
      a.x = max(a.rest - a.slack, min(a.rest + a.slack, total / weight));
    }
  }
  // Long rests provide time to settle. Join consecutive movements at a
  // shared velocity instead of stopping the wrist on every passing note.
  const knots = [];
  for (const a of controls) {
    const last = knots.at(-1);
    if (last) {
      const moving = min(0.45, 0.274 + 0.035 * abs(a.x - last.x));
      if (a.t - last.t > moving + 0.145) knots.push({ t: a.t - moving, x: last.x });
    }
    knots.push({ t: a.t, x: a.x });
  }
  for (let i = 0; i < knots.length; i++) {
    const a = knots[i - 1],
      b = knots[i],
      c = knots[i + 1];
    b.v = 0;
    if (!a || !c) continue;
    const before = (b.x - a.x) / (b.t - a.t),
      after = (c.x - b.x) / (c.t - b.t);
    if (before * after > 0) b.v = (2 * before * after) / (before + after);
  }
  return knots;
}

function position({ curve }, t) {
  const n = upper(curve, t, 't');
  if (!n || n === curve.length) return { x: curve[max(0, n - 1)].x, lift: 0, tilt: 0 };
  const a = curve[n - 1],
    b = curve[n],
    dt = b.t - a.t,
    u = sat((t - a.t) / dt);
  const x = mix(a.x, b.x, smooth(u)) + dt * u * (1 - u) * ((1 - u) * a.v - u * b.v);
  const speed =
    (6 * u * (1 - u) * (b.x - a.x)) / dt + (1 - u) * (1 - 3 * u) * a.v + u * (3 * u - 2) * b.v;
  return { x, lift: smooth(abs(speed) / 28), tilt: max(-1, min(1, speed / 28)) };
}

// Continuous anticipation and release envelopes, including a lift when
// re-striking the same key. Sampling depends only on the requested timestamp.
function gesture(notes, t, j, board, dir) {
  const i = upper(notes, t, 'start'),
    a = notes[i - 1],
    b = notes[i];
  const pressed = a && t < a.off;
  const gap = a && b ? b.start - a.off : Infinity;
  const after = a ? t - a.off : Infinity,
    before = b ? b.start - t : Infinity;
  const glide = gap <= 0.64 && !pressed;
  const repeat = glide && a.pitch === b.pitch;
  const u = glide ? sat(after / max(0.000001, gap)) : 0;
  const arc = glide ? sin(PI * u) ** 2 : 0;
  const decay = pressed ? 1 : a ? reachCurve(1 - after / 0.268) : 0;
  const lead = pressed || !b ? 0 : reachCurve(1 - before / 0.3);
  const w = glide ? 1 - (repeat ? 0.029 : 0.17) * arc * min(1, gap / 0.375) : decay + lead;
  const blend = glide ? mix(smooth(u), reachCurve(u), 0.57) : lead ? 1 : 0;
  const height = glide ? min(1, gap / 0.274) * (repeat ? 0.26 : 0.72) * arc : sin(PI * w);
  const focus = pressed
    ? 1
    : glide
      ? 1 - min(1, 0.26 + gap * 2) * arc
      : max(smooth(1 - after / 0.164), smooth(1 - before / 0.143));
  const age = a ? t - a.start : Infinity;
  const release = a ? smooth(1 - after / 0.125) : 0;
  const touch = a ? smooth((age + 0.01) / 0.026) * release : 0;
  const impulse = touch * Math.exp(-age / 0.172);
  const pre = b ? smooth(1 - before / 0.245) * smooth(before / 0.112) * smooth(after / 0.098) : 0;
  function point(e) {
    if (!e) return [0, 0, 0, 0];
    const y = e.raised ? [114, 103, 97, 105, 114][j] : [155, 163, 154, 163, 175][j];
    return [board.x(coord(e.pitch), y), y, e.raised ? 1 : 0, e.velocity / 127];
  }
  const p = point(a),
    q = point(b);
  const raised = mix(p[2], q[2], blend);
  // Refracted colour follows the audible attack, never the reach for it.

  return {
    j,
    dir,
    w,
    height,
    pre,
    age,
    impulse,
    touch,
    velocity: p[3],
    phase: a ? a.pitch * 0.713 + a.start * 7.31 : 0,
    x: mix(p[0], q[0], blend),
    y: mix(p[1], q[1], blend),
    raised,
    pitch: pressed ? a.pitch : null,
    down: pressed ? a.start : null,
    press: focus,
    energy: touch * (0.39 + 0.58 * p[3]) * (0.7 + 0.32 * Math.exp(-age / 0.105)),
  };
}

// Distances are measured in hand-local units, before camera projection.
// A thumb has two phalanges, the four longer digits three each.
const PHALANGES = Object.freeze(
  [
    [1.16, 0.945],
    [1.234, 0.862, 0.701],
    [1.336, 0.939, 0.745],
    [1.258, 0.888, 0.72],
    [1.138, 0.791, 0.668],
  ].map(Object.freeze),
);

// Solve the intersection of two spheres. Project the preferred bending
// direction onto the normal plane to select one point on the circle.
// At full extension the knuckle follows the reach instead of lengthening
// a phalanx or displacing a finger already on its key.
function hinge(base, tip, a, b, pole) {
  const diff = tip.map((t, k) => t - base[k]);
  const distance = Math.hypot(...diff);
  const axis = distance > 1e-6 ? diff.map((n) => n / distance) : [0, 0, -1];
  const d =
    distance - positive(distance - (a + b - 0.043), 0.161) + positive(0.93 - distance, 0.149);
  const root = tip.map((t, k) => t - axis[k] * d);
  const along = (a * a - b * b + d * d) / (2 * d);
  const height = Math.sqrt(max(0, a * a - along * along));
  const dot = pole.reduce((v, n, k) => v + axis[k] * n, 0);
  let normal = pole.map((n, k) => n - dot * axis[k]);
  if (Math.hypot(...normal) < 1e-5) {
    normal = abs(axis[0]) < 0.85 ? [0, -axis[2], axis[1]] : [axis[1], -axis[0], 0];
  }
  const norm = Math.hypot(...normal);
  normal = normal.map((n) => n / norm);
  const joint = root.map((n, k) => n + along * axis[k] + height * normal[k]);
  return { root, joint, axis, normal, along, height, d };
}

function thumbPath({ x, y, end, u, v, z, wristOffset, open }, f, arm) {
  const [a, b] = PHALANGES[0];
  const folded = smooth((2.56 + x) / 1.14);
  const black = folded * f.raised * f.w;
  const white = (1 - f.raised) * f.w;
  // Fold a resting thumb toward the wrist when hands pass close together.
  const rest = (1 - f.w) * smooth((x + 2.48) / 0.67);
  const anchor = [u + 0.168 * wristOffset, v, -0.18 + z];
  const base = [
    u - 0.288 - 0.165 * black - 0.175 * open + 0.145 * wristOffset + 0.134 * rest,
    v - 0.305 - 0.116 * open + 0.034 * black + 0.24 * white + 0.28 * rest,
    -0.054 - 0.066 * black + 0.6 * z + 0.05 * arm.flex,
  ];
  const tip = [x, y, end];
  // The thumb rolls onto its side as it tucks in beneath the palm.
  const pole = [
    -0.24 - 0.975 * black - 0.105 * folded + 0.26 * white + 0.2 * rest,
    -0.615 + 0.115 * black + arm.yaw,
    0.86,
  ];
  const { root, joint } = hinge(base, tip, a, b, pole);
  return [
    [u * 0.55 + 0.38 * wristOffset, v + 0.52, -0.19 + z, 0.365],
    [...anchor, 0.404],
    [...root, 0.389],
    [...joint, 0.337],
    [...tip, 0.298],
  ];
}
function curvedFinger({ x, y, end, u, v, z, wristOffset, cant }, f, arm) {
  const [a, b, c] = PHALANGES[f.j];
  const tip = [x, y, end];
  const extension = smooth((abs(x - u) - 1.07) / 1.27);
  const base = [
    u + 0.139 * extension * Math.sign(x - u),
    v + 0.066 * extension,
    z - 0.052 - 0.17 * extension,
  ];
  const distance = Math.hypot(...tip.map((t, k) => t - base[k]));
  // The distal joint unfolds as the hand opens. Combine its two links
  // into a chord, then solve the proximal joint in the same flexion plane.
  const curl = smooth((a + b + c - distance) / 1.35);
  const angle = 0.16 + curl * (0.94 + 0.04 * f.neighbor + 0.08 * f.pre);
  const chord = Math.sqrt(b * b + c * c + 2 * b * c * Math.cos(angle));
  const pole = [
    1.25 * cant * (1 - 0.72 * f.w) +
      0.13 * (1 - f.w) * arm.fingers[0].w * arm.fingers[4].w -
      (0.007 + 0.003 * f.j) * (1 - f.w) +
      0.048 * arm.forward * (f.j - 2.5),
    -1,
    0.028,
  ];
  const { root, joint, axis, normal, along, height, d } = hinge(base, tip, a, chord, pole);
  const forward = (d - along) / chord,
    up = height / chord;
  const run = (b * (b + c * Math.cos(angle))) / chord;
  const lift = (b * c * Math.sin(angle)) / chord;
  const dip = joint.map(
    (v, k) => v + (run * forward + lift * up) * axis[k] + (lift * forward - run * up) * normal[k],
  );
  return [
    [u * 0.82 + 0.102 * wristOffset, v + 0.71, z - 0.24, 0.355],
    [...root, 0.372],
    [...joint, 0.351],
    [...dip, 0.31],
    [...tip, 0.268],
  ];
}

// Signed hand-local lateral reach [lo, hi] of each fingertip from the palm
// center, in hand units (+dir toward digit 5, -dir toward digit 1). Inside
// these bounds the metacarpal stays near its resting length (~0.45-0.78 s)
// instead of dragging the knuckle out of the palm.
const REACH = [
  [-3.15, 0.9],
  [-3.4, 1.8],
  [-2.9, 2.6],
  [-2.2, 3.1],
  [-1.4, 3.4],
];
const RATE = 240; // Hz of the offline palm-correction track
// Palm shift (screen direction, hand units) that brings a fingertip at
// screen x within reach of the palm.
function needShift(arm, j, x) {
  const [lo, hi] = REACH[j];
  const dx = (arm.dir * (x - arm.px)) / arm.s;
  return arm.dir * (Math.max(0, dx - hi) + Math.min(0, dx - lo));
}
// Shift that keeps every finger holding a key within reach, moving the palm
// as little as possible. Null while no finger holds a key.
function heldShift(arm) {
  const held = arm.fingers.filter((f) => f.pitch !== null);
  if (!held.length) return null;
  // Each held finger requires dir * shift to stay inside [dx - hi, dx - lo].
  let minShift = -Infinity,
    maxShift = Infinity;
  for (const f of held) {
    const [lo, hi] = REACH[f.j];
    const dx = (arm.dir * (f.x - arm.px)) / arm.s;
    minShift = Math.max(minShift, dx - hi);
    maxShift = Math.min(maxShift, dx - lo);
  }
  // If feasible, pick the smallest shift; on an over-wide chord, split the excess evenly.
  const local =
    minShift <= maxShift ? Math.max(minShift, Math.min(maxShift, 0)) : 0.5 * (minShift + maxShift);
  return arm.dir * local;
}
// Plan the palm correction ahead of playback. While keys are held the palm
// follows them; between a release and the next attack it travels from the
// correction at the release to the correction at the attack, so a leap too
// fast for the wrist planner moves the whole hand instead of stretching a
// finger. Fingers in the air then stay within reach of the corrected palm.
function planReach(hands, raw, data) {
  const start = (data.start || 0) - 0.5;
  const end = (data.start || 0) + (data.duration || data.frames / data.fps) + 0.5;
  const n = Math.ceil((end - start) * RATE) + 2;
  return hands.map((h, index) => {
    const shift = new Float64Array(n);
    const held = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const v = heldShift(raw(start + i / RATE)[index]);
      if (v !== null) {
        shift[i] = v;
        held[i] = 1;
      }
    }
    for (let i = 0; i < n;) {
      if (held[i]) {
        i++;
        continue;
      }
      let j = i;
      while (j < n && !held[j]) j++;
      const before = i > 0 ? shift[i - 1] : 0,
        after = j < n ? shift[j] : 0;
      const gap = (j - i + 1) / RATE;
      for (let k = i; k < j; k++) {
        const a = (k - i + 1) / RATE,
          b = (j - k) / RATE;
        shift[k] =
          gap < 0.3
            ? mix(before, after, a / gap)
            : mix(before * smooth(1 - a / 0.15), after * smooth(1 - b / 0.15), smooth(a / gap));
      }
      i = j;
    }
    // Round the corners where a correction starts, ends or changes hands.
    const out = Float64Array.from(shift);
    const half = Math.round(0.0125 * RATE);
    for (let i = 0; i < n; i++) {
      let sum = 0,
        count = 0;
      for (let k = Math.max(0, i - half); k <= Math.min(n - 1, i + half); k++) {
        sum += shift[k];
        count++;
      }
      out[i] = held[i] ? shift[i] : sum / count;
    }
    return { start, out };
  });
}
function correctReach(arm, plan, t) {
  const { s, fingers } = arm;
  const u = Math.max(0, Math.min(plan.out.length - 1.001, (t - plan.start) * RATE));
  const i = Math.floor(u);
  arm.px += s * mix(plan.out[i], plan.out[i + 1], u - i);
  for (const f of fingers) {
    if (f.pitch !== null) continue;
    f.x -= s * needShift(arm, f.j, f.x);
  }
}

function bones(f, arm) {
  const { px, py, s, roll, yaw, flex } = arm;
  const { j, dir, w, press } = f;
  const x = (dir * (f.x - px)) / s,
    y = (f.y - py) / s;
  let [u, v] = model.roots[j];
  const open = smooth((-x - 2.34) / 1.27);
  if (!j) {
    u -= 0.074 * open;
    v -= 0.142 * open;
  }
  v += yaw * u * 0.84 + flex * 0.03;
  // The ulnar edge is on the little finger side. Tilt the proximal
  // joints with the hand, but solve each contact in keyboard coordinates.
  const cant = dir * (px - 640) * 0.000276 + 0.047 + 0.064 * arm.tilt;
  const wristOffset = (arm.wristX * dir) / s;
  v += cant * u * 0.19;
  const z = roll * u + flex * 0.057;
  const end =
    -1.445 -
    0.345 * press +
    0.24 * f.raised * w +
    0.05 * f.height +
    0.265 * smooth((abs(x - u) - 1.08) / 1.45);
  let path;
  if (!j) {
    path = thumbPath({ x, y, end, u, v, z, wristOffset, open }, f, arm);
  } else {
    path = curvedFinger({ x, y, end, u, v, z, wristOffset, cant }, f, arm);
  }
  f.path = path.map(([xx, yy, zz, r]) => [
    px + xx * s * dir,
    py + yy * s,
    zz * s,
    r * model.thickness[j] * s,
  ]);
}

function createRig(data, board) {
  const hands = ['L', 'R'].map((h) => tracks(data, h)).filter(Boolean);
  const idealScale = board.width * 1.15;
  const s = min(56.8, idealScale);
  // At close range the hand size is capped. Give the short thumb the
  // same reach as in a wide shot by sharing the extra span with digit 5.
  const closeReach = min(0.36, (2 * (idealScale - s)) / s);
  function targets(h, t) {
    const { dir } = h;
    const pos = position(h, t);
    const fingers = h.digits.map((notes, j) => gesture(notes, t, j, board, dir));
    const reach = max(...fingers.map((f) => f.raised * f.w));
    const grip = max(...fingers.map((f) => f.press));
    const py = 129 - (s - 42) * 0.11 - 9.3 * reach - 6 * pos.lift;
    // Move the palm with an extended digit instead of stretching a finger
    // beyond its reach while a note is held during a change of position.
    let px = board.x(pos.x - dir * 0.11, py);
    // A compact outer-finger chord can be approached with the palm
    // farther over the thumb. Keep its outside joint free to flex.
    const thumb = fingers[0],
      little = fingers[4];
    const span = abs(little.x - thumb.x) / board.width;
    const pair = min(thumb.w, little.w) * smooth((5.8 - span) / 1.5);
    px -= dir * s * pair * (0.05 + (0.059 + closeReach) * thumb.raised);
    let lower = 0,
      upperBound = 0;
    for (const f of fingers) {
      const dx = (dir * (f.x - px)) / s;
      const lo = [-2.89, -2.32, -1.62, -0.76, 0.4][f.j];
      // Keep the thumb visible below the index. A black key allows less
      // fore-aft separation, so leave more lateral room for opposition.
      const hi = [-1.87 + 0.092 * pair * f.raised, 0.24, 1.14, 2.27, 3.43][f.j];
      // Let the palm follow the landing finger during a fast leap. A
      // releasing finger should not pull it back toward the previous key.
      const gripWeight = f.w * (0.31 + 0.69 * f.press);
      lower = min(lower, (dx - lo) * gripWeight);
      upperBound = max(upperBound, (dx - hi) * gripWeight);
    }
    px += dir * s * (lower + upperBound);
    px = max(1.87 * s, min(1280 - 1.87 * s, px));
    return { px, py, grip };
  }
  for (const h of hands) h.plan = planArm(h, data, s, targets);
  const reachPlans = planReach(hands, rawSample, data);
  function sample(t) {
    const all = rawSample(t);
    all.forEach((arm, index) => correctReach(arm, reachPlans[index], t));
    for (const arm of all) for (const f of arm.fingers) bones(f, arm);
    return all;
  }
  function rawSample(t) {
    const all = hands.map((h) => {
      const { hand, dir } = h,
        position = h.plan(t);
      const fingers = h.digits.map((notes, j) => gesture(notes, t, j, board, dir));
      return { hand, dir, ...position, s, fingers };
    });
    // Opposed palms can move outwards while their tips stay on their keys.
    if (all.length === 2) {
      const [l, r] = all;
      const distance = r.px - l.px;
      const repel = 0.5 * max(0, 4.18 * s - distance) * smooth(distance / (2.5 * s));
      l.px -= repel;
      r.px += repel;
    }
    for (const arm of all) {
      const { dir, px, py, fingers, yaw, tilt } = arm;
      const flat = all.length === 2 ? (all[1].px - all[0].px) / s : 10;
      const close = smooth((6.86 - flat) / 2.89);
      const cant = (px - 640) * 0.000452 + 0.146 * dir + 0.091 * tilt;
      for (const f of fingers) {
        const left = fingers[f.j - 1],
          right = fingers[f.j + 1];
        f.neighbor = ((left?.press || 0) + (right?.press || 0)) * 0.43;
        const lead = (right?.pre || 0) - (left?.pre || 0);
        const tuck =
          (arm.forward * 0.064 + arm.flex * 0.079 + arm.lift * 0.107) * (f.j ? 0.97 : -0.72);
        const restX =
          f.j === 0
            ? model.fan[0] + close * 0.606 + 0.09 * arm.lift + 0.101 * arm.flex
            : model.fan[f.j] + dir * cant * (f.j === 4 ? 0.49 : 1);
        f.x = mix(px + dir * s * (restX - yaw * 0.58 + 0.075 * lead) + tilt * s * 0.103, f.x, f.w);
        f.y =
          mix(
            py +
              s *
                (model.curl[f.j] +
                  yaw * (f.j - 2) * 0.89 +
                  (f.j ? 0 : 1.04 * close) -
                  f.neighbor * 0.165 +
                  tuck +
                  0.058 * lead),
            f.y,
            f.w,
          ) -
          s * (0.265 * f.height + 0.086 * f.pre * (1 - f.press));
      }
      // Ease unoccupied fingers away from a neighbor as it approaches a
      // crossing. Never move the tip of a finger already touching a key.
      for (const f of fingers) {
        for (const g of fingers) {
          if (g === f || g.w <= f.w) continue;
          const away = dir * Math.sign(f.j - g.j);
          const bump = positive(s * 0.659 * abs(f.j - g.j) - (f.x - g.x) * away, 0.33 * s);
          f.x += away * bump * smooth(g.w - f.w);
        }
      }
    }
    // During a leap an airborne digit can get ahead of the moving palm.
    // Keep it close until the last part of the approach. Both the limit
    // and its derivative vanish at contact, even on a stretched octave.
    for (const { dir, px, fingers } of all) {
      for (const j of [0, 4]) {
        const f = fingers[j],
          side = j === 0 ? -dir : dir;
        const excess = (side * (f.x - px)) / s - (j === 0 ? 3.03 : 3.32);
        f.x -= side * s * positive(excess, 0.24) * (1 - f.press ** 4);
      }
    }
    // Retract an idle thumb when the opposite hand approaches. The hand
    // already playing a note takes priority, including in a wide octave.
    if (all.length === 2 && all[0].px < all[1].px) {
      const l = all[0].fingers[0],
        r = all[1].fingers[0];
      const giveL = 1 - l.w,
        giveR = 1 - r.w;
      const d = 1.175 - (r.x - l.x) / s;
      const sep = s * positive(d, 0.51) * smooth(1 - abs(l.y - r.y) / (1.24 * s));
      const scale = 0.93 * s * Math.tanh(sep / (0.93 * s * max(0.4, giveL + giveR)));
      l.x -= scale * giveL;
      r.x += scale * giveR;
      l.y += scale * giveL * 0.62;
      r.y += scale * giveR * 0.62;
    }
    return all;
  }
  function lights(t, held) {
    const ons = new Map();
    for (const e of held) if (!e.finger) ons.set(e.pitch, e);
    for (const h of hands)
      for (const list of h.digits) {
        const note = list[upper(list, t, 'start') - 1];
        if (!note) continue;
        const tail = t - Math.max(note.off, note.start + 1 / (data.fps || 60));
        if (tail >= 0.092) continue;
        const level = (0.35 + 0.65 * smooth((t - note.start) / 0.04)) * smooth(1 - tail / 0.092);
        if (level > (ons.get(note.pitch)?.level || 0)) ons.set(note.pitch, { ...note, level });
      }
    return [...ons.values()];
  }
  return { sample, model, lights, camera: require('./piano-camera').cameraFor(hands, data) };
}
module.exports = { createRig, PHALANGES };
