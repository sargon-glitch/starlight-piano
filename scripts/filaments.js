// Emission on the projected hand. The pressure flash starts at the current
// note's tip; the thin core propagates past DIP, PIP and the knuckle in order.
// No random frame texture or time-dependent state, including on seeking.
'use strict';
const { max, min, exp, hypot, floor, ceil, sin } = Math;
const sat = (x) => min(1, max(0, x));
const ramp = (x) => {
  x = sat(x);
  return x * x * (3 - 2 * x);
};
function chord(a, b, c, d, t) {
  return b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
}
function splat(layer, W, H, x, y, r, a) {
  const l = max(0, ceil(x - r)),
    right = min(W - 1, floor(x + r));
  const b = min(H - 1, floor(y + r)),
    k = 1 / (r * r);
  for (let j = max(0, ceil(y - r)); j <= b; j++) {
    const dy = (j - y) * (j - y);
    for (let i = l; i <= right; i++) {
      const w = max(0, 1 - ((i - x) * (i - x) + dy) * k),
        index = j * W + i;
      layer[index] = max(layer[index], w * w * a);
    }
  }
}
function emit(arm, f, ratio, core, halo, W, H) {
  const { age, phase, j, velocity, touch } = f;
  if (age < 0 || !Number.isFinite(age) || (age > 0.51 && !touch)) return;
  const s = arm.s * ratio;
  const pressure = 0.66 + 0.56 * velocity;
  const head = 0.074 + age * 3.94;
  const hold = touch * (0.18 + 0.048 * sin(phase + age * 20));
  const charge = (1 - ramp((age - 0.148) / 0.354)) * pressure;
  const path = [...f.path].reverse().map(([x, y]) => [x * ratio, y * ratio]);
  const [x, y] = path[0];
  const spark = pressure * (0.88 * exp(-age * 10) + 0.28 * touch);
  splat(halo, W, H, x, y, 0.42 * s, spark);
  splat(core, W, H, x, y, 0.127 * s, spark);
  const basin = [arm.px * ratio, arm.py * ratio];
  path[4] = [
    basin[0] + (path[3][0] - basin[0]) * 0.72 + arm.wristX * ratio * 0.24,
    basin[1] + 1.16 * s,
  ];
  path.push([
    basin[0] + arm.wristX * ratio + (path[3][0] - basin[0]) * 0.29,
    basin[1] + arm.wristY * ratio * 0.91,
  ]);
  const side = (j < 3 ? -1 : 1) * arm.dir;
  for (let branch = 0; branch < 2; branch++) {
    const count = branch ? 3 : 5;
    for (let section = 0; section < count; section++) {
      const a = path[max(0, section - 1)],
        b = path[section],
        c = path[section + 1],
        d = path[min(5, section + 2)];
      const steps = max(10, ceil(hypot(b[0] - c[0], b[1] - c[1]) / (0.97 * ratio)));
      for (let k = 0; k < steps; k++) {
        const u = k / steps,
          v = (u + section) / 5;
        const tip = ramp((head - v) / 0.095);
        const tail = 1 - ramp((head - v - 0.075) / 0.84);
        const pulse = charge * tip * tail;
        const fade = 1 - ramp((v - 0.48) / 0.52);
        const scale = (branch ? 0.59 * (1 - ramp((v - 0.3) / 0.3)) : 1) * fade;
        const power = scale * (pulse + hold * (1 - ramp((v - 0.22) / 0.44)));
        if (power < 0.015) continue;
        const X = chord(a[0], b[0], c[0], d[0], u),
          Y = chord(a[1], b[1], c[1], d[1], u);
        // Two light paths wrap the rounded phalanges. Higher frequencies
        // travel down the filament, never changing the position of the tip.
        const spread = sin(v * 6.1 + 0.4) * 0.116;
        const ripple =
          sin(v * 28 + phase - age * 16) * 0.032 +
          sin(v * 69 + phase * 2 + age * 14) * 0.016 +
          sin(v * 157 - age * 24) * 0.009;
        const a0 = side * (branch ? -0.92 : 1) * ramp(v / 0.155);
        const xx = X + s * a0 * (spread + 0.061 + ripple),
          yy = Y + s * a0 * (0.088 * sin(v * 19 + phase) + ripple * 0.77);
        splat(halo, W, H, xx, yy, ratio * (branch ? 3.85 : 6.2), power * 0.81);
        splat(core, W, H, xx, yy, ratio * (branch ? 1.1 : 1.38), power);
      }
    }
  }
}
module.exports = { emit };
