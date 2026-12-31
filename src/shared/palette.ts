export type RGB = [number, number, number];

export interface Colorway {
  id: string;
  label: string;
  ramp: RGB[];
  outlineLit: RGB;
  outlineShade: RGB;
  bands: RGB[];
  ink: RGB;
  eyeShine: RGB;
  blush: RGB;
  heart: RGB[];
  sleepText: RGB;
  alert: RGB;
  crumb: RGB[];
}

const MINT_RAMP: RGB[] = [
  [18, 46, 53],
  [31, 108, 107],
  [39, 167, 138],
  [63, 210, 145],
  [123, 217, 156],
  [179, 229, 186],
];

const PINK_RAMP: RGB[] = [
  [188, 52, 112],
  [224, 82, 122],
  [244, 124, 142],
  [250, 176, 184],
];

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
