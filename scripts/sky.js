const { createCanvas, Path2D } = require('@napi-rs/canvas');
const { sin, cos, PI } = Math;
let seed = 27123,
  rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const W = 1280,
  H = 168;
let c;
function stops(g, a) {
  a.forEach((s, i) =>
    Array.isArray(s) ? g.addColorStop(...s) : g.addColorStop(i / (a.length - 1), s),
  );
  return g;
}
function lg(x, y, u, v, ...a) {
  return stops(c.createLinearGradient(x, y, u, v), a);
}
function rg(x, y, w, ...a) {
  return stops(c.createRadialGradient(x, y, 0, x, y, w), a);
}
function rect(x, y, w, h, color) {
  c.fillStyle = color;
  c.fillRect(x, y, w, h);
}
function dot(x, y, w, h, color, rot = 0) {
  c.fillStyle = color;
  c.beginPath();
  c.ellipse(x, y, w, h, rot, 0, PI * 2);
  c.fill();
}
function path(p, f, s, t = 1) {
  p = typeof p == 'string' ? new Path2D(p) : p;
  if (f) {
    c.fillStyle = f;
    c.fill(p);
  }
  if (s) {
    c.lineWidth = t;
    c.strokeStyle = s;
    c.stroke(p);
  }
}
function line(x, y, u, v, s, t = 1) {
  c.beginPath();
  c.moveTo(x, y);
  c.lineTo(u, v);
  c.strokeStyle = s;
  c.lineWidth = t;
  c.stroke();
}
function glow(x, y, w, h, color) {
  c.save();
  c.translate(x, y);
  c.scale(w, h);
  rect(-1, -1, 2, 2, rg(0, 0, 1, color, color.slice(0, 7) + '00'));
  c.restore();
}
function star(x, y, size, col) {
  c.save();
  c.translate(x, y);
  c.scale(size, size);
  path('M0 -1 Q.05 -.06 .68 0 Q.06 .06 0 1 Q-.06 .06 -.68 0 Q-.05 -.06 0 -1', col);
  c.restore();
}
function palm(x, y, s, d) {
  c.save();
  c.translate(x, y);
  c.scale(s * d, s);
  const ink = '#0b0a21';
  path('M-2 0Q0 -24 6 -47 Q2 -23 2 0Z', ink);
  c.translate(5, -46);
  for (let i = 0; i < 11; i++) {
    c.save();
    c.rotate(i * 2.4);
    c.scale(0.5 + rand() * 0.6, 0.6 + rand() * 0.47);
    path('M0 0 Q9 -8 19 5 Q12 .1 0 0', ink);
    for (let j = 0; j < 18; j++) {
      let a = j / 18;
      line(
        a * 18,
        -10 * a + 14 * a * a,
        a * 18 + rand() * 3,
        -10 * a + 14 * a * a + rand() * 5,
        ink,
        0.65,
      );
    }
    c.restore();
  }
  c.restore();
}
const bg = createCanvas(W * 2, H * 2);
c = bg.getContext('2d');
c.scale(2, 2);
rect(
  0,
  0,
  W,
  H,
  lg(
    0,
    0,
    0,
    148,
    '#080c1c',
    [0.2, '#141733'],
    [0.46, '#392964'],
    [0.67, '#95507c'],
    [0.78, '#ee876e'],
    '#39264f',
  ),
);
glow(641, 115, 610, 102, '#ffab637f');
glow(1080, 77, 340, 112, '#4f50b477');
for (let i = 0; i < 90; i++) {
  let x = rand() * W,
    y = rand() * 65 + 39;
  glow(x, y, rand() * 100 + 16, rand() * 4 + 0.2, '#ffaa9c1b');
}
for (let i = 0; i < 340; i++) {
  let x = rand() * W,
    y = rand() * 104,
    z = rand() ** 3 * 0.7 + 0.12;
  dot(x, y, z, z, rand() < 0.5 ? '#ffdeba8a' : '#edddff8a');
}
for (let j = 0; j < 3; j++) {
  let p = 'M0 167 ';
  for (let i = 0; i <= W; i += 6)
    p +=
      'L' +
      i +
      ' ' +
      (105 +
        j * 10 +
        4 * sin(i * 0.03 + j) +
        2 * sin(i * 0.067) +
        2 * rand() +
        5 * sin(i * 0.009 + j * 5) -
        9 * cos(i * 0.008 + j));
  path(p + 'L1280 167Z', ['#66376999', '#462860ab', '#261b46b6'][j]);
}
for (let j = 0; j < 3; j++)
  for (let i = 0; i < 300; i++) {
    let x = rand() * W,
      h = (4 + rand() * 8) * (1 + 3.3 * Math.exp(-(((x - 1025) / 70) ** 2)) * rand()),
      y = 129 + 6 * j - h,
      w = rand() * 11 + 2;
    let shade = ['#49315c', '#302450', '#201c40'][j];
    rect(x, y, w, h + 6, shade);
    if (rand() > 0.7) rect(x + w * 0.15, y - 3, w * 0.6, 3, shade);
    for (let a = 1; a < w - 1; a += 2)
      for (let b = 1; b < h; b += 2.6)
        if (rand() < 0.25) rect(x + a, y + b, 1, 0.8, rand() > 0.5 ? '#ffb76999' : '#cab4ff80');
  }
for (let [x, y, w] of [
  [990, 79, 12],
  [1034, 63, 14],
  [1060, 80, 12],
  [1010, 94, 14],
  [1075, 90, 15],
]) {
  rect(x, y, w, 133 - y, '#161530');
  rect(x + 2, y - 4, w - 4, 5, '#151631');
  line(x + w / 2, y, x + w / 2, y - 12, '#1d1835', 1);
  dot(x + w / 2, y - 12, 1, 1, '#ff936d');
  glow(x + w / 2, y - 12, 5, 5, '#ff54549c');
  for (let j = 0; j < 13; j++) {
    rect(x + 1, y + 3 + j * 3.4, 2 + rand() * (w - 3), 0.8, j % 2 ? '#ffc87ebe' : '#918bc899');
  }
}
rect(0, 131, W, 28, lg(0, 131, 0, 158, '#1c1937', '#0a0c20'));
for (let i = 0; i < 1850; i++) {
  let x = rand() * W,
    y = 130 + rand() * 18,
    w = rand() ** 5 * 1.6 + 0.25;
  let b = rand() > 0.25 ? '#ffbf77' : '#c0affb';
  dot(x, y, w, w * 0.54, b + 'ac');
  if (w > 1) glow(x, y, 7, 4, b + '68');
}
path('M0 90 Q80 120 153 103 Q240 94 286 117 Q360 138 431 144 L496 159 H0Z', '#100e23');
path('M1040 153 Q1090 138 1150 135 Q1200 135 1280 93 V160Z', '#0c0b20');
for (let [x, y, s, d] of [
  [50, 120, 1.48, 1],
  [77, 119, 1, -1],
  [1170, 142, 0.76, 1],
  [1217, 134, 1.25, 1],
  [1257, 119, 1.9, -1],
  [284, 124, 0.75, 1],
  [297, 125, 0.56, -1],
])
  palm(x, y, s, d);
function dome(x, y, s) {
  c.save();
  c.translate(x, y);
  c.scale(s, s);
  rect(-19, -16, 38, 17, '#9c5862');
  rect(-22, -17, 44, 3, '#ffca88');
  dot(0, -18, 16, 15, '#17152e');
  rect(-16, -18, 32, 3, '#14142c');
  path('M-16 -18 A16 15 0 0 1 16 -18 M-5 -18 Q-5 -47 5 -19 M-18 -17 H18', null, '#efaa76', 0.8);
  for (let i = -16; i <= 16; i += 5.25) rect(i, -12, 3, 10, '#ffe2a2');
  glow(0, -7, 35, 23, '#ffab475e');
  c.restore();
}
rect(120, 94, 130, 10, '#8d4851');
rect(119, 94, 132, 2, '#fbc28b');
for (let i = 120; i < 250; i += 6) rect(i, 97, 3, 6, '#ffd493');
dome(184, 103, 1.23);
dome(128, 104, 0.65);
dome(242, 104, 0.65);
for (let i = 0; i < 185; i++) {
  let x = rand() * 307;
  dot(x, 110 + Math.max(0, x - 229) * 0.23, rand() * 7, rand() * 8, '#0e0d20');
}
rect(0, 129, W, 28, lg(0, 129, 0, 157, '#070a1a00', '#070a1a77', '#08091b'));
rect(0, 149, W, 19, lg(0, 149, 0, 168, '#100e21', '#29203b', '#110d22', '#060814'));
rect(0, 149, W, 0.7, '#ffdaaa7a');
rect(0, 159, W, 2.1, lg(0, 0, W, 0, '#925e4c', '#f8be6e', '#fff3bf', '#edbb96', '#ae7386'));
glow(634, 160, 700, 4, '#ffd78355');
glow(623, 110, 360, 91, '#ffad7956');
glow(640, 118, 188, 43, '#ffba6d8f');
glow(650, 156, 185, 8, '#ffce8b91');
const points = Array.from({ length: 104 }, () => [
  rand() * 1280,
  3 + rand() * 103,
  rand(),
  rand() * PI * 2,
]);
const lamps = Array.from({ length: 62 }, () => [rand() * W, 128 + rand() * 16, rand(), rand() * 6]);
function drawSky(ctx, t, mode = 'normal', flash = 0) {
  c = ctx;
  c.save();
  c.scale(1, 214 / 168);
  c.imageSmoothingQuality = 'medium';
  c.drawImage(bg, 0, 0, W, H);
  for (let [x, y, s, phase] of points) {
    let q = (0.56 + 0.44 * sin(t * (1.3 + s) + phase)) * s;
    if (q < 0.23) continue;
    star(x, y, q * 4, '#fff6e7dc');
    if (q > 0.6) glow(x, y, 9 * q, 10 * q, '#ffcfcb6e');
  }
  for (let [x, y, s, a] of lamps) {
    let power = (0.54 + 0.46 * sin(2 * t * s + a)) * (0.62 + 0.27 * flash);
    c.globalAlpha = power;
    glow(x, y, 6, 3, '#ffb87288');
  }
  c.globalAlpha = 1;
  if (mode !== 'off') {
    const spacing = mode === 'sparse' ? 8.9 : 4.9;
    const sweep = Math.floor((t - 0.72) / spacing);
    const u = (t - 0.72 - sweep * spacing) / 1.37;
    if (sweep >= 0 && u <= 1) {
      const x = [904, 492, 1087, 651, 750][sweep % 5] - 174 * u;
      const y = 15 + ((sweep * 17) % 24) + 58 * u;
      c.globalAlpha = sin(PI * u);
      for (let j = 0; j < 2; j++) {
        const tail = lg(
          x,
          y,
          x + 102,
          y - 34,
          j === 0 ? '#ffecb25e' : '#fff9e6',
          '#ffbba452',
          '#ffba8600',
        );
        line(x, y, x + 102, y - 34, tail, j === 0 ? 3.5 : 0.96);
      }
      glow(x, y, 14, 12, '#fff09a8a');
      star(x, y, 6, '#fffadb');
    }
  }
  c.globalAlpha = 1;
  glow(640, 143, 315, 25, '#ffd28720');
  c.restore();
}
module.exports = drawSky;
