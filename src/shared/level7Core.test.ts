import test from 'node:test';
import assert from 'node:assert/strict';
import { isFullWidthHazard, isHazardKind } from './gameCore';
import {
  LEVEL7_CONFIG,
  LEVEL7_CURVE_SEGMENTS,
  LEVEL7_FINISH_DISTANCE,
  LEVEL7_LANDING_END_DISTANCE,
  generateLevel7Course,
  level7DistanceAtSeconds,
  level7LandingElevationAt,
  level7PhaseAtDistance,
  level7RoadFrameAt,
  level7SpeedAtSeconds,
} from './level7Core';

test('Level 7 speed and distance are smooth, monotonic, and match ~75s duration', () => {
  assert.equal(LEVEL7_CONFIG.RUN_DURATION_MS, 75_000);
  assert.equal(level7DistanceAtSeconds(0), 0);
  assert.equal(level7SpeedAtSeconds(0), LEVEL7_CONFIG.BASE_SPEED);
  assert.ok(Math.abs(level7SpeedAtSeconds(75) - LEVEL7_CONFIG.MAX_SPEED) < 1e-6);

  let numericIntegral = 0;
  let prevD = 0;
  const dt = 0.05;
  for (let t = dt; t <= 75.0001; t += dt) {
    const midSpeed = level7SpeedAtSeconds(t - dt * 0.5);
    numericIntegral += midSpeed * dt;
    const d = level7DistanceAtSeconds(t);
    assert.ok(d > prevD, 'distance must strictly increase');
    prevD = d;
  }
  assert.ok(
    Math.abs(numericIntegral - LEVEL7_FINISH_DISTANCE) < 0.3,
    `integral mismatch: numeric=${numericIntegral}, closed=${LEVEL7_FINISH_DISTANCE}`,
  );
  assert.ok(LEVEL7_FINISH_DISTANCE > 1950 && LEVEL7_FINISH_DISTANCE < 2350);
});

test('Level 7 sky-to-village landing flares smoothly to y=0 and transitions phases cleanly', () => {
  const start = level7LandingElevationAt(0);
  assert.equal(start.y, LEVEL7_CONFIG.LANDING_START_HEIGHT_Y);
  assert.equal(start.progress, 0);
  assert.equal(level7PhaseAtDistance(0), 'landing');

  let prevY: number = start.y;
  for (let d = 5; d <= LEVEL7_LANDING_END_DISTANCE; d += 5) {
    const sample = level7LandingElevationAt(d);
    assert.ok(sample.y <= prevY + 1e-6, 'landing elevation must descend monotonically');
    assert.ok(sample.y >= 0);
    prevY = sample.y;
  }

  const end = level7LandingElevationAt(LEVEL7_LANDING_END_DISTANCE);
  assert.equal(end.y, 0);
  assert.equal(end.pitchRad, 0);
  assert.equal(end.progress, 1);

  assert.equal(level7PhaseAtDistance(LEVEL7_LANDING_END_DISTANCE + 5), 'village');
  assert.equal(level7PhaseAtDistance(LEVEL7_FINISH_DISTANCE - 10), 'finish');
});

test('Level 7 road loop forms wide C²-smooth alternating left/right arcs with straightaways', () => {
  assert.ok(LEVEL7_CURVE_SEGMENTS.length >= 6);
  let hasLeft = false;
  let hasRight = false;
  for (const seg of LEVEL7_CURVE_SEGMENTS) {
    if (seg.deltaX < 0) hasLeft = true;
    if (seg.deltaX > 0) hasRight = true;
  }
  assert.equal(hasLeft, true, 'Loop must sweep left');
  assert.equal(hasRight, true, 'Loop must sweep right');

  let prevFrame = level7RoadFrameAt(0);
  for (let z = 5; z <= LEVEL7_FINISH_DISTANCE; z += 5) {
    const f = level7RoadFrameAt(z);
    assert.ok(Math.abs(f.slopeDxDz) <= 0.48, `excessive curve slope ${f.slopeDxDz} at z=${z}`);
    assert.ok(
      Math.abs(f.slopeDxDz - prevFrame.slopeDxDz) < 0.08,
      `discontinuous heading step near z=${z}`,
    );
    const normLen = Math.hypot(f.rightX, f.rightZ);
    assert.ok(Math.abs(normLen - 1) < 1e-6);
    prevFrame = f;
  }

  const startFrame = level7RoadFrameAt(50);
  assert.equal(startFrame.centerX, 0);
  assert.equal(startFrame.slopeDxDz, 0);

  const finishFrame = level7RoadFrameAt(LEVEL7_FINISH_DISTANCE);
  assert.equal(finishFrame.slopeDxDz, 0);
  assert.equal(finishFrame.curvature, 0);
});

test('Level 7 course strictly uses Level 1 hazards, includes fair two-stage sequences, and protects gifts', () => {
  const courseA = generateLevel7Course(7072026);
  const courseB = generateLevel7Course(7072026);
  assert.deepEqual(courseA, courseB);

  const allowedHazards = new Set<string>([
    'snowman',
    'pine_branch',
    'snowdrift',
    'ice_patch',
    'fallen_pine',
  ]);
  const hazards = courseA.filter((item) => isHazardKind(item.kind));
  const gifts = courseA.filter((item) => item.kind === 'gift' || item.kind === 'golden_gift');
  const foundKinds = new Set<string>(hazards.map((h) => h.kind));

  for (const k of allowedHazards) {
    assert.ok(foundKinds.has(k), `expected Level 1 hazard "${k}" in Level 7`);
  }
  for (const k of foundKinds) {
    assert.ok(allowedHazards.has(k), `disallowed non-Level-1 hazard "${k}" in Level 7`);
  }
  assert.ok(gifts.length >= 25, 'Level 7 should have plenty of collectible gifts');

  // Opening landing zone must be obstacle-free
  assert.ok(
    hazards.every((h) => h.z >= 138),
    'no hazards inside sky-to-village landing zone',
  );

  // Verify two-stage patterns exist with adequate reaction spacing (>= 18m) and >=1 open lane per row
  const singleHazards = hazards.filter((h) => !isFullWidthHazard(h.kind));
  const distinctRowZs = Array.from(new Set(singleHazards.map((h) => h.z))).sort((a, b) => a - b);
  let twoStagePairs = 0;
  for (let i = 1; i < distinctRowZs.length; i++) {
    const gap = distinctRowZs[i] - distinctRowZs[i - 1];
    assert.ok(gap >= 17.5, `hazard rows too close for reaction: ${gap.toFixed(1)}m`);
    if (gap <= 23.0) {
      twoStagePairs += 1;
    }
  }
  assert.ok(twoStagePairs >= 2, `expected occasional two-stage patterns (>=2), got ${twoStagePairs}`);

  for (const h of hazards) {
    const frame = level7RoadFrameAt(h.z);
    assert.ok(
      Math.abs(frame.curvature) <= LEVEL7_CONFIG.BLIND_APEX_CURVATURE_LIMIT + 1e-6,
      `hazard ${h.kind} placed at blind curve apex z=${h.z}`,
    );
  }

  for (const h of singleHazards) {
    if (h.kind === 'pine_branch') {
      assert.ok(h.lane === -1 || h.lane === 1, 'pine_branch must stay on outer lanes');
    }
    const nearbyLanes = new Set(
      singleHazards.filter((o) => Math.abs(o.z - h.z) < 4).map((o) => o.lane),
    );
    assert.ok(nearbyLanes.size < 3, `found 3-lane wall at z=${h.z}`);
  }

  // Gifts must never overlap obstacle hitboxes
  for (const g of gifts) {
    const overlapsHazard = hazards.some((h) => {
      if (Math.abs(h.z - g.z) > 2.6) return false;
      return isFullWidthHazard(h.kind) || h.lane === g.lane;
    });
    assert.equal(overlapsHazard, false, `gift at z=${g.z} lane=${g.lane} overlaps a hazard`);
  }
});
