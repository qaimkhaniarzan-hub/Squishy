import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { SoftBody, WorkArea } from '../../src/shared/softbody';
import { GRID, PHYS_DT, WIN_SIZE } from '../../src/shared/constants';
import { renderBlob, type FaceStyle } from '../../src/shared/raster';
import { MINT, type RGB } from '../../src/shared/palette';
import {
  ALERT_ROWS,
  COOKIE_OUTLINE,
  COOKIE_ROWS,
  cookieColors,
  drawPattern,
  HEART_ROWS,
  heartColors,
  Z_BIG_ROWS,
  Z_SMALL_ROWS,
} from '../../src/shared/sprites';

const require = createRequire(import.meta.url);
const P = require('../codixel/pixel.js');

const OUT = path.resolve('site/assets');
fs.mkdirSync(OUT, { recursive: true });

type Rows = string[];

const area: WorkArea = { x: 0, y: 0, width: 640, height: 360 };
const floor = area.y + area.height;
const CX = 320;

function steps(b: SoftBody, seconds: number, each?: (t: number) => void): void {
  const n = Math.round(seconds / PHYS_DT);
  for (let i = 0; i < n; i++) {
    each?.((i / n) * seconds);
    b.step(PHYS_DT);
  }
}

const fresh = (): SoftBody => new SoftBody(CX, floor - 60, area);

function toBuf(rgba: Uint8ClampedArray): any {
  const b = new P.Buf(GRID, GRID);
  for (let i = 0; i < GRID * GRID; i++) {
    const a = rgba[i * 4 + 3];
    b.px[i] = a === 0 ? 0 : (((a << 24) | (rgba[i * 4 + 2] << 16) | (rgba[i * 4 + 1] << 8) | rgba[i * 4]) >>> 0);
  }
  return b;
}

function blit(dst: any, src: any, x: number, y: number): void {
  for (let j = 0; j < src.h; j++) {
    const dy = y + j;
    if (dy < 0 || dy >= dst.h) continue;
    for (let i = 0; i < src.w; i++) {
      const dx = x + i;
      if (dx < 0 || dx >= dst.w) continue;
      const v = src.px[j * src.w + i];
      if (v >>> 24) dst.px[dy * dst.w + dx] = v;
    }
  }
}

function upscale(buf: any, s: number): any {
  const out = new P.Buf(buf.w * s, buf.h * s);
  for (let y = 0; y < buf.h; y++) {
    for (let x = 0; x < buf.w; x++) {
      const c = buf.px[y * buf.w + x];
      if (!(c >>> 24)) continue;
      for (let j = 0; j < s; j++) for (let i = 0; i < s; i++) out.px[(y * s + j) * out.w + x * s + i] = c;
    }
  }
  return out;
}

function shot(body: SoftBody, face: Partial<FaceStyle>, time = 0): any {
  const c = body.center();
  const rgba = renderBlob(body.px, body.py, {
    originX: Math.round(c.x - WIN_SIZE / 2),
    originY: Math.round(c.y - WIN_SIZE / 2),
    colorway: MINT,
    face,
    time,
  });
  return P.trim(toBuf(rgba), 0);
}

function sprite(rows: Rows, colors: Record<string, RGB>, outline: RGB): any {
  const g = new Uint8ClampedArray(GRID * GRID * 4);
  drawPattern(g, rows, colors, 2, 2, outline);
  return P.trim(toBuf(g), 0);
}

const HEART = sprite(HEART_ROWS as unknown as Rows, heartColors(MINT), MINT.heart[0]);
const COOKIE = sprite(COOKIE_ROWS as unknown as Rows, cookieColors(MINT), COOKIE_OUTLINE);
const Z_BIG = sprite(Z_BIG_ROWS as unknown as Rows, { X: MINT.sleepText }, MINT.ramp[0]);
const Z_SMALL = sprite(Z_SMALL_ROWS as unknown as Rows, { X: MINT.sleepText }, MINT.ramp[0]);
const ALERT = sprite(ALERT_ROWS as unknown as Rows, { X: MINT.alert }, MINT.ink);

function backdrop(w: number, h: number, skyH: number, sky: RGB[], ground: RGB[], stars: number, seed: number): any {
  const b = new P.Buf(w, h);
  for (let y = 0; y < skyH; y++) {
    for (let x = 0; x < w; x++) {
      const t = y / Math.max(1, skyH - 1);
      b.px[y * w + x] = P.col(sky[P.ditherIndex(t, sky.length, x, y, 0.3)]);
    }
  }
  for (let y = skyH; y < h; y++) {
    const t = (y - skyH) / Math.max(1, h - 1 - skyH);
    for (let x = 0; x < w; x++) b.px[y * w + x] = P.col(ground[P.ditherIndex(t, ground.length, x, y, 0.28)]);
  }
  if (stars > 0) {
    const r = P.rng(seed);
    for (let i = 0; i < stars; i++) {
      const x = Math.floor(r() * (w - 4)) + 2;
      const y = Math.floor(r() * Math.max(1, skyH - 14)) + 2;
      const bright = r();
      const col: RGB = bright > 0.78 ? [232, 244, 234] : bright > 0.45 ? [160, 214, 196] : [92, 146, 148];
      b.pset(x, y, col);
      if (bright > 0.86) {
        const arm: RGB = [84, 136, 140];
        b.pset(x - 1, y, arm);
        b.pset(x + 1, y, arm);
        b.pset(x, y - 1, arm);
        b.pset(x, y + 1, arm);
      }
    }
  }
  return b;
}

function ellipseShadow(b: any, cx: number, cy: number, rx: number, ry: number, col: RGB): void {
  for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++) {
    for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
      const dx = (x - cx) / rx;
      const dy = (y - cy) / ry;
      const d = dx * dx + dy * dy;
      if (d > 1) continue;
      if (d < 0.5 || P.bt(x, y) < (1 - d) * 1.6) b.pset(x, y, col);
    }
  }
}

function sparkle(b: any, x: number, y: number, r: number, col: RGB): void {
  b.rect(x - r, y, x + r + 1, y + 1, col);
  b.rect(x, y - r, x + 1, y + r + 1, col);
  b.rect(x, y, x + 1, y + 1, [240, 250, 238]);
}

function crescent(b: any, cx: number, cy: number, r: number, col: RGB): void {
  const cutX = cx + r * 0.55;
  const cutY = cy - r * 0.35;
  const cr = r * 0.92;
  for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++) {
    for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++) {
      const dA = (x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2;
      const dB = (x + 0.5 - cutX) ** 2 + (y + 0.5 - cutY) ** 2;
      if (dA <= r * r && dB > cr * cr) b.pset(x, y, col);
    }
  }
}

const rest = (() => {
  const b = fresh();
  steps(b, 4);
  return b;
})();

const hop = (() => {
  const b = fresh();
  steps(b, 3);
  b.addVelocity(120, -300);
  steps(b, 0.22);
  return b;
})();

const squash = (() => {
  const b = fresh();
  steps(b, 3);
  b.addVelocity(0, 420);
  steps(b, 0.055);
  return b;
})();

const grab = (() => {
  const b = fresh();
  steps(b, 3);
  b.grab(CX, floor - 36);
  const topStart = floor - 36;
  steps(b, 1.1, (t) => {
    b.setGrabTarget(CX + Math.sin(t * 3) * 14, topStart - 140 * Math.min(1, t / 0.9));
  });
  return b;
})();

const sleepy = (() => {
  const b = fresh();
  b.pressureScale = 0.55;
  steps(b, 4);
  return b;
})();

const poseRest = shot(rest, { eyes: 'open', mouth: 'neutral', lookX: 0.35, lookY: 0.05, blush: 0.25 });
const poseHappy = shot(rest, { eyes: 'happy', mouth: 'smile', lookX: 0, lookY: 0, blush: 1 });
const poseHop = shot(hop, { eyes: 'open', mouth: 'smile', lookX: 0.45, lookY: -0.65, blush: 0.3 });
const poseSquash = shot(squash, { eyes: 'wide', mouth: 'open', lookX: 0, lookY: 0.4 });
const poseGrab = shot(grab, { eyes: 'wide', mouth: 'open', lookX: -0.15, lookY: -0.85 });
const poseSleep = shot(sleepy, { eyes: 'closed', mouth: 'sleep' });
const poseEat = shot(rest, { eyes: 'open', mouth: 'chew', lookX: 0.55, lookY: 0.3, blush: 0.7 });
const poseStartled = shot(rest, { eyes: 'wide', mouth: 'open', lookX: 0.55, lookY: -0.35 });

for (const [name, p] of Object.entries({ poseRest, poseHappy, poseHop, poseSquash, poseGrab, poseSleep, poseEat, poseStartled })) {
  console.log(name, `${p.w}x${p.h}`);
}

interface Palette {
  name: string;
  sky: RGB[];
  ground: RGB[];
  shadow: RGB;
}

const PALETTES: Record<string, Palette> = {
  teal: {
    name: 'teal',
    sky: [[12, 30, 38], [16, 42, 48], [21, 56, 58], [26, 70, 66]],
    ground: [[13, 34, 38], [9, 22, 28]],
    shadow: [6, 15, 21],
  },
  sky: {
    name: 'sky',
    sky: [[14, 38, 52], [20, 54, 68], [28, 72, 82], [38, 92, 92]],
    ground: [[16, 34, 42], [10, 22, 30]],
    shadow: [8, 18, 24],
  },
  dusk: {
    name: 'dusk',
    sky: [[26, 26, 52], [40, 34, 66], [62, 44, 80], [92, 56, 90]],
    ground: [[28, 22, 40], [16, 14, 28]],
    shadow: [12, 10, 22],
  },
  indigo: {
    name: 'indigo',
    sky: [[12, 18, 42], [16, 26, 56], [21, 36, 72], [27, 48, 88]],
    ground: [[14, 20, 42], [8, 12, 28]],
    shadow: [6, 9, 20],
  },
  plum: {
    name: 'plum',
    sky: [[28, 22, 44], [38, 28, 58], [50, 36, 72], [62, 46, 86]],
    ground: [[26, 18, 38], [15, 10, 24]],
    shadow: [10, 7, 18],
  },
  rose: {
    name: 'rose',
    sky: [[40, 22, 38], [56, 28, 46], [74, 36, 56], [92, 46, 66]],
    ground: [[36, 20, 30], [20, 12, 20]],
    shadow: [16, 8, 14],
  },
  warm: {
    name: 'warm',
    sky: [[40, 30, 30], [56, 38, 34], [74, 48, 38], [94, 60, 44]],
    ground: [[44, 28, 24], [26, 16, 16]],
    shadow: [18, 10, 10],
  },
};

const TW = 240;
const TH = 180;
const HORIZON = 140;
const BASE = 154;

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
  s: number;
}

interface TileOpts {
  maxW?: number;
  maxH?: number;
  scale?: number;
  bottom?: number;
  shadow?: { cx?: number; cy: number; rx: number; ry: number };
  back?: (b: any, info: Rect) => void;
  front?: (b: any, info: Rect) => void;
}

function tile(pal: Palette, pose: any, seed: number, opts: TileOpts = {}): any {
  const b = backdrop(TW, TH, HORIZON, pal.sky, pal.ground, 9, seed);
  const s = opts.scale ?? Math.max(3, Math.min(8, Math.floor((opts.maxW ?? 192) / pose.w), Math.floor((opts.maxH ?? 132) / pose.h)));
  const img = upscale(pose, s);
  const x = Math.round((TW - img.w) / 2);
  const bottom = opts.bottom ?? BASE;
  const y = Math.round(bottom - img.h);
  const info: Rect = { x, y, w: img.w, h: img.h, s };
  const sh = opts.shadow ?? { cy: bottom + 1, rx: Math.round(img.w * 0.42), ry: 5 };
  ellipseShadow(b, sh.cx ?? TW / 2, sh.cy, sh.rx, sh.ry, pal.shadow);
  opts.back?.(b, info);
  blit(b, img, x, y);
  opts.front?.(b, info);
  return b;
}

function saveTile(name: string, buf: any): void {
  P.save(buf, path.join(OUT, `${name}.png`));
  console.log('saved', name, `${buf.w}x${buf.h}`);
}

saveTile(
  'rest',
  tile(PALETTES.teal, poseRest, 11, {
    front: (b, r) => {
      sparkle(b, r.x + r.w - 4, r.y - 8, 2, [250, 214, 110]);
      sparkle(b, r.x - 6, r.y + 18, 1, [179, 229, 186]);
    },
  }),
);

saveTile(
  'happy',
  tile(PALETTES.rose, poseHappy, 23, {
    front: (b, r) => {
      blit(b, upscale(HEART, 6), r.x - 20, 2);
      blit(b, upscale(HEART, 5), r.x + r.w - 28, 0);
      blit(b, upscale(HEART, 4), r.x - 18, r.y + 36);
      blit(b, upscale(HEART, 3), r.x + r.w - 24, r.y + 14);
      sparkle(b, TW / 2, 12, 2, [250, 214, 110]);
    },
  }),
);

saveTile(
  'hop',
  tile(PALETTES.sky, poseHop, 31, {
    bottom: 128,
    shadow: { cy: 155, rx: 30, ry: 4 },
    front: (b, r) => {
      const trail: RGB = [104, 158, 154];
      b.rect(r.x - 26, r.y + r.h - 14, r.x - 8, r.y + r.h - 12, trail);
      b.rect(r.x - 34, r.y + r.h + 2, r.x - 14, r.y + r.h + 4, trail);
      b.rect(r.x - 22, r.y + r.h + 16, r.x - 6, r.y + r.h + 18, [78, 128, 130]);
      sparkle(b, r.x + r.w - 10, r.y + 8, 2, [232, 246, 234]);
    },
  }),
);

saveTile(
  'squash',
  tile(PALETTES.dusk, poseSquash, 43, {
    front: (b, r) => {
      const tick: RGB = [214, 194, 224];
      const top = r.y + r.h;
      b.rect(r.x - 26, top - 22, r.x - 8, top - 20, tick);
      b.rect(r.x - 38, top - 36, r.x - 18, top - 34, [164, 146, 186]);
      b.rect(r.x - 22, top - 8, r.x - 8, top - 6, tick);
      b.rect(r.x + r.w + 8, top - 22, r.x + r.w + 26, top - 20, tick);
      b.rect(r.x + r.w + 18, top - 36, r.x + r.w + 38, top - 34, [164, 146, 186]);
      b.rect(r.x + r.w + 8, top - 8, r.x + r.w + 22, top - 6, tick);
    },
  }),
);

saveTile(
  'grab',
  tile(PALETTES.plum, poseGrab, 59, {
    maxH: 126,
    shadow: { cy: 156, rx: 38, ry: 5 },
    front: (b, r) => {
      sparkle(b, r.x + r.w + 14, r.y + 16, 2, [250, 214, 110]);
      sparkle(b, r.x - 14, r.y + 44, 1, [179, 229, 186]);
      const tick: RGB = [150, 130, 188];
      b.rect(r.x + r.w + 8, r.y + r.h - 26, r.x + r.w + 20, r.y + r.h - 24, tick);
      b.rect(r.x + r.w + 4, r.y + r.h - 12, r.x + r.w + 16, r.y + r.h - 10, tick);
    },
  }),
);

saveTile(
  'sleep',
  tile(PALETTES.indigo, poseSleep, 67, {
    scale: 7,
    front: (b, r) => {
      crescent(b, 34, 34, 13, [248, 226, 156]);
      b.pset(56, 20, [232, 244, 234]);
      b.pset(57, 20, [120, 150, 200]);
      b.pset(56, 21, [120, 150, 200]);
      blit(b, upscale(Z_BIG, 5), r.x + r.w - 2, r.y - 36);
      blit(b, upscale(Z_SMALL, 4), r.x + r.w - 22, r.y - 10);
      blit(b, upscale(Z_SMALL, 3), r.x + r.w - 40, r.y + 10);
    },
  }),
);

saveTile(
  'cookie',
  tile(PALETTES.warm, poseEat, 73, {
    maxW: 186,
    back: (b, r) => {
      ellipseShadow(b, 198, 155, 24, 4, PALETTES.warm.shadow);
      b.pset(r.x + r.w + 4, 160, MINT.crumb[1]);
      b.pset(r.x + r.w + 10, 164, MINT.crumb[2]);
      b.pset(r.x + r.w + 1, 166, MINT.crumb[1]);
    },
    front: (b, r) => {
      blit(b, upscale(COOKIE, r.s), 166, 92);
      b.pset(152, 150, MINT.crumb[2]);
      b.pset(158, 156, MINT.crumb[1]);
      b.pset(228, 156, MINT.crumb[1]);
      sparkle(b, r.x + 10, r.y + 6, 2, [250, 214, 110]);
    },
  }),
);

saveTile(
  'startled',
  tile(PALETTES.teal, poseStartled, 83, {
    front: (b, r) => {
      blit(b, upscale(ALERT, 8), r.x + r.w - 2, 2);
      sparkle(b, r.x + 10, r.y - 8, 2, [250, 214, 110]);
    },
  }),
);

function saveHero(): void {
  const W = 560;
  const H = 380;
  const skyH = 304;
  const b = backdrop(
    W,
    H,
    skyH,
    [[11, 28, 38], [14, 38, 46], [18, 48, 54], [23, 60, 62], [29, 74, 70]],
    [[14, 36, 40], [10, 24, 30], [7, 16, 22]],
    26,
    7,
  );
  const s = 13;
  const blob = upscale(poseHappy, s);
  const bx = Math.round((W - blob.w) / 2);
  const bottom = 328;
  const by = bottom - blob.h;
  ellipseShadow(b, W / 2, bottom + 2, Math.round(blob.w * 0.42), 10, [6, 14, 20]);
  ellipseShadow(b, 64, 326, 23, 4, [6, 14, 20]);
  b.pset(104, 326, MINT.crumb[1]);
  b.pset(112, 332, MINT.crumb[2]);
  b.pset(28, 332, MINT.crumb[1]);
  blit(b, upscale(COOKIE, 7), 36, 272);
  blit(b, blob, bx, by);
  blit(b, upscale(HEART, 8), 58, 46);
  blit(b, upscale(HEART, 6), 448, 58);
  blit(b, upscale(HEART, 4), 488, 138);
  blit(b, upscale(HEART, 3), 86, 160);
  blit(b, upscale(HEART, 3), 398, 20);
  sparkle(b, 212, 44, 3, [250, 214, 110]);
  sparkle(b, 368, 152, 3, [179, 229, 186]);
  sparkle(b, 532, 214, 2, [232, 246, 234]);
  sparkle(b, 26, 214, 2, [179, 229, 186]);
  sparkle(b, 494, 250, 2, [250, 214, 110]);
  P.save(b, path.join(OUT, 'hero.png'));
  console.log('saved hero', `${b.w}x${b.h}`, 'blob', `${blob.w}x${blob.h}`);
}

saveHero();

function saveFavicon(): void {
  const S = 64;
  const b = new P.Buf(S, S);
  const R = 14;
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const dx = Math.max(R - x - 0.5, 0, x + 0.5 - (S - R));
      const dy = Math.max(R - y - 0.5, 0, y + 0.5 - (S - R));
      if (dx * dx + dy * dy > R * R) continue;
      const t = y / (S - 1);
      b.px[y * S + x] = P.col(P.mix([34, 108, 106], [16, 44, 54], t));
    }
  }
  b.rect(16, 2, 48, 3, [96, 184, 158]);
  const face = upscale(poseHappy, 2);
  blit(b, face, Math.round((S - face.w) / 2), Math.round((S - face.h) / 2) + 3);
  P.save(b, path.join(OUT, 'favicon.png'));
  console.log('saved favicon', `${S}x${S}`);
}

saveFavicon();

function saveOg(): void {
  const W = 1200;
  const H = 630;
  const skyH = 520;
  const b = backdrop(
    W,
    H,
    skyH,
    [[11, 28, 38], [14, 38, 46], [18, 48, 54], [23, 60, 62], [29, 74, 70]],
    [[14, 36, 40], [10, 24, 30], [7, 16, 22]],
    54,
    19,
  );
  const s = 19;
  const blob = upscale(poseHappy, s);
  const bx = 690;
  const bottom = 548;
  const by = bottom - blob.h;
  ellipseShadow(b, bx + blob.w / 2, bottom + 4, Math.round(blob.w * 0.42), 13, [6, 14, 20]);
  blit(b, blob, bx, by);
  blit(b, upscale(HEART, 9), 628, 84);
  blit(b, upscale(HEART, 7), 1102, 96);
  blit(b, upscale(HEART, 5), 650, 300);
  sparkle(b, 1150, 250, 4, [250, 214, 110]);
  sparkle(b, 880, 90, 3, [179, 229, 186]);
  const word = 'SQUISH';
  const ws = 20;
  P.text(b, 94, 176, word, [14, 52, 56], ws);
  P.text(b, 86, 168, word, [179, 229, 186], ws);
  P.text(b, 88, 300, 'A SOFT-BODY DESKTOP PET', [232, 244, 234], 5);
  P.text(b, 88, 344, 'WANDERS. HOPS. NAPS. GETS SQUISHED.', [123, 217, 156], 3);
  const bx2 = 88;
  const ramp = [MINT.ramp[0], MINT.ramp[1], MINT.ramp[2], MINT.ramp[3], MINT.ramp[4], MINT.ramp[5]];
  for (let i = 0; i < ramp.length; i++) {
    b.rect(bx2 + i * 30, 396, bx2 + i * 30 + 24, 420, ramp[i]);
  }
  P.save(b, path.join(OUT, 'og.png'));
  console.log('saved og', `${b.w}x${b.h}`);
}

saveOg();

function bitmap(rows: string[], colors: Record<string, RGB>): any {
  const h = rows.length;
  const w = Math.max(...rows.map((r) => r.length));
  const b = new P.Buf(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const ch = rows[y][x];
      const col = ch ? colors[ch] : undefined;
      if (col) b.px[y * w + x] = P.col(col);
    }
  }
  return b;
}

function saveDesktop(): void {
  const W = 320;
  const H = 180;
  const SKY_H = 164;
  const b = new P.Buf(W, H);
  const bands: RGB[] = [[22, 36, 72], [38, 56, 98], [70, 72, 116], [120, 86, 124], [186, 118, 130]];
  for (let y = 0; y < SKY_H; y++) {
    for (let x = 0; x < W; x++) b.px[y * W + x] = P.col(bands[P.ditherIndex(y / (SKY_H - 1), bands.length, x, y, 0.32)]);
  }
  for (let y = 74; y <= 122; y++) {
    for (let x = 204; x <= 262; x++) {
      const d = (x + 0.5 - 234) ** 2 + (y + 0.5 - 98) ** 2;
      if (d <= 22 * 22) b.pset(x, y, d <= 12 * 12 ? [254, 222, 172] : [250, 192, 148]);
    }
  }
  const bird: RGB = [42, 40, 78];
  b.pset(272, 76, bird);
  b.pset(273, 77, bird);
  b.pset(274, 76, bird);
  b.pset(286, 86, bird);
  b.pset(287, 87, bird);
  b.pset(288, 86, bird);
  const stars: Array<[number, number, RGB]> = [
    [12, 10, [232, 240, 240]],
    [58, 7, [150, 176, 210]],
    [132, 9, [232, 240, 240]],
    [170, 16, [140, 166, 204]],
    [296, 12, [232, 240, 240]],
    [304, 42, [140, 166, 204]],
  ];
  for (const [x, y, c] of stars) b.pset(x, y, c);

  b.rect(0, 164, W, 180, [15, 22, 40]);
  b.rect(0, 164, W, 165, [44, 62, 88]);

  b.rect(8, 19, 26, 35, [16, 24, 44]);
  b.rect(10, 20, 18, 22, [252, 214, 126]);
  b.rect(9, 22, 25, 34, [246, 198, 100]);
  b.rect(9, 22, 24, 23, [252, 226, 150]);
  b.rect(9, 30, 25, 31, [222, 170, 84]);
  b.rect(9, 38, 25, 40, [226, 232, 238]);
  b.rect(12, 42, 22, 44, [150, 164, 186]);

  b.rect(8, 50, 26, 68, [18, 28, 50]);
  b.rect(9, 51, 25, 67, [30, 46, 76]);
  blit(b, upscale(HEART, 2), 9, 52);
  b.rect(9, 71, 25, 73, [226, 232, 238]);
  b.rect(12, 75, 22, 77, [150, 164, 186]);

  b.rect(38, 28, 218, 132, [16, 22, 42]);
  b.rect(34, 24, 214, 128, [18, 28, 44]);
  b.rect(35, 37, 213, 127, [244, 238, 224]);
  b.rect(35, 25, 213, 37, [40, 58, 76]);
  b.rect(35, 25, 213, 26, [66, 90, 108]);
  b.rect(40, 30, 43, 33, [240, 102, 102]);
  b.rect(46, 30, 49, 33, [246, 196, 96]);
  b.rect(52, 30, 55, 33, [98, 200, 132]);
  P.text(b, 104, 29, 'NOTES.TXT', [226, 236, 232], 1);

  b.rect(45, 44, 100, 48, [26, 42, 52]);
  b.rect(45, 51, 76, 52, [39, 167, 138]);
  const line: RGB = [78, 94, 104];
  b.rect(45, 59, 128, 61, line);
  b.rect(45, 66, 112, 68, line);
  b.rect(45, 73, 138, 75, line);
  b.rect(45, 80, 96, 82, line);
  blit(b, HEART, 43, 90);
  b.rect(56, 93, 128, 95, line);
  blit(b, HEART, 43, 102);
  b.rect(56, 105, 112, 107, line);
  ellipseShadow(b, 172, 115, 20, 2, [214, 204, 186]);
  blit(b, upscale(poseRest, 2), 148, 82);

  b.rect(5, 167, 22, 178, [30, 48, 76]);
  b.rect(5, 167, 22, 168, [52, 76, 104]);
  const tile: RGB = [99, 214, 152];
  b.rect(8, 170, 11, 173, tile);
  b.rect(12, 170, 15, 173, tile);
  b.rect(8, 174, 11, 177, tile);
  b.rect(12, 174, 15, 177, tile);
  b.rect(28, 167, 78, 178, [46, 66, 94]);
  b.rect(28, 167, 78, 168, [78, 104, 132]);
  b.rect(32, 170, 38, 176, [63, 210, 145]);
  b.rect(33, 173, 37, 174, [20, 46, 53]);
  b.rect(42, 170, 72, 172, [208, 224, 230]);
  b.rect(42, 174, 62, 175, [132, 154, 172]);
  b.rect(82, 168, 112, 178, [26, 40, 62]);
  b.rect(86, 171, 106, 173, [92, 112, 136]);
  b.rect(86, 175, 100, 176, [70, 88, 112]);
  b.rect(116, 168, 140, 178, [26, 40, 62]);
  b.rect(120, 171, 134, 173, [92, 112, 136]);
  const tray: RGB = [206, 222, 230];
  b.rect(262, 168, 270, 170, tray);
  b.rect(264, 170, 268, 172, tray);
  b.rect(265, 172, 267, 174, tray);
  b.rect(274, 168, 284, 175, tray);
  b.rect(275, 169, 283, 174, [15, 22, 40]);
  b.rect(276, 170, 281, 173, [120, 214, 156]);
  b.rect(284, 170, 285, 173, tray);
  P.text(b, 290, 170, '21:40', [226, 234, 240], 1);

  const pet = shot(rest, { eyes: 'open', mouth: 'smile', lookX: 0.75, lookY: 0.4, blush: 0.45 });
  const petImg = upscale(pet, 3);
  ellipseShadow(b, 256, 164, 30, 4, [8, 14, 28]);
  ellipseShadow(b, 304, 164, 11, 2, [8, 14, 28]);
  b.pset(288, 161, MINT.crumb[1]);
  b.pset(286, 163, MINT.crumb[2]);
  b.pset(290, 158, MINT.crumb[1]);
  blit(b, upscale(COOKIE, 3), 292, 140);
  blit(b, petImg, 220, 164 - petImg.h);
  blit(b, upscale(HEART, 3), 224, 90);
  sparkle(b, 286, 100, 2, [250, 214, 110]);

  const pointer = bitmap(
    [
      'K.......',
      'KK......',
      'KFK.....',
      'KFFK....',
      'KFFFK...',
      'KFFFFK..',
      'KFFFFFK.',
      'KFFFFFFK',
      'KFFFKKKK',
      'KFFK....',
      'KFFK....',
      'KKKK....',
    ],
    { K: [16, 20, 30], F: [246, 248, 250] },
  );
  blit(b, pointer, 296, 114);

  const big = upscale(b, 3);
  P.save(big, path.join(OUT, 'desktop.png'));
  console.log('saved desktop', `${big.w}x${big.h}`);
}

saveDesktop();
