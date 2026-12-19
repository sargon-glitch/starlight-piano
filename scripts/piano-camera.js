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
  const x = curve(focus, 0.316),
    distance = curve(span, 0.365),
    push = curve(weight, 0.163);
  return (t) => {
    const u = (t - start) * rate;
    const mid = lookup(x, u),
      spread = lookup(distance, u);
    const near = clamp((720 - spread) / 420, 0, 1);
    const pan = lookup(x, u + 2.4) - lookup(x, u - 2.4);
    const pressure = clamp(lookup(push, u), -0.7, 1);
    const zoom = 1.044 + 0.053 * near + 0.012 * pressure;
    const pad = 640 * (zoom - 1) - 5;
    const dx = clamp(-mid * 0.32 - pan * 0.183, -pad, pad);
    const roll = clamp(-mid * 0.000026 - pan * 0.00009, -0.008, 0.008);
    const sy = 0.842 + 0.127 * near + 0.032 * pressure;
    const dy = -9.5 + 2.1 * pressure;
    return { zoom, sy, dx, dy, roll };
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
