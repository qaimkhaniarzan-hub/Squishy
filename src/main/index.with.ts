import { app, BrowserWindow, ipcMain, screen, Tray, Menu, nativeImage, powerMonitor, type Display, type MenuItemConstructorOptions } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import { APP_NAME, DEFAULT_PET_NAME, WIN_SIZE } from '../shared/constants';
import type { CursorInfo, DisplayInfo, PetCommand, PetSummary, ReadyPayload, SaveData } from '../shared/types';

app.setAppUserModelId('com.squish.pet');

const IS_MAC = process.platform === 'darwin';
const DEBUG = !!process.env.SQUISH_DEBUG;
const NO_SHOW = !!process.env.SQUISH_DEBUG_NO_SHOW;
function debug(...parts: unknown[]): void {
  if (!DEBUG) return;
  const line = `[${new Date().toISOString()}] ${parts.map((p) => (typeof p === 'string' ? p : JSON.stringify(p))).join(' ')}\n`;
  if (process.env.SQUISH_DEBUG_LOG) fs.appendFileSync(process.env.SQUISH_DEBUG_LOG, line);
  else process.stderr.write(line);
}

let win: BrowserWindow | null = null;
let tray: Tray | null = null;
let quitting = false;

let interactive = false;
let focusable = false;

let latestSummary: PetSummary | null = null;
let idleSeconds = 0;
let pollTick = 0;
let lastDisplayKey = '';
let pollTimer: NodeJS.Timeout | null = null;

function savePath(): string {
  return path.join(app.getPath('userData'), 'pet.json');
}

function clamp01(v: unknown, fallback: number