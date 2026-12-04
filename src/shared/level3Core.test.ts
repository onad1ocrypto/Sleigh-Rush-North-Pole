import test from 'node:test';
import assert from 'node:assert/strict';
import { isFullWidthHazard, isHazardKind } from './gameCore';
import {
  LEVEL3_CONFIG,
  LEVEL3_FINISH_DISTANCE,
  LEVEL3_LANDING_END_DISTANCE,
  generateLevel3Course,
  level3DistanceAtSeconds,
  level3ForestDensityAt,
  level3LandingElevationAt,
  level3PhaseAtDistance,
  level3RoadFrameAt,
  level3SpeedAtSeconds,
} from './level3Core';

test('Level 3 speed, distance, and 65s duration are strictly monotonic and continuous', () => {
  assert.equal(LEVEL3_CONFIG.RUN_DURATION_MS, 65_000);
  assert.equal(level3DistanceAtSeconds(0), 0);
  assert.equal(level3SpeedAtSeconds(0), LEVEL3_CONFIG.BASE_SPEED);
  assert.equal(
    level3SpeedAtSeconds(LEVEL3_CONFIG.RUN_DURATION_MS / 1000),
    LEVEL3_CONFIG.MAX_SPEED,
  );

  let prev = -1;
  for (let s = 0; s <= 65; s += 0.5) {
    const d = level3DistanceAtSeconds(s);
    assert.ok(d > prev, `distance must strictly increase at t=${s}`);
    prev = d;
  }

  assert.ok(LEVEL3_LANDING_END_DISTANCE > 50 && LEVEL3_LANDING_END_DISTANCE < 110);
  assert.ok(LEVEL3_FINISH_DISTANCE > 1600 && LEVEL3_FINISH_DISTANCE < 2100);
});

test('Level 3 sky-to-forest landing curve descends smoothly to y=0 with level flare at touchdown', () => {
  const start = level3LandingElevationAt(0);
  const mid = level3LandingElevationAt(LEVEL3_LANDING_END_DISTANCE * 0.5);
  const end = level3LandingElevationAt(LEVEL3_LANDING_END_DISTANCE);

  assert.equal(start.y, LEVEL3_CONFIG.LANDING_START_HEIGHT_Y);
  assert.ok(mid.y > 0 && mid.y < start.y);
  assert.equal(end.y, 0);
  assert.equal(end.pitchRad, 0);

  assert.equal(level3PhaseAtDistance(10), 'landing');
  assert.equal(level3PhaseAtDistance(LEVEL3_LANDING_END_DISTANCE + 20), 'forest');
  assert.equal(level3PhaseAtDistance(LEVEL3_FINISH_DISTANCE - 10), 'finish');
});

test('Level 3 curved forest road has gentle bounded left & right curves and smooth straight landing/finish', () => {
  // Straight landing and straight finish avenue
  const landing = level3RoadFrameAt(40);
  assert.equal(landing.centerX, 0);
  assert.equal(landing.slopeDxDz, 0);
  assert.equal(landing.curvature, 0);

  const finish = level3RoadFrameAt(LEVEL3_FINISH_DISTANCE - 20);
  assert.equal(finish.slopeDxDz, 0);
  assert.equal(finish.curvature, 0);

  let sawLeftCurve = false;
  let sawRightCurve = false;
  let maxAbsSlope = 0;

  for (let z = 0; z <= LEVEL3_FINISH_DISTANCE; z += 5) {
    const frame = level3RoadFrameAt(z);
    if (frame.slopeDxDz < -0.08) sawLeftCurve = true;
    if (frame.slopeDxDz > 0.08) sawRightCurve = true;
    maxAbsSlope = Math.max(maxAbsSlope, Math.abs(frame.slopeDxDz));
    // Unit right vector length must stay strictly normalized
    assert.ok(Math.abs(Math.hypot(frame.rightX, frame.rightZ) - 1) < 1e-6);
  }

  assert.equal(sawLeftCurve, true, 'Level 3 must include gentle left curves');
  assert.equal(sawRightCurve, true, 'Level 3 must include gentle right curves');
  assert.ok(maxAbsSlope <= 0.36, `Curves must stay gentle and readable (max slope=${maxAbsSlope})`);

  // Forest density grows deeper into the run
  assert.ok(level3ForestDensityAt(900) > level3ForestDensityAt(60));
});

test('Level 3 course reuses strictly the 5 Level 1 obstacles with curve-safe sightlines and fair spacing', () => {
  const courseA = generateLevel3Course(303030);
  const courseB = generateLevel3Course(303030);
  assert.deepEqual(courseA, courseB);

  const allowedHazards = new Set<string>(['snowman', 'pine_branch', 'snowdrift', 'ice_patch', 'fallen_pine']);
  const hazards = courseA.filter((item) => isHazardKind(item.kind));
  const foundKinds = new Set<string>(hazards.map((h) => h.kind));

  for (const kind of allowedHazards) {
    assert.ok(foundKinds.has(kind), `Expected Level 1 obstacle "${kind}" in Level 3`);
  }
  for (const kind of foundKinds) {
    assert.ok(allowedHazards.has(kind), `Level 3 must not invent new obstacle kind "${kind}"`);
  }

  // Opening landing zone must be hazard-free
  for (const h of hazards) {
    assert.ok(
      h.z > LEVEL3_LANDING_END_DISTANCE + 45,
      `Hazard ${h.kind} at z=${h.z} appeared too soon after landing`,
    );
    assert.ok(
      h.z < LEVEL3_FINISH_DISTANCE - 55,
      `Hazard ${h.kind} at z=${h.z} appeared inside finish straightaway`,
    );
    if (h.kind === 'pine_branch') {
      assert.ok(h.lane === -1 || h.lane === 1, 'pine_branch must stay on outer lanes');
    }
  }

  // Single-lane rows never block all 3 lanes simultaneously
  const singleLane = hazards.filter((h) => !isFullWidthHazard(h.kind));
  for (const h of singleLane) {
    const nearbyLanes = new Set(
      singleLane.filter((o) => Math.abs(o.z - h.z) < 4).map((o) => o.lane),
    );
    assert.ok(nearbyLanes.size < 3, `Found 3-lane wall near z=${h.z}`);
  }

  // Full-road fallen_pine stays on low-curvature sightlines with generous spacing from other hazards
  const fallenPines = hazards.filter((h) => h.kind === 'fallen_pine');
  assert.ok(fallenPines.length >= 3, 'Expected multiple jumpable fallen_pine obstacles in Level 3');
  for (const pine of fallenPines) {
    const frame = level3RoadFrameAt(pine.z);
    assert.ok(
      Math.abs(frame.curvature) < 0.0012,
      `fallen_pine at z=${pine.z} should not sit on a sharp curve crest`,
    );
    for (const other of hazards) {
      if (other.id === pine.id) continue;
      assert.ok(
        Math.abs(other.z - pine.z) >= 24,
        `fallen_pine at z=${pine.z} too close to ${other.kind} at z=${other.z}`,
      );
    }
  }
});
