import test from 'node:test';
import assert from 'node:assert/strict';
import { isFullWidthHazard, isHazardKind } from './gameCore';
import {
  LEVEL9_CONFIG,
  LEVEL9_CURVE_SEGMENTS,
  LEVEL9_FINISH_DISTANCE,
  generateLevel9Course,
  level9DistanceAtSeconds,
  level9ForestExitAt,
  level9PhaseAtDistance,
  level9RoadFrameAt,
  level9SpeedAtSeconds,
} from './level9Core';

test('Level 9 speed curve has ~85s duration, capped speed, exact closed-form integral, and clean phases', () => {
  assert.equal(LEVEL9_CONFIG.RUN_DURATION_MS, 85_000);
  assert.equal(level9DistanceAtSeconds(0), 0);
  assert.equal(level9SpeedAtSeconds(0), LEVEL9_CONFIG.BASE_SPEED);
  assert.equal(level9SpeedAtSeconds(85), LEVEL9_CONFIG.MAX_SPEED);

  let numericIntegral = 0;
  let prevD = 0;
  const dt = 0.05;
  for (let t = dt; t <= 85.0001; t += dt) {
    const midSpeed = level9SpeedAtSeconds(t - dt * 0.5);
    assert.ok(midSpeed <= LEVEL9_CONFIG.MAX_SPEED + 1e-6, `speed exceeded cap: ${midSpeed}`);
    assert.ok(midSpeed >= LEVEL9_CONFIG.BASE_SPEED - 1e-6, `speed fell below base: ${midSpeed}`);
    numericIntegral += midSpeed * dt;
    const d = level9DistanceAtSeconds(t);
    assert.ok(d > prevD, 'distance must strictly increase');
    prevD = d;
  }

  assert.ok(
    Math.abs(numericIntegral - LEVEL9_FINISH_DISTANCE) < 0.25,
    `integral mismatch: numeric=${numericIntegral}, closed=${LEVEL9_FINISH_DISTANCE}`,
  );
  assert.ok(LEVEL9_FINISH_DISTANCE > 2350 && LEVEL9_FINISH_DISTANCE < 2550);

  assert.equal(level9PhaseAtDistance(0), 'transition');
  assert.equal(level9PhaseAtDistance(LEVEL9_CONFIG.TRANSITION_END_DISTANCE + 5), 'village');
  assert.equal(level9PhaseAtDistance(LEVEL9_FINISH_DISTANCE - 12), 'finish');

  assert.equal(level9ForestExitAt(15), 1.0);
  assert.ok(level9ForestExitAt(82) > 0 && level9ForestExitAt(82) < 1);
  assert.equal(level9ForestExitAt(160), 0.0);
});

test('Level 9 route mixes clear straightaways and wide C² curves without blind snaps', () => {
  assert.ok(LEVEL9_CURVE_SEGMENTS.length >= 6);
  let hasLeft = false;
  let hasRight = false;
  for (const seg of LEVEL9_CURVE_SEGMENTS) {
    if (seg.deltaX < 0) hasLeft = true;
    if (seg.deltaX > 0) hasRight = true;
  }
  assert.equal(hasLeft, true);
  assert.equal(hasRight, true);

  let prev = level9RoadFrameAt(0);
  for (let z = 5; z <= LEVEL9_FINISH_DISTANCE; z += 5) {
    const f = level9RoadFrameAt(z);
    assert.ok(Math.abs(f.slopeDxDz) <= 0.36, `excessive horizontal slope ${f.slopeDxDz} at z=${z}`);
    assert.ok(Math.abs(f.slopeDxDz - prev.slopeDxDz) < 0.06, `heading discontinuity near z=${z}`);
    assert.ok(Math.abs(Math.hypot(f.rightX, f.rightZ) - 1) < 1e-6);
    prev = f;
  }

  const finishFrame = level9RoadFrameAt(LEVEL9_FINISH_DISTANCE);
  assert.equal(finishFrame.slopeDxDz, 0);
  assert.equal(finishFrame.curvature, 0);
});

test('Level 9 course strictly uses Level 1 hazards, protects blind apexes and jump landings, and keeps safe lanes', () => {
  for (const seed of [9092026, 424242, 777123]) {
    const courseA = generateLevel9Course(seed);
    const courseB = generateLevel9Course(seed);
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
      assert.ok(foundKinds.has(k), `expected Level 1 hazard "${k}" in Level 9 (seed=${seed})`);
    }
    for (const k of foundKinds) {
      assert.ok(allowedHazards.has(k), `disallowed hazard "${k}" in Level 9 (seed=${seed})`);
    }
    assert.ok(gifts.length >= 30, 'expected generous gift trail across ~85s storm run');

    // Forest-exit transition must stay obstacle-free
    assert.ok(
      hazards.every((h) => h.z >= 108),
      'forest-exit transition must be obstacle-free',
    );

    // No hazards on highest-curvature curve apexes
    for (const h of hazards) {
      const frame = level9RoadFrameAt(h.z);
      assert.ok(
        Math.abs(frame.curvature) <= LEVEL9_CONFIG.BLIND_APEX_CURVATURE_LIMIT + 1e-6,
        `hazard ${h.kind} at curve apex z=${h.z} (curv=${frame.curvature})`,
      );
    }

    // Fallen pine stays solo on straight/near-straight sections with clear approach (>= 25m) & landing (>= 33m)
    const fallenPines = hazards.filter((h) => h.kind === 'fallen_pine');
    assert.ok(fallenPines.length >= 4, 'expected periodic fallen_pine jumps');
    for (const pine of fallenPines) {
      const pineFrame = level9RoadFrameAt(pine.z);
      assert.ok(
        Math.abs(pineFrame.curvature) < LEVEL9_CONFIG.FALLEN_PINE_CURVATURE_LIMIT + 1e-6,
        `fallen_pine placed on curve at z=${pine.z}`,
      );
      for (const other of hazards) {
        if (other.id === pine.id) continue;
        if (other.z < pine.z) {
          assert.ok(
            pine.z - other.z >= 25,
            `fallen_pine at z=${pine.z} lacks approach gap from ${other.kind} at z=${other.z}`,
          );
        } else {
          assert.ok(
            other.z - pine.z >= 33,
            `${other.kind} at z=${other.z} intrudes on fallen_pine landing zone (z=${pine.z})`,
          );
        }
      }
    }

    // Combined patterns & tighter spacing must always maintain readable gap (>= 17.5m) & safe lane
    const singleHazards = hazards.filter((h) => !isFullWidthHazard(h.kind));
    const distinctRowZs = Array.from(new Set(singleHazards.map((h) => h.z))).sort((a, b) => a - b);
    for (let i = 1; i < distinctRowZs.length; i++) {
      const gap = distinctRowZs[i] - distinctRowZs[i - 1];
      assert.ok(gap >= 17.5, `reaction gap too tight: ${gap.toFixed(1)}m at z=${distinctRowZs[i]}`);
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
  }
});
