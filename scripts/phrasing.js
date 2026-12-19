'use strict';
// Offline choreography. Knots are computed in seconds, independently of the
// output frame rate. We plan the wrist first; finger contacts are applied last.
const { abs, min, max, exp, sqrt, round, floor, ceil } = Math;
const clamp = (v, l, h) => min(h, max(l, v));
const Hz = 72;

// Least-squares path with a penalty on squared third differences (jerk).
// Solve (W + k D3^T D3) x = W target with a four-band Cholesky factor.
// Endpoints are free. Every target, including those ahead, participates.
function motionCurve(target, seconds, weights) {
  const n = target.length,
    k = (seconds * Hz) ** 6,
    a = new Float64Array(4 * n);
  const x = new Float64Array(n);
  const d = [-1, 3, -3, 1];
  for (let i = 0; i < n; i++) {
    const weight = weights ? weights[i] : 1;
    a[4 * i] += weight;
    x[i] = weight * target[i];
    if (i + 3 < n)
      for (let j = 0; j < 4; j++)
        for (let l = 0; l <= j; l++) a[4 * (i + j) + j - l] += k * d[j] * d[l];
  }
  for (let i = 0; i < n; i++) {
    const row = 4 * i;
    for (let offset = min(i, 3); offset >= 0; offset--) {
      const j = i - offset;
      let val = a[row + offset];
      for (let m = offset + 1; m <= min(i, 3); m++) val -= a[row + m] * a[4 * j + m - offset];
      a[row + offset] = offset ? val / a[4 * j] : sqrt(val);
    }
    for (let m = 1; m <= min(i, 3); m++) x[i] -= a[row + m] * x[i - m];
    x[i] /= a[row];
  }
  for (let i = n - 1; i >= 0; i--) {
    for (let m = 1; m <= min(n - 1 - i, 3); m++) x[i] -= a[4 * (i + m) + m] * x[i + m];
    x[i] /= a[4 * i];
  }
  return x;
}
function lookup(seq, u) {
  const i = clamp(floor(u), 0, seq.length - 2),
    t = clamp(u - i, 0, 1);
  const a = seq[max(i - 1, 0)],
    b = seq[i],
    c = seq[i + 1],
    d = seq[min(i + 2, seq.length - 1)];
  return b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
}

// A chord transfers weight once. The melodically active side bears more of
// that weight. Between notes the forearm prepares before the fingers descend.
function actions(h) {
  const groups = [];
  for (const f of h.digits.flat().sort((a, b) => a.start - b.start)) {
    let a = groups.at(-1);
    if (!a || f.start - a.t > 0.034) {
      a = { t: f.start, force: 0, sum: 0, balance: 0, count: 0, off: f.off, reach: 0 };
      groups.push(a);
    }
    a.balance += f.velocity * (f.finger - 3) * 0.5;
    a.sum += f.velocity;
    a.force = max(a.force, f.velocity / 127);
    a.reach = max(a.reach, +f.raised);
    a.count++;
    a.off = max(a.off, f.off);
  }
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i];
    g.balance /= g.sum;
    const dt = g.t - (groups[i - 1]?.t ?? g.t - 1);
    g.force = clamp(
      (0.34 + 0.87 * g.force + 0.085 * (g.count - 1)) * clamp(0.54 + dt * 1.42, 0.72, 1.06),
      0.34,
      1.24,
    );
    g.gap = clamp((groups[i + 1]?.t ?? g.t + 0.55) - g.t, 0.12, 0.67);
  }
  return groups;
}

function planArm(h, data, unit, targetAt) {
  const start = (data.start || 0) - 0.72;
  const length =
    data.duration || data.frames / data.fps || h.curve.at(-1).t - (data.start || 0) + 1;
  const n = ceil((length + 1.5) * Hz) + 1;
  const series = () => new Float64Array(n);
  const tx = series(),
    ty = series(),
    weights = series(),
    lift = series(),
    press = series(),
    turn = series(),
    black = series();
  for (let i = 0; i < n; i++) {
    const a = targetAt(h, start + i / Hz);
    tx[i] = a.px;
    ty[i] = a.py;
    weights[i] = 1 + a.grip * 0.65;
  }
  for (const a of actions(h)) {
    const mid = round((a.t - start) * Hz);
    for (let i = max(0, mid - 43); i <= min(n - 1, mid + 52); i++) {
      const dt = start + i / Hz - a.t;
      const wave = (center, w) => exp(-0.5 * ((dt - center) / w) ** 2);
      const strength = a.force;
      // Light preparation, a weighted landing, and an elastic release. The
      // rebound is wider for more widely separated attacks.
      const wind = wave(-0.123, 0.092),
        land = wave(0.058, 0.078),
        recover = wave(0.164 + 0.17 * a.gap, 0.123);
      lift[i] += strength * (0.78 * wind - 0.84 * land + 0.43 * recover);
      press[i] += strength * (wave(0.024, 0.056) - 0.44 * wave(-0.083, 0.075));
      turn[i] += a.balance * strength * (wave(0.035, 0.144) - 0.3 * wave(-0.206, 0.14));
      black[i] = max(black[i], a.reach * wave(-0.037, 0.215));
    }
  }
  const x = motionCurve(tx, 0.048, weights),
    y = motionCurve(ty, 0.054);
  const wrist = motionCurve(x, 0.098),
    sway = motionCurve(turn, 0.055);
  function at(t) {
    const u = (t - start) * Hz;
    const read = (s) => lookup(s, u);
    const center = read(x),
      velocity = ((lookup(x, u + 2) - lookup(x, u - 2)) * Hz) / (4 * unit);
    const focus = clamp(read(sway), -1.18, 1.18);
    const weight = clamp(read(press), -0.7, 1.08),
      rise = clamp(read(lift), -1.05, 1.08);
    const travel = clamp(velocity * 0.049, -1, 1);
    const speed = travel * travel;
    const curl = clamp((read(wrist) - center) / unit, -1.26, 1.26);
    const lean = clamp((center - 640) * 0.00071 + h.dir * 0.13, -0.5, 0.5);
    const wristX =
      unit * (lean + 0.39 * curl - 0.23 * travel - 0.26 * h.dir * focus + 0.065 * h.dir * rise);
    const wristY = unit * (2.435 - 0.23 * rise - 0.134 * speed + 0.054 * weight);
    return {
      px: center + unit * (0.044 * h.dir * focus + 0.025 * travel),
      py: read(y) + unit * (-0.088 * rise + 0.039 * weight - 0.058 * speed),
      wristX,
      wristY,
      drift: lean * 1.119 - 0.055 * travel,
      roll: -0.093 * focus - 0.049 * h.dir * travel + 0.019 * rise,
      yaw: -0.094 * focus - 0.066 * h.dir * travel,
      flex: rise,
      attack: weight,
      lift: speed,
      tilt: travel,
      forward: read(black),
    };
  }
  return at;
}

module.exports = { planArm, motionCurve, lookup, Hz };
