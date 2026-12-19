const assert = require('node:assert/strict');
const { keyboard, coord } = require('../scripts/keyboard');
const { buildHands } = require('../scripts/hands');
const data = require(process.argv[2]);
const board = keyboard(data, 1),
  player = buildHands(data, board, 1);
for (let hand of 'LR') {
  let prev = null,
    contacts = 0;
  for (let n = 0; n < data.frames; n++) {
    const t = n / data.fps,
      arm = player.pose(hand, t, player.palmAt(hand, t));
    if (prev)
      assert(
        Math.abs(arm.px - prev.px) < board.width * 1.24,
        'large instantaneous wrist displacement',
      );
    prev = arm;
    for (let f of arm.fingers) {
      if (!f.pressed) continue;
      const v = data.events.findLast(
        (e) => e.hand === hand && e.finger === f.j + 1 && e.start <= t && e.end > t,
      );
      assert(v, 'contact without a corresponding note');
      const s = Math.min(57, Math.max(31, board.width));
      const x = arm.px + arm.dir * f.tip[0] * s;
      const key = board.x(coord(v.pitch), arm.py + f.tip[1] * s);
      assert(Math.abs(x - key) < 0.01, 'fingertip does not match the key centerline');
      contacts++;
    }
  }
  assert(contacts > 250, 'too few visible key contacts');
}
