import test from 'node:test';
import assert from 'node:assert/strict';
import { isFullWidthHazard, isHazardKind } from './gameCore';
import {
  LEVEL8_CONFIG,
  LEVEL8_CURVE_SEGMENTS,
  LEVEL8_ELEVATION_SEGMENTS,
  LEVEL8_FINISH_DISTANCE,
  generateLevel8Course,
  isLevel8BlindCrestZone,
  level8DistanceAtSeconds,
  level8ElevationAt,
  level8ForestDensityAt,
  level8PhaseAtDistance,
  level8RoadFrameAt,
  level8SpeedAtSeconds,
} from './level8Core';

test('Level 8 speed curve has downhill momentum surges, strict MAX_SPEED cap, and exact ~80s closed-form integral', () => {
  assert.equal(LEVEL8_CONFIG.RUN_DURATION_MS, 80_000);
  assert.equal(level8DistanceAtSeconds(0), 0);
  assert.equal(level8SpeedAtSeconds(0), LEVEL8_CONFIG.BASE_SPEED);

  let numericIntegral = 0;
  let prevD = 0;
  let peakSpeed = 0;
  const dt = 0.05;
  for (let t = dt; t <= 80.0001; t += dt) {
    const midSpeed = level8SpeedAtSeconds(t - dt * 0.5);
    peakSpeed = Math.max(peakSpeed, midSpeed);
    assert.ok(midSpeed <= LEVEL8_CONFIG.MAX_SPEED + 1e-6, `speed exceeded cap: ${midSpeed}`);
    assert.ok(midSpeed >= LEVEL8_CONFIG.BASE_SPEED - 1e-6, `speed fell below base: ${midSpeed}`);
    numericIntegral += midSpeed * dt;
    const d = level8DistanceAtSeconds(t);
    assert.ok(d > prevD, 'distance must strictly increase');
    prevD = d;
  }

  assert.ok(
    peakSpeed >= LEVEL8_CONFIG.CRUISE_SPEED + 2.0 && peakSpeed <= LEVEL8_CONFIG.MAX_SPEED + 1e-6,
    `expected smooth downhill momentum boost up to <= MAX_SPEED, got ${peakSpeed}`,
  );
  assert.ok(
    Math.abs(numericIntegral - LEVEL8_FINISH_DISTANCE) < 0.35,
    `integral mismatch: numeric=${numericIntegral}, closed=${LEVEL8_FINISH_DISTANCE}`,
  );
  assert.ok(LEVEL8_FINISH_DISTANCE > 2300 && LEVEL8_FINISH_DISTANCE < 2650);

  assert.equal(level8PhaseAtDistance(0), 'transition');
  assert.equal(level8PhaseAtDistance(LEVEL8_CONFIG.TRANSITION_END_DISTANCE + 5), 'descent');
  assert.equal(level8PhaseAtDistance(LEVEL8_FINISH_DISTANCE - 12), 'finish');
});

test('Level 8 elevation combines smooth descents, 2 short climbs, flat village exit, and level finish', () => {
  const descents = LEVEL8_ELEVATION_SEGMENTS.filter((s) => s.deltaY < 0);
  const climbs = LEVEL8_ELEVATION_SEGMENTS.filter((s) => s.deltaY > 0);
  assert.ok(descents.length >= 3, 'must include multiple long descents');
  assert.equal(climbs.length, 2, 'must include 2 short climbs');

  const startElev = level8ElevationAt(50);
  assert.equal(startElev.y, 0);
  assert.equal(startElev.dyDz, 0);

  let prevElev = level8ElevationAt(0);
  for (let z = 5; z <= LEVEL8_FINISH_DISTANCE; z += 5) {
    const e = level8ElevationAt(z);
    assert.ok(e.dyDz >= -0.105 && e.dyDz <= 0.085, `vertical slope out of comfort bounds at z=${z}: ${e.dyDz}`);
    assert.ok(Math.abs(e.dyDz - prevElev.dyDz) < 0.03, `abrupt slope jump near z=${z}`);
    prevElev = e;
  }

  const finishElev = level8ElevationAt(LEVEL8_FINISH_DISTANCE);
  assert.equal(finishElev.dyDz, 0, 'finish plaza must be level');
  assert.equal(finishElev.curvatureY, 0);
  assert.ok(finishElev.y < -50, 'net route descends deep into pine forest');

  assert.ok(level8ForestDensityAt(20) < 0.4);
  assert.equal(level8ForestDensityAt(180), 1.0);
});

test('Level 8 route sweeps through alternating C² S-bends with clear setup straightaways', () => {
  assert.ok(LEVEL8_CURVE_SEGMENTS.length >= 6);
  let hasLeft = false;
  let hasRight = false;
  for (const seg of LEVEL8_CURVE_SEGMENTS) {
    if (seg.deltaX < 0) hasLeft = true;
    if (seg.deltaX > 0) hasRight = true;
  }
  assert.equal(hasLeft, true);
  assert.equal(hasRight, true);

  let prev = level8RoadFrameAt(0);
  for (let z = 5; z <= LEVEL8_FINISH_DISTANCE; z += 5) {
    const f = level8RoadFrameAt(z);
    assert.ok(Math.abs(f.slopeDxDz) <= 0.45, `excessive horizontal slope ${f.slopeDxDz} at z=${z}`);
    assert.ok(Math.abs(f.slopeDxDz - prev.slopeDxDz) < 0.07, `heading discontinuity near z=${z}`);
    assert.ok(Math.abs(Math.hypot(f.rightX, f.rightZ) - 1) < 1e-6);
    prev = f;
  }

  const finishFrame = level8RoadFrameAt(LEVEL8_FINISH_DISTANCE);
  assert.equal(finishFrame.slopeDxDz, 0);
  assert.equal(finishFrame.curvature, 0);
});

test('Level 8 course strictly uses Level 1 hazards, avoids blind crests/apexes, isolates fallen_pine landing, and guarantees safe lanes', () => {
  const courseA = generateLevel8Course(8082026);
  const courseB = generateLevel8Course(8082026);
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
    assert.ok(foundKinds.has(k), `expected Level 1 hazard "${k}" in Level 8`);
  }
  for (const k of foundKinds) {
    assert.ok(allowedHazards.has(k), `disallowed hazard "${k}" in Level 8`);
  }
  assert.ok(gifts.length >= 28, 'expected plentiful gift trail across ~80s descent');

  // Village-exit transition must be hazard-free
  assert.ok(
    hazards.every((h) => h.z >= 108),
    'village exit transition must be free of obstacles',
  );

  // Never place hazards at blind curve apexes or blind crests/drops
  for (const h of hazards) {
    const frame = level8RoadFrameAt(h.z);
    assert.ok(
      Math.abs(frame.curvature) <= LEVEL8_CONFIG.BLIND_APEX_CURVATURE_LIMIT + 1e-6,
      `hazard ${h.kind} at blind horizontal apex z=${h.z}`,
    );
    assert.equal(
      isLevel8BlindCrestZone(h.z),
      false,
      `hazard ${h.kind} placed inside blind crest/drop transition z=${h.z}`,
    );
  }

  // Fallen pine must be solo with clean approach (>= 25m) and landing runway (>= 32m)
  const fallenPines = hazards.filter((h) => h.kind === 'fallen_pine');
  assert.ok(fallenPines.length >= 4, 'expected periodic fallen_pine jump obstacles');
  for (const pine of fallenPines) {
    for (const other of hazards) {
      if (other.id === pine.id) continue;
      if (other.z < pine.z) {
        assert.ok(
          pine.z - other.z >= 25,
          `fallen_pine at z=${pine.z} lacks approach gap from ${other.kind} at z=${other.z}`,
        );
      } else {
        assert.ok(
          other.z - pine.z >= 32,
          `${other.kind} at z=${other.z} intrudes on fallen_pine landing zone (z=${pine.z})`,
        );
      }
    }
  }

  // Every non-fallen_pine row leaves an unobstructed lane & outer-lane pine_branch
  const singleHazards = hazards.filter((h) => !isFullWidthHazard(h.kind));
  const distinctRowZs = Array.from(new Set(singleHazards.map((h) => h.z))).sort((a, b) => a - b);
  for (let i = 1; i < distinctRowZs.length; i++) {
    const gap = distinctRowZs[i] - distinctRowZs[i - 1];
    assert.ok(gap >= 19.0, `reaction gap too tight: ${gap.toFixed(1)}m`);
  }
  for (const h of singleHazards) {
    if (h.kind === 'pine_branch') {
      assert.ok(h.lane === -1 || h.lane === 1, 'pine_branch must stay on outer lanes');
    }
    const nearbyLanes = new Set(
      singleHazards.filter((o) => Math.abs(o.z - h.z) < 4).map((o) => o.lane),
    );
    assert.ok(nearbyLanes.size < 3, `impossible 3-lane wall at z=${h.z}`);
  }

  // Gifts never overlap obstacle hitboxes
  for (const g of gifts) {
    const overlapsHazard = hazards.some((h) => {
      if (Math.abs(h.z - g.z) > 2.6) return false;
      return isFullWidthHazard(h.kind) || h.lane === g.lane;
    });
    assert.equal(overlapsHazard, false, `gift at z=${g.z} lane=${g.lane} overlaps a hazard`);
  }
});
