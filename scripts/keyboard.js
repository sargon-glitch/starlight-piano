// Keyboard plane in white-key units. Hands and highlight paths share this projection.
const { createCanvas, Path2D } = require('@napi-rs/canvas');
const { floor, abs, round, min, max, exp } = Math;
const keys = [0, 0.44, 1, 1.56, 2, 3, 3.41, 4, 4.5, 5, 5.59, 6];
const black = (p) => [1, 3, 6, 8, 10].includes(p % 12);
const coord = (p) => 7 * floor(p / 12) + keys[p % 12];
const color = {
  L: ['#ffe395', '#ffac41', '#f78520', '#d7561b'],
  R: ['#efdaff', '#c192ff', '#9864fa', '#6333c1'],
};
function fill(c, p, col, stroke, width = 1) {
  if (typeof p === 'string') p = new Path2D(p);
  if (col) {
    c.fillStyle = col;
    c.fill(p);
  }
  if (stroke) {
    c.strokeStyle = stroke;
    c.lineWidth = width;
    c.stroke(p);
  }
}
function ramp(c, x, y, u, v, ...cols) {
  let g = c.createLinearGradient(x, y, u, v);
  cols.forEach((p, i) => g.addColorStop(i / (cols.length - 1), p));
  return g;
}
function glow(c, x, y, w, h, col) {
  c.save();
  c.translate(x, y);
  c.scale(w, h);
  let g = c.createRadialGradient(0, 0, 0, 0, 0, 1);
  g.addColorStop(0, col);
  g.addColorStop(1, col.slice(0, 7) + '00');
  c.fillStyle = g;
  c.fillRect(-1, -1, 2, 2);
  c.restore();
}
function keyboard(data, ratio) {
  const base = createCanvas(1280 * ratio, 276 * ratio);
  const c = base.getContext('2d');
  c.scale(ratio, ratio);
  const mid = data.first + 0.5 * (data.count - 1),
    width = 1280 / (data.count - 0.85);
  const glass = data.hands !== 'simple';
  const sx = glass ? (y) => 0.979 + y * 0.000268 : (y) => 0.964 + y * 0.00051;
  const x = (a, y) => 640 + (a - mid) * width * sx(y);
  const visible = Array.from({ length: 88 }, (_, i) => i + 21).filter(
    (n) => abs(coord(n) - mid) < data.count / 2 + 1,
  );
  const whiteSet = visible.filter((p) => !black(p)),
    blackSet = visible.filter(black);
  function natural(c, p, hit) {
    const key = coord(p),
      l = key - 0.5,
      r = key + 0.5;
    const left = x(l, 19),
      right = x(r, 19),
      a = x(l, 294),
      b = x(r, 294);
    const shape = new Path2D(
      'M' +
        (left + (glass ? 0.54 : 0.92)) +
        ' 19 L' +
        (right - (glass ? 0.54 : 0.92)) +
        ' 19 L' +
        (b - (glass ? 0.68 : 1.15)) +
        ' 294 L' +
        (a + (glass ? 0.68 : 1.15)) +
        ' 294Z',
    );
    const col = hit ? color[hit.hand] : null;
    fill(
      c,
      shape,
      col
        ? ramp(c, left, 19, left, 282, col[3], col[1], col[0], col[1], col[2])
        : ramp(
            c,
            left,
            20,
            left,
            291,
            ...(glass
              ? ['#4e5370', '#a5abc8', '#bbc2d5', '#c8c8d5', '#d4d1d9', '#dedbe3']
              : ['#51506a', '#949bb5', '#b8bfd3', '#e7eaf6', '#dadbe8', '#babfd3']),
          ),
    );
    c.save();
    c.clip(shape);
    let dx = x(key, 286) - x(key, 18),
      w = right - left;
    fill(
      c,
      shape,
      ramp(
        c,
        left,
        18,
        left + w,
        18 - (w * dx) / 272,
        ...(glass
          ? ['#100c2732', '#ffffff06', '#ffe9cb06', '#2e263504', '#dff1fc06', '#1713231c']
          : ['#161a3c60', '#ffffff10', '#ffedd808', '#141f3b0c', '#ffffff28', '#1c204144']),
      ),
    );
    if (hit) {
      let u = x(key, 180);
      glow(c, u, 167, w * 0.88, 103, col[0] + 'df');
      fill(c, 'M' + left + ' 19 L' + a + ' 293', null, col[0], 2);
    }
    c.restore();
    fill(
      c,
      'M' + (left + 1.8) + ' 19 L' + (a + 1.9) + ' 293',
      null,
      glass ? '#ffffff26' : '#ffffff86',
      1.16,
    );
    fill(
      c,
      'M' + (right - 1.52) + ' 19 L' + (b - 1.81) + ' 293',
      null,
      glass ? '#090e2659' : '#090e26a0',
      1.22,
    );
  }
  function sharp(c, p, hit, shadow = true) {
    const u = coord(p),
      x0 = x(u, 17),
      yb = (hit ? 159 : 154) + (glass ? 12 : 0),
      x1 = x(u, yb),
      w = width;
    const l = x0 - (glass ? 0.266 : 0.298) * w,
      r = x0 + (glass ? 0.266 : 0.298) * w,
      a = x1 - (glass ? 0.283 : 0.319) * w,
      b = x1 + (glass ? 0.283 : 0.319) * w;
    const body =
      'M' +
      l +
      ' 12 L' +
      r +
      ' 12 L' +
      (b + 1) +
      ' ' +
      (yb + 4) +
      ' Q' +
      b +
      ' ' +
      (yb + 8) +
      ' ' +
      (b - 4) +
      ' ' +
      (yb + 8) +
      ' L' +
      (a + 3) +
      ' ' +
      (yb + 8) +
      ' Q' +
      (a - 2) +
      ' ' +
      (yb + 8) +
      ' ' +
      (a - 2) +
      ' ' +
      (yb + 4) +
      ' Z';
    const col = hit ? color[hit.hand] : null;
    if (shadow) {
      c.save();
      c.translate(2.2, 5);
      fill(c, body, '#14132aa8', '#17193524', 6);
      c.restore();
      glow(c, x1, yb + 6, w * 0.75, 12, '#0a0c2882');
    }
    fill(c, body, col ? col[3] : '#060915', col ? col[1] : '#04071a', 1.1);
    const cap =
      'M' +
      (l + 1) +
      ' 15 H' +
      (r - 1) +
      ' L' +
      (b - 1.55) +
      ' ' +
      (yb - 8) +
      ' Q' +
      b +
      ' ' +
      (yb - 4) +
      ' ' +
      (b - 4) +
      ' ' +
      (yb - 4) +
      ' H' +
      (a + 3) +
      ' Q' +
      a +
      ' ' +
      (yb - 4) +
      ' ' +
      (a + 1.5) +
      ' ' +
      (yb - 8) +
      'Z';
    fill(
      c,
      cap,
      col
        ? ramp(c, 0, 17, 0, yb, col[3], col[2], col[1], col[0])
        : ramp(
            c,
            l,
            15,
            r,
            15 - ((r - l) * (x1 - x0)) / 132,
            ...(glass
              ? ['#515570', '#303449', '#151829', '#212639', '#2c3146', '#4e5467']
              : ['#4a526d', '#1e2334', '#101628', '#111729', '#1a1e30', '#49495c']),
          ),
    );
    fill(
      c,
      cap,
      ramp(c, 0, 5, 0, yb - 4, '#04041bb9', '#0d092000', '#eae9ff09', '#0c143800', '#959aaa24'),
    );
    fill(
      c,
      'M' + (l + 2) + ' 26 L' + (a + 2) + ' ' + (yb - 7) + ' L' + (b - 3) + ' ' + (yb - 7),
      null,
      col ? col[0] : '#bfc7ec70',
      1.45,
    );
    fill(
      c,
      'M' + a + ' ' + (yb + 5) + ' L' + b + ' ' + (yb + 5),
      null,
      col ? col[2] : '#a4a6b457',
      1.2,
    );
    if (hit) glow(c, x1, yb - 35, w * 0.8, 75, col[1] + '83');
  }
  c.fillStyle = '#0c1123';
  c.fillRect(0, 0, 1280, 276);
  whiteSet.forEach((p) => natural(c, p, null));
  blackSet.forEach((p) => sharp(c, p, null));
  const shade = createCanvas(1280 * ratio, 276 * ratio),
    z = shade.getContext('2d');
  z.scale(ratio, ratio);
  z.fillStyle = ramp(z, 0, 12, 0, 68, '#050615cb', '#1717325c', '#12152b00');
  z.fillRect(0, 12, 1280, 56);
  z.fillStyle = ramp(z, 0, 0, 0, 21, '#0a0914', '#161427', '#302033', '#17131f', '#050718');
  z.fillRect(0, 0, 1280, 21);
  z.fillStyle = ramp(z, 0, 0, 1280, 0, '#916556', '#eed39d', '#855e4f');
  z.fillRect(0, 15, 1280, 1);
  z.fillStyle = ramp(
    z,
    0,
    0,
    1280,
    0,
    '#171b3860',
    '#19193608',
    '#16163500',
    '#19193608',
    '#171b3860',
  );
  z.fillRect(0, 0, 1280, 276);
  if (glass) {
    z.fillStyle = ramp(z, 0, 0, 0, 23, '#0b0b12', '#0c0b15', '#090912', '#22202c', '#080811');
    z.fillRect(0, 0, 1280, 23);
    z.fillStyle = ramp(z, 0, 23, 0, 35, '#150913', '#32040996', '#42040400');
    z.fillRect(0, 23, 1280, 12);
  }
  function draw(ctx, events, t) {
    ctx.drawImage(base, 0, 0, 1280, 276);
    const down = new Map(events.map((e) => [e.pitch, e]));
    const whites = events.filter((e) => !black(e.pitch));
    ctx.save();
    for (let e of whites) {
      ctx.globalAlpha = e.level ?? 1;
      natural(ctx, e.pitch, e);
    }
    ctx.globalAlpha = 1;
    for (let p of blackSet) {
      const e = down.get(p),
        neighbor = whites.some((e) => abs(e.pitch - p) === 1);
      if (neighbor && (!e || e.level < 1)) sharp(ctx, p, null, false);
      if (e) {
        ctx.globalAlpha = e.level ?? 1;
        sharp(ctx, p, e, false);
        ctx.globalAlpha = 1;
      }
    }
    ctx.restore();
    ctx.drawImage(shade, 0, 0, 1280, 276);
    for (let e of events) {
      let q = coord(e.pitch),
        col = color[e.hand],
        y = black(e.pitch) ? 124 : 177;
      ctx.save();
      ctx.globalAlpha = e.level ?? 1;
      glow(ctx, x(q, y), y, width * 0.89, 45, col[0] + 'a4');
      ctx.globalAlpha *= 0.5 + 0.48 * exp(-max(0, t - e.start) * 12);
      glow(ctx, x(q, 22), 19, width * 0.9, 19, col[1] + '9c');
      ctx.restore();
    }
  }
  return { width, mid, x, draw };
}
module.exports = { keyboard, coord, black, color, fill, ramp, glow };
