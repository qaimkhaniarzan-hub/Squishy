import { PetEngine } from '../../src/renderer/src/engine';
import type { CursorInfo, DisplayInfo, SaveData } from '../../src/shared/types';

const display: DisplayInfo = { id: 1, workArea: { x: 0, y: 0, width: 1536, height: 808 }, scaleFactor: 1.25 };
const save: SaveData = {
  version: 1,
  name: 'Pip',
  colorway: 'mint',
  named: true,
  stats: { fullness: 0.8, energy: 0.9, affection: 0.9 },
  settings: { follow: true, paused: false },
  position: { x: 1200, y: 780 },
  lastSeenAt: Date.now(),
  savedAt: Date.now(),
};
const cursor: CursorInfo = { x: 560, y: 760, idleSeconds: 0 };
const moves: Array<{ t: number; x: number; y: number }> = [];
let interactiveCalls = 0;
const engine = new PetEngine(save, display, cursor, {
  moveWindow: (x, y) => moves.push({ t: simT, x, y }),
  setInteractive: () => interactiveCalls++,
  summarize: () => {},
  onChange: () => {},
});

let simT = 0;
const dt = 1 / 60;
let nextCursor = 0;
let lastX = 0;
let lastLog = -1;
const dirs: number[] = [];
for (let f = 0; f < 60 * 30; f++) {
  simT += dt;
  if (simT >= nextCursor) {
    engine.setCursor({ x: cursor.x + Math.sin(simT) * 0.5, y: cursor.y, idleSeconds: 0 }, simT);
    nextCursor = simT + 0.016;
  }
  engine.frame(simT, dt);
  const c = engine.body.center();
  const vx = engine.body.center().x - lastX;
  if (vx < -3) dirs.push(-1);
  else if (vx > 3) dirs.push(1);
  lastX = c.x;
  if (simT >= lastLog + 2) {
    lastLog = simT;
    console.log(`t=${simT.toFixed(1)} center=(${c.x.toFixed(0)},${c.y.toFixed(0)}) mode=${engine.mode} want=${(cursor.x - c.x).toFixed(0)}`);
  }
}
console.log('moves recorded:', moves.length, 'interactiveCalls:', interactiveCalls);
const hopsLeft = dirs.filter((d) => d < 0).length;
const hopsRight = dirs.filter((d) => d > 0).length;
console.log('leftward frames:', hopsLeft, 'rightward frames:', hopsRight);
