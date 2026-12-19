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
  [-0.265, 0.058, -0.235, 0.068, -0.193],
  [-0.165, 0.791, -0.122, 0.229, -0.15],
  [0.012, 1.232, -0.071, 0.369, -0.076],
  [0.298, 1.503, 0.023, 0.43, -0.049],
  [0.66, 1.6, -0.035, 0.488, -0.038],
  [0.93, 1.59, -0.072, 0.539, -0.017],
  [1.284, 1.51, -0.113, 0.562, 0.002],
  [1.654, 1.315, -0.143, 0.556, 0.04],
  [2.063, 1.076, -0.13, 0.539, 0.11],
  [2.455, 0.984, -0.085, 0.53, 0.197],
  [2.98, 0.987, -0.049, 0.538, 0.303],
  [3.76, 1.005, -0.018, 0.562, 0.521],
  [5.4, 1.16, 0, 0.62, 0.95],
  [8, 1.398, 0, 0.727, 1.389],
];
// The heading of the wrist and the arch of the palm are continuous.
// Use this same section for silhouette, normals and internal highlights.
function contour(arm, dy, j = 0) {
  const v = dy < 0 ? dy : (dy * 2.51 * arm.s) / arm.wristY;
  while (j < sections.length - 2 && v > sections[j + 1][0]) j++;
  const t = sat((v - sections[j][0]) / (sections[j + 1][0] - sections[j][0]));
  const [, w, offset, depth, base] = interpolate(sections, j, t);
  const u0 = sat((v - 0.19) / 2.34),
    hinge = u0 * u0 * (3 - 2 * u0);
  const reach = max(v - 2.1, 0);
  const center =
    arm.dir * offset +
    (arm.wristX / arm.s) * hinge +
    ((reach * reach) / (0.55 + reach)) * arm.drift * 0.82;
  return { j, w, center, depth, base, hinge, v };
}
function palm(arm, ratio, z, width, height) {
  const { dir, roll, flex } = arm;
  const s = arm.s * ratio,
    py = arm.py * ratio,
    px = arm.px * ratio;
  let j = 0;
  for (let y = max(0, ceil(py + s * sections[0][0])); y < height; y++) {
    const row = contour(arm, (y - py) / s, j);
    j = row.j;
    const center = px + row.center * s,
      half = row.w * s;
    const hi = min(width - 1, floor(center + half));
    for (let x = max(0, ceil(center - half)); x <= hi; x++) {
      const u = (dir * (x - center)) / half;
      const h =
        row.base +
        row.depth * sqrt(max(0, 1 - u * u)) +
        (roll * row.w * (1 - 0.75 * row.hinge) - 0.031) * u +
        flex * row.hinge * 0.126;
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
  // Broad first web and thumb pad. Taper the skin to the joint,
  // keeping the bones fixed underneath the asymmetric web.
  if (!f.j) {
    const pad = path[1],
      root = path[2];
    pad[1] += 0.085 * s;
    pad[2] -= 0.19 * s;
    pad[3] += 0.17 * s;
    root[1] += 0.04 * s;
    root[2] -= 0.137 * s;
    root[3] += 0.07 * s;
  }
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
    const soft = s * (0.065 + 0.214 * sat(0.72 + (y - path[1][1]) / s));
    for (let n = y * width + left; n < y * width + right; n++) {
      const h = scratch[n];
      if (h === EMPTY) continue;
      const blend = max(0, soft - abs(h - z[n]));
      z[n] = max(h, z[n]) + (blend * blend) / (4 * soft);
    }
  }
}

// Secondary reflection of the bent glass finger. A foreshortened ring
// turns with the proximal joint. Only the near and far arcs catch the light.
function facetGlints(f, ratio, field, W, H) {
  const a = f.path[1],
    p = f.path[2],
    q = f.path[3];
  const r = p[3] * ratio;
  const cx = p[0] * ratio,
    cy = p[1] * ratio;
  const dx = p[0] - a[0],
    dy = p[1] - a[1];
  const len = Math.max(1, Math.hypot(dx, dy));
  const vx = dx / len,
    vy = dy / len;
  const b = max(0, floor(cy - 1.2 * r)),
    hi = min(H, ceil(cy + 1.2 * r));
  const left = max(0, floor(cx - 1.2 * r)),
    right = min(W, ceil(cx + 1.2 * r));
  const stretch = 0.32 + 0.27 * sat(Math.hypot(p[0] - q[0], p[1] - q[1]) / (2 * p[3]));
  for (let y = b; y < hi; y++) {
    for (let x = left; x < right; x++) {
      const u = ((x - cx) * vy - (y - cy) * vx) / r;
      const v = ((x - cx) * vx + (y - cy) * vy) / r;
      const arc = u * u + (v - 0.219) ** 2 / (stretch * stretch);
      const k = streak((arc - 0.818) * 3.22);
      const j = streak((u + 0.19 * v + 0.406) * 11) * streak((v - 0.21) * 1.2);
      field[y * W + x] += k * (9 + 54 * sat(1.1 * u + 0.64 * v + 0.33)) + 24 * j;
    }
  }
}

// Fuse the thenar pad and the first web in the depth field before computing
// refraction. Fair only the junction. The fingertip, the keyboard and the
// projected highlights stay sharp. The two channels carry coverage and depth.
function smoothWeb(arm, ratio, z, scratch, W, H) {
  const s = arm.s * ratio,
    [, , mcp] = arm.fingers[0].path;
  const cx = (mcp[0] + arm.px - arm.dir * 1.49 * arm.s) * 0.5 * ratio,
    cy = mcp[1] * ratio;
  const rad = Math.max(2, Math.round(s * 0.159));
  const l = max(0, floor(cx - s * 0.95) - 2 * rad),
    r = min(W, ceil(cx + s * 0.95) + 2 * rad);
  const t = max(0, floor(cy - s * 0.956) - 2 * rad),
    b = min(H, ceil(cy + s * 0.956) + 2 * rad);
  const w = r - l,
    h = b - t;
  if (w <= 0 || h <= 0) return;
  if (w * h * 4 > scratch.length) scratch = new Float32Array(w * h * 4);
  let source = 0,
    dest = w * h * 2;
  for (let y = t; y < b; y++) {
    for (let x = l; x < r; x++) {
      const k = 2 * ((y - t) * w + x - l),
        z0 = z[y * W + x];
      scratch[k] = z0 === EMPTY ? 0 : 1;
      scratch[k + 1] = z0 === EMPTY ? 0 : z0;
    }
  }
  // Tent kernel with running sums in each direction.
  function pass(count, n, stride, step) {
    for (let i = 0; i < count; i++) {
      const offset = 2 * i * step;
      const stride2 = 2 * stride;
      let occupied = 0,
        depth = 0;
      for (let j = -rad; j < n; j++) {
        if (j + rad < n) {
          const k = source + offset + (j + rad) * stride2;
          occupied += scratch[k];
          depth += scratch[k + 1];
        }
        if (j > rad) {
          const k = source + offset + (j - rad - 1) * stride2;
          occupied -= scratch[k];
          depth -= scratch[k + 1];
        }
        if (j >= 0) {
          const k = dest + offset + j * stride2;
          scratch[k] = occupied;
          scratch[k + 1] = depth;
        }
      }
    }
    [source, dest] = [dest, source];
  }
  pass(h, w, 1, w);
  pass(h, w, 1, w);
  pass(w, h, w, 1);
  pass(w, h, w, 1);
  const area = (rad * 2 + 1) ** 4;
  for (let y = t; y < b; y++) {
    const dv = (y - cy) / (s * 0.956);
    for (let x = l; x < r; x++) {
      const du = (x - cx) / (s * 0.95);
      const mix = sat(1.04 * (1 - du * du - dv * dv));
      if (mix <= 0) continue;
      const k = 2 * ((y - t) * w + x - l);
      const a = scratch[k] / area;
      const i = y * W + x;
      if (a <= 0 || (z[i] === EMPTY && a < 0.5 - 0.111 * mix)) continue;
      const height = scratch[k + 1] / scratch[k] - 0.64 * s * (1 - a) ** 2;
      z[i] = z[i] === EMPTY ? height : z[i] + (height - z[i]) * mix;
    }
  }
}

// The depth map includes a few more rows below the visible glass.
function glassSurface(arm, ratio, z, scratch, facet, W, H) {
  const deep = z.length / W;
  facet.fill(0);
  z.fill(EMPTY);
  palm(arm, ratio, z, W, deep);
  for (const f of arm.fingers) {
    finger(f, ratio, arm.s * ratio, z, scratch, W, deep);
    // Merge the web once both thumb and index are in the depth field.
    // Only the four long fingers have a separate knuckle reflection.
    if (f.j === 1) smoothWeb(arm, ratio, z, scratch, W, deep);
    if (f.j !== 0) facetGlints(f, ratio, facet, W, H);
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
function shade(arm, ratio, src, out, z, light, current, halo, W, H, facet) {
  const cx = arm.px * ratio,
    cy = arm.py * ratio,
    s = arm.s * ratio;
  const warm = arm.hand === 'L',
    dir = arm.dir;
  const left = max(0, floor(min(cx - 4.5 * s, ...arm.fingers.map((f) => f.x * ratio - s)))),
    right = min(W, ceil(max(cx + 4.5 * s, ...arm.fingers.map((f) => f.x * ratio + s))));
  const span = max(1, round(1.39 * ratio));
  let section = 0;
  for (let y = 0; y < H; y++) {
    const v = (y - cy) / s;
    const row = contour(arm, max(v, -0.263), section);
    section = row.j;
    // A long softbox on either side appears twice through the curved
    // palm. Follow the wrist cross sections so light flows into the arm.
    const qv = row.v;
    const shoulder = streak((qv - 1.58) * 0.73),
      heel = streak((qv - 2.43) * 0.98);
    const onset = sat((qv - 0.19) * 1.24);
    const curl = (dir * arm.wristX) / arm.s;
    const centerShift = 0.1 * arm.roll + 0.042 * arm.flex + 0.037 * curl;
    const striation = 0.832 - 0.192 * shoulder + 0.046 * heel - 0.038 * dir * arm.yaw;
    const lamp = 0.858 - 0.189 * shoulder + 0.086 * heel - 0.042 * dir * arm.yaw;
    const field = sat((v + 0.12) * 2.4);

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
      const key = 0.51 - 0.194 * edge,
        lens = 0.174 + 0.17 * edge;
      const feather = 0.32 * streak((y / ratio - 216) / 33);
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
      const blue = streak((spec - 0.83) * 2.55) * 0.64 + streak((strip - 0.49) * 8) * 0.32;
      const ice = streak((spec + 0.5) * 4.2) * 0.4 + streak((top + 0.57) * 3) * 0.32;
      const line =
        streak((strip + 0.584) * 13) * 0.48 +
        streak((strip - 0.57) * 16) * 0.21 +
        streak((top + 0.61) * 12) * 0.41 +
        streak((spec - 0.927) * 17) * 0.34;
      const cu = (u - row.center) / row.w;
      const join = cu * dir < 0 ? streak((v - 0.74) * 0.78) : 0;
      const coverage =
        sat((1.06 - abs(cu)) * 10) * (1 - join) + join * sat((1.394 - abs(cu)) * 2.04);
      const palmArea = coverage * field;
      const digit = 1 - palmArea;
      const side = abs(cu);
      const wrap = onset * coverage * (1 - join * 0.53);
      const inner = (cu < 0 ? striation : lamp) + centerShift * cu;
      const d =
        side - inner - 0.017 * streak((qv - 0.75) * 1.5) + 0.026 * streak((qv - 1.78) * 1.46);
      const path = streak(d * 7.42);
      const wide = streak((d - 0.086) * 4.27);
      const refraction =
        wrap *
        (0.448 * wide +
          0.173 * path +
          0.339 * streak((d + 0.037) * 22) +
          0.146 * streak((d - 0.128) * 38));
      const innerGhost = wrap * streak((d + 0.195 + 0.047 * heel) * 41);
      const softFold = streak((qv - 2.3) * 1.11);
      const cut = wrap * (streak((d + 0.09) * 40) * 0.67 + streak((d - 0.136) * 43) * 0.268);
      const wristU = u - arm.wristX / arm.s + 0.063 * dir;
      const arc =
        v -
        arm.wristY / arm.s +
        0.055 -
        0.297 * wristU * wristU +
        (0.241 + 0.46 * arm.yaw) * wristU;
      const circle = streak((wristU + 0.062) * 0.873);
      const amber =
        (streak(arc * 17.5) + streak(arc * 4.2) * 0.49 + streak(arc * 1.85) * 0.24) * circle;
      // The light is narrow on the glass fingers, with a second reflection
      // from the far wall. Keep the broad back of the hand transparent.
      const core = sat(light[i]);
      const fold =
        streak((strip + 0.38 - ny * 0.08) * 14) * 0.24 +
        streak((strip - 0.15 + ny * 0.08) * 18) * 0.21 +
        streak((strip + 0.74 + ny * 0.23) * 23) * 0.43 +
        streak((spec + 0.605) * 16) * 0.25;
      const glancing =
        streak((strip + 0.478 + 0.06 * ny) * 23) * 0.24 +
        streak((strip - 0.68 - 0.08 * ny) * 21) * 0.32;
      const vein = cu + 0.625 - 0.11 * qv + 0.047 * arm.yaw;
      const thin =
        streak((strip + 0.034) * 43) * 0.046 +
        streak((strip - 0.11) * 34) * 0.041 +
        (0.21 * streak(vein * 38) + 0.085 * streak(vein * 8)) * wrap * streak((qv - 1.6) * 0.584);
      const frost = digit + 0.198 * palmArea;
      const white =
        (78 * ice + 132 * line + 149 * (fold + glancing)) * frost +
        131 * edge * edge +
        (rim ? 54 : 0) +
        84 * cut;
      const gold = 98 * amber + thin * 123 + digit * 40 * streak((strip + 0.38) * 8);
      const azure = blue * (0.18 + 0.69 * digit);
      const tint = core * 38;
      const cool = streak((top - 0.09) * 3.2) * digit * 19;
      const caustic = refraction * (0.764 + 0.172 * shoulder - 0.223 * softFold);
      const haze = palmArea * sat((232 - y / ratio) / 59) * 0.421;
      const level = sat((v - 0.02) / 0.791);
      const floorLight = 33 + level * 59;
      const fill = haze * floorLight;
      const energy = 1 - haze;
      const warmth =
        (side < 0.67 ? 0 : streak((side - 0.84) * 6)) * wrap * (1 - sat((qv - 2.11) / 0.97));
      const thread = shoulder * streak((d + 0.17 * (1.84 - qv)) * 35);
      const base = 7 + white + cool + fill + innerGhost * 31 + facet[i] + thread * 34;
      out[p] =
        r * energy +
        base +
        5 +
        7 * warmth +
        azure * 36 +
        gold * 1.14 +
        tint * (warm ? 1 : 0.38) +
        caustic * (cu < 0 ? 120 : 64);
      out[p + 1] =
        g * energy +
        base +
        10 +
        azure * 91 +
        gold * 0.66 +
        tint * (warm ? 0.46 : 0.19) +
        caustic * (cu < 0 ? 124 : 131);
      out[p + 2] =
        b * energy +
        base +
        17 +
        azure * 136 +
        gold * 0.38 +
        tint * (warm ? 0.152 : 1) +
        caustic * (cu < 0 ? 126 : 205);
      const filament = current[i],
        bloom = halo[i];
      if (bloom > 0.001) {
        const edge = sat(filament * 1.01),
          diffuse = sat(bloom * 0.6) * (1 - edge);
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
    '#211921',
    '#060509',
    '#262435',
    '#08070c',
    '#040307',
    '#06060a',
    '#070709',
  );

  // The vertical ivory faces stay aligned with the top surface.
  const fascia = createCanvas(W, round(16 * ratio)),
    front = fascia.getContext('2d');
  front.scale(ratio, ratio);
  for (let i = -1; i <= data.count; i++) {
    const x = board.x(data.first + i, 276),
      step = board.x(data.first + i + 1, 276) - x;
    front.fillStyle = ramp(front, 0, 0, 0, 14, '#787483', '#625d6d', '#48414c');
    front.fillRect(x - step / 2 + 1.06, 0, step - 2.12, 13.6);
  }
  const lacquer = ramp(ctx, 0, 0, 1280, 0, '#8f635f', '#392b36', '#1a202b', '#2f4770', '#272636');
  // A centered exposure on the moving hand only. Three physical poses are
  // sampled inside this frame. The backdrop, highlights and attack/envelope
  // times all stay on the exact clock. No frame history or delayed key lights.
  const before = new Uint8ClampedArray(src.length),
    after = new Uint8ClampedArray(src.length);
  const facet = new Float32Array(W * H);
  function drawArm(arm, pixels) {
    glassSurface(arm, ratio, z, scratch, facet, W, H);
    light.fill(0);
    current.fill(0);
    halo.fill(0);
    for (const f of arm.fingers) {
      if (data.current !== false) emit(arm, f, ratio, current, halo, W, H);
      const [x, y] = f.path[2];
      contact(light, W, H, f.x * ratio, f.y * ratio, arm.s * ratio * 1.5, f.energy * 1.22);
      contact(light, W, H, x * ratio, y * ratio, arm.s * ratio * 1.33, f.energy * 0.48);
    }
    shade(arm, ratio, src, pixels, z, light, current, halo, W, H, facet);
    soften(z, pixels, tmp, W, H, arm, ratio);
  }
  function expose(now, early, late, pixels, resample) {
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
    // Shorten the exposure in time. Linear mixing of joint positions
    // here would shorten even rigid finger bones between two poses.
    if (extent < 1) {
      early = resample(-extent);
      late = resample(extent);
    }
    for (const arm of [early, late]) {
      for (const f of arm.fingers) {
        const anchor = now.fingers[f.j];
        for (const prop of ['energy', 'age', 'velocity', 'touch', 'phase']) f[prop] = anchor[prop];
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
    ctx.fillStyle = '#12132d3a';
    ctx.fillRect(0, 0, 1280, 216);
    ctx.fillStyle = rail;
    ctx.fillRect(0, 216, 1280, DEPTH - 216);
    ctx.drawImage(fascia, 0, 215, 1280, 16);
    ctx.fillStyle = lacquer;
    ctx.fillRect(0, 238, 1280, 2.2);
    ctx.fillStyle = '#333043';
    ctx.fillRect(0, 259, 1280, 0.85);
    for (const e of held) {
      const x = board.x(coord(e.pitch), 276),
        pal = color[e.hand];
      if (black(e.pitch)) continue;
      const w = board.width * 1.1;
      ctx.save();
      ctx.globalAlpha = e.level ?? 1;
      const dip = 4.1 * (e.level ?? 1);
      ctx.fillStyle = pal[2];
      ctx.fillRect(x - w * 0.47, 215, w * 0.94, 13 + dip);
      ctx.fillStyle = pal[0];
      ctx.fillRect(x - w * 0.47, 213 + dip, w * 0.94, 2.5);
      glow(ctx, x, 215, w, 17, pal[1] + '99');
      ctx.restore();
    }
    for (const arm of arms) {
      const { px, py, s, hand } = arm;
      glow(ctx, px + 5, py + s * 0.86, s * 2.74, s * 2.38, '#070c2468');
      for (const f of arm.fingers) {
        glow(ctx, f.x + 4, f.y + 5, s * 0.74, s * 0.66, '#040c2265');
        if (f.energy > 0.001) {
          ctx.save();
          ctx.globalAlpha = min(1, f.energy);
          glow(ctx, f.x, f.y, s * 0.9, s * 0.85, color[hand][1] + '81');
          ctx.restore();
        }
      }
    }
    const frame = ctx.getImageData(0, 0, W, H);
    src.set(frame.data);
    const dt = 0.14 / Math.max(48, data.fps || 60);
    const early = rig.sample(t - dt),
      late = rig.sample(t + dt);
    arms.forEach((arm, i) =>
      expose(arm, early[i], late[i], frame.data, (offset) => rig.sample(t + dt * offset)[i]),
    );
    ctx.save();
    ctx.resetTransform();
    ctx.putImageData(frame, 0, 0);
    ctx.restore();
    shoot(c, surface, rig.camera(t));
  }
  return { show, sample: rig.sample, camera: rig.camera };
}
module.exports = { buildCrystal, contour, glassSurface };
