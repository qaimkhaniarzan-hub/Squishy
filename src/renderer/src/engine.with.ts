import { BODY_RADIUS, DEFAULT_PET_NAME, GRID, PHYS_DT, PIXEL, WIN_SIZE } from '../../shared/constants';
import { COLORWAYS, Colorway, DEFAULT_COLORWAY, RGB } from '../../shared/palette';
import { SoftBody, WorkArea } from '../../shared/softbody';
import { EyeStyle, FaceStyle, MouthStyle,renderBlob } from '../../shared/raster';
import {
  ALERT_ROWS,
  COOKIE_H,
  COOKIE_OUTLINE,
  COOKIE_ROWS,
  COOKIE_W,
  drawPattern,
  HEART_H,
  HEART_ROWS,
  HEART_W,
  heartColors,
  cookieColors,
  putPixel,
  Z_BIG_ROWS,
  Z_SMALL_ROWS,
} from '../../shared/sprites';
import type { CursorInfo, DisplayInfo, PetCommand, PetSettings, PetStats, PetSummary, SaveData } from '../../shared/types';

export type PetMode = 'idle' | 'happy' | 'grabbed' | 'thrown' | 'sleeping';

export interface EngineCallbacks {
  moveWindow(x: number, y: number): void;
  setInteractive(interactive: boolean): void;
  sum,