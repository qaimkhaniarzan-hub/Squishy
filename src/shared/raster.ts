/**
 * Procedural pixel-art renderer for the blob.
 *
 * Every frame the soft-body ring is turned into pixels on a 56x56 logical grid:
 *  1. Chaikin-smooth the node ring into a organic outline.
 *  2. Fill the outline into a mask, clean 1px nubs / strips / holes (Codixel silhouette rule).
 *  3. Shade with a dome-like normal field built from the inner distance to the outline:
 *     tilted toward the top-left light, quantised into flat bands with thin Bayer-dithered
 *     strips only where two bands meet (`P.band` behaviour).
 *  4. Wrap the silhouette in a Codixel `selout` outline (lit colour on the light side,
 *     darkest shade colour on the far side).
 *  5. Draw the face (eyes / mouth / blush) in the blob's own deformed local frame so it
 *     squashes, stretches and tilts with the body.
 *
 * The same module runs in the Electron renderer and in Node preview scripts.
 */

import { BODY_RADIUS, BODY_RADIUS_PX, GRID, PIXEL } from './constants';
import { Colorway, MINT, RGB } from './palette';

export type EyeStyle = 'open' | 'closed' | 'happy' | 'wide';
export type MouthStyle = 'neutral' | 'smile' | 'open' | 'sleep' | 'chew' | 'sad';

export interface FaceStyle {
  lookX: number; // -1 .. 1
  lookY: number; // -1 .. 1
  eyes: EyeStyle;
  mouth: MouthStyle;
  blush: number; // 0 .. 1
}

export interface RenderOptions {
  /** Window top-left in world DIP. */
  originX: number;
  originY: number;
  colorway?: Colorway;
  face?: Partial<FaceStyle>;
  hideFace?: boolean;
  time?: number;
}

/** Bayer 4x4 threshold matrix, identical to Codixel's P.BT. */
const BT = new Float32Array([0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v + 0.5) / 16));
const bt = (x: number, y: number): number => BT[((y & 3) << 2) | (x & 3)];

/** Codixel P.band: flat bands, mixed with a thin dither strip where two bands meet. */
function bandIndex(v: number, n: number, x: number, y: number, strip = 1 / 3): number {
  const c = v < 0 ? 0 : v > 1 ? 1 : v;
  const f = c * (n - 1);
  const k = Math.floor(f);
  const fr = f - k;
  const th = Math.max(0, Math.min(1, (fr - 0.5) / strip + 0.5));
  return Math.min(n - 1, k + (bt(x, y) < th ? 1 : 0));
}

// Lighting: one top-left key light for the whole sprite.
const LX = -0.421;
const LY = -0.621;
const LZ = 0.6619;
/** How strongly the dome tilts the normal at the rim. */
const TILT_K = 1.45;
const LAMBERT_LO = 0.2;
const LAMBERT_HI = 1.05;

/** 0..1 fraction -> 0..255 sRGB byte. */
const u8 = (v: number): number => (v < 0 ? 0 : v > 255 ? 255 : Math.round(v));

export const DEFAULT_FACE: FaceStyle = {
  lookX: 0,
  lookY: 0,
  eyes: 'open',
  mouth: 'neutral',
  blush: 0,
};

/** Chaikin corner cutting on a closed polygon stored as a flat [x0,y0,x1,y1,...] array. */
function chaikin(src: Float64Array, iterations: number): Float64Array {
  let cur = src;
  for (let it = 0; it < iterations; it++) {
    const n = cur.length / 2;
    const out = new Float64Array(cur.length * 2);
    let o = 0;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const ax = cur[i * 2];
      const ay = cur[i * 2 + 1];
      const bx = cur[j * 2];
      const by = cur[j * 2 + 1];
      out[o++] = ax * 0.75 + bx * 0.25;
      out[o++] = ay * 0.75 + by * 0.25;
      out[o++] = ax * 0.25 + bx * 0.75;
      out[o++] = ay * 0.25 + by * 0.75;
    }
    cur = out;
  }
  return cur;
}

/**
 * Codixel smoothMask: removes 1px nubs, 1px strips and fills 1px holes/dents.
 * Operates on a small W x H boolean grid.
 */
function smoothMask(mask: Uint8Array, W: number, H: number, passes = 2): void {
  const g = (a: Uint8Array, x: number, y: number): number => (x < 0 || y < 0 || x >= W || y >= H ? 0 : a[y * W + x]);
  let cur = mask.slice();
  for (let pass = 0; pass < passes; pass++) {
    const ero = new Uint8Array(W * H);
    const out = new Uint8Array(W * H);
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++)
        ero[y * W + x] = g(cur, x, y) && g(cur, x - 1, y) && g(cur, x + 1, y) && g(cur, x, y - 1) && g(cur, x, y + 1) ? 1 : 0;
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++)
        out[y * W + x] = g(cur, x, y) && (g(ero, x, y) || g(ero, x - 1, y) || g(ero, x + 1, y) || g(ero, x, y - 1) || g(ero, x, y + 1)) ? 1 : 0;
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        if (!out[y * W + x]) continue;
        const l = g(out, x - 1, y);
        const r = g(out, x + 1, y);
        const u = g(out, x, y - 1);
        const d = g(out, x, y + 1);
        if (l + r + u + d <= 1 || (l && r && !u && !d) || (u && d && !l && !r)) out[y * W + x] = 0;
      }
    for (let y = 1; y < H - 1; y++)
      for (let x = 1; x < W - 1; x++)
        if (!out[y * W + x] && g(out, x - 1, y) + g(out, x + 1, y) + g(out, x, y - 1) + g(out, x, y + 1) >= 3) out[y * W + x] = 1;
    let same = true;
    for (let i = 0; i < W * H; i++) {
      if (out[i] !== cur[i]) {
        same = false;
        break;
      }
    }
    cur = out;
    if (same) break;
  }
  mask.set(cur);
}

/** Reusable scratch buffers (single render loop; avoids per-frame garbage). */
const SIZE = GRID * GRID;
const mask = new Uint8Array(SIZE);
const dist = new Float32Array(SIZE);

/**
 * Render the blob for the current node positions into an RGBA buffer (GRID x GRID, row-major).
 * `nodesX` / `nodesY` are world positions in DIP.
 */
export function renderBlob(nodesX: ArrayLike<number>, nodesY: ArrayLike<number>, opts: RenderOptions): Uint8ClampedArray {
  const cw = opts.colorway ?? MINT;
  const originX = opts.originX;
  const originY = opts.originY;
  const time = opts.time ?? 0;
  const face: FaceStyle = { ...DEFAULT_FACE, ...(opts.face ?? {}) };

  const out = new Uint8ClampedArray(SIZE * 4);
  const n = nodesX.length;

  // --- 1. Node ring in logical pixel coordinates, smoothed. ------------------------------
  const ring = new Float64Array(n * 2);
  let cx = 0;
  let cy = 0;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < n; i++) {
    const lx = (nodesX[i] - originX) / PIXEL;
    const ly = (nodesY[i] - originY) / PIXEL;
    ring[i * 2] = lx;
    ring[i * 2 + 1] = ly;
    cx += lx;
    cy += ly;
    if (lx < minX) minX = lx;
    if (lx > maxX) maxX = lx;
    if (ly < minY) minY = ly;
    if (ly > maxY) maxY = ly;
  }
  cx /= n;
  cy /= n;

  const poly = chaikin(ring, 2);
  const pn = poly.length / 2;
  const ex = new Float64Array(pn);
  const ey = new Float64Array(pn);
  for (let i = 0; i < pn; i++) {
    const j = (i + 1) % pn;
    ex[i] = poly[j * 2] - poly[i * 2];
    ey[i] = poly[j * 2 + 1] - poly[i * 2 + 1];
  }

  const x0 = Math.max(0, Math.floor(minX) - 3);
  const x1 = Math.min(GRID - 1, Math.ceil(maxX) + 3);
  const y0 = Math.max(0, Math.floor(minY) - 3);
  const y1 = Math.min(GRID - 1, Math.ceil(maxY) + 3);

  mask.fill(0);
  dist.fill(0);

  // --- 2. Fill mask (even-odd ray cast). ------------------------------------------------
  for (let py = y0; py <= y1; py++) {
    const sy = py + 0.5;
    for (let px = x0; px <= x1; px++) {
      const sx = px + 0.5;
      let inside = false;
      for (let i = 0, j = pn - 1; i < pn; j = i++) {
        const xi = poly[i * 2];
        const yi = poly[i * 2 + 1];
        const xj = poly[j * 2];
        const yj = poly[j * 2 + 1];
        if (yi > sy !== yj > sy && sx < ((xj - xi) * (sy - yi)) / (yj - yi) + xi) inside = !inside;
      }
      if (inside) mask[py * GRID + px] = 1;
    }
  }

  smoothMask(mask, GRID, GRID, 2);

  // --- 3. Inner distance to the outline, for every filled pixel. -------------------------
  for (let py = y0; py <= y1; py++) {
    for (let px = x0; px <= x1; px++) {
      if (!mask[py * GRID + px]) continue;
      const sx = px + 0.5;
      const sy = py + 0.5;
      let best = Infinity;
      for (let i = 0; i < pn; i++) {
        const ax = poly[i * 2];
        const ay = poly[i * 2 + 1];
        const dx = ex[i];
        const dy = ey[i];
        const l2 = dx * dx + dy * dy || 1;
        let t = ((sx - ax) * dx + (sy - ay) * dy) / l2;
        if (t < 0) t = 0;
        else if (t > 1) t = 1;
        const qx = ax + t * dx - sx;
        const qy = ay + t * dy - sy;
        const d2 = qx * qx + qy * qy;
        if (d2 < best) best = d2;
      }
      dist[py * GRID + px] = Math.sqrt(best);
    }
  }

  // --- 4. Colour + outline. -------------------------------------------------------------
  const bands = cw.bands;
  const nBands = bands.length;
  const invR = 1 / BODY_RADIUS_PX;

  const put = (px: number, py: number, c: RGB, a = 255): void => {
    if (px < 0 || py < 0 || px >= GRID || py >= GRID) return;
    const o = (py * GRID + px) * 4;
    out[o] = c[0];
    out[o + 1] = c[1];
    out[o + 2] = c[2];
    out[o + 3] = a;
  };

  for (let py = y0; py <= y1; py++) {
    for (let px = x0; px <= x1; px++) {
      const idx = py * GRID + px;
      if (mask[idx]) {
        const d = dist[idx];
        const u = Math.min(1, d * invR);
        const tilt = TILT_K * Math.pow(1 - u, 1.15);
        // Gradient of the distance field points inward; the surface normal tilts outward.
        const dl = px > 0 ? dist[idx - 1] : 0;
        const dr = px < GRID - 1 ? dist[idx + 1] : 0;
        const du = py > 0 ? dist[idx - GRID] : 0;
        const dd = py < GRID - 1 ? dist[idx + GRID] : 0;
        let gx = (dr - dl) * 0.5;
        let gy = (dd - du) * 0.5;
        const gm = Math.hypot(gx, gy);
        if (gm > 1) {
          gx /= gm;
          gy /= gm;
        }
        const nx = -tilt * gx;
        const ny = -tilt * gy;
        const nl = 1 / Math.sqrt(nx * nx + ny * ny + 1);
        const lambert = (nx * LX + ny * LY + LZ) * nl;
        const t = (lambert - LAMBERT_LO) / (LAMBERT_HI - LAMBERT_LO);
        const k = bandIndex(t, nBands, px, py, 1 / 3);
        put(px, py, bands[k]);
      }
    }
  }

  // Codixel selout: transparent pixels touching the mask get a 1px outline.
  // Light comes from the top-left (-1,-1): pixels on the top-left of the sprite take the lit
  // colour, pixels on the bottom-right take the darkest shade.
  const isMask = (x: number, y: number): number => (x < 0 || y < 0 || x >= GRID || y >= GRID ? 0 : mask[y * GRID + x]);
  for (let py = y0; py <= y1; py++) {
    for (let px = x0; px <= x1; px++) {
      if (mask[py * GRID + px]) continue;
      const away = isMask(px + 1, py) || isMask(px, py + 1);
      const toward = isMask(px - 1, py) || isMask(px, py - 1);
      if (away || toward) put(px, py, away && !toward ? cw.outlineLit : cw.outlineShade);
    }
  }

  // --- 5. Face in the blob's local (deformed) frame. ------------------------------------
  if (!opts.hideFace) {
    const iRight = Math.round(n * 0.25) % n;
    const iBottom = Math.round(n * 0.5) % n;
    const iLeft = Math.round(n * 0.75) % n;
    // Local axes derived from opposite nodes (grid coordinates).
    const lx = (i: number): number => ring[i * 2];
    const ly = (i: number): number => ring[i * 2 + 1];
    const hx = (lx(iRight) - lx(iLeft)) * 0.5;
    const hy = (ly(iRight) - ly(iLeft)) * 0.5;
    const vx = (lx(iBottom) - lx(0)) * 0.5;
    const vy = (ly(iBottom) - ly(0)) * 0.5;

    const toPx = (fx: number, fy: number): [number, number] => [cx + hx * fx + vx * fy, cy + hy * fx + vy * fy];

    // Only draw on pixels that are solidly inside (all 4 neighbours filled) so features never
    // eat the silhouette or the outline.
    const interior = (px: number, py: number): boolean =>
      px >= 0 && py >= 0 && px < GRID && py < GRID && mask[py * GRID + px] === 1 && isMask(px - 1, py) && isMask(px + 1, py) && isMask(px, py - 1) && isMask(px, py + 1);
    const ink = (px: number, py: number, c: RGB = cw.ink): void => {
      if (interior(px, py)) put(px, py, c);
    };

    const lookX = Math.max(-1, Math.min(1, face.lookX));
    const lookY = Math.max(-1, Math.min(1, face.lookY));
    const shiftX = Math.round(lookX * 0.9);
    const shiftY = Math.round(lookY * 0.65);

    // Blush (behind eyes / mouth).
    if (face.blush > 0.01) {
      const [blx, bly] = toPx(-0.58, 0.1);
      const [brx, bry] = toPx(0.58, 0.1);
      const bxl = Math.round(blx);
      const byl = Math.round(bly);
      const bxr = Math.round(brx);
      const byr = Math.round(bry);
      // A 2x1 dash, softened with a single dither pixel on the outer side.
      ink(bxl - 1, byl, cw.blush);
      ink(bxl, byl, cw.blush);
      ink(bxr, byr, cw.blush);
      ink(bxr + 1, byr, cw.blush);
      if (face.blush > 0.5) {
        if (bt(bxl, byl) < face.blush * 0.8) ink(bxl - 2, byl, cw.blush);
        if (bt(bxr + 1, byr) < face.blush * 0.8) ink(bxr + 2, byr, cw.blush);
      }
    }

    // Eyes.
    for (const side of [-1, 1] as const) {
      const [fx, fy] = toPx(side * 0.36, -0.2);
      let ex = Math.round(fx) + shiftX;
      let ey = Math.round(fy) + shiftY;
      if (face.eyes === 'open' || face.eyes === 'wide') {
        // 2 x 3 eye block with a single glint pixel on the lit (top-left) side.
        ex -= 1;
        ey -= 1;
        for (let j = 0; j < 3; j++) for (let i = 0; i < 2; i++) ink(ex + i, ey + j);
        ink(ex, ey, cw.eyeShine);
        if (face.eyes === 'wide') {
          // Extra glint below for the surprised look.
          ink(ex + 1, ey + 2, cw.eyeShine);
        }
      } else if (face.eyes === 'closed') {
        // A sleepy 2px line.
        ink(ex - 1, ey, cw.ink);
        ink(ex, ey, cw.ink);
      } else {
        // Happy closed eyes: little "^" arcs.
        ink(ex - 1, ey + 1, cw.ink);
        ink(ex, ey, cw.ink);
        ink(ex + 1, ey + 1, cw.ink);
      }
    }

    // Mouth.
    {
      const [fx, fy] = toPx(0, 0.16);
      const mx = Math.round(fx);
      const my = Math.round(fy);
      switch (face.mouth) {
        case 'smile':
          ink(mx - 1, my, cw.ink);
          ink(mx + 1, my, cw.ink);
          ink(mx, my + 1, cw.ink);
          break;
        case 'open':
          ink(mx - 1, my - 1, cw.ink);
          ink(mx, my - 1, cw.ink);
          ink(mx - 1, my, cw.ink);
          ink(mx, my, cw.ink);
          break;
        case 'sleep':
          ink(mx - 1, my, cw.ink);
          ink(mx, my, cw.ink);
          break;
        case 'chew': {
          const open = Math.floor(time * 7) % 2 === 0;
          ink(mx - 1, my, cw.ink);
          ink(mx, my, cw.ink);
          if (open) {
            ink(mx - 1, my + 1, cw.ink);
            ink(mx, my + 1, cw.ink);
          }
          break;
        }
        case 'sad':
          ink(mx, my, cw.ink);
          ink(mx - 1, my + 1, cw.ink);
          ink(mx + 1, my + 1, cw.ink);
          break;
        default:
          ink(mx - 1, my, cw.ink);
          ink(mx, my, cw.ink);
      }
    }
  }

  return out;
}

/** Convert a hex byte triplet into a packed 32-bit ABGR value (Codixel Buf format). */
export function rgbToAbgr(c: RGB): number {
  return ((0xff << 24) | (c[2] << 16) | (c[1] << 8) | c[0]) >>> 0;
}

/** Pack an RGBA buffer into a Codixel Buf-like object for preview sheets. */
export function rgbaToBuf(buf: { w: number; h: number; px: Uint32Array }, rgba: Uint8ClampedArray, w: number, h: number): void {
  for (let i = 0; i < w * h; i++) {
    const a = rgba[i * 4 + 3];
    buf.px[i] = a === 0 ? 0 : (((a << 24) | (rgba[i * 4 + 2] << 16) | (rgba[i * 4 + 1] << 8) | rgba[i * 4]) >>> 0);
  }
}

export { PIXEL, BODY_RADIUS };
