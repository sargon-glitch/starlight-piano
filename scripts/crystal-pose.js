// The same mirrored hand in every shot. Screen x is along the keyboard, y is
// toward the player and z is toward the camera. Geometry is in white-key units.
'use strict';
const { black, coord } = require('./keyboard');
const { upper } = require('./hands');
const { abs, min, max, sin, PI } = Math;
const sat = (x) => max(0, min(1, x));
const mix = (a, b, k) => a + (b - a) * k;
function smooth(t) {
  t = sat(t);
  return t * t * (3 - 2 * t);
}
const model = Object.freeze({
  // First metacarpal, then index through little finger.
  roots: [
    [-1.19, 1.13],
    [-1.2, 0.065],
    [-0.26, -0.1],
    [0.68, 0.015],
    [1.54, 0.28],
  ],
  fan: [-2.72, -1.13, 0.018, 1.18, 2.32],
  curl: [0.385, -0.56, -0.85, -0.63, -0.23],
  arch: [0, 1.07, 1.18, 1.04, 0.86],
  thickness: [0.96, 0.925, 0.948, 0.894, 0.801],
});
const travel = (dt, d) => min(0.418, 0.151 + 0.035 * d, (0.8 + 0.16 * smooth((d - 2) / 4)) * dt);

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
    if (last) last.off = min(last.off, e.start - min(0.092, 0.36 * (e.start - last.start)));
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
  const decay = pressed ? 1 : a ? smooth(1 - (t - a.off) / min(0.217, gap * 0.56)) : 0;
  const lead = pressed || !b ? 0 : smooth(1 - (b.start - t) / min(0.226, gap * 0.6));
  const u = pressed ? 0 : sat(a && b ? (t - a.off) / max(0.000001, gap) : 0);
  const glide = gap <= 0.62 && !pressed;
  const repeat = glide && a.pitch === b.pitch;
  const arc = glide ? sin(PI * u) ** 2 : 0;
  const height = glide ? min(1, gap / 0.24) * (repeat ? 0.37 : 0.89) * arc : 0;
  const w = glide ? 1 - (repeat ? 0.075 : 0.32) * arc : decay + lead;
  const blend = glide ? smooth(u) : lead ? 1 : 0;
  const focus = pressed ? 1 : glide ? 1 - min(1, 0.31 + gap * 2) * arc : max(decay, lead);
  function point(e) {
    if (!e) return [0, 0, 0, 0];
    const y = e.raised ? [114, 103, 97, 105, 114][j] : [183, 163, 154, 163, 175][j];
    return [board.x(coord(e.pitch), y), y, e.raised ? 1 : 0, e.velocity / 127];
  }
  const p = point(a),
    q = point(b);
  const raised = mix(p[2], q[2], blend);
  // Refracted colour follows the audible attack, never the reach for it.
  const onset = a ? smooth((t - a.start + 0.022) / 0.049) : 0;
  const fade = a ? smooth(1 - (t - a.off) / 0.126) : 0;
  return {
    j,
    dir,
    w,
    height: glide ? height : sin(PI * w),
    x: mix(p[0], q[0], blend),
    y: mix(p[1], q[1], blend),
    raised,
    pitch: pressed ? a.pitch : null,
    down: pressed ? a.start : null,
    press: focus,
    energy: onset * fade * (0.43 + 0.71 * p[3]),
  };
}

function bones(f, px, py, s, roll) {
  const { j, dir, w, press } = f;
  const x = (dir * (f.x - px)) / s,
    y = (f.y - py) / s;
  let [u, v] = model.roots[j];
  const open = smooth((-x - 2.34) / 1.27);
  if (!j) {
    u -= 0.34 * open;
    v -= 0.23 * open;
  }
  const z = roll * u;
  const end = -1.13 - 0.66 * press + 0.24 * f.raised * w;
  let path;
  if (!j) {
    // The thumb opposes the other fingers from the side of the palm.
    path = [
      [u + 0.48, v + 0.59, -0.16 + z, 0.63],
      [u, v, -0.09 + z, 0.565 + 0.052 * open],
      [mix(u, x, 0.48) - 0.09, mix(v, y, 0.51) - 0.052 - open * 0.126, -0.218 + z, 0.455],
      [mix(u, x, 0.784), mix(v, y, 0.79) - 0.042 - open * 0.105, end * 0.47, 0.38],
      [x, y, end, 0.32],
    ];
  } else {
    const spread = x - u;
    const stretch = sat((abs(spread) - 0.4) / 1.55);
    const rise = model.arch[j] * (1 - 0.28 * press - 0.21 * stretch);
    const crown = min(v - rise, y - 0.315);
    const bend = (0.015 + 0.019 * j) * (1 - w);
    const ax = u + spread * 0.425 - bend + 0.057 * dir * (1 - stretch) * (0.75 - w);
    const bx = u + spread * 0.88 - bend * 0.5;
    const k = abs(spread);
    path = [
      [u * 0.93, v + 0.73, z - 0.16, 0.51],
      [u, v, z - 0.014, 0.448],
      [ax, crown, z + 0.056 - 0.09 * press, 0.403],
      [bx, mix(crown, y, 0.27) - min(0.23, 0.2 * k), z - 0.52 - 0.07 * press, 0.346],
      [x, y, end, 0.299],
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
  const s = min(57.5, board.width * 1.15);
  function sample(t) {
    const all = hands.map((h) => {
      const { hand, dir } = h;
      const pos = position(h, t);
      const fingers = h.digits.map((notes, j) => gesture(notes, t, j, board, dir));
      const reach = max(...fingers.map((f) => f.raised * f.w));
      const press = max(...fingers.map((f) => f.press));
      const roll = fingers.reduce((a, f) => a + f.press * (f.j - 2), 0) * -0.021;
      const py = 137 - (s - 42) * 0.12 - 9 * reach + 3.1 * press - 7 * pos.lift;
      // Move the palm with an extended digit instead of stretching a finger
      // beyond its reach while a note is held during a change of position.
      let px = board.x(pos.x - dir * 0.11, py);
      let lower = 0,
        upperBound = 0;
      for (const f of fingers) {
        const dx = (dir * (f.x - px)) / s;
        const lo = [-3.65, -2.32, -1.62, -0.76, 0.4][f.j];
        const hi = [-1.11, 0.24, 1.14, 2.27, 3.43][f.j];
        lower = min(lower, (dx - lo) * f.w);
        upperBound = max(upperBound, (dx - hi) * f.w);
      }
      px += dir * s * (lower + upperBound);
      px = max(1.87 * s, min(1280 - 1.87 * s, px));
      const drift = -dir * 0.115 + (px - 640) * 0.0011 - 0.11 * pos.tilt;
      return { hand, dir, px, py, drift, s, fingers, roll };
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
      const { dir, px, py, fingers, roll } = arm;
      const flat = all.length === 2 ? (all[1].px - all[0].px) / s : 10;
      const close = smooth((6.86 - flat) / 2.89);
      const cant = (px - 640) * 0.00074 + 0.12 * dir;
      for (const f of fingers) {
        const restX =
          f.j === 0
            ? model.fan[0] + close * 0.91
            : model.fan[f.j] + dir * cant * (f.j === 4 ? 0.57 : 1);
        f.x = mix(px + dir * s * restX, f.x, f.w);
        f.y =
          mix(py + s * (model.curl[f.j] + roll * f.j + (f.j ? 0 : 0.73 * close)), f.y, f.w) -
          s * 0.285 * f.height;
      }
      // Ease unoccupied fingers away from a neighbor as it approaches a
      // crossing. Never move the tip of a finger already touching a key.
      for (const f of fingers) {
        for (const g of fingers) {
          if (g === f || g.w <= f.w) continue;
          const away = dir * Math.sign(f.j - g.j);
          const bump = max(0, s * 0.68 * abs(f.j - g.j) - (f.x - g.x) * away);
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
      const sep = max(0, 0.91 * s - (r.x - l.x)) * smooth(1 - abs(l.y - r.y) / s);
      const scale = min(0.84 * s, sep / max(0.25, giveL + giveR));
      l.x -= scale * giveL;
      r.x += scale * giveR;
      l.y += scale * giveL * 0.48;
      r.y += scale * giveR * 0.48;
    }
    for (const arm of all) for (const f of arm.fingers) bones(f, arm.px, arm.py, s, arm.roll);
    return all;
  }
  return { sample, model };
}
module.exports = { createRig };
