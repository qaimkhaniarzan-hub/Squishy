/**
 * PetEngine — the whole brain of the blob.
 *
 * Runs in the renderer: owns the soft body, behaviour state machine, particles, stats,
 * window-follow logic and the per-frame pixel buffer. React only draws the name dialog.
 *
 * Time convention: `t` is a monotonic clock in seconds (performance.now() / 1000 in the app).
 * `dt` is the frame delta in seconds.
 */

import { BODY_RADIUS, DEFAULT_PET_NAME, GRID, PHYS_DT, PIXEL, WIN_SIZE } from '../../shared/constants';
import { COLORWAYS, Colorway, DEFAULT_COLORWAY, RGB } from '../../shared/palette';
import { SoftBody, WorkArea } from '../../shared/softbody';
import { EyeStyle, FaceStyle, MouthStyle, renderBlob } from '../../shared/raster';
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
  summarize(summary: PetSummary): void;
  /** Called whenever something worth saving changed (petting, feeding, settings, rename...). */
  onChange(): void;
}

interface Cookie {
  x: number;
  y: number;
  vy: number;
  landed: boolean;
}

type ParticleKind = 'heart' | 'z' | 'alert' | 'crumb';

interface Particle {
  kind: ParticleKind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  big?: boolean;
  color?: RGB;
}

const HOVER_PAD = 7; // DIP around the blob that still counts as hover
const CLICK_TIME = 0.3; // s — shorter press without movement = pet
const CLICK_MOVE = 9; // DIP
const THROW_SCALE = 0.8;
const MAX_THROW_X = 1500;
const MAX_THROW_Y = 1300;
const SLEEP_PRESSURE = 0.55;
const SLEEP_RECOVER_PER_HOUR = 30;
const ENERGY_DRAIN_PER_HOUR = 0.35;
const FULLNESS_DRAIN_PER_HOUR = 0.1;
const AFFECTION_DRAIN_PER_HOUR = 0.05;

const clamp = (v: number, a: number, b: number): number => (v < a ? a : v > b ? b : v);
const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const rand = (a: number, b: number): number => a + Math.random() * (b - a);

/** Bayer 4x4 thresholds (same matrix as the rasterizer) for pixel-dissolve fades. */
const BT = new Float32Array([0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v + 0.5) / 16));
const bt = (x: number, y: number): number => BT[((y & 3) << 2) | (x & 3)];

export class PetEngine {
  readonly body: SoftBody;
  readonly colorway: Colorway;

  name: string;
  named: boolean;
  stats: PetStats;
  settings: PetSettings;

  mode: PetMode = 'idle';
  naming = false;
  hover = false;

  workArea: WorkArea;
  private cb: EngineCallbacks;

  private winX = 0;
  private winY = 0;

  private cursor: CursorInfo = { x: 0, y: 0, idleSeconds: 0 };
  private cursorAt = -1000;
  private lastCursorSampleT = -1000;
  private cursorVx = 0;
  private cursorVy = 0;

  private interactive = false;
  private lastT: number | null = null;
  private animTime = 0;
  private accumulator = 0;

  private lookX = 0;
  private lookY = 0;

  private nextWanderAt = 0;
  private hopLockUntil = 0;
  private lastHopT = -100;
  private lastWakeT = -100;
  private modeEntered = 0;
  private happyUntil = 0;
  private chewUntil = 0;
  private sleepingSince = 0;
  private nextZAt = 0;
  private pendingNap = false;

  private nextBlinkAt = 0;
  private blinkUntil = 0;

  private pointerActive = false;
  private grabStartT = 0;
  private grabStartX = 0;
  private grabStartY = 0;

  private cookie: Cookie | null = null;
  private particles: Particle[] = [];
  private lastSummaryKey = '';

  /** Offline decay actually applied at startup (for debugging / tests). */
  readonly offlineHoursApplied: number;

  constructor(save: SaveData, display: DisplayInfo, cursor: CursorInfo, cb: EngineCallbacks) {
    this.cb = cb;
    this.workArea = { ...display.workArea };
    this.colorway = COLORWAYS[save.colorway] ?? COLORWAYS[DEFAULT_COLORWAY];
    this.name = (save.name || DEFAULT_PET_NAME).trim().slice(0, 16) || DEFAULT_PET_NAME;
    this.named = !!save.named;

    // Offline progression: gentle, capped so the blob is never punishing to come back to.
    const nowMs = Date.now();
    const elapsedH = clamp((nowMs - (save.lastSeenAt || nowMs)) / 3600000, 0, 8);
    this.offlineHoursApplied = elapsedH;
    this.stats = {
      fullness: clamp01(save.stats.fullness - FULLNESS_DRAIN_PER_HOUR * elapsedH),
      energy: clamp01(Math.min(1, save.stats.energy + 0.25 * elapsedH)),
      affection: clamp01(save.stats.affection - 0.04 * elapsedH),
    };
    this.settings = { follow: save.settings.follow !== false, paused: !!save.settings.paused };

    // Start where we left off if that point still makes sense on the current display.
    const area = this.workArea;
    const floor = area.y + area.height;
    let cx = area.x + area.width / 2;
    let cy = floor - BODY_RADIUS * 1.55;
    if (save.position && Number.isFinite(save.position.x) && Number.isFinite(save.position.y)) {
      const p = save.position;
      const inX = p.x >= area.x - 80 && p.x <= area.x + area.width + 80;
      const inY = p.y >= area.y - 80 && p.y <= floor + 80;
      if (inX && inY) {
        cx = p.x;
        cy = Math.min(p.y, floor - 4);
      }
    }
    this.body = new SoftBody(cx, cy, area);
    this.body.clampToBounds();

    this.cursor = { ...cursor };
    this.winX = Math.round(this.body.center().x - WIN_SIZE / 2);
    this.winY = Math.round(this.body.center().y - WIN_SIZE / 2);
    this.nextWanderAt = 1.6;
    this.nextBlinkAt = rand(1.5, 4);
  }

  // ---------------------------------------------------------------------------------------
  // Inputs from the host
  // ---------------------------------------------------------------------------------------

  setCursor(c: CursorInfo, t: number): void {
    if (this.lastCursorSampleT > 0) {
      const dt = Math.max(1 / 240, t - this.lastCursorSampleT);
      const vx = clamp((c.x - this.cursor.x) / dt, -4000, 4000);
      const vy = clamp((c.y - this.cursor.y) / dt, -4000, 4000);
      this.cursorVx += (vx - this.cursorVx) * 0.45;
      this.cursorVy += (vy - this.cursorVy) * 0.45;
    }
    this.lastCursorSampleT = t;
    this.cursor = { ...c };
    this.cursorAt = t;
  }

  setWorkArea(area: WorkArea, t: number): void {
    if (area.x === this.workArea.x && area.y === this.workArea.y && area.width === this.workArea.width && area.height === this.workArea.height) return;
    this.workArea = { ...area };
    this.body.setBounds(area);
    this.body.clampToBounds();
    this.lastT = t;
  }

  setNaming(open: boolean, t: number): void {
    this.naming = open;
    if (open) {
      if (this.mode === 'sleeping') this.wake(t);
      this.hopLockUntil = t + 0.4;
      this.nextWanderAt = t + 1.5;
      this.pendingNap = false;
    }
  }

  /** Current window top-left (DIP). */
  windowPosition(): { x: number; y: number } {
    return { x: this.winX, y: this.winY };
  }

  // ---------------------------------------------------------------------------------------
  // Pointer interaction (pointer events on the canvas, world coordinates in DIP)
  // ---------------------------------------------------------------------------------------

  pointerDown(button: number, worldX: number, worldY: number, t: number): void {
    if (button !== 0) return;
    if (this.naming) return;
    // Use the freshest pointer position for the grab itself.
    this.cursor = { ...this.cursor, x: worldX, y: worldY };

    if (this.mode === 'sleeping') {
      this.wake(t);
      if (this.body.isResting()) this.body.addVelocity(0, -95);
      this.spawnAlert();
      this.spawnHearts(1);
      this.stats.affection = clamp01(this.stats.affection + 0.02);
      this.hopLockUntil = t + 1.0;
      this.nextWanderAt = t + 2.2;
      this.emitChange();
      return;
    }

    if (this.body.grab(worldX, worldY, 12)) {
      this.mode = 'grabbed';
      this.modeEntered = t;
      this.grabStartT = t;
      this.grabStartX = worldX;
      this.grabStartY = worldY;
      this.pointerActive = true;
      this.happyUntil = 0;
      this.body.setGrabTarget(worldX, worldY);
      this.spawnAlert();
    }
  }

  pointerUp(t: number): void {
    if (!this.pointerActive) return;
    this.pointerActive = false;
    if (this.mode !== 'grabbed') return;

    const held = t - this.grabStartT;
    const moved = Math.hypot(this.cursor.x - this.grabStartX, this.cursor.y - this.grabStartY);

    if (held < CLICK_TIME && moved < CLICK_MOVE) {
      // A click: pet!
      this.body.release(0, 0);
      this.mode = 'idle';
      this.pet(t);
      return;
    }

    const tvx = clamp(this.cursorVx * THROW_SCALE, -MAX_THROW_X, MAX_THROW_X);
    const tvy = clamp(this.cursorVy * THROW_SCALE, -MAX_THROW_Y, MAX_THROW_Y);
    this.body.release(tvx, tvy);
    this.modeEntered = t;
    if (Math.hypot(tvx, tvy) > 170) {
      this.mode = 'thrown';
      this.hopLockUntil = t + 1.2;
    } else {
      this.mode = 'idle';
      this.hopLockUntil = t + 0.5;
      this.nextWanderAt = t + 1.4;
    }
    this.stats.affection = clamp01(this.stats.affection + 0.01);
  }

  pointerCancel(t: number): void {
    if (!this.pointerActive) return;
    this.pointerActive = false;
    if (this.mode === 'grabbed') {
      this.body.release(0, 0);
      this.mode = 'idle';
      this.hopLockUntil = t + 0.4;
      this.nextWanderAt = t + 1.3;
    }
  }

  // ---------------------------------------------------------------------------------------
  // Commands (tray / context menu)
  // ---------------------------------------------------------------------------------------

  command(cmd: PetCommand, t: number): void {
    switch (cmd) {
      case 'pet':
        this.pet(t);
        break;
      case 'feed':
        this.spawnCookie(t);
        break;
      case 'nap':
        if (this.mode === 'grabbed' || this.mode === 'sleeping') break;
        if (this.body.isResting() && this.mode === 'idle') {
          this.enterSleep(t);
        } else {
          this.pendingNap = true;
        }
        break;
      case 'toggle-follow':
        this.settings.follow = !this.settings.follow;
        this.emitChange();
        break;
      case 'toggle-pause':
        this.settings.paused = !this.settings.paused;
        this.nextWanderAt = t + 0.8;
        this.emitChange();
        break;
      case 'reset-position':
        this.resetPosition(t);
        break;
      case 'rename':
        // Handled by App (shows the name dialog and calls setNaming).
        break;
    }
  }

  resetPosition(t: number): void {
    const area = this.workArea;
    const cx = area.x + area.width / 2;
    const cy = area.y + area.height - BODY_RADIUS * 1.6;
    this.body.layout(cx, cy);
    this.body.clampToBounds();
    this.mode = 'idle';
    this.pointerActive = false;
    this.pendingNap = false;
    this.chewUntil = 0;
    this.happyUntil = 0;
    this.hopLockUntil = t + 0.6;
    this.nextWanderAt = t + 1.6;
    this.cursorVx = 0;
    this.cursorVy = 0;
    this.emitChange();
  }

  setName(raw: string): void {
    const clean = raw.replace(/\s+/g, ' ').trim().slice(0, 16);
    this.name = clean || DEFAULT_PET_NAME;
    this.named = true;
    this.emitChange();
  }

  // ---------------------------------------------------------------------------------------
  // Actions
  // ---------------------------------------------------------------------------------------

  private pet(t: number): void {
    if (this.mode === 'grabbed') return;
    if (this.mode === 'sleeping') this.wake(t);
    this.mode = 'happy';
    this.modeEntered = t;
    this.happyUntil = t + 1.35;
    this.stats.affection = clamp01(this.stats.affection + 0.05);
    if (this.body.isResting()) this.body.addVelocity(rand(-28, 28), -122);
    this.spawnHearts(3);
    this.hopLockUntil = t + 0.5;
    this.nextWanderAt = t + 2.3;
    this.emitChange();
  }

  private wake(t: number): void {
    if (this.mode !== 'sleeping') return;
    this.mode = 'idle';
    this.modeEntered = t;
    this.lastWakeT = t;
    this.nextWanderAt = t + 1.8;
    this.hopLockUntil = Math.max(this.hopLockUntil, t + 0.4);
    this.pendingNap = false;
  }

  private enterSleep(t: number): void {
    if (this.mode !== 'idle') return;
    this.mode = 'sleeping';
    this.modeEntered = t;
    this.sleepingSince = t;
    this.nextZAt = t + 0.7;
    this.blinkUntil = 0;
  }

  private spawnCookie(t: number): void {
    const c = this.body.center();
    const side = Math.random() < 0.5 ? -1 : 1;
    const area = this.workArea;
    const x = clamp(c.x + side * rand(30, 42), area.x + 26, area.x + area.width - 26);
    this.cookie = { x, y: Math.max(area.y + 12, c.y - 150), vy: 0, landed: false };
    this.hopLockUntil = t + 0.3;
    this.nextWanderAt = t + 12;
  }

  private eatCookie(t: number): void {
    const ck = this.cookie;
    if (!ck) return;
    this.cookie = null;
    if (this.mode === 'sleeping') this.wake(t);
    this.stats.fullness = clamp01(this.stats.fullness + 0.32);
    this.stats.affection = clamp01(this.stats.affection + 0.05);
    this.chewUntil = t + 1.1;
    if (this.mode !== 'grabbed') {
      this.mode = 'happy';
      this.modeEntered = t;
      this.happyUntil = Math.max(this.happyUntil, t + 0.4);
    }
    if (this.body.isResting()) this.body.addVelocity(0, -72);
    this.spawnHearts(2);
    this.spawnCrumbs(ck.x, ck.y - 4);
    this.hopLockUntil = t + 0.7;
    this.nextWanderAt = t + 2.2;
    this.emitChange();
  }

  // ---------------------------------------------------------------------------------------
  // Per-frame update
  // ---------------------------------------------------------------------------------------

  frame(t: number, dt: number): void {
    if (dt <= 0) return;
    const d = Math.min(dt, 0.05);
    this.animTime += d;
    this.lastT = t;

    // --- Stats over time ---------------------------------------------------------------
    const hours = d / 3600;
    this.stats.fullness = clamp01(this.stats.fullness - FULLNESS_DRAIN_PER_HOUR * hours);
    if (this.mode === 'sleeping') {
      this.stats.energy = clamp01(this.stats.energy + SLEEP_RECOVER_PER_HOUR * hours);
      this.body.pressureScale += (SLEEP_PRESSURE - this.body.pressureScale) * Math.min(1, d * 2.5);
    } else {
      this.stats.energy = clamp01(this.stats.energy - ENERGY_DRAIN_PER_HOUR * hours);
      this.stats.affection = clamp01(this.stats.affection - AFFECTION_DRAIN_PER_HOUR * hours);
      this.body.pressureScale += (1 - this.body.pressureScale) * Math.min(1, d * 3);
    }

    // --- Mode transitions --------------------------------------------------------------
    if (this.mode === 'happy' && t >= this.happyUntil) {
      this.mode = 'idle';
      this.modeEntered = t;
    } else if (this.mode === 'thrown') {
      if ((this.body.isResting() && t > this.modeEntered + 0.15) || t > this.modeEntered + 3.5) {
        this.mode = 'idle';
        this.modeEntered = t;
        this.hopLockUntil = t + 0.4;
        this.nextWanderAt = t + 1.2;
      }
    } else if (this.mode === 'sleeping') {
      if (t >= this.nextZAt) {
        this.spawnZ();
        this.nextZAt = t + rand(1.7, 2.2);
      }
      if (this.stats.energy >= 0.97) {
        this.wake(t);
        this.hopLockUntil = t + 1.0;
        this.nextWanderAt = t + 1.8;
      }
    }

    // --- Pending nap -------------------------------------------------------------------
    if (this.pendingNap && this.mode === 'idle' && this.body.isResting()) {
      this.enterSleep(t);
      this.pendingNap = false;
    } else if (this.pendingNap && (this.mode === 'grabbed' || this.naming)) {
      this.pendingNap = false;
    }

    // --- Cookie (feeding) --------------------------------------------------------------
    if (this.cookie) {
      const ck = this.cookie;
      ck.vy += 900 * d;
      ck.y += ck.vy * d;
      const floorY = this.workArea.y + this.workArea.height - 2;
      if (ck.y >= floorY) {
        ck.y = floorY;
        ck.vy = 0;
        ck.landed = true;
      }
      const c = this.body.center();
      const touch = Math.hypot(c.x - ck.x, c.y - ck.y) < BODY_RADIUS * 0.82;
      if (touch) {
        this.eatCookie(t);
      } else if (this.mode === 'idle' && this.body.isResting() && t > this.hopLockUntil && !this.naming) {
        const dx = ck.x - c.x;
        if (Math.abs(dx) > 15) {
          this.body.addVelocity(Math.sign(dx) * 74, -235);
          this.hopLockUntil = t + 0.55;
          this.stats.energy = clamp01(this.stats.energy - 0.002);
        }
      }
    }

    // --- Grabbing ----------------------------------------------------------------------
    if (this.mode === 'grabbed') {
      this.body.setGrabTarget(this.cursor.x, this.cursor.y);
    }

    // --- Wandering / sleeping decisions ------------------------------------------------
    if (this.mode === 'idle' && !this.naming && !this.cookie) {
      if (t >= this.nextWanderAt) this.wander(t);
      this.maybeSleep(t);
    }

    // --- Eye direction & blinking ------------------------------------------------------
    const c = this.body.center();
    let tx = 0;
    let ty = 0;
    if (this.mode !== 'sleeping') {
      const dx = this.cursor.x - c.x;
      const dy = this.cursor.y - c.y;
      if (dx * dx + dy * dy < 900 * 900) {
        tx = clamp(dx / 150, -1, 1);
        ty = clamp(dy / 120, -1, 1);
      }
    }
    this.lookX += (tx - this.lookX) * Math.min(1, d * 9);
    this.lookY += (ty - this.lookY) * Math.min(1, d * 9);

    if (t >= this.nextBlinkAt) {
      this.blinkUntil = t + 0.13;
      this.nextBlinkAt = t + rand(2.2, 6.5);
    }

    // --- Physics (fixed sub-steps) -----------------------------------------------------
    this.accumulator += d;
    let steps = 0;
    while (this.accumulator >= PHYS_DT && steps < 8) {
      this.body.step(PHYS_DT);
      this.accumulator -= PHYS_DT;
      steps++;
    }
    if (steps === 8) this.accumulator = 0;

    // --- Particles ---------------------------------------------------------------------
    this.updateParticles(d);

    // --- Window follows the blob -------------------------------------------------------
    const wx = Math.round(c.x - WIN_SIZE / 2);
    const wy = Math.round(c.y - WIN_SIZE / 2);
    if (wx !== this.winX || wy !== this.winY) {
      this.winX = wx;
      this.winY = wy;
      this.cb.moveWindow(wx, wy);
    }

    // --- Click-through / hover ---------------------------------------------------------
    const cursorFresh = t - this.cursorAt < 0.6;
    this.hover = cursorFresh && this.body.hitTest(this.cursor.x, this.cursor.y, HOVER_PAD);
    const wantInteractive = this.naming || this.mode === 'grabbed' || this.hover;
    if (wantInteractive !== this.interactive) {
      this.interactive = wantInteractive;
      this.cb.setInteractive(wantInteractive);
    }

    // --- Tray summary ------------------------------------------------------------------
    const summary: PetSummary = {
      name: this.name,
      stats: { ...this.stats },
      settings: { ...this.settings },
      sleeping: this.mode === 'sleeping',
    };
    const key = `${summary.name}|${Math.round(summary.stats.fullness * 100)}|${Math.round(summary.stats.energy * 100)}|${Math.round(
      summary.stats.affection * 100,
    )}|${summary.settings.follow}|${summary.settings.paused}|${summary.sleeping}`;
    if (key !== this.lastSummaryKey) {
      this.lastSummaryKey = key;
      this.cb.summarize(summary);
    }
  }

  private wander(t: number): void {
    if (this.naming || this.cookie) {
      this.nextWanderAt = t + 0.6;
      return;
    }
    if (!this.body.isResting() || t < this.hopLockUntil) {
      this.nextWanderAt = t + 0.3;
      return;
    }
    const c = this.body.center();
    let dir = 0;
    if (!this.settings.paused && this.stats.energy > 0.2) {
      if (this.settings.follow && this.cursorAt > 0 && t - this.cursorAt < 1 && this.cursor.idleSeconds < 300) {
        const dx = this.cursor.x - c.x;
        if (Math.abs(dx) > 70) dir = Math.sign(dx);
        else if (Math.random() < 0.1) dir = Math.random() < 0.5 ? -1 : 1;
      } else {
        const chance = 0.42 + 0.18 * this.stats.affection - (this.stats.fullness < 0.2 ? 0.25 : 0);
        if (Math.random() < chance) dir = Math.random() < 0.5 ? -1 : 1;
      }
    }
    if (dir !== 0) {
      const vx = dir * rand(55, 105);
      const vy = -rand(225, 285);
      this.body.addVelocity(vx, vy);
      this.lastHopT = t;
      this.hopLockUntil = t + 0.5;
      this.stats.energy = clamp01(this.stats.energy - 0.004);
      this.nextWanderAt = t + rand(1.5, 3.0);
    } else {
      this.nextWanderAt = t + rand(1.0, 3.2);
    }
  }

  private maybeSleep(t: number): void {
    const idle = this.cursor.idleSeconds;
    const wantByEnergy = this.stats.energy < 0.22;
    const wantByIdle = idle >= 300 && t - this.lastWakeT > 10;
    if ((wantByEnergy || wantByIdle) && this.body.isResting() && t - this.lastWakeT > 4 && t > this.hopLockUntil) {
      this.enterSleep(t);
    }
  }

  // ---------------------------------------------------------------------------------------
  // Particles
  // ---------------------------------------------------------------------------------------

  private spawnHearts(n: number): void {
    const bb = this.body.boundsOfBody();
    const c = this.body.center();
    for (let i = 0; i < n; i++) {
      this.particles.push({
        kind: 'heart',
        x: c.x + rand(-16, 16),
        y: bb.minY - rand(2, 10),
        vx: rand(-14, 14),
        vy: -rand(34, 54),
        age: 0,
        life: rand(1.15, 1.6),
      });
      void bb;
    }
  }

  private spawnAlert(): void {
    const bb = this.body.boundsOfBody();
    this.particles.push({
      kind: 'alert',
      x: this.body.center().x + 22,
      y: bb.minY - 10,
      vx: 0,
      vy: -20,
      age: 0,
      life: 0.85,
    });
  }

  private spawnZ(): void {
    const bb = this.body.boundsOfBody();
    const c = this.body.center();
    this.particles.push({
      kind: 'z',
      x: c.x + rand(20, 30),
      y: bb.minY - 4,
      vx: rand(5, 9),
      vy: -15,
      age: 0,
      life: 2.7,
      big: this.particles.filter((p) => p.kind === 'z').length % 2 === 0,
    });
  }

  private spawnCrumbs(x: number, y: number): void {
    const cols: RGB[] = [this.colorway.crumb[1], this.colorway.crumb[2], [99, 64, 42]];
    for (let i = 0; i < 7; i++) {
      this.particles.push({
        kind: 'crumb',
        x: x + rand(-8, 8),
        y: y + rand(-6, 4),
        vx: rand(-55, 55),
        vy: rand(-120, -30),
        age: 0,
        life: rand(0.55, 0.95),
        color: cols[i % cols.length],
      });
    }
  }

  private updateParticles(d: number): void {
    const floor = this.workArea.y + this.workArea.height - 2;
    const alive: Particle[] = [];
    for (const p of this.particles) {
      p.age += d;
      if (p.age >= p.life) continue;
      if (p.kind === 'heart') {
        const k = Math.exp(-0.8 * d);
        p.vx *= k;
        p.vy *= k;
        p.x += (p.vx + Math.sin((p.age + p.life) * 5.5) * 7) * d;
        p.y += p.vy * d;
      } else if (p.kind === 'z') {
        p.x += (p.vx + Math.sin(p.age * 2.4) * 5) * d;
        p.y += p.vy * d;
        p.vy *= Math.exp(-0.25 * d);
      } else if (p.kind === 'alert') {
        p.vy *= Math.exp(-2.5 * d);
        p.y += p.vy * d;
      } else {
        p.vy += 520 * d;
        p.x += p.vx * d;
        p.y += p.vy * d;
        if (p.y > floor) {
          p.y = floor;
          if (p.vy > 40) {
            p.vy = -p.vy * 0.35;
            p.vx *= 0.6;
          } else {
            p.vy = 0;
            p.vx = 0;
          }
        }
      }
      alive.push(p);
    }
    this.particles = alive;
  }

  // ---------------------------------------------------------------------------------------
  // Rendering
  // ---------------------------------------------------------------------------------------

  private face(t: number): FaceStyle {
    let eyes: EyeStyle = 'open';
    let mouth: MouthStyle = 'neutral';
    let blush = 0;

    if (this.mode === 'sleeping') {
      eyes = 'closed';
      mouth = 'sleep';
    } else if (this.mode === 'grabbed') {
      eyes = 'wide';
      mouth = 'open';
    } else if (this.mode === 'thrown') {
      eyes = 'wide';
      mouth = 'open';
    } else if (this.mode === 'happy' && t < this.happyUntil) {
      eyes = 'happy';
      mouth = 'smile';
      blush = 1;
    } else {
      eyes = t < this.blinkUntil ? 'closed' : 'open';
      mouth = this.stats.affection > 0.72 ? 'smile' : 'neutral';
      if (this.stats.fullness < 0.18 || this.stats.energy < 0.12) mouth = 'sad';
    }

    if (t < this.chewUntil && this.mode !== 'sleeping' && this.mode !== 'grabbed') {
      mouth = 'chew';
      blush = Math.max(blush, 0.6);
      if (eyes !== 'happy' && this.mode !== 'thrown') eyes = 'open';
    }

    return {
      lookX: this.lookX,
      lookY: this.lookY,
      eyes,
      mouth,
      blush,
    };
  }

  /** Render the current frame into the RGBA pixel buffer (GRID x GRID). */
  renderPixels(t: number): Uint8ClampedArray {
    const face = this.face(t);
    const buf = renderBlob(this.body.px, this.body.py, {
      originX: this.winX,
      originY: this.winY,
      colorway: this.colorway,
      face,
      time: this.animTime,
    });

    const cw = this.colorway;
    const toGridX = (wx: number): number => Math.round((wx - this.winX) / PIXEL);
    const toGridY = (wy: number): number => Math.round((wy - this.winY) / PIXEL);

    // Cookie (drawn before particles so crumbs from it stay on top).
    if (this.cookie) {
      const ck = this.cookie;
      drawPattern(buf, COOKIE_ROWS as unknown as string[], cookieColors(cw), toGridX(ck.x - (COOKIE_W * PIXEL) / 2), toGridY(ck.y - (COOKIE_H * PIXEL) / 2), COOKIE_OUTLINE);
    }

    // Particles.
    for (const p of this.particles) {
      const remain = 1 - p.age / p.life;
      const dissolve = remain > 0.25 ? 0 : clamp01((0.25 - remain) / 0.25) * 0.9;
      if (p.kind === 'heart') {
        const gx = toGridX(p.x - (HEART_W * PIXEL) / 2);
        const gy = toGridY(p.y - (HEART_H * PIXEL) / 2);
        drawFading(buf, HEART_ROWS as unknown as string[], heartColors(cw), gx, gy, cw.heart[0], dissolve);
      } else if (p.kind === 'z') {
        const rows = p.big ? (Z_BIG_ROWS as unknown as string[]) : (Z_SMALL_ROWS as unknown as string[]);
        drawFading(buf, rows, { X: cw.sleepText }, toGridX(p.x), toGridY(p.y), cw.ramp[0], dissolve);
      } else if (p.kind === 'alert') {
        drawFading(buf, ALERT_ROWS as unknown as string[], { X: cw.alert }, toGridX(p.x), toGridY(p.y), cw.ink, dissolve);
      } else {
        // Crumb: single logical pixel, dissolving in its last quarter.
        if (dissolve === 0 || bt(toGridX(p.x), toGridY(p.y)) >= dissolve) {
          putPixel(buf, toGridX(p.x), toGridY(p.y), p.color ?? cw.crumb[1]);
        }
      }
    }

    return buf;
  }

  // ---------------------------------------------------------------------------------------
  // Persistence & tray summary
  // ---------------------------------------------------------------------------------------

  toSaveData(nowMs = Date.now()): SaveData {
    const c = this.body.center();
    return {
      version: 1,
      name: this.name,
      colorway: this.colorway.id,
      named: this.named,
      stats: { ...this.stats },
      settings: { ...this.settings },
      position: { x: Math.round(c.x * 10) / 10, y: Math.round(c.y * 10) / 10 },
      lastSeenAt: nowMs,
      savedAt: nowMs,
    };
  }

  private emitChange(): void {
    this.cb.onChange();
  }
}

/** Draw an ASCII pattern with a deterministic Bayer dissolve fade (used for particles). */
function drawFading(buf: Uint8ClampedArray, rows: string[], colors: Record<string, RGB>, x: number, y: number, outline: RGB, dissolve: number): void {
  if (dissolve <= 0) {
    drawPattern(buf, rows, colors, x, y, outline);
    return;
  }
  // Fade: keep only pixels whose Bayer threshold survives; outline fades first.
  const h = rows.length;
  let w = 0;
  for (const r of rows) w = Math.max(w, r.length);
  const cell = (i: number, j: number): boolean => {
    if (i < 0 || j < 0 || i >= w || j >= h) return false;
    const ch = rows[j][i];
    return ch !== undefined && ch !== '.' && ch !== ' ' && colors[ch] !== undefined;
  };
  for (let j = -1; j <= h; j++) {
    for (let i = -1; i <= w; i++) {
      const gx = x + i;
      const gy = y + j;
      if (cell(i, j)) {
        if (bt(gx, gy) >= dissolve) putPixel(buf, gx, gy, colors[rows[j][i]]);
      } else if (bt(gx, gy) >= Math.min(1, dissolve + 0.25)) {
        if (cell(i - 1, j) || cell(i + 1, j) || cell(i, j - 1) || cell(i, j + 1)) putPixel(buf, gx, gy, outline);
      }
    }
  }
}

export { GRID, WIN_SIZE, PIXEL };
