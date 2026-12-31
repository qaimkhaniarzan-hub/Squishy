/**
 * Art preview for Squish's blob (Codixel workflow: render, look, iterate).
 * Renders real soft-body poses through the shared rasterizer and lays them out on a Codixel sheet.
 */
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

/** Render a body with the window centered on the blob, like the app does. */
function shot(body: SoftBody, face: Partial<FaceStyle>, time = 0): any {
  const c = body.center();
  const originX = Math.round(c.x - WIN_SIZE / 2);
  const originY = Math.round(c.y - WIN_SIZE / 2);
  return toBuf(renderBlob(body.px, body.py, { originX, originY, colorway: MINT, face, time }));
}

const steps = (b: SoftBody, seconds: number, each?: (t: number) => void) => {
  const n = Math.round(seconds / PHYS_DT);
  for (let i = 0; i < n; i++) {
    each?.((i / n) * seconds);
    b.step(PHYS_DT);
  }
};

// 1. Resting after settling.
const rest = new SoftBody(640, floor - 60, area);
steps(rest, 4);
// 2. Mid-hop (slightly stretched).
const hop = new SoftBody(640, floor - 60, area);
steps(hop, 3);
hop.addVelocity(120, -300);
steps(hop, 0.22);
// 3. Squashed on landing.
const squash = new SoftBody(640, floor - 60, area);
steps(squash, 3);
squash.addVelocity(0, 420);
steps(squash, 0.055);
// 4. Grabbed and stretched upward by the top node.
const grab = new SoftBody(640, floor - 60, area);
steps(grab, 3);
grab.grab(640, floor - 36);
const topStart = floor - 36;
steps(grab, 1.1, (t) => {
  grab.setGrabTarget(640 + Math.sin(t * 3) * 14, topStart - 140 * Math.min(1, t / 0.9));
});
// 5. Sleeping: flatter, relaxed pressure, closed eyes.
const sleep = new SoftBody(640, floor - 60, area);
sleep.pressureScale = 0.55;
steps(sleep, 4);

const frames: Array<{ buf: any; label: string }> = [
  { buf: shot(rest, { eyes: 'open', mouth: 'neutral', lookX: 0.3, lookY: 0.1 }), label: 'REST' },
  { buf: shot(rest, { eyes: 'happy', mouth: 'smile', blush: 1, lookX: 0 }, 0), label: 'HAPPY' },
  { buf: shot(hop, { eyes: 'open', mouth: 'smile', lookX: 0.4, lookY: -0.6 }), label: 'HOP' },
  { buf: shot(squash, { eyes: 'wide', mouth: 'open', lookX: 0, lookY: 0.4 }), label: 'SQUASH' },
  { buf: shot(grab, { eyes: 'wide', mouth: 'open', lookX: -0.2, lookY: -0.8 }), label: 'GRAB' },
  { buf: shot(sleep, { eyes: 'closed', mouth: 'sleep' }), label: 'SLEEP' },
  { buf: shot(rest, { eyes: 'closed', mouth: 'neutral', lookX: 0.6, lookY: 0 }), label: 'BLINK' },
  { buf: shot(rest, { eyes: 'open', mouth: 'open', lookX: -0.6, lookY: 0.2 }), label: 'SURPRISED' },
];

const sheet = P.sheet(frames.map((f) => ({ buf: f.buf, label: f.label, scale: 3 })), {
  cols: 4,
  gap: 8,
  labelScale: 2,
  bg: [26, 28, 34],
  check: [58, 62, 74],
});
P.save(sheet, path.join(OUT, 'blob-preview.png'));

// Zoomed sheet for close inspection of shading and face.
const zoom = P.sheet(
  [
    { buf: frames[0].buf, label: 'REST X6', scale: 6 },
    { buf: frames[2].buf, label: 'HOP X6', scale: 6 },
    { buf: frames[4].buf, label: 'GRAB X6', scale: 6 },
    { buf: frames[1].buf, label: 'HAPPY X6', scale: 6 },
  ],
  { cols: 2, gap: 8, labelScale: 2, bg: [26, 28, 34], check: [58, 62, 74] },
);
P.save(zoom, path.join(OUT, 'blob-preview-zoom.png'));

// 1x + 3x look at the resting blob on a light background too.
const lightSheet = P.sheet(
  [
    { buf: frames[0].buf, label: 'REST 3X', scale: 3 },
    { buf: frames[0].buf, label: 'REST 1X', scale: 1 },
    { buf: frames[1].buf, label: 'HAPPY', scale: 3 },
    { buf: frames[4].buf, label: 'GRAB', scale: 3 },
  ],
  { cols: 4, gap: 8, labelScale: 2, bg: [226, 230, 236], check: [212, 218, 226], ink: [30, 34, 44] },
);
P.save(lightSheet, path.join(OUT, 'blob-preview-light.png'));

// Palette usage stats for the resting frame (Codixel: most of the ramp should be in use).
const counts = new Map<string, number>();
for (const v of frames[0].buf.px) {
  if (!(v >>> 24)) continue;
  const key = `${v & 255},${(v >>> 8) & 255},(v >>> 16) & 255}`;
  const k = `${v & 255},${(v >>> 8) & 255},${(v >>> 16) & 255}`;
  counts.set(k, (counts.get(k) || 0) + 1);
}
console.log('resting color usage:');
for (const [k, n] of [...counts.entries()].sort((a, b) => b[1] - a[1])) console.log(' ', k.padEnd(14), n);

const ec = P.edgeCheck(frames[0].buf);
console.log('edgeCheck resting: nubs', ec.nubs.length, 'strips', ec.strips.length, 'holes', ec.holes.length);
console.log('radius', BODY_RADIUS, 'pixel', PIXEL, 'win', WIN_SIZE);
console.log('saved', path.join(OUT, 'blob-preview.png'));
