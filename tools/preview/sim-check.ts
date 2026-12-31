/* Headless physics sanity check: run a few scenarios and print numbers. */
import { SoftBody, WorkArea } from '../../src/shared/softbody';
import { BODY_RADIUS, PHYS_DT } from '../../src/shared/constants';

const area: WorkArea = { x: 0, y: 0, width: 1280, height: 720 };
const floor = area.y + area.height;
const run = (b: SoftBody, seconds: number, each?: (i: number) => void) => {
  const steps = Math.round(seconds / PHYS_DT);
  for (let i = 0; i < steps; i++) {
    each?.(i);
    b.step(PHYS_DT);
  }
};

function stat(b: SoftBody, label: string) {
  const c = b.center();
  const bb = b.boundsOfBody();
  console.log(
    `${label.padEnd(24)} center=(${c.x.toFixed(1)}, ${c.y.toFixed(1)}) area=${(b.area() / b.restArea).toFixed(2)}x ` +
      `y=[${bb.minY.toFixed(1)}, ${bb.maxY.toFixed(1)}] w=${(bb.maxX - bb.minX).toFixed(1)} h=${(bb.maxY - bb.minY).toFixed(1)} maxV=${b.maxNodeSpeed().toFixed(1)} resting=${b.isResting()}`,
  );
}

// 1. Settle.
const b = new SoftBody(640, floor - 60, area);
run(b, 1);
stat(b, 'settle 1s');
run(b, 2);
stat(b, 'settle 3s');
run(b, 3);
stat(b, 'settle 6s');

// 2. Hop.
b.addVelocity(120, -520);
let minY = Infinity;
let maxSpeed = 0;
run(b, 2, () => {
  minY = Math.min(minY, b.center().y);
  maxSpeed = Math.max(maxSpeed, b.maxNodeSpeed());
});
stat(b, 'after hop (+2s)');
console.log('  hop apex centerY =', minY.toFixed(1), 'maxSpeed =', maxSpeed.toFixed(1));

// 3. Throw hard at the floor.
b.addVelocity(700, 300);
run(b, 2);
stat(b, 'after throw (+2s)');

// 4. Grab and lift high.
b.layout(640, floor - 60);
run(b, 1);
console.log('grab:', b.grab(640, floor - 34), 'index', b.grabbed);
const gx = 640;
let gy = floor - 34;
run(b, 2, () => {
  gy -= 1.1;
  if (gy < 150) gy = 150;
  b.setGrabTarget(gx + Math.sin(gy * 0.05) * 40, gy);
});
stat(b, 'held high');
const bb = b.boundsOfBody();
console.log('  stretch height =', (bb.maxY - bb.minY).toFixed(1), 'px, width =', (bb.maxX - bb.minX).toFixed(1));
b.release(500, -200);
run(b, 2);
stat(b, 'after release (+2s)');

// 5. Stability with chaos, check for NaN.
const b2 = new SoftBody(200, floor - 60, area);
let bad = false;
let i = 0;
run(b2, 30, () => {
  i++;
  if (i % 400 === 0) b2.addVelocity((Math.random() - 0.5) * 900, -Math.random() * 700);
  if (!Number.isFinite(b2.center().x) || !Number.isFinite(b2.center().y)) bad = true;
});
stat(b2, 'chaos 30s');
console.log('NaN detected:', bad, 'radius', BODY_RADIUS);
