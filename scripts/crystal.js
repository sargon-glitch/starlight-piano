// Orthographic depth renderer. A curved palm surface and swept, tapered
// phalanges share a depth buffer. Light and refraction use its local normals.
'use strict';
const { createCanvas } = require('@napi-rs/canvas');
const { coord, black, color, ramp, glow } = require('./keyboard');
const { shoot, DEPTH } = require('./piano-camera');
const { emit } = require('./filaments');
const { createRig } = require('./crystal-pose');
const { floor, ceil, min, max, abs, sqrt, round } = Math;
const sat = (x) => min(1, max(0, x));
const EMPTY = -1e4;

// Cubic Hermite interpolation through anatomical cross sections.
function spline(a, b, c, d, t) {
  return b + t * 0.5 * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
}
function interpolate(points, j, t) {
  const a = points[max(0, j - 1)],
    b = points[j],
    c = points[j + 1],
    d = points[min(points.length - 1, j + 2)];
  return b.map((x, k) => spline(a[k], x, c[k], d[k], t));
}

// y, half-width, center, thickness, depth. Above the wrist the thumb
// pad widens the inside of the palm. Below the wrist the forearm flares.
const sections = [
  [-0.34, 0.08, -0.2, 0.08, -0.22],
  [-0.24, 0.74, -0.12, 0.28, -0.15],
  [0.01, 1.4, 0.035, 0.44, -0.057],
  [0.27, 1.798, 0.083, 0.546, -0.043],
  [0.63, 1.954, 0.061, 0.608, -0.029],
  [1.08, 1.936, 0.006, 0.69, -0.006],
  [1.56, 1.72, -0.088, 0.718, 0.022],
  [2, 1.405, -0.117, 0.69, 0.09],
  [2.51, 1.191, -0.085, 0.648, 0.2],
  [2.94, 1.15, -0.051, 0.641, 0.305],
  [3.75, 1.18, -0.024, 0.66, 0.52],
  [5.4, 1.34, 0, 0.708, 0.95],
  [8, 1.57, 0, 0.78, 1.39],
];
function palm(arm, ratio, z, width, height) {
  const { dir, roll, drift } = arm;
  const s = arm.s * ratio,
    py = arm.py * ratio,
    px = arm.px * ratio;
  let j = 0;
  for (let y = max(0, ceil(py + s * sections[0][0])); y < height; y++) {
    const dy = (y - py) / s;
    const v = dy < 0 ? dy : (dy * 2.51 * arm.s) / arm.wristY;
    while (j < sections.length - 2 && v > sections[j + 1][0]) j++;
    const t = sat((v - sections[j][0]) / (sections[j + 1][0] - sections[j][0]));
    const [, w, offset, depth, base] = interpolate(sections, j, t);
    const u0 = sat((v - 0.2) / 2.31),
      hinge = u0 * u0 * (3 - 2 * u0);
    const center =
      px +
      dir * s * offset +
      arm.wristX * ratio * hinge +
      (max(v - 2.17, 0) ** 2 / (0.58 + max(v - 2.17, 0))) * s * drift * 0.8;
    const half = w * s;
    const hi = min(width - 1, floor(center + half));
    for (let x = max(0, ceil(center - half)); x <= hi; x++) {
      const u = (dir * (x - center)) / half;
      const h =
        base +
        depth * sqrt(max(0, 1 - u * u)) +
        roll * u * w * (1 - 0.75 * hinge) -
        0.036 * u +
        arm.flex * hinge * 0.17;
      z[x + y * width] = s * h;
    }
  }
}

// Maximize the depth along a variable-radius sphere sweep analytically,
// including the near-vertical last segment of a bent finger.
function sweep(a, b, field, width, height) {
  const [x, y, z, r] = a,
    dx = b[0] - x,
    dy = b[1] - y,
    dz = b[2] - z,
    dr = b[3] - r;
  const denom = dx * dx + dy * dy - dr * dr;
  const x0 = max(0, ceil(min(x - r, b[0] - b[3]))),
    x1 = min(width - 1, floor(max(x + r, b[0] + b[3])));
  const y0 = max(0, ceil(min(y - r, b[1] - b[3]))),
    y1 = min(height - 1, floor(max(y + r, b[1] + b[3])));
  const slope = denom > 1e-5 ? dz / sqrt(denom * (denom + dz * dz)) : 0;
  for (let row = y0; row <= y1; row++) {
    const v = row - y,
      v2 = r * r - v * v,
      q = v * dy + r * dr;
    for (let col = x0; col <= x1; col++) {
      const u = col - x,
        c = v2 - u * u,
        k = q + u * dx;
      let t;
      if (denom > 1e-5) {
        const midpoint = k / denom,
          disc = c + k * midpoint;
        if (disc < 0) continue;
        t = sat(midpoint + slope * sqrt(disc));
      } else {
        const end = c + 2 * k - denom;
        t = end >= 0 && (c < 0 || dz + sqrt(end) > sqrt(c)) ? 1 : 0;
      }
      const d = c + t * (2 * k - t * denom);
      if (d >= 0) {
        const n = row * width + col;
        field[n] = max(field[n], z + dz * t + sqrt(d));
      }
    }
  }
}
function finger(f, ratio, s, z, scratch, width, height) {
  const path = f.path.map((p) => p.map((v) => v * ratio));
  const left = max(0, floor(min(...path.map((p) => p[0])) - s)),
    right = min(width, ceil(max(...path.map((p) => p[0])) + s)),
    top = max(0, floor(min(...path.map((p) => p[1])) - s)),
    bottom = min(height, ceil(max(...path.map((p) => p[1])) + s));
  if (left >= right || top >= bottom) return;
  for (let y = top; y < bottom; y++) scratch.fill(EMPTY, y * width + left, y * width + right);
  let a = path[0];
  for (let j = 0; j < path.length - 1; j++) {
    for (let step = 1; step <= 10; step++) {
      const b = interpolate(path, j, step / 10);
      sweep(a, b, scratch, width, height);
      a = b;
    }
  }
  for (let y = top; y < bottom; y++) {
    const soft = s * (0.09 + 0.37 * sat(0.72 + (y - path[1][1]) / s));
    for (let n = y * width + left; n < y * width + right; n++) {
      const h = scratch[n];
      if (h === EMPTY) continue;
      const blend = max(0, soft - abs(h - z[n]));
      z[n] = max(h, z[n]) + (blend * blend) / (4 * soft);
    }
  }
}

function contact(field, W, H, cx, cy, r, amount) {
  if (amount < 0.001) return;
  const bottom = min(H, ceil(cy + r)),
    right = min(W, ceil(cx + r)),
    inv = 1 / (r * r);
  for (let y = max(0, floor(cy - r)); y < bottom; y++) {
    const v = (cy - y) ** 2;
    for (let x = max(0, floor(cx - r)); x < right; x++) {
      const a = max(0, 1 - ((cx - x) ** 2 + v) * inv);
      field[y * W + x] += amount * a * a * a;
    }
  }
}
function streak(x) {
  const u = max(0, 1 - x * x);
  return u * u * u;
}
function shade(arm, ratio, src, out, z, light, current, halo, W, H) {
  const cx = arm.px * ratio,
    cy = arm.py * ratio,
    s = arm.s * ratio;
  const warm = arm.hand === 'L',
    dir = arm.dir;
  const left = max(0, floor(min(cx - 4.5 * s, ...arm.fingers.map((f) => f.x * ratio - s)))),
    right = min(W, ceil(max(cx + 4.5 * s, ...arm.fingers.map((f) => f.x * ratio + s))));
  const span = max(1, round(1.39 * ratio));
  for (let y = 0; y < H; y++) {
    const v = (y - cy) / s;
    for (let x = left; x < right; x++) {
      const i = y * W + x,
        h = z[i];
      if (h === EMPTY) continue;
      const east = z[i + span],
        west = z[i - span],
        north = z[i - span * W],
        south = z[i + span * W];
      const fx = ((west - east) / span) * 0.5,
        fy = ((north - south) / span) * 0.5;
      const nz = 1 / sqrt(1 + fx * fx + fy * fy),
        nx = fx * nz,
        ny = fy * nz;
      const edge = 1 - nz;
      const rim = max(abs(east - h), abs(west - h), abs(north - h), abs(south - h)) > s * 0.47;
      const u = (x - cx) / s;
      // A narrow refraction lobe keeps key boundaries readable through glass.
      const shift = s * (0.27 + 0.48 * edge);
      const rx = max(0, min(W - 1, round(x - nx * shift))),
        ry = max(0, min(H - 1, round(y - ny * shift)));
      // Prevent the dark rail cutting a hard line across the palm.

      const blend = sat((y / ratio - 190) / 47);

      const q = 4 * (rx + ry * W),
        p = i * 4;
      const key = 0.48 - 0.21 * edge,
        lens = 0.19 + 0.095 * edge;
      const feather = 0.56 * streak((y / ratio - 216) / 33);
      const through = key * (1 - feather),
        rear = lens * (1 - feather),
        diffuse = (key + lens) * feather;
      const front = 4 * (rx + round(194 * ratio) * W),
        back = 4 * (rx + round(244 * ratio) * W);
      const r =
          src[p] * through +
          src[q] * rear +
          diffuse * (src[front] * (1 - blend) + src[back] * blend),
        g =
          src[p + 1] * through +
          src[q + 1] * rear +
          diffuse * (src[front + 1] * (1 - blend) + src[back + 1] * blend),
        b =
          src[p + 2] * through +
          src[q + 2] * rear +
          diffuse * (src[front + 2] * (1 - blend) + src[back + 2] * blend);
      // Broad cool reflection, a pair of vertical strip lights, and the
      // narrow warm caustic where the palm curves into the wrist.
      const spec = nx * 0.88 - ny * 0.39 + nz * 0.25;
      const strip = nx + 0.26 * ny + 0.027 * v + 0.028 * u;
      const top = ny - 0.12 * nx + 0.048 * u;
      const blue = streak((spec - 0.83) * 2.55) * 0.73 + streak((strip - 0.49) * 8) * 0.32;
      const ice = streak((spec + 0.5) * 4.2) * 0.4 + streak((top + 0.57) * 3) * 0.32;
      const line =
        streak((strip + 0.584) * 13) * 0.48 +
        streak((strip - 0.57) * 16) * 0.21 +
        streak((top + 0.61) * 12) * 0.41 +
        streak((spec - 0.927) * 17) * 0.34;
      const wristU = u - arm.wristX / arm.s;
      const glint =
        streak(
          (v - arm.wristY / arm.s + 0.24 - 0.24 * wristU * wristU + (0.23 + arm.yaw) * wristU) * 9,
        ) * streak((wristU + 0.14) * 0.81);
      const inner = streak((strip - 0.05 * dir - 0.05 * ny) * 29) * streak((u - 0.35) * 0.61);
      const gold =
        streak((strip + 0.26) * 18) * 0.12 +
        0.59 * glint +
        0.25 * inner +
        streak((top - 0.39) * 19) * 0.15;
      const core = sat(light[i]),
        aura = 0.1 + 0.14 * edge;
      const glancing =
        streak((strip + 0.478 + 0.06 * ny) * 23) * 0.24 +
        streak((strip - 0.68 - 0.08 * ny) * 21) * 0.32;
      const white =
        56 * ice + 146 * line + 123 * edge * edge + (rim ? 48 : 0) + core * 5 + 134 * glancing;
      const red = warm ? 1 : 0.49,
        green = warm ? 0.5 : 0.28,
        indigo = warm ? 0.16 : 1;
      const tint = core * 79 + aura * 87;
      out[p] = r + 14 + white + 46 * blue + 114 * gold + tint * red;
      out[p + 1] = g + 22 + white + 91 * blue + 69 * gold + tint * green;
      out[p + 2] = b + 29 + white + 128 * blue + 36 * gold + tint * indigo;
      const filament = current[i],
        bloom = halo[i];
      if (bloom > 0.001) {
        const edge = sat(filament * 1.37),
          diffuse = sat(bloom * 0.94) * (1 - edge);
        const transmission = 1 - edge - diffuse;
        out[p] = out[p] * transmission + diffuse * (warm ? 255 : 171) + edge * 255;
        out[p + 1] =
          out[p + 1] * transmission + diffuse * (warm ? 147 : 87) + edge * (warm ? 252 : 241);
        out[p + 2] =
          out[p + 2] * transmission + diffuse * (warm ? 40 : 255) + edge * (warm ? 213 : 255);
      }
    }
  }
}

// Small, symmetric optical filter on the glass only. Integrates subpixel
// specular highlights without softening the notation or piano key seams.
function soften(z, px, tmp, W, H, arm, ratio) {
  const margin = arm.s * 3.6;
  const a = max(1, floor(ratio * min(arm.px - margin, ...arm.fingers.map((f) => f.x - arm.s))));
  const b = min(W - 1, ceil(ratio * max(arm.px + margin, ...arm.fingers.map((f) => f.x + arm.s))));
  if (a >= b) return;

  for (let y = 0; y < H; y++) {
    for (let i = y * W + a; i < y * W + b; i++) {
      const p = i * 4;
      for (let k = p; k < p + 3; k++) tmp[k] = (px[k - 4] + 2 * px[k] + px[k + 4] + 2) >> 2;
    }
  }
  for (let y = 1; y < H - 1; y++) {
    for (let i = y * W + a; i < y * W + b; i++) {
      if (
        z[i] === EMPTY &&
        z[i - 1] === EMPTY &&
        z[i + 1] === EMPTY &&
        z[i - W] === EMPTY &&
        z[i + W] === EMPTY
      )
        continue;
      const p = i * 4;
      for (let k = p; k < p + 3; k++)
        px[k] = (tmp[k - W * 4] + 2 * tmp[k] + tmp[k + W * 4] + 2) >> 2;
    }
  }
}

function buildCrystal(data, board, ratio) {
  const W = round(1280 * ratio),
    H = round(DEPTH * ratio),
    scale = 216 / 276;
  const surface = createCanvas(W, H),
    ctx = surface.getContext('2d');
  const keys = createCanvas(W, round(276 * ratio)),
    base = keys.getContext('2d');
  ctx.scale(ratio, ratio);
  base.scale(ratio, ratio);
  const rig = createRig(data, { width: board.width, x: (k, y) => board.x(k, y / scale) });
  // The depth field extends beyond the visible frame to avoid a lit seam at
  // the bottom where the forearm continues out of view.
  const deep = H + 6;
  const z = new Float32Array(W * deep),
    scratch = new Float32Array(W * deep),
    light = new Float32Array(W * H),
    src = new Uint8ClampedArray(W * H * 4);
  const current = new Float32Array(W * H),
    halo = new Float32Array(W * H);
  const tmp = new Uint8ClampedArray(src.length);
  const rail = ramp(
    ctx,
    0,
    216,
    0,
    276,
    '#373747',
    '#121222',
    '#080915',
    '#25273a',
    '#0b0d19',
    '#040610',
    '#080b1b',
  );

  // A centered exposure on the moving hand only. Three physical poses are
  // sampled inside this frame. The backdrop, highlights and attack/envelope
  // times all stay on the exact clock. No frame history or delayed key lights.
  const before = new Uint8ClampedArray(src.length),
    after = new Uint8ClampedArray(src.length);
  function drawArm(arm, pixels) {
    z.fill(EMPTY);
    light.fill(0);
    current.fill(0);
    halo.fill(0);
    palm(arm, ratio, z, W, deep);
    for (const f of arm.fingers) {
      finger(f, ratio, arm.s * ratio, z, scratch, W, deep);
      if (data.current !== false) emit(arm, f, ratio, current, halo, W, H);
      const [x, y] = f.path[2];
      contact(light, W, H, f.x * ratio, f.y * ratio, arm.s * ratio * 1.5, f.energy * 1.22);
      contact(light, W, H, x * ratio, y * ratio, arm.s * ratio * 1.33, f.energy * 0.48);
    }
    shade(arm, ratio, src, pixels, z, light, current, halo, W, H);
    soften(z, pixels, tmp, W, H, arm, ratio);
  }
  function expose(now, early, late, pixels) {
    let span = 0;
    for (const f of early.fingers) {
      for (const j of [1, 2, 4]) {
        const a = f.path[j],
          b = late.fingers[f.j].path[j];
        span = max(span, Math.hypot(b[0] - a[0], b[1] - a[1]));
      }
    }
    // Slow motions are already subpixel at this shutter speed. Cap the
    // width of a fast sweep to preserve the single edge on the glass rim.
    const gain = sat((span - 1.35) / 1.48);
    if (gain < 0.03) return drawArm(now, pixels);
    const weight = 0.244 * gain * gain * (3 - 2 * gain);
    const extent = min(1, 3.61 / span);
    for (const arm of [early, late]) {
      for (const name of ['px', 'py', 'wristX', 'wristY', 'roll', 'drift', 'flex', 'yaw'])
        arm[name] = now[name] + (arm[name] - now[name]) * extent;
      for (const f of arm.fingers) {
        const anchor = now.fingers[f.j];
        for (const prop of ['energy', 'age', 'velocity', 'touch', 'phase']) f[prop] = anchor[prop];
        for (const [j, point] of f.path.entries()) {
          const rest = anchor.path[j];
          for (let k = 0; k < 4; k++) point[k] = rest[k] + extent * (point[k] - rest[k]);
        }
        [f.x, f.y] = f.path.at(-1);
      }
    }
    before.set(pixels);
    after.set(pixels);
    drawArm(now, pixels);
    drawArm(early, before);
    drawArm(late, after);
    const margin = now.s * 4.7;
    const x0 = max(0, floor(ratio * min(now.px - margin, ...now.fingers.map((f) => f.x - now.s))));
    const x1 = min(W, ceil(ratio * max(now.px + margin, ...now.fingers.map((f) => f.x + now.s))));
    for (let y = 0; y < H; y++)
      for (let i = 4 * (y * W + x0); i < 4 * (y * W + x1); i++)
        pixels[i] += weight * (before[i] + after[i] - 2 * pixels[i]);
  }
  function show(c, t, held) {
    const arms = rig.sample(t);
    // The recording may keep ringing under the pedal after the hand
    // releases. Match the key travel to contact; retain unassigned tones.
    held = rig.lights(t, held);
    board.draw(base, held, t);
    ctx.drawImage(keys, 0, 0, 1280, 216);
    ctx.fillStyle = '#11162d54';
    ctx.fillRect(0, 0, 1280, 216);
    ctx.fillStyle = rail;
    ctx.fillRect(0, 216, 1280, DEPTH - 216);
    ctx.fillStyle = '#83849a5c';
    ctx.fillRect(0, 232, 1280, 1.3);
    for (const e of held) {
      const x = board.x(coord(e.pitch), 276),
        pal = color[e.hand];
      if (black(e.pitch)) continue;
      const w = board.width * 1.1;
      ctx.save();
      ctx.globalAlpha = e.level ?? 1;
      const dip = 4.1 * (e.level ?? 1);
      ctx.fillStyle = pal[2];
      ctx.fillRect(x - w * 0.47, 215, w * 0.94, 6 + dip);
      ctx.fillStyle = pal[0];
      ctx.fillRect(x - w * 0.47, 213 + dip, w * 0.94, 2.5);
      glow(ctx, x, 215, w, 17, pal[1] + '99');
      ctx.restore();
    }
    for (const arm of arms) {
      const { px, py, s, hand } = arm;
      glow(ctx, px + 5, py + s * 0.86, s * 2.74, s * 2.38, '#070c2485');
      for (const f of arm.fingers) {
        glow(ctx, f.x + 4, f.y + 5, s * 0.74, s * 0.66, '#040c2265');
        if (f.energy > 0.001) {
          ctx.save();
          ctx.globalAlpha = min(1, f.energy);
          glow(ctx, f.x, f.y, s * 0.98, s * 0.92, color[hand][1] + 'af');
          ctx.restore();
        }
      }
    }
    const frame = ctx.getImageData(0, 0, W, H);
    src.set(frame.data);
    const dt = 0.14 / Math.max(48, data.fps || 60);
    const early = rig.sample(t - dt),
      late = rig.sample(t + dt);
    arms.forEach((arm, i) => expose(arm, early[i], late[i], frame.data));
    ctx.save();
    ctx.resetTransform();
    ctx.putImageData(frame, 0, 0);
    ctx.restore();
    shoot(c, surface, rig.camera(t));
  }
  return { show, sample: rig.sample, camera: rig.camera };
}
module.exports = { buildCrystal };
