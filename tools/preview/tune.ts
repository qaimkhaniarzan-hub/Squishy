import { SoftBody } from "../../src/shared/softbody";
const area = { x: 0, y: 0, width: 1280, height: 720 };
const dt = 1 / 240;
const p = { gravity: 300, pressureK: 2600, edgeK: 2800, bendK: 3200, bendC: 30 };
const b = new SoftBody(640, area.height - 60, area, 36, p);
let bad = false, maxArea = 0, minArea = 9, maxV = 0;
for (let i = 0; i < 240 * 40; i++) {
  if (i % 240 === 0) b.addVelocity((Math.random() - 0.5) * 1600, -Math.random() * 1200);
  b.step(dt);
  const a = b.area() / b.restArea; maxArea = Math.max(maxArea, a); minArea = Math.min(minArea, a);
  maxV = Math.max(maxV, b.maxNodeSpeed());
  if (!Number.isFinite(b.center().x)) { bad = true; break; }
}
console.log("chaos: bad", bad, "area range", minArea.toFixed(2), maxArea.toFixed(2), "maxV", maxV.toFixed(0), "final", (b.area()/b.restArea).toFixed(2), b.maxNodeSpeed().toFixed(1), b.isResting());
// grab/lift test
const g = new SoftBody(640, area.height - 60, area, 36, p);
for (let i = 0; i < 480; i++) g.step(dt);
console.log("grab", g.grab(640, area.height - 36), "idx", g.grabbed);
let seconds = 0;
for (let i = 0; i < 240 * 2; i++) {
  seconds += dt;
  const k = Math.min(1, seconds / 1.2);
  g.setGrabTarget(640 + Math.sin(seconds * 2.5) * 60, area.height - 36 - 220 * k);
  g.step(dt);
}
const bb = g.boundsOfBody();
console.log("held: w", (bb.maxX-bb.minX).toFixed(1), "h", (bb.maxY-bb.minY).toFixed(1), "area", (g.area()/g.restArea).toFixed(2), "maxV", g.maxNodeSpeed().toFixed(0), "center", g.center().x.toFixed(0), g.center().y.toFixed(0));
g.release(600, -250);
for (let i = 0; i < 240 * 4; i++) g.step(dt);
const bb2 = g.boundsOfBody();
console.log("after release rest-ish: w", (bb2.maxX-bb2.minX).toFixed(1), "h", (bb2.maxY-bb2.minY).toFixed(1), "area", (g.area()/g.restArea).toFixed(2), "V", g.maxNodeSpeed().toFixed(1), "resting", g.isResting());
