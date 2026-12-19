const { createCanvas, Path2D } = require('@napi-rs/canvas');
const { coord, black, color, ramp, fill, glow } = require('./keyboard');
const { max, min, abs, sin, cos, PI, hypot } = Math;
const sat = (x) => min(1, max(0, x)),
  mix = (a, b, u) => a + (b - a) * u;
function smooth(t) {
  t = sat(t);
  return t * t * (3 - 2 * t);
}
function upper(events, time, key) {
  let lo = 0,
    hi = events.length;
  while (lo < hi) {
    const i = (lo + hi) >> 1;
    if (events[i][key] <= time) lo = i + 1;
    else hi = i;
  }
  return lo;
}
const offsets = [-2.28, -1.04, -0.18, 0.73, 1.75];
const joints = [-1.18, -0.99, -0.18, 0.65, 1.39];
const idle = [183, 128, 110, 126, 153],
  front = [192, 156, 147, 156, 171];
function oval(c, x, y, w, h, angle, col) {
  c.beginPath();
  c.ellipse(x, y, w, h, angle, 0, 2 * PI);
  c.fillStyle = col;
  c.fill();
}
function buildHands(data, board, ratio) {
  const buffer = createCanvas(1280 * ratio, 276 * ratio);
  const layer = buffer.getContext('2d');
  layer.scale(ratio, ratio);
  layer.lineJoin = 'round';
  const byHand = {};
  for (let h of 'LR') {
    const a = data.events.filter((e) => e.hand === h).map((e) => ({ ...e }));
    const track = data.wrists[h];
    for (let e of a) {
      // Release physical contact ahead of a leap. The sound and score keep their source duration.
      const current = Math.max(0, upper(track, e.start, 0) - 1);
      for (let i = current + 1; i < track.length; i++) {
        const next = track[i],
          span = next[0] - track[i - 1][0],
          jump = abs(next[1] - track[i - 1][1]);
        if (next[0] > e.end + 0.38) break;
        const lead = moveTime(span, jump) * Math.min(1, jump * 0.55 + 0.12);
        if (next[0] - lead < e.end && jump > 0.22) {
          e.end = Math.min(e.end, Math.max(e.start + 0.05, next[0] - lead));
          break;
        }
      }
    }
    byHand[h] = offsets.map((_, idx) => a.filter((e) => e.finger === idx + 1));
  }
  const w = board.width,
    unit = min(57, max(31, w));
  function moveTime(dt, delta) {
    return min(0.39, 0.123 + 0.027 * delta, dt * 0.76);
  }
  function palmAt(h, t) {
    let track = data.wrists[h];
    if (!track.length) return null;
    let i = upper(track, t, 0);
    if (i === track.length) return track[i - 1][1];
    if (i === 0) return track[0][1];
    const [t0, a] = track[i - 1],
      [t1, b] = track[i];
    const travel = moveTime(t1 - t0, abs(b - a));
    return mix(a, b, smooth((t - t1 + travel) / travel));
  }
  function pose(h, t, anchor) {
    const dir = h === 'R' ? 1 : -1;
    let fingers = [],
      reach = 0,
      compression = 0;
    for (let j = 0; j < 5; j++) {
      const list = byHand[h][j],
        idx = upper(list, t, 'start');
      const a = list[idx - 1],
        b = list[idx];
      const relaxed = anchor + offsets[j] * dir * 0.87;
      function target(e) {
        return [coord(e.pitch), black(e.pitch) ? (j === 0 ? 124 : 104 + abs(j - 2) * 4) : front[j]];
      }
      let x = relaxed,
        y = idle[j],
        hold = 0,
        weight = 0,
        pressed = false;
      if (a && a.end > t) {
        [x, y] = target(a);
        hold = smooth((t - a.start + 0.038) / 0.08) * smooth((a.end - t + 0.044) / 0.08);
        weight = 1;
        pressed = true;
      } else if (a && b && b.start - a.end < 0.42) {
        const [ax, ay] = target(a),
          [bx, by] = target(b);
        const phase = sat((t - a.end) / max(0.01, b.start - a.end));
        x = mix(ax, bx, smooth(phase));
        y = mix(ay, by, smooth(phase)) - 19 * sin(PI * phase);
        weight = 0.85 + 0.15 * abs(cos(PI * phase));
      } else {
        let after = a ? smooth(1 - (t - a.end) / 0.17) : 0,
          before = b ? smooth(1 - (b.start - t) / 0.19) : 0;
        if (after > 0 || before > 0) {
          weight = max(after, before);
          let [nx, ny] = target(after > before ? a : b);
          x = mix(x, nx, weight);
          y = mix(y, ny, weight) - 13 * sin(PI * weight);
        }
      }
      reach = max(reach, weight * sat((151 - y) / 40));
      compression = max(compression, hold);
      fingers.push({ x: x * dir, y: y + hold * 5, j, weight, pressed, hold });
    }
    // Lay free fingers along the hand fan without displacing fingertips on played notes.
    const pinned = fingers.filter((f) => f.pressed || f.weight > 0.88);
    for (const tip of fingers) {
      if (tip.pressed || tip.weight > 0.8) continue;
      let desired = tip.x,
        originalY = tip.y;
      let left = pinned.filter((x) => x.j < tip.j).at(-1),
        right = pinned.find((x) => x.j > tip.j);
      if (left && right) {
        tip.x = mix(left.x, right.x, (tip.j - left.j) / (right.j - left.j));
        const space = (right.x - left.x) / (right.j - left.j);
        if (space < 0.65) tip.y -= sat((0.65 - space) / 0.4) * (tip.j % 2 ? 20 : 35);
      } else if (left) tip.x = max(tip.x, left.x + 0.61 * (tip.j - left.j));
      else if (right) tip.x = min(tip.x, right.x - 0.61 * (right.j - tip.j));
      const confidence =
        smooth((max(left?.weight || 0, right?.weight || 0) - 0.88) / 0.12) *
        (1 - smooth(tip.weight / 0.8));
      tip.x = mix(desired, tip.x, confidence);
      tip.y = mix(originalY, tip.y, confidence);
    }
    const py = 210 - 22 * reach + 3 * compression + 2.7 * sin(t * 3.7);
    const px = board.x(anchor, py);
    for (let f of fingers)
      if (!f.pressed) {
        const rest = anchor * dir + offsets[f.j] * 0.88;
        const distance = f.x - rest;
        // Prevent a free finger being left behind when a large leap is already in progress.
        const soften = 1 - smooth((f.weight - 0.55) / 0.45);
        f.x = mix(f.x, rest + 1.18 * Math.tanh(distance / 1.18), soften);
      }
    for (let f of fingers) {
      f.tip = [((board.x(f.x * dir, f.y) - px) * dir) / unit, (f.y - py) / unit];
      f.root = [joints[f.j], [0.93, 0.025, -0.12, 0.004, 0.28][f.j]];
    }
    return { fingers, px, py, dir, h };
  }
  function finger(c, f, side) {
    let [ax, ay] = f.root,
      [ex, ey] = f.tip;
    const j = f.j,
      press = f.hold;
    let radius = [0.401, 0.336, 0.356, 0.337, 0.29][j];
    let dx = ex - ax,
      dy = ey - ay;
    let curl = 0.26 + (0.16 - 0.24 * press);
    let bx = ax + 0.45 * dx + [-0.15, -0.106, 0.03, 0.119, 0.18][j] * (0.82 + 0.36 * press);
    let by = max(ey + 0.26, ay + 0.43 * dy - curl * 0.8);
    let cx = ax + 0.82 * dx + [-0.06, -0.072, 0.018, 0.091, 0.112][j];
    let cy = max(ey + 0.138, ay + 0.78 * dy - curl * 0.45);
    const curve = [
      [ax, ay, 1.15],
      [bx, by, 1.035],
      [cx, cy, 0.885],
      [ex, ey, 0.79],
    ];
    const sides = [[], []];
    for (let k = 0; k < 4; k++) {
      let a = curve[max(0, k - 1)],
        b = curve[min(3, k + 1)];
      let x = b[0] - a[0],
        y = b[1] - a[1],
        len = max(0.0001, hypot(x, y));
      let n = (radius * curve[k][2]) / len;
      for (let d = 0; d < 2; d++)
        sides[d].push([curve[k][0] - (d ? 1 : -1) * n * y, curve[k][1] + (d ? 1 : -1) * n * x]);
    }
    let [a, b, d, e] = sides[0],
      [v, u, l, m] = sides[1];
    let len = max(0.05, hypot(ex - cx, ey - cy));
    const ex0 = ((ex - cx) / len) * radius * 0.98,
      ey0 = ((ey - cy) / len) * radius * 0.98;
    const p = new Path2D();
    const avg = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    p.moveTo(...a);
    p.quadraticCurveTo(...b, ...avg(b, d));
    p.quadraticCurveTo(...d, ...e);
    p.bezierCurveTo(e[0] + ex0, e[1] + ey0, m[0] + ex0, m[1] + ey0, ...m);
    p.quadraticCurveTo(...l, ...avg(l, u));
    p.quadraticCurveTo(...u, ...v);
    p.closePath();
    const nx = -dy / max(0.06, hypot(dx, dy)),
      ny = dx / max(0.06, hypot(dx, dy));
    let r = radius;
    let grad = ramp(
      c,
      bx - r * nx,
      by - r * ny,
      bx + r * nx,
      by + r * ny,
      '#dae8fd',
      '#91a6be',
      '#5a6a89',
      '#536381',
      '#667e9f',
      '#7088a8',
      '#c2daff',
    );
    fill(c, p, grad, '#d8efffe9', 0.043);
    c.save();
    c.clip(p);
    fill(c, p, ramp(c, ax, ay, ex, ey, '#1a274582', '#637aaa16', '#e5f6ff3f', '#222f5377'));
    // A narrow caustic on one edge, soft reflected light at the joints.
    const rim = new Path2D();
    rim.moveTo(...a);
    rim.quadraticCurveTo(...b, ...avg(b, d));
    rim.quadraticCurveTo(...d, ...e);
    rim.bezierCurveTo(e[0] + ex0, e[1] + ey0, m[0] + ex0, m[1] + ey0, ...m);
    fill(c, rim, null, '#faffffb0', 0.07);
    for (let [x, y, scale] of [curve[1], curve[2]]) {
      let angle = Math.atan2(ny, nx);
      c.save();
      c.translate(x, y);
      c.rotate(angle);
      let q = radius * scale * 0.78;
      fill(c, 'M' + -q + ' -.02 Q0 .13 ' + q + ' -.028', null, '#e2f1ff77', 0.021);
      fill(c, 'M' + -q * 0.8 + ' .06 Q0 .17 ' + q * 0.8 + ' .04', null, '#27365577', 0.014);
      oval(c, -q * 0.48, -0.095, 0.071, 0.13, 0.44, '#f3ffff60');
      c.restore();
    }
    // Convex knuckles refract the key light around the dorsal ridges.
    c.save();
    c.translate(bx, by);
    c.rotate(Math.atan2(dx, -dy) * 0.6);
    let cap = radius * 0.94;
    glow(c, 0, -0.03, cap * 1.24, 0.54, '#eefcff93');
    fill(
      c,
      'M' +
        -cap +
        ' .12 C' +
        (-cap - 0.04) +
        ' -.34 ' +
        -cap * 0.42 +
        ' -.42 .09 -.36 Q' +
        cap +
        ' -.33 ' +
        cap +
        ' .12',
      null,
      '#effaffcc',
      0.029,
    );
    fill(c, 'M' + -cap * 0.8 + ' .19 Q-.12 -.33 ' + cap * 0.72 + ' -.19', null, '#e4f1ff91', 0.021);
    fill(c, 'M' + -cap * 0.44 + ' .43 Q-.16 .04 .02 -.32', null, '#cde5ffc4', 0.024);
    fill(c, 'M' + cap * 0.63 + ' .33 Q.12 -.04 .24 -.17', null, '#4a6388be', 0.034);
    oval(c, -cap * 0.57, -0.23, 0.107, 0.057, -0.7, '#faffffd4');
    c.restore();
    let a1 = Math.atan2(ex - cx, cy - ey);
    c.save();
    c.translate(ex, ey);
    c.rotate(a1);
    oval(c, 0, 0.022, r * 0.46, r * 0.51, 0, '#b4d0e852');
    fill(c, 'M-.13 0 Q0 -.18 .145 0', null, '#fbffff9d', 0.022);
    c.restore();
    if (f.pressed) glow(c, ex, ey, 0.61, 0.62, color[side][1] + 'cf');
    c.restore();
  }
  function paint(ctx, hand) {
    const { px, py, dir, fingers, h } = hand;
    ctx.save();
    ctx.translate(px, py);
    ctx.scale(dir * unit, unit);
    ctx.lineCap = 'round';
    for (const f of fingers) {
      const [x, y] = f.tip;
      glow(ctx, x + 0.09, y + 0.19, 0.57, 0.63, f.pressed ? '#121229c8' : '#0a122aa0');
      for (let k = 0; k < 4; k++)
        fill(
          ctx,
          'M' +
            (f.root[0] + 0.09) +
            ' ' +
            (f.root[1] + 0.18) +
            'L' +
            (x + 0.084) +
            ' ' +
            (y + 0.18),
          null,
          '#10132d13',
          0.55 + 0.1 * k,
        );
    }
    glow(ctx, 0, 0.81, 2.63, 2.1, '#0a122ab0');
    ctx.restore();
    const c = layer;
    c.clearRect(0, 0, 1280, 276);
    c.save();
    c.translate(px, py);
    c.scale(dir * unit, unit);
    for (let j of [4, 3, 2, 1, 0]) finger(c, fingers[j], h);
    // Back of the hand blends the five proximal bones into one continuous wrist.
    const palm =
      'M-1.58 1.16 C-1.63 .76 -1.45 .26 -1.35 -.025 Q-1.29 -.265 -.99 -.245 Q-.64 -.19 -.49 -.299 Q-.28 -.416 -.08 -.38 Q.25 -.24 .53 -.24 Q.87 -.23 1.09 -.007 Q1.65 -.074 1.713 .41 C1.88 1.61 1.39 2.19 1.31 2.91 L1.26 4.4 H-1.11 L-1.13 2.65 Q-1.17 1.95 -1.58 1.16Z';
    fill(
      c,
      palm,
      ramp(
        c,
        -1.65,
        0.5,
        1.8,
        0.12,
        '#c2d5ea',
        '#61718c',
        '#4e627f',
        '#667f9d',
        '#405673',
        '#7d96af',
        '#c4dcf6',
      ),
    );
    const rim = 'M-1.57 1.15 Q-1.31 1.99 -1.11 2.63 M1.68 .31 C1.91 1.6 1.35 2.26 1.3 2.87';
    fill(c, rim, null, '#dfefffc0', 0.036);
    for (let j = 1; j < 5; j++) {
      const [x, y] = fingers[j].root;
      glow(c, x, y + 0.06, 0.41, 0.54, '#c9daf174');
      fill(c, 'M' + (x - 0.32) + ' ' + (y + 0.04) + 'q.1 -.46 .53 -.22', null, '#dce9ffcb', 0.03);
      fill(c, 'M' + (x - 0.36) + ' ' + y + 'q-.11 .52 .32 1.13', null, '#cfddff8c', 0.024);
      const tendon =
        'M' + (x - 0.24) + ' ' + (y - 0.09) + ' Q' + (x - 0.4) + ' .39 ' + x * 0.52 + ' 2.06';
      fill(c, tendon, null, '#eaf4ff8e', 0.031);
      const curve =
        'M' + (x + 0.25) + ' ' + y + ' Q' + (x + 0.4) + ' .57 ' + (x * 0.55 + 0.14) + ' 1.85';
      fill(c, curve, null, '#2c426943', 0.068);
      glow(c, x - 0.13, y + 0.13, 0.26, 0.34, '#e0f2ff69');
    }
    fill(c, 'M-1.42 .52 Q-1.06 .72 -.78 1.67', null, '#c4e1ff87', 0.038);
    glow(c, -0.25, 0.97, 1.65, 1.52, '#97cee24b');
    c.restore();
    ctx.save();
    ctx.globalAlpha = 0.65;
    ctx.drawImage(buffer, 0, 0, 1280, 276);
    ctx.restore();
  }
  function show(ctx, t) {
    let a = palmAt('L', t),
      b = palmAt('R', t);
    if (a !== null && b !== null && b >= a && b - a < 3.74) {
      let d = (3.74 - b + a) * 0.5;
      a -= d;
      b += d;
    }
    if (a !== null) paint(ctx, pose('L', t, a));
    if (b !== null) paint(ctx, pose('R', t, b));
  }
  return { show, pose, palmAt };
}
module.exports = { buildHands, upper };
