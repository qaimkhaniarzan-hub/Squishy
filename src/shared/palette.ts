/**
 * Colorways for the blob.
 *
 * Every ramp is produced with Codixel's hue-shifted `P.hueRamp`:
 * the dark end drifts toward cool hues (blue / indigo) and the light end toward warm (yellow / cream),
 * with saturation easing off at both ends. Shading is done in flat bands with thin Bayer-dithered
 * strips where two bands meet (see `raster.ts`).
 */

export type RGB = [number, number, number];

export interface Colorway {
  id: string;
  label: string;
  /** 6 shade steps from darkest (0) to brightest (5). */
  ramp: RGB[];
  /** Outline used on the side facing the top-left light. */
  outlineLit: RGB;
  /** Outline used on the side away from the light. */
  outlineShade: RGB;
  /** Body shading steps, darkest to brightest, with their dither thresholds. */
  bands: RGB[];
  /** Feature ink (eyes, mouth). */
  ink: RGB;
  /** Eye highlight pixel. */
  eyeShine: RGB;
  /** Blush / cheek tint. */
  blush: RGB;
  /** Heart particles, dark to light. */
  heart: RGB[];
  /** Sleep letters "zZ". */
  sleepText: RGB;
  /** Exclamation mark / surprise bubble. */
  alert: RGB;
  /** Crumbs when eating. */
  crumb: RGB[];
}

/** Codixel hueRamp(6, { hue: 160, shift: 32, sat: 0.65, satDrop: 0.24, light: [0.14, 0.80] }) */
const MINT_RAMP: RGB[] = [
  [18, 46, 53],
  [31, 108, 107],
  [39, 167, 138],
  [63, 210, 145],
  [123, 217, 156],
  [179, 229, 186],
];

/** Codixel hueRamp(4, { hue: 348, shift: 16, sat: 0.72, satDrop: 0.18, light: [0.48, 0.80] }) */
const PINK_RAMP: RGB[] = [
  [188, 52, 112],
  [224, 82, 122],
  [244, 124, 142],
  [250, 176, 184],
];

/** Codixel hueRamp(3, { hue: 46, shift: 18, sat: 0.55, satDrop: 0.2, light: [0.55, 0.86] }) */
const COOKIE_RAMP: RGB[] = [
  [150, 106, 72],
  [193, 148, 100],
  [226, 190, 134],
];

export const MINT: Colorway = {
  id: 'mint',
  label: 'Mint',
  ramp: MINT_RAMP,
  outlineLit: [31, 108, 107],
  outlineShade: [18, 46, 53],
  // Body uses the five upper ramp steps; the deepest teal is reserved for the outline and ink.
  bands: [MINT_RAMP[1], MINT_RAMP[2], MINT_RAMP[3], MINT_RAMP[4], MINT_RAMP[5]],
  ink: [18, 38, 48],
  eyeShine: [232, 246, 234],
  blush: [246, 140, 156],
  heart: PINK_RAMP,
  sleepText: [226, 236, 250],
  alert: [250, 214, 110],
  crumb: COOKIE_RAMP,
};

export const COLORWAYS: Record<string, Colorway> = { mint: MINT };

export const DEFAULT_COLORWAY = 'mint';
