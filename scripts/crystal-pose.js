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
  fan: [-2.815, -1.05, -0.121, 0.904, 2.07],
  curl: [0.22, -0.364, -0.59, -0.357, 0.06],
  arch: [0, 1.01, 1.124, 1.012, 0.83],
  thickness: [0.905, 0.952, 0.966, 0.898, 0.767],
});
const travel = (dt, d) => min(0.418, 0.151 + 0.035 * d, (0.8 + 0.16 * smooth((d - 2) / 4)) * dt);

// C1 soft maximum for idle fingers coming into each other’s reach.
function positive(x, width) {
  return x > width ? x : x < -width ? 0 : (x + width) ** 2 / (4 * width);
}

function tracks(data, hand) {
  const path = data.wrists[hand];
  if (!path.length) return null;
  const digits = Array.from({ length: 5 }, () => []);
  for (const e of data.events) {
    if (e.hand !== hand || !e.finger) continue;
    const list = digits[e.finger - 1];
    // Legato and sustain can outlast the physical contact. Only shorten the
    // motion track. Preserve original key lights, pedal, audio and score.
    let off = e.end;
    const from = max(0, upper(path, e.start, 0) - 1);
    for (let k = from + 1; k < path.length && path[k][0] < off + 0.4; k++) {
      const [t, x] = path[k],
        [last, prior] = path[k - 1];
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
  return { hand, dir: hand === 'R' ? 1 : -1, curve: wristCurve(path, digits), digits };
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
    const y = e.raised ? [114, 103, 97, 105, 114][j] : [183, 163, 154, 163, 175][j];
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

function bones(f, arm) {
  const { px, py, s, roll, yaw, attack, flex } = arm;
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
  const end = -1.13 - 0.66 * press + 0.24 * f.raised * w;
  let path;
  if (!j) {
    // The thumb opposes the other fingers from the side of the palm.
    path = [
      [u * 0.55 + 0.38 * wristOffset, v + 0.524, -0.19 + z, 0.394],
      [u + 0.208 * wristOffset, v, -0.17 + z, 0.437 + 0.017 * open],
      [
        mix(u, x, 0.42) - 0.061,
        mix(v, y, 0.56) - 0.027 - 0.024 * open - 0.023 * (1 - w),
        -0.218 + z,
        0.374,
      ],
      [
        mix(u, x, 0.782),
        mix(v, y, 0.812) - 0.059 - 0.036 * open - 0.022 * (1 - w),
        end * 0.47,
        0.298,
      ],
      [x, y, end, 0.279],
    ];
  } else {
    const spread = x - u;
    const stretch = smooth((abs(spread) - 0.28) / 1.67);
    const rise =
      model.arch[j] *
      (1 -
        0.288 * press -
        0.332 * stretch +
        0.105 * f.pre +
        0.086 * f.neighbor -
        0.044 * f.impulse -
        0.046 * attack);
    // For an extended outer finger the PIP travels out along the key
    // rather than forming a sharp right angle above its destination.
    const spreadReach = stretch * smooth((x - u - 0.22) / 1.57);
    const extended = mix(v, y, 0.306) - 0.26 - 0.04 * press;
    const lifted = v - rise - positive(v - rise - y + 0.255, 0.157);
    const crown = mix(lifted, min(v - 0.058, y - 0.214, extended), spreadReach * 0.9);
    const knuckle = 0.031 * arm.forward + 0.056 * f.neighbor + 0.038 * f.pre;
    const bend = (0.052 + 0.015 * j) * (1 - w);
    const ax =
      u +
      spread * (0.393 + 0.102 * stretch) +
      cant * (1 - 0.53 * w) -
      bend +
      knuckle * (j - 2.5) +
      0.057 * dir * (1 - stretch) * (0.75 - w);
    const bx =
      u +
      spread * (0.861 - 0.084 * stretch) +
      cant * 0.5 * (1 - w) -
      bend * 0.5 +
      knuckle * (j - 2.5) * 0.58;
    const k = abs(spread);
    path = [
      [u * 0.82 + 0.102 * wristOffset, v + 0.71, z - 0.24, 0.355],
      [u, v, z - 0.052, 0.372],
      [ax, crown, z + 0.025 - 0.093 * press, 0.351],
      [
        bx,
        mix(crown, y, 0.319 + 0.077 * spreadReach) - min(0.181, 0.238 * k),
        z - 0.52 - 0.07 * press,
        0.31,
      ],
      [x, y, end, 0.268],
    ];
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
  const s = min(56.8, board.width * 1.15);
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
    let lower = 0,
      upperBound = 0;
    for (const f of fingers) {
      const dx = (dir * (f.x - px)) / s;
      const lo = [-3.72, -2.32, -1.62, -0.76, 0.4][f.j];
      // Keep the thumb visible below the index. A black key allows less
      // fore-aft separation, so leave more lateral room for opposition.
      const hi = [-2.105 - 0.233 * f.raised, 0.24, 1.14, 2.27, 3.43][f.j];
      lower = min(lower, (dx - lo) * f.w);
      upperBound = max(upperBound, (dx - hi) * f.w);
    }
    px += dir * s * (lower + upperBound);
    px = max(1.87 * s, min(1280 - 1.87 * s, px));
    return { px, py, grip };
  }
  for (const h of hands) h.plan = planArm(h, data, s, targets);
  function sample(t) {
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
      const { dir, px, py, fingers, roll, yaw, tilt } = arm;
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
            ? model.fan[0] + close * 0.91 + 0.09 * arm.lift + 0.101 * arm.flex
            : model.fan[f.j] + dir * cant * (f.j === 4 ? 0.49 : 1);
        f.x = mix(px + dir * s * (restX - yaw * 0.58 + 0.075 * lead) + tilt * s * 0.103, f.x, f.w);
        f.y =
          mix(
            py +
              s *
                (model.curl[f.j] +
                  yaw * (f.j - 2) * 0.89 +
                  (f.j ? 0 : 0.73 * close) -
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
    // Retract an idle thumb when the opposite hand approaches. The hand
    // already playing a note takes priority, including in a wide octave.
    if (all.length === 2 && all[0].px < all[1].px) {
      const l = all[0].fingers[0],
        r = all[1].fingers[0];
      const giveL = 1 - l.w,
        giveR = 1 - r.w;
      const d = 0.91 - (r.x - l.x) / s;
      const sep = s * positive(d, 0.51) * smooth(1 - abs(l.y - r.y) / (1.24 * s));
      const scale = 0.93 * s * Math.tanh(sep / (0.93 * s * max(0.4, giveL + giveR)));
      l.x -= scale * giveL;
      r.x += scale * giveR;
      l.y += scale * giveL * 0.48;
      r.y += scale * giveR * 0.48;
    }
    for (const arm of all) for (const f of arm.fingers) bones(f, arm);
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
module.exports = { createRig };
