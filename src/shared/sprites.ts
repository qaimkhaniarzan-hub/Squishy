/**
 * Tiny pixel sprites drawn on top of the blob buffer (hearts, zZ, "!", cookie, crumbs).
 * Patterns are plain strings so they are easy to tweak; every sprite is drawn with a 1px
 * 4-neighbour outline for readability on any desktop background.
 */

import { GRID } from './constants';
import { Colorway, RGB } from './palette';

export type GridBuffer = Uint8ClampedArray;

export function putPixel(buf: GridBuffer, x: number, y: number, c: RGB, alpha = 255): void {
  if (x < 0 || y < 0 || x >= GRID || y >= GRID) return;
  const o = (y * GRID + x) * 4;
  buf[o] = c[0];
  buf[o + 1] = c[1];
  buf[o + 2] = c[2];
  buf[o + 3] = alpha;
}

/**
 * Draw an ASCII pattern at grid position (x, y) = top-left of the pattern (outline excluded).
 * '.' and ' ' are transparent; other characters are looked up in `colors`.
 */
export function drawPattern(buf: GridBuffer, rows: string[], colors: Record<string, RGB>, x: number, y: number, outline?: RGB): void {
  const h = rows.length;
  let w = 0;
  for (const r of rows) w = Math.max(w, r.length);
  const cell = (i: number, j: number): boolean => {
    if (i < 0 || j < 0 || i >= w || j >= h) return false;
    const ch = rows[j][i];
    return ch !== undefined && ch !== '.' && ch !== ' ' && colors[ch] !== undefined;
  };
  if (outline) {
    for (let j = -1; j <= h; j++) {
      for (let i = -1; i <= w; i++) {
        if (cell(i, j)) continue;
        if (cell(i - 1, j) || cell(i + 1, j) || cell(i, j - 1) || cell(i, j + 1)) putPixel(buf, x + i, y + j, outline);
      }
    }
  }
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      if (!cell(i, j)) continue;
      putPixel(buf, x + i, y + j, colors[rows[j][i]]);
    }
  }
}

/** 6x5 heart: light lobes top-left, deep pink bottom-right. */
export const HEART_ROWS = ['.LL.XX', 'LLXXXX', 'XXXXXX', '.XXDD.', '..DD..'] as const;
export const HEART_W = 6;
export const HEART_H = 5;

export function heartColors(cw: Colorway): Record<string, RGB> {
  return { L: cw.heart[3], X: cw.heart[2], D: cw.heart[1] };
}

/** 6x6 chocolate-chip cookie. */
export const COOKIE_ROWS = ['.LLLL.', 'LCCDCC', 'CCCCDC', 'DCCCCC', 'CCCDCC', '.CCCC.'] as const;
export const COOKIE_W = 6;
export const COOKIE_H = 6;

export function cookieColors(cw: Colorway): Record<string, RGB> {
  return { L: cw.crumb[2], C: cw.crumb[1], D: [99, 64, 42] };
}
export const COOKIE_OUTLINE: RGB = [95, 62, 44];

/** Sleep letters. */
export const Z_BIG_ROWS = ['XXXXX', '....X', '...X.', '..X..', '.X...', 'XXXXX'] as const; // 5x6
export const Z_SMALL_ROWS = ['XXX', '.X.', 'X..', 'XXX'] as const; // 3x4

/** Surprise / wake "!". */
export const ALERT_ROWS = ['X', 'X', 'X', 'X', '.', 'X'] as const; // 1x6
