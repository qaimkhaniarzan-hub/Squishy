/**
 * Shared geometry constants for Squish.
 * World / physics units are DIP (device-independent pixels, as used by Electron's screen API).
 * The blob is rasterized on a low-resolution logical grid and upscaled with nearest-neighbour,
 * which is what gives the crisp Codixel-style pixel art.
 */

/** Logical pixel grid (also the canvas buffer size). */
export const GRID = 56;

/** Desktop DIP per logical pixel. */
export const PIXEL = 4;

/** Transparent pet window size in DIP. */
export const WIN_SIZE = GRID * PIXEL; // 224

/** Blob rest radius in DIP and in logical pixels. */
export const BODY_RADIUS = 36;
export const BODY_RADIUS_PX = BODY_RADIUS / PIXEL; // 9

/** Number of soft-body boundary nodes. */
export const NODE_COUNT = 20;

/** Fixed physics timestep (seconds). 240 Hz keeps the pressure springs well-conditioned. */
export const PHYS_DT = 1 / 240;

export const APP_NAME = 'Squish';
export const DEFAULT_PET_NAME = 'Pip';
