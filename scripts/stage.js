'use strict';
const path = require('node:path'),
  fs = require('node:fs');
const { once } = require('node:events');
const { createCanvas, loadImage } = require('@napi-rs/canvas');
const drawSky = require('./sky');
const { keyboard, ramp, color, glow } = require('./keyboard');
const { buildCrystal } = require('./crystal');
const { buildHands, upper } = require('./hands');
async function main() {
  const [manifest, width = '1280', preview] = process.argv.slice(2);
  const data = JSON.parse(fs.readFileSync(manifest, 'utf8'));
  const W = Number(width),
    ratio = W / 1280;
  const recorded = !!data.keyboardSource;
  const scene = createCanvas(W, Math.round((recorded ? 444 : 720) * ratio)),
    c = scene.getContext('2d');
  c.scale(ratio, ratio);
  c.imageSmoothingQuality = 'high';
  const board = recorded ? null : keyboard(data, ratio),
    player = recorded
      ? null
      : (data.hands === 'simple' ? buildHands : buildCrystal)(data, board, ratio);
  const score = createCanvas(W, 230 * ratio),
    paper = score.getContext('2d');
  paper.scale(ratio, ratio);
  paper.imageSmoothingQuality = 'high';
  const moving =
    data.view === 'floating'
      ? require('./floating').floating(data, path.dirname(manifest), ratio)
      : null;
  const notes = data.events;
  let current,
    held = [],
    index = 0,
    flash = 0;
  async function classic(t) {
    let row = data.pages[Math.max(0, upper(data.pages, t, 'start') - 1)];
    if (row !== current) {
      const image = await loadImage(path.resolve(path.dirname(manifest), row.image));
      paper.fillStyle = ramp(paper, 0, 0, 0, 230, '#030611', '#0c1125', '#0d1021', '#080b19');
      paper.fillRect(0, 0, 1280, 230);
      glow(paper, 674, 116, 780, 180, '#3533562a');
      paper.drawImage(image, row.x, row.y, row.w, row.h);
      current = row;
    }
    c.drawImage(score, 0, 0, 1280, 230);
    for (let [start, off, x, y, h] of row.notes) {
      if (start > t) break;
      if (off <= t) continue;
      let r = row.radius,
        pal = color[h];
      glow(c, x, y, r * 4.42, r * 3.78, pal[1] + 'b7');
      glow(c, x, y, r * 2.84, r * 1.95, pal[1] + 'fe');
      c.beginPath();
      c.ellipse(x, y, r * 1.03, r * 0.77, -0.43, 0, Math.PI * 2);
      c.fillStyle = pal[0];
      c.fill();
      c.lineWidth = 1.4;
      c.strokeStyle = '#fffbe3';
      c.stroke();
      glow(c, x, y, r * 0.82, r * 0.78, '#ffffffdf');
    }
  }
  async function frame(local) {
    const t = local + (data.start || 0);
    if (moving) await moving(c, t);
    else await classic(t);
    flash *= Math.exp(-1 / data.fps / 0.15);
    while (index < notes.length && notes[index].start <= t) {
      const n = notes[index++];
      held.push(n);
      if (t - n.start <= 1 / data.fps) flash = Math.max(flash, n.velocity / 127);
    }
    held = held.filter((e) => e.end > t || t - e.start < 1 / data.fps);
    c.save();
    c.translate(0, 230);
    drawSky(c, local, data.meteors, flash);
    c.restore();
    if (recorded) return;
    c.save();
    c.translate(0, 444);
    if (data.hands === 'simple') board.draw(c, held, t);
    player.show(c, t, held);
    c.restore();
  }
  if (preview) {
    const i = Number(preview);
    await frame(i / data.fps);
    fs.writeFileSync(
      path.join(path.dirname(manifest), 'frame-' + i + '.png'),
      scene.toBuffer('image/png'),
    );
    return;
  }
  for (let n = 0; n < data.frames; n++) {
    await frame(n / data.fps);
    if (!process.stdout.write(scene.data())) await once(process.stdout, 'drain');
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
