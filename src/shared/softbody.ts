/**
 * Squish soft-body simulation.
 *
 * The blob is a ring of point masses around a closed loop:
 *  - neighbouring nodes are joined by damped springs (keeps the perimeter from tearing),
 *  - next-neighbour springs add bending stiffness (resists collapsing into a flat puddle),
 *  - an internal "air pressure" pushes every edge outward when the enclosed area is smaller than rest,
 *  - gravity, floor / wall / ceiling collisions with restitution and friction.
 *
 * Units: DIP for lengths, seconds for time. Node mass is 1, so force == acceleration.
 */

import { BODY_RADIUS, NODE_COUNT } from './constants';

export interface WorkArea {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SoftBodyParams {
  /** Perimeter spring stiffness (1/s^2) and damping (1/s). */
  edgeK: number;
  edgeC: number;
  /** Next-neighbour spring stiffness and damping. */
  bendK: number;
  bendC: number;
  /** Pressure coefficient. */
  pressureK: number;
  /** Gravity (DIP/s^2). */
  gravity: number;
  /** Global velocity damping (1/s). */
  linearDamp: number;
  /** Bounciness against floor / walls / ceiling (0..1). */
  restitution: number;
  /** Horizontal speed retained per sub-step while touching the floor (0..1). */
  friction: number;
  /** Acceleration spring pulling the grabbed node to the cursor (1/s^2) and its damping (1/s). */
  grabK: number;
  grabC: number;
  /** Speed cap (DIP/s). */
  maxSpeed: number;
  /** Restitution for walls is slightly lower than the floor. */
  wallRestitution: number;
}

export const DEFAULT_SOFTBODY_PARAMS: SoftBodyParams = {
  edgeK: 2800,
  edgeC: 34,
  bendK: 3200,
  bendC: 30,
  pressureK: 2600,
  gravity: 300,
  linearDamp: 0.5,
  restitution: 0.45,
  friction: 0.94,
  grabK: 2400,
  grabC: 70,
  maxSpeed: 3000,
  wallRestitution: 0.36,
};

/** Distance from the work-area side edges at which boundary nodes bounce (DIP). */
const WALL_MARGIN = 10;
/** Distance from the top of the work area at which boundary nodes bounce (DIP). */
const CEIL_MARGIN = 8;

export class SoftBody {
  readonly n: number;
  readonly radius: number;
  readonly restEdge: number;
  readonly restBend: number;
  readonly restArea: number;
  readonly params: SoftBodyParams;

  readonly px: Float64Array;
  readonly py: Float64Array;
  readonly vx: Float64Array;
  readonly vy: Float64Array;

  private readonly ax: Float64Array;
  private readonly ay: Float64Array;

  bounds: WorkArea;

  /** Index of the grabbed node, or -1. */
  grabbed = -1;
  private grabX = 0;
  private grabY = 0;

  /** Multiplier on the pressure force (lowered while asleep so the blob relaxes flatter). */
  pressureScale = 1;

  constructor(centerX: number, centerY: number, bounds: WorkArea, radius = BODY_RADIUS, params: Partial<SoftBodyParams> = {}) {
    this.n = NODE_COUNT;
    this.radius = radius;
    this.params = { ...DEFAULT_SOFTBODY_PARAMS, ...params };
    this.bounds = { ...bounds };

    const n = this.n;
    this.restEdge = 2 * radius * Math.sin(Math.PI / n);
    this.restBend = 2 * radius * Math.sin((2 * Math.PI) / n);
    this.restArea = Math.PI * radius * radius;

    this.px = new Float64Array(n);
    this.py = new Float64Array(n);
    this.vx = new Float64Array(n);
    this.vy = new Float64Array(n);
    this.ax = new Float64Array(n);
    this.ay = new Float64Array(n);

    this.layout(centerX, centerY);
  }

  /** Put the nodes on a circle around (cx, cy) with zero velocity. */
  layout(cx: number, cy: number): void {
    const n = this.n;
    for (let i = 0; i < n; i++) {
      const a = -Math.PI / 2 + (i * 2 * Math.PI) / n;
      this.px[i] = cx + Math.cos(a) * this.radius;
      this.py[i] = cy + Math.sin(a) * this.radius;
      this.vx[i] = 0;
      this.vy[i] = 0;
    }
    this.grabbed = -1;
  }

  setBounds(bounds: WorkArea): void {
    this.bounds = { ...bounds };
  }

  /** Pull every node back inside the current work area (after a display / taskbar change). */
  clampToBounds(): void {
    const left = this.bounds.x + WALL_MARGIN;
    const right = this.bounds.x + this.bounds.width - WALL_MARGIN;
    const top = this.bounds.y + CEIL_MARGIN;
    const floor = this.bounds.y + this.bounds.height;
    for (let i = 0; i < this.n; i++) {
      if (this.px[i] < left) {
        this.px[i] = left;
        if (this.vx[i] < 0) this.vx[i] = 0;
      } else if (this.px[i] > right) {
        this.px[i] = right;
        if (this.vx[i] > 0) this.vx[i] = 0;
      }
      if (this.py[i] < top) {
        this.py[i] = top;
        if (this.vy[i] < 0) this.vy[i] = 0;
      } else if (this.py[i] > floor) {
        this.py[i] = floor;
        if (this.vy[i] > 0) this.vy[i] = 0;
      }
    }
  }

  center(): { x: number; y: number } {
    let x = 0;
    let y = 0;
    for (let i = 0; i < this.n; i++) {
      x += this.px[i];
      y += this.py[i];
    }
    return { x: x / this.n, y: y / this.n };
  }

  area(): number {
    let a = 0;
    const n = this.n;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      a += this.px[i] * this.py[j] - this.px[j] * this.py[i];
    }
    return Math.abs(a) * 0.5;
  }

  /** Approximate bounding box of the ring (node positions only, good enough for layout / hit area). */
  boundsOfBody(): { minX: number; maxX: number; minY: number; maxY: number } {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < this.n; i++) {
      if (this.px[i] < minX) minX = this.px[i];
      if (this.px[i] > maxX) maxX = this.px[i];
      if (this.py[i] < minY) minY = this.py[i];
      if (this.py[i] > maxY) maxY = this.py[i];
    }
    return { minX, maxX, minY, maxY };
  }

  /** Maximum node speed (DIP/s). */
  maxNodeSpeed(): number {
    let m = 0;
    for (let i = 0; i < this.n; i++) {
      const s = Math.hypot(this.vx[i], this.vy[i]);
      if (s > m) m = s;
    }
    return m;
  }

  /** True when the blob is resting quietly on the floor. */
  isResting(maxSpeed = 26): boolean {
    if (this.grabbed >= 0) return false;
    const floorY = this.bounds.y + this.bounds.height;
    let touchingFloor = false;
    for (let i = 0; i < this.n; i++) {
      if (this.py[i] > floorY - 1.5) {
        touchingFloor = true;
        break;
      }
    }
    return touchingFloor && this.maxNodeSpeed() < maxSpeed;
  }

  /** Add the same velocity to every node (used for hops and throws). */
  addVelocity(dvx: number, dvy: number): void {
    for (let i = 0; i < this.n; i++) {
      this.vx[i] += dvx;
      this.vy[i] += dvy;
    }
  }

  /** Horizontal acceleration to all nodes for this sub-step (used for gentle steering). */
  addAcceleration(fx: number, fy: number): void {
    for (let i = 0; i < this.n; i++) {
      this.ax[i] += fx;
      this.ay[i] += fy;
    }
  }

  /**
   * Grab the node nearest to (x, y) if the point is on or close to the blob.
   * Returns true when a node was grabbed.
   */
  grab(x: number, y: number, pad = 8): boolean {
    let inside = false;
    let best = -1;
    let bestDist = Infinity;
    const n = this.n;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const x1 = this.px[i];
      const y1 = this.py[i];
      const x2 = this.px[j];
      const y2 = this.py[j];
      // Ray cast for inside test.
      if (y1 > y !== y2 > y && x < ((x2 - x1) * (y - y1)) / (y2 - y1) + x1) inside = !inside;
      // Distance to segment.
      const dx = x2 - x1;
      const dy = y2 - y1;
      const l2 = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / l2));
      const d = Math.hypot(x - (x1 + t * dx), y - (y1 + t * dy));
      if (d < bestDist) {
        bestDist = d;
        // Choose the closer endpoint of the nearest edge as the pin.
        best = Math.hypot(x - x1, y - y1) <= Math.hypot(x - x2, y - y2) ? i : j;
      }
    }
    if (!inside && bestDist > pad) return false;
    this.grabbed = best;
    this.grabX = x;
    this.grabY = y;
    return true;
  }

  setGrabTarget(x: number, y: number): void {
    this.grabX = x;
    this.grabY = y;
  }

  /** Release the grabbed node, applying a throw velocity (DIP/s) to the whole blob. */
  release(throwVx = 0, throwVy = 0): void {
    if (this.grabbed < 0) return;
    this.grabbed = -1;
    this.addVelocity(throwVx, throwVy);
    const vmax = 2400;
    const s = Math.hypot(throwVx, throwVy);
    if (s > 0) {
      const cap = Math.min(1, vmax / s);
      // Only clamp the added throw if it is absurdly large; node velocities are capped below.
      if (cap < 1) {
        for (let i = 0; i < this.n; i++) {
          // Undo the excess by scaling just the added part.
          this.vx[i] -= throwVx * (1 - cap);
          this.vy[i] -= throwVy * (1 - cap);
        }
      }
    }
  }

  /** True when point (x, y) is on the blob or within `pad` of its outline. */
  hitTest(x: number, y: number, pad = 0): boolean {
    let inside = false;
    let best = Infinity;
    const n = this.n;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const x1 = this.px[i];
      const y1 = this.py[i];
      const x2 = this.px[j];
      const y2 = this.py[j];
      if (y1 > y !== y2 > y && x < ((x2 - x1) * (y - y1)) / (y2 - y1) + x1) inside = !inside;
      const dx = x2 - x1;
      const dy = y2 - y1;
      const l2 = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / l2));
      const d = Math.hypot(x - (x1 + t * dx), y - (y1 + t * dy));
      if (d < best) best = d;
    }
    return inside || best <= pad;
  }

  /** Advance the simulation by one fixed sub-step. */
  step(dt: number): void {
    const n = this.n;
    const { edgeK, edgeC, bendK, bendC, pressureK, gravity, linearDamp, restitution, friction, grabK, grabC, maxSpeed, wallRestitution } = this.params;
    const px = this.px;
    const py = this.py;
    const vx = this.vx;
    const vy = this.vy;
    const ax = this.ax;
    const ay = this.ay;

    for (let i = 0; i < n; i++) {
      ax[i] = 0;
      ay[i] = gravity;
    }

    // Perimeter springs.
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const dx = px[j] - px[i];
      const dy = py[j] - py[i];
      const len = Math.hypot(dx, dy) || 1e-6;
      const ux = dx / len;
      const uy = dy / len;
      const rel = (vx[j] - vx[i]) * ux + (vy[j] - vy[i]) * uy;
      const f = edgeK * (len - this.restEdge) + edgeC * rel;
      const fx = f * ux;
      const fy = f * uy;
      ax[i] += fx;
      ay[i] += fy;
      ax[j] -= fx;
      ay[j] -= fy;
    }

    // Bending springs (next-neighbour).
    for (let i = 0; i < n; i++) {
      const j = (i + 2) % n;
      const dx = px[j] - px[i];
      const dy = py[j] - py[i];
      const len = Math.hypot(dx, dy) || 1e-6;
      const ux = dx / len;
      const uy = dy / len;
      const rel = (vx[j] - vx[i]) * ux + (vy[j] - vy[i]) * uy;
      const f = bendK * (len - this.restBend) + bendC * rel;
      const fx = f * ux;
      const fy = f * uy;
      ax[i] += fx;
      ay[i] += fy;
      ax[j] -= fx;
      ay[j] -= fy;
    }

    // Pressure: push every edge outward when the enclosed area is below rest.
    let area2 = 0;
    let cx = 0;
    let cy = 0;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      area2 += px[i] * py[j] - px[j] * py[i];
      cx += px[i];
      cy += py[i];
    }
    const area = Math.abs(area2) * 0.5;
    cx /= n;
    cy /= n;
    // Clamped area ratio keeps the pressure finite even if the ring is momentarily crushed.
    const pressure = pressureK * this.pressureScale * (this.restArea / Math.max(area, this.restArea * 0.2) - 1);
    if (pressure !== 0) {
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const ex = px[j] - px[i];
        const ey = py[j] - py[i];
        const len = Math.hypot(ex, ey) || 1e-6;
        let nx = ey / len;
        let ny = -ex / len;
        const mx = (px[i] + px[j]) * 0.5 - cx;
        const my = (py[i] + py[j]) * 0.5 - cy;
        if (nx * mx + ny * my < 0) {
          nx = -nx;
          ny = -ny;
        }
        const half = pressure * len * 0.5;
        ax[i] += nx * half;
        ay[i] += ny * half;
        ax[j] += nx * half;
        ay[j] += ny * half;
      }
    }

    // Grab constraint: spring-damper pulling the grabbed node toward the cursor.
    const g = this.grabbed;
    if (g >= 0) {
      ax[g] += grabK * (this.grabX - px[g]) - grabC * vx[g];
      ay[g] += grabK * (this.grabY - py[g]) - grabC * vy[g];
    }

    // Integrate (semi-implicit Euler) with a speed cap.
    const damp = Math.max(0, 1 - linearDamp * dt);
    for (let i = 0; i < n; i++) {
      let nvx = (vx[i] + ax[i] * dt) * damp;
      let nvy = (vy[i] + ay[i] * dt) * damp;
      const sp = Math.hypot(nvx, nvy);
      if (sp > maxSpeed) {
        nvx = (nvx / sp) * maxSpeed;
        nvy = (nvy / sp) * maxSpeed;
      }
      vx[i] = nvx;
      vy[i] = nvy;
      px[i] += nvx * dt;
      py[i] += nvy * dt;
    }

    // Collisions.
    const left = this.bounds.x + WALL_MARGIN;
    const right = this.bounds.x + this.bounds.width - WALL_MARGIN;
    const top = this.bounds.y + CEIL_MARGIN;
    const floor = this.bounds.y + this.bounds.height;
    for (let i = 0; i < n; i++) {
      if (px[i] < left) {
        px[i] = left;
        if (vx[i] < 0) vx[i] = -vx[i] * wallRestitution;
      } else if (px[i] > right) {
        px[i] = right;
        if (vx[i] > 0) vx[i] = -vx[i] * wallRestitution;
      }
      if (py[i] < top) {
        py[i] = top;
        if (vy[i] < 0) vy[i] = -vy[i] * wallRestitution;
      }
      if (py[i] > floor) {
        py[i] = floor;
        if (vy[i] > 0) vy[i] = Math.abs(vy[i]) > 140 ? -vy[i] * restitution : 0;
        vx[i] *= friction;
      }
      // If a wall pushes a node into the floor and vice versa, the floor still wins above.
      if (py[i] > floor) py[i] = floor;
    }
  }
}
