import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { SoftBody, WorkArea } from '../../src/shared/softbody';
import { BODY_RADIUS, GRID, PHYS_DT, WIN_SIZE, PIXEL } from '../../src/shared/constants';
import { renderBlob, FaceStyle } from '../../src/shared/raster';
import { MINT } from '../../src/shared/palette';

const require = createRequire(import.meta.url);
const P = require('../codixel/pixel.js');

const OUT = path.resolve('tools/preview/out');
fs.mkdirSync(OUT, { recursive: true });

const area: WorkArea = { x: 0, y: 0, width: 1280, height: 720 };
const floor = area.y + area.height;

function toBuf(rgba: Uint8ClampedArray): any {
  const b = new P.Buf(GRID, GRID);
  for (let i = 0; i < GRID * GRID; i++) {
    const a = rgba[i * 4 + 3];
    b.px[i] = a === 0 ? 0 : (((a << 24) | (rgba[i * 4 + 2] << 16) | (rgba[i * 4 + 1] << 8) | rgba[i * 4]) >>> 0);
  }
  return b;
}

function shot(body: SoftBody, face: Partial<FaceStyle>, time = 0): any {
  const c = body.center();
  const originX = M