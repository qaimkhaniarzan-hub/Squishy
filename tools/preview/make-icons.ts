/**
 * Generates the app icon and tray icon from the real simulator + rasterizer.
 *   assets/icon.png  — 256x256 app icon (integer-upscaled pixel art)
 *   assets/tray.png  — 32x32 tray icon (16px pixel art at 2x)
 */
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { SoftBody, WorkArea } from '../../src/shared/softbody';
import { renderBlob } from '../../src/shared/raster';
import { MINT } from '../../src/shared/palette';
import { GRID, PHYS_DT, WIN_SIZE } from '../../src/shared/constants';

const require = createRequire(import.meta.url);
const P = require('../codixel/pixel.js');

const OUT = path.resolve('assets');
fs.mkdirSync(OUT, { recursive: true });

function rgbaToPBuf(rgba: Uint8ClampedArray, w: number, h: number): any {
  const b = new P.Buf(w, h);
  for (let i = 0; i < w * h; i++) {
    const a = rgba[i * 4 + 3];
    b.px[i] = a === 0 ? 0 : (((a << 24) | (rgba[i * 4 + 2] << 16) | (rgba[i * 4 + 1] << 8) | rgba[i * 4]) >>> 0);
  }
  return b;
}

/** Upscale an RGBA pixel buffer by an integer factor (nearest neighbour). */
function upscale(buf: any, s: number): any {
  const out = new P.Buf(buf.w * s, buf.h * s);
  for (let y = 0; y < buf.h; y++) for (let x = 0; x < buf.w; x++) {
    const c = buf.px[y * buf.w + x];
    for (let j = 0; j < s; j++) for (let i = 0; i < s; i++) out.px[(y * s + j) * out.w + x * s + i] = c;
  }
  return out;
}

const area: WorkArea = { x: 0, y: 0, width: 800, height: 600 };
const body = new SoftBody(400, 600 - 60, area);
for (let i = 0; i < Math.round(3.2 / PHYS_DT); i++) body.step(PHYS_DT);
const c = body.center();
const rgba = renderBlob(body.px, body.py, {
  originX: c.x - WIN_SIZE / 2,
  originY: c.y - WIN_SIZE / 2,
  colorway: MINT,
  face: { eyes: 'open', mouth: 'smile', lookX: 0.25, lookY: 0.05, blush: 0.3 },
});
const full = rgbaToPBuf(rgba, GRID, GRID);
const content = P.trim(full, 0);
console.log('blob pixel bounds:', content.w, 'x', content.h);

// --- Tray icon: 16px wide pixel blob, upscaled 2x into a 32x32 canvas. ----------------------
const small = P.resize(content, 16, Math.round((content.h * 16) / content.w), { mode: true });
const tray16 = new P.Buf(16, 16);
tray16.px.set(small.px, 0);
if (small.h < 16) {
  tray16.px.fill(0);
  const yOff = Math.floor((16 - small.h) / 2);
  for (let y = 0; y < small.h; y++) tray16.px.set(small.px.subarray(y * small.w, (y + 1) * small.w), (y + yOff) * 16);
}
const tray32 = upscale(tray16, 2);
P.save(tray32, path.join(OUT, 'tray.png'));
console.log('tray.png', tray32.w, 'x', tray32.h, '| inner blob', small.w, 'x', small.h);

// --- App icon: 256x256 with a soft rounded-square mint backdrop and the pixel blob on top. ---
const ICON = 256;
const icon = new P.Buf(ICON, ICON);
const bgDark = [20, 34, 44];
const bgMid = [28, 70, 78];
// Rounded dark tile with a subtle top-left light band + dither strip (Codixel style).
for (let y = 0; y < ICON; y++) {
  for (let x = 0; x < ICON; x++) {
    const r = 56;
    const dx = Math.max(r - x, 0, x - (ICON - 1 - r));
    const dy = Math.max(r - y, 0, y - (ICON - 1 - r));
    if (dx * dx + dy * dy > r * r) continue;
    const lit = (x + y) / (2 * ICON);
    const col = P.mix(bgMid, bgDark, Math.min(1, Math.max(0, (lit - 0.25) / 0.5)));
    icon.px[y * ICON + x] = P.col(col);
  }
}
// Blob scaled so it fills ~78% of the tile width.
const s = Math.floor((ICON * 0.8) / content.w);
const big = upscale(content, s);
const bx = Math.floor((ICON - big.w) / 2);
const by = Math.floor((ICON - big.h) / 2) + Math.floor(s / 2);
for (let y = 0; y < big.h; y++) for (let x = 0; x < big.w; x++) {
  const v = big.px[y * big.w + x];
  if (v >>> 24) icon.px[(by + y) * ICON + bx + x] = v;
}
P.save(icon, path.join(OUT, 'icon.png'));
console.log('icon.png', ICON, 'x', ICON, '| blob scale', s, '->', big.w, 'x', big.h);
