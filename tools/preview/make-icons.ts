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

const small = P.resize(content, 16, Math.round((content.h * 16) / content.w), { mode: true });
const tray16 = new P.Buf(16, 16);
const yOff = Math.floor((16 - small.h) / 2);
for (let y = 0; y < small.h; y++) tray16.px.set(small.px.subarray(y * small.w, (y + 1) * small.w), (y + yOff) * 16);
const tray32 = upscale(tray16, 2);
P.save(tray32, path.join(OUT, 'tray.png'));
console.log('tray.png', tray32.w, 'x', tray32.h, '| inner blob', small.w, 'x', small.h);

const tpl16 = new P.Buf(16, 16);
for (let i = 0; i < 16 * 16; i++) tpl16.px[i] = tray16.px[i] >>> 24 ? 0xff000000 : 0;
const tpl32 = upscale(tpl16, 2);
P.save(tpl16, path.join(OUT, 'trayTemplate.png'));
P.save(tpl32, path.join(OUT, 'trayTemplate@2x.png'));
console.log('trayTemplate.png 16 x 16, trayTemplate@2x.png 32 x 32');

const ICON = 1024;
const R = Math.round(ICON * 0.22);
const icon = new P.Buf(ICON, ICON);
const bgDark = [20, 34, 44];
const bgMid = [28, 70, 78];
for (let y = 0; y < ICON; y++) {
  for (let x = 0; x < ICON; x++) {
    const dx = Math.max(R - x, 0, x - (ICON - 1 - R));
    const dy = Math.max(R - y, 0, y - (ICON - 1 - R));
    if (dx * dx + dy * dy > R * R) continue;
    const lit = (x + y) / (2 * ICON);
    const col = P.mix(bgMid, bgDark, Math.min(1, Math.max(0, (lit - 0.25) / 0.5)));
    icon.px[y * ICON + x] = P.col(col);
  }
}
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
