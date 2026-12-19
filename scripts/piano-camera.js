'use strict';
// Plan one gently banking camera for the keyboard, both hands and all light
// paths together. The sky and the notation remain in screen coordinates.
const { motionCurve, lookup, Hz } = require('./phrasing');
const { min, max, abs, ceil } = Math;
const clamp = (x, l, h) => min(h, max(l, x));
const DEPTH = 360;
function cameraFor(hands, data) {
  if (data.steady || !hands.length) return () => ({ zoom: 1, sy: 0.918, dx: 0, dy: 0, roll: 0 });
  const start = (data.start || 0) - 0.5;
  const duration = data.duration || data.frames / data.fps || 1;
  const rate = 12,
    n = ceil((duration + 1) * rate) + 1;
  const focus = [],
    span = [],
    weight = [];
  for (let i = 0; i < n; i++) {
    const pose = hands.map((h) => h.plan(start + i / rate));
    const l = pose[0],
      r = pose[1] || l;
    focus.push((l.px + r.px) / 2 - 640);
    span.push(abs(r.px - l.px));
    weight.push(0.42 * (l.attack + r.attack) - 0.23 * (l.flex + r.flex));
  }
  const curve = (v, sec) => motionCurve(v, (sec * rate) / Hz);
  // Wider scores have more white keys in frame. Reserve room for the
  // octave and frame the hands a little closer in those passages.
  const gain = clamp(((data.count || 24) - 25) / 10, 0, 1);
  const x = curve(focus, 0.316),
    distance = curve(span, 0.365),
    push = curve(weight, 0.163);
  function frame(u) {
    const mid = lookup(x, u),
      spread = lookup(distance, u);
    const near = clamp((720 - spread) / 420, 0, 1);
    const pan = lookup(x, u + 2.4) - lookup(x, u - 2.4);
    const pressure = clamp(lookup(push, u), -0.7, 1);
    const zoom = 1.025 + 0.033 * near + 0.006 * pressure + gain * (0.014 + 0.5 * near);
    const pad = max(0, 640 * (zoom - 1) - 4);
    const dx = clamp(-mid * (0.351 + gain * 0.78 * zoom) - pan * 0.165, -pad, pad);
    const roll = clamp(-mid * 0.000026 - pan * 0.00009, -0.008, 0.008);
    const sy = 0.849 + 0.12 * near + 0.027 * pressure + 0.224 * gain * near;
    const dy = -7.3 + 1.9 * pressure;
    return { zoom, sy, dx, dy, roll };
  }
  // A uniform cubic B-spline smooths the instant when the framing reaches
  // its lateral stop. Its nonnegative weights preserve the overscan margin.
  const path = Array.from({ length: n }, (_, i) => frame(i));
  return (t) => {
    const u = clamp((t - start) * rate, 1, n - 3);
    const i = Math.floor(u),
      a = u - i,
      b = 1 - a;
    const weights = [
      b * b * b,
      4 - 6 * a * a + 3 * a * a * a,
      4 - 6 * b * b + 3 * b * b * b,
      a * a * a,
    ];
    const v = { zoom: 0, sy: 0, dx: 0, dy: 0, roll: 0 };
    for (let k = 0; k < 4; k++) {
      const p = path[i + k - 1];
      for (const prop in v) v[prop] += (p[prop] * weights[k]) / 6;
    }
    return v;
  };
}
function project(v, x, y) {
  return [
    640 + v.dx + (x - 640) * v.zoom - (y - 154) * v.roll,
    v.dy + (x - 640) * v.roll + y * v.sy,
  ];
}
function shoot(c, surface, v) {
  c.save();
  c.beginPath();
  c.rect(0, 0, 1280, 276);
  c.clip();
  const [x, y] = project(v, 0, 0);
  c.transform(v.zoom, v.roll, -v.roll, v.sy, x, y);
  c.imageSmoothingEnabled = true;
  c.imageSmoothingQuality = 'high';
  c.drawImage(surface, 0, 0, 1280, DEPTH);
  c.restore();
}
module.exports = { cameraFor, shoot, project, DEPTH };
