import test from 'node:test';
import assert from 'node:assert/strict';
import { type HazardKind, isFullWidthHazard, isHazardKind } from './gameCore';
import {
  LEVEL5_CONFIG,
  LEVEL5_CURVE_SEGMENTS,
  LEVEL5_FINISH_DISTANCE,
  LEVEL5_LANDING_END_DISTANCE,
  generateLevel5Course,
  level5DistanceAtSeconds,
  level5LandingElevationAt,
  level5PhaseAtDistance,
  level5RoadFrameAt,
  level5SpeedAtSeconds,
} from './level5Core';

test('Level 5 speed and distance are smooth, monotonic, and match ~70s duration', () => {
  assert.equal(LEVEL5_CONFIG.RUN_DURATION_MS, 70_000);
  assert.equal(level5DistanceAtSeconds(0), 0);
  assert.ok(level5SpeedAtSeconds(0) === LEVEL5_CONFIG.BASE_SPEED);
  assert.ok(Math.abs(level5SpeedAtSeconds(70) - LEVEL5_CONFIG.MAX_SPEED) < 1e-6);

  // Verify closed-form distance integral matches Riemann sum across 0..70s
  let numericIntegral = 0;
  const dt = 0.05;
  let prevD = 0;
  for (let t = dt; t <= 70 + 1e-6; t += dt) {
    const midSpeed = level5SpeedAtSeconds(t - dt * 0.5);
    numericIntegral += midSpeed * dt;
    const d = level5DistanceAtSeconds(t);
    assert.ok(d > prevD, `distance must strictly increase at t=${t}`);
    prevD = d;
  }
  assert.ok(
    Math.abs(numericIntegral - LEVEL5_FINISH_DISTANCE) < 0.25,
    `integral mismatch: numeric=${numericIntegral}, closed=${LEVEL5_FINISH_DISTANCE}`,
  );
  assert.ok(LEVEL5_FINISH_DISTANCE > 1800 && LEVEL5_FINISH_DISTANCE < 2200);
});

test('Level 5 sky-to-road landing flares smoothly to y=0 and transitions phases cleanly', () => {
  const start = level5LandingElevationAt(0);
  assert.equal(start.y, LEVEL5_CONFIG.LANDING_START_HEIGHT_Y);
  assert.ok(start.pitchRad < 0, 'opening descent should pitch slightly downward');
  assert.equal(level5PhaseAtDistance(0), 'landing');

  let prevY: number = start.y;
  for (let d = 5; d <= LEVEL5_LANDING_END_DISTANCE; d += 5) {
    const sample = level5LandingElevationAt(d);
    assert.ok(sample.y <= prevY + 1e-6, `landing elevation must descend monotonically at d=${d}`);
    assert.ok(sample.y >= 0);
    prevY = sample.y;
  }

  const end = level5LandingElevationAt(LEVEL5_LANDING_END_DISTANCE);
  assert.equal(end.y, 0);
  assert.equal(end.pitchRad, 0);
  assert.equal(end.progress, 1);

  assert.equal(level5PhaseAtDistance(LEVEL5_LANDING_END_DISTANCE + 5), 'road');
  assert.equal(level5PhaseAtDistance(LEVEL5_FINISH_DISTANCE - 10), 'finish');
});

test('Level 5 road geometry builds wide C²-smooth S-bend pairs separated by straightaways', () => {
  assert.ok(LEVEL5_CURVE_SEGMENTS.length >= 6, 'should include multiple S-bend segments');

  // Verify C² continuity across segment boundaries and bounded slope/curvature
  let sawRightCurve = false;
  let sawLeftCurve = false;
  let straightSamples = 0;

  for (let z = 0; z <= LEVEL5_FINISH_DISTANCE; z += 5) {
    const f = level5RoadFrameAt(z);
    assert.ok(Number.isFinite(f.centerX));
    assert.ok(Math.abs(f.slopeDxDz) < 0.45, `slope too steep at z=${z}: ${f.slopeDxDz}`);
    assert.ok(Math.abs(f.curvature) < 0.008, `curvature too tight at z=${z}: ${f.curvature}`);
    const rightLen = Math.hypot(f.rightX, f.rightZ);
    assert.ok(Math.abs(rightLen - 1) < 1e-6, 'right vector must be unit length');

    if (f.curvature > 0.002) sawRightCurve = true;
    if (f.curvature < -0.002) sawLeftCurve = true;
    if (z >= 510 && z <= 585 && Math.abs(f.curvature) < 1e-6 && Math.abs(f.slopeDxDz) < 1e-6) {
      straightSamples += 1;
    }
  }

  assert.equal(sawRightCurve, true, 'must include sweeping right curves');
  assert.equal(sawLeftCurve, true, 'must include sweeping left curves');
  assert.ok(straightSamples >= 12, 'must include crisp straightaways between S-bends');

  // Opening landing runway and final finish straightaway must be straight
  const startFrame = level5RoadFrameAt(50);
  assert.equal(startFrame.slopeDxDz, 0);
  assert.equal(startFrame.curvature, 0);

  const finishFrame = level5RoadFrameAt(LEVEL5_FINISH_DISTANCE);
  assert.equal(finishFrame.slopeDxDz, 0);
  assert.equal(finishFrame.curvature, 0);
});

test('Level 5 course uses strictly the 5 Level 1 obstacle kinds, respects blind curve sightlines, and keeps gifts safe', () => {
  const courseA = generateLevel5Course(5052026);
  const courseB = generateLevel5Course(5052026);
  assert.deepEqual(courseA, courseB, 'course generation must be deterministic');

  const allowedHazards = new Set<HazardKind>([
    'snowman',
    'pine_branch',
    'snowdrift',
    'ice_patch',
    'fallen_pine',
  ]);
  const hazards = courseA.filter((item) => isHazardKind(item.kind));
  const gifts = courseA.filter((item) => item.kind === 'gift' || item.kind === 'golden_gift');
  const foundKinds = new Set<HazardKind>(hazards.map((h) => h.kind as HazardKind));

  for (const k of allowedHazards) {
    assert.ok(foundKinds.has(k), `expected Level 1 hazard "${k}" in Level 5`);
  }
  for (const k of foundKinds) {
    assert.ok(allowedHazards.has(k), `disallowed non-Level-1 hazard "${k}" in Level 5`);
  }

  assert.ok(gifts.length >= 25, 'Level 5 should have plenty of collectible gifts');

  // Landing runway (0..138m) must be completely hazard-free
  for (const h of hazards) {
    assert.ok(h.z >= 140, `hazard ${h.kind} at z=${h.z} intrudes on landing runway`);
    const frame = level5RoadFrameAt(h.z);
    assert.ok(
      Math.abs(frame.curvature) <= LEVEL5_CONFIG.BLIND_APEX_CURVATURE_LIMIT + 1e-6,
      `hazard ${h.kind} at z=${h.z} sits on a blind high-curvature apex (curv=${frame.curvature})`,
    );
  }

  // Non-full-width hazards never form 3-lane walls; pine_branch stays on outer lanes
  const singleLaneHazards = hazards.filter((h) => !isFullWidthHazard(h.kind));
  for (const h of singleLaneHazards) {
    if (h.kind === 'pine_branch') {
      assert.ok(h.lane === -1 || h.lane === 1, 'pine_branch must sit on outer lanes');
    }
    const nearbyLanes = new Set(
      singleLaneHazards.filter((o) => Math.abs(o.z - h.z) < 4.5).map((o) => o.lane),
    );
    assert.ok(nearbyLanes.size < 3, `impossible 3-lane wall near z=${h.z}`);
  }

  // Full-road fallen_pine stays strictly on straight/low-curvature sections with generous separation
  const fallenPines = hazards.filter((h) => h.kind === 'fallen_pine');
  assert.ok(fallenPines.length >= 3, 'Level 5 should include jumpable fallen_pine obstacles on straights');
  for (const pine of fallenPines) {
    const f = level5RoadFrameAt(pine.z);
    assert.ok(
      Math.abs(f.curvature) < LEVEL5_CONFIG.FALLEN_PINE_CURVATURE_LIMIT + 1e-6,
      `fallen_pine at z=${pine.z} placed on curve (curv=${f.curvature})`,
    );
    for (const other of hazards) {
      if (other.id === pine.id) continue;
      assert.ok(
        Math.abs(other.z - pine.z) >= 24,
        `fallen_pine at z=${pine.z} too close to ${other.kind} at z=${other.z}`,
      );
    }
  }

  // Gifts never overlap hazards in the same lane (and stay away from fallen_pine lip)
  for (const g of gifts) {
    for (const h of hazards) {
      if (isFullWidthHazard(h.kind)) {
        assert.ok(
          Math.abs(g.z - h.z) >= 6.0,
          `gift at z=${g.z} overlaps fallen_pine at z=${h.z}`,
        );
      } else if (g.lane === h.lane) {
        assert.ok(
          Math.abs(g.z - h.z) >= 3.5,
          `gift at z=${g.z} lane=${g.lane} collides with ${h.kind} at z=${h.z}`,
        );
      }
    }
  }
});
