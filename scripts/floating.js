// The engraved strip, highlights and trails share the same oblique score plane.
'use strict';
const path = require('node:path');
const { createCanvas, loadImage } = require('@napi-rs/canvas');
const { ramp, color, glow } = require('./keyboard');
const { upper } = require('./hands');
const { max, min, PI, sin, cos, abs, exp } = Math;
const clamp = (v, lo = 0, hi = 1) => min(hi, max(lo, v));

function camera(notes, duration, fps, width) {
  // Low-pass the monotone notehead positions, not the attacks. Even at a cut
  // between printed systems, the camera can look ahead without delaying sound.
  const anchors = [];
  for (const [time, , x] of notes) {
    const p = anchors[anchors.length - 1];
    if (!p || (time - p.time > 0.035 && x > p.x + 4)) anchors.push({ time, x });
  }
  const left = -54,
    right = max(left, width - 1000),
    count = Math.ceil(duration * fps) + 2;
  let positions = Float64Array.from({ length: count }, (_, i) => {
    const t = i / fps;
    const j = upper(anchors, t, 'time');
    const a = anchors[max(0, j - 1)],
      b = anchors[min(anchors.length - 1, j)];
    const f = a === b ? 0 : clamp((t - a.time) / (b.time - a.time));
    const x = a.x + (b.x - a.x) * f;
    return clamp(x - 392, left, right);
  });
  for (let pass = 0; pass < 3; pass++) {
    const span = Math.round(fps * 0.34),
      filter = new Float64Array(count);
    let sum = 0;
    for (let j = -span; j <= span; j++) sum += positions[clamp(j, 0, count - 1)];
    for (let i = 0; i < count; i++) {
      filter[i] = sum / (span * 2 + 1);
      sum += positions[min(i + span + 1, count - 1)] - positions[max(i - span, 0)];
    }
    positions = filter;
  }
  return (t) => positions[clamp(Math.round(t * fps), 0, count - 1)];
}

function backdrop(ratio) {
  const base = createCanvas(1280 * ratio, 230 * ratio),
    c = base.getContext('2d');
  c.scale(ratio, ratio);
  c.fillStyle = ramp(c, 0, 0, 0, 230, '#060918', '#11142b', '#13132d', '#080c1c');
  c.fillRect(0, 0, 1280, 230);
  glow(c, 478, 70, 590, 168, '#6c50903c');
  glow(c, 984, 134, 510, 145, '#38429240');
  glow(c, 398, 162, 390, 94, '#ae5b5220');
  for (let i = 0; i < 340; i++) {
    const x = (i * 153.19 + sin(i * 7) * 81) % 1280,
      y = (i * 33.063 + cos(i) * 38) % 230;
    const r = 0.3 + ((i * 1.891) % 1) ** 4;
    c.fillStyle = i % 7 ? '#dbceff55' : '#ffdab589';
    c.beginPath();
    c.arc(x, y, r, 0, 2 * PI);
    c.fill();
  }
  return base;
}
function spark(c, x, y, size, palette) {
  c.save();
  c.translate(x, y);
  c.scale(size, size);
  c.fillStyle = palette;
  c.beginPath();
  c.moveTo(0, -1);
  c.quadraticCurveTo(0.06, -0.08, 0.86, 0);
  c.quadraticCurveTo(0.06, 0.04, 0, 1);
  c.quadraticCurveTo(-0.06, 0.08, -0.86, 0);
  c.quadraticCurveTo(-0.05, -0.06, 0, -1);
  c.fill();
  c.restore();
}
function pathTo(c, a, b, k) {
  const x = a[2] + (b[2] - a[2]) * k;
  const arc = clamp((b[2] - a[2]) * 0.25, 10, 26);
  const y = a[3] + (b[3] - a[3]) * k - arc * 4 * k * (1 - k);
  return [x, y];
}
function flight(c, a, b, t) {
  const length = b[0] - a[0],
    begin = b[0] - min(0.28, length * 0.75);
  if (t < begin || t > b[0] + 0.31 || length > 1.2 || b[2] - a[2] > 325 || b[2] - a[2] < 12) return;
  const p = clamp((t - begin) / (b[0] - begin));
  const tail = clamp((t - b[0]) / 0.31);
  const pal = color[b[4]];
  c.save();
  c.lineCap = 'round';
  const [x0, y0] = pathTo(c, a, b, tail),
    [x1, y1] = pathTo(c, a, b, p);
  for (const [stroke, width] of [
    [pal[1] + '30', 5],
    [pal[1] + 'b5', 1.65],
    [pal[0] + 'ee', 0.73],
  ]) {
    c.beginPath();
    c.moveTo(x0, y0);
    for (let i = 1; i <= 18; i++) c.lineTo(...pathTo(c, a, b, tail + ((p - tail) * i) / 18));
    c.globalAlpha = (1 - tail) * 0.86;
    c.lineWidth = width;
    c.strokeStyle = stroke;
    c.stroke();
  }
  for (let i = 1; i < 11; i++) {
    let k = p - (i / 10) * min(0.56, p);
    if (k < tail) continue;
    c.globalAlpha = (1 - i / 11) * (1 - tail) * 0.9;
    const [x, y] = pathTo(c, a, b, k);
    spark(c, x, y + sin(i * 12.9 + b[2]) * 5, 1.9, pal[0]);
  }
  if (t < b[0]) {
    c.globalAlpha = sin(p * PI) ** 0.55;
    glow(c, x1, y1, 10, 10, pal[1] + 'b5');
    spark(c, x1, y1, 4.2, '#fffff9');
  }
  c.restore();
}
function light(c, n, r, t) {
  const [at, off, x, y, hand] = n;
  const pal = color[hand],
    age = t - at;
  if (age < 0 || t > off + 0.18) return;
  c.save();
  c.globalAlpha = clamp((off + 0.18 - t) / 0.18);
  const power = 1 + 0.3 * exp(-age * 10);
  glow(c, x, y, r * 6.3 * power, r * 4.8 * power, pal[2] + '92');
  glow(c, x, y, r * 3.55 * power, r * 2.5 * power, pal[1] + 'dd');
  c.beginPath();
  c.ellipse(x, y, r * 1.05 * power, r * 0.78 * power, -0.4, 0, 2 * PI);
  c.fillStyle = pal[1];
  c.fill();
  c.strokeStyle = pal[0];
  c.lineWidth = 1.4;
  c.stroke();
  glow(c, x, y, r, r * 0.87, '#fffcefff');
  spark(c, x - 1, y - 1, 4.3 * power, '#ffffff');
  const fade = clamp(1 - age / 0.36);
  c.globalAlpha *= fade;
  for (let i = 0; i < 6; i++) {
    const a = 4.65 + sin(i * 17 + x) * 1.2;
    const radius = (1 - fade) * (14 + 3.3 * i) + r;
    spark(c, x + radius * cos(a), y + radius * sin(a), 1.4 + (i % 3) * 0.8, pal[0]);
  }
  c.restore();
}
function floating(data, dir, ratio) {
  const strip = data.ribbon;
  const pos = camera(strip.notes, data.duration + (data.start || 0), data.fps, strip.width);
  const images = new Map(),
    bg = backdrop(ratio);
  const traces = [],
    hits = strip.notes;
  const byHand = { L: [], R: [] };
  for (const n of hits) {
    const groups = byHand[n[4]];
    const latest = groups[groups.length - 1];
    if (!latest || n[0] - latest[0][0] > 0.04) groups.push([n]);
    else latest.push(n);
  }
  for (const groups of Object.values(byHand)) {
    for (let i = 1; i < groups.length; i++) {
      const before = groups[i - 1],
        after = groups[i];
      for (const b of after) {
        const a = before.reduce((best, n) => (abs(n[3] - b[3]) < abs(best[3] - b[3]) ? n : best));
        traces.push([a, b]);
      }
    }
  }
  return async function draw(c, t) {
    c.save();
    c.beginPath();
    c.rect(0, 0, 1280, 230);
    c.clip();
    c.drawImage(bg, 0, 0, 1280, 230);
    const scroll = pos(t);
    c.save();
    c.translate(0, 124);
    c.transform(1.13, -0.015, -0.18, 1.11, 0, 0);
    c.translate(-scroll, -strip.height / 2);
    for (const tile of strip.tiles) {
      if (tile.x + tile.w < scroll - 46 || tile.x > scroll + 1190) {
        images.delete(tile.image);
        continue;
      }
      if (!images.has(tile.image))
        images.set(tile.image, await loadImage(path.join(dir, tile.image)));
      const img = images.get(tile.image);
      c.globalAlpha = 0.91;
      c.drawImage(img, 4, 0, img.width - 8, img.height, tile.x, 0, tile.w + 0.12, strip.height);
    }
    c.globalAlpha = 1;
    for (const [a, b] of traces) if (abs(b[0] - t) <= 0.32) flight(c, a, b, t);
    for (const n of hits) {
      if (n[0] > t) break;
      if (n[1] + 0.18 >= t) light(c, n, strip.radius, t);
    }
    c.restore();
    c.fillStyle = ramp(c, 0, 0, 87, 0, '#080c1ced', '#080c1c59', '#080c1c00');
    c.fillRect(0, 0, 87, 230);
    c.fillStyle = ramp(c, 1170, 0, 1280, 0, '#080c1c00', '#080c1c36', '#080c1cd8');
    c.fillRect(1170, 0, 110, 230);
    c.restore();
  };
}
module.exports = { floating, camera };
