import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LEVEL2_CONFIG,
  LEVEL2_FINISH_DISTANCE,
  LEVEL2_FLIGHT_START_DISTANCE,
  LEVEL2_RAMP_APPROACH_START,
  LEVEL2_RAMP_LIP_DISTANCE,
  doesLevel2ItemCollide,
  generateLevel2Course,
  isLevel2HazardKind,
  level2AltitudeToOffsetY,
  level2DistanceAtSeconds,
  level2PathElevationAt,
  level2PhaseAtDistance,
  level2SpeedAtSeconds,
} from './level2Core';

test('Level 2 distance integral and speed progression are strictly monotonic and continuous', () => {
  assert.equal(level2DistanceAtSeconds(0), 0);
  assert.equal(level2SpeedAtSeconds(0), LEVEL2_CONFIG.BASE_SPEED);
  assert.equal(level2SpeedAtSeconds(LEVEL2_CONFIG.ASCENT_DURATION_SEC), LEVEL2_CONFIG.CREST_SPEED);
  assert.equal(
    level2SpeedAtSeconds(LEVEL2_CONFIG.RUN_DURATION_MS / 1000),
    LEVEL2_CONFIG.MAX_FLIGHT_SPEED,
  );

  let prevDist = -1;
  for (let s = 0; s <= 48; s += 0.5) {
    const d = level2DistanceAtSeconds(s);
    assert.ok(d > prevDist, `distance must strictly increase at t=${s}`);
    prevDist = d;
  }

  assert.ok(LEVEL2_RAMP_APPROACH_START > 100);
  assert.ok(LEVEL2_RAMP_LIP_DISTANCE > LEVEL2_RAMP_APPROACH_START);
  assert.ok(LEVEL2_FLIGHT_START_DISTANCE > LEVEL2_RAMP_LIP_DISTANCE);
  assert.ok(LEVEL2_FINISH_DISTANCE > LEVEL2_FLIGHT_START_DISTANCE + 800);
});

test('Level 2 elevation curve rises smoothly onto the launch ramp and levels at cruise altitude', () => {
  const start = level2PathElevationAt(0);
  const rampEntry = level2PathElevationAt(LEVEL2_RAMP_APPROACH_START);
  const rampLip = level2PathElevationAt(LEVEL2_RAMP_LIP_DISTANCE);
  const cruise = level2PathElevationAt(LEVEL2_FLIGHT_START_DISTANCE + 20);

  assert.equal(start.y, 0);
  assert.ok(rampEntry.y > 10 && rampEntry.y < 13);
  assert.ok(rampLip.y > 19.5 && rampLip.y < 21.0);
  assert.ok(rampLip.pitchRad > 0.22, 'launch ramp lip should curve upward for visible takeoff');
  assert.equal(cruise.y, LEVEL2_CONFIG.CRUISE_ALTITUDE_Y);
  assert.equal(cruise.pitchRad, 0);

  // Verify phase transitions
  assert.equal(level2PhaseAtDistance(50), 'ascent');
  assert.equal(level2PhaseAtDistance(LEVEL2_RAMP_LIP_DISTANCE + 5), 'takeoff');
  assert.equal(level2PhaseAtDistance(LEVEL2_FLIGHT_START_DISTANCE + 50), 'flight');
  assert.equal(level2PhaseAtDistance(LEVEL2_FINISH_DISTANCE - 10), 'finish');
});

test('Level 2 course generator is deterministic and emits strictly cloud_bank, hanging_icicles, and presents', () => {
  const courseA = generateLevel2Course(424242);
  const courseB = generateLevel2Course(424242);
  assert.deepEqual(courseA, courseB);

  const allowedKinds = new Set(['gift', 'golden_gift', 'cloud_bank', 'hanging_icicles']);
  let cloudCount = 0;
  let icicleCount = 0;
  let giftCount = 0;
  let goldenCount = 0;

  for (const item of courseA) {
    assert.ok(allowedKinds.has(item.kind), `unexpected Level 2 item kind: ${item.kind}`);
    if (item.kind === 'cloud_bank') cloudCount++;
    if (item.kind === 'hanging_icicles') {
      icicleCount++;
      assert.ok(
        item.altitude === 1 || item.altitude === 2,
        `hanging_icicles must hang at mid or high altitude so players can dive beneath, got ${item.altitude}`,
      );
    }
    if (item.kind === 'gift') giftCount++;
    if (item.kind === 'golden_gift') goldenCount++;

    // Keep ascent & launch ramp obstacle-free so approach to takeoff is clean and readable
    if (isLevel2HazardKind(item.kind)) {
      assert.ok(
        item.z > LEVEL2_FLIGHT_START_DISTANCE + 40,
        `hazard at z=${item.z} spawned too early before flight stabilization`,
      );
      assert.ok(
        item.z < LEVEL2_FINISH_DISTANCE - 65,
        `hazard at z=${item.z} spawned inside aurora finish straightaway`,
      );
    }
  }

  assert.ok(cloudCount >= 8, `expected rich storm cloud hazards, got ${cloudCount}`);
  assert.ok(icicleCount >= 8, `expected rich hanging icicle hazards, got ${icicleCount}`);
  assert.ok(giftCount >= 35, `expected floating present arcs, got ${giftCount}`);
  assert.ok(goldenCount >= 3, `expected golden floating presents, got ${goldenCount}`);
});

test('Level 2 hazard rows always leave safe reachable routes and never block all 9 lane-altitude cells', () => {
  const course = generateLevel2Course(9001);
  const hazardsByRow = new Map<number, typeof course>();

  for (const item of course) {
    if (!isLevel2HazardKind(item.kind)) continue;
    const rowBucket = Math.round(item.z / 5) * 5;
    const list = hazardsByRow.get(rowBucket) ?? [];
    list.push(item);
    hazardsByRow.set(rowBucket, list);
  }

  assert.ok(hazardsByRow.size >= 10);
  for (const [zBucket, hazards] of hazardsByRow.entries()) {
    const blocked = new Set(hazards.map((h) => `${h.lane}:${h.altitude ?? 1}`));
    assert.ok(
      blocked.size < 9,
      `row near z=${zBucket} must never wall off every lane+altitude cell`,
    );
  }
});

test('Level 2 3D lane+altitude collision checks are fair for clouds, hanging icicles, and presents', () => {
  const cloud = {
    id: 1,
    kind: 'cloud_bank' as const,
    lane: 0 as const,
    altitude: 1 as const,
    z: 400,
    colorIndex: 0,
  };
  assert.equal(doesLevel2ItemCollide(cloud, 0, 1, true), true);
  assert.equal(doesLevel2ItemCollide(cloud, -1, 1, true), false, 'steering around cloud avoids it');
  assert.equal(doesLevel2ItemCollide(cloud, 0, 2, true), false, 'climbing above cloud avoids it');
  assert.equal(doesLevel2ItemCollide(cloud, 0, 0, true), false, 'diving below cloud avoids it');

  const icicles = {
    id: 2,
    kind: 'hanging_icicles' as const,
    lane: 1 as const,
    altitude: 2 as const,
    z: 460,
    colorIndex: 1,
  };
  assert.equal(doesLevel2ItemCollide(icicles, 1, 2, true), true);
  assert.equal(doesLevel2ItemCollide(icicles, 1, 1, true), false, 'flying beneath icicles clears them');
  assert.equal(doesLevel2ItemCollide(icicles, 0, 2, true), false, 'steering aside clears icicles');

  const ascentGift = {
    id: 3,
    kind: 'gift' as const,
    lane: -1 as const,
    altitude: 1 as const,
    z: 120,
    colorIndex: 0,
  };
  assert.equal(doesLevel2ItemCollide(ascentGift, -1, 0, false), true, 'ground ascent gifts only check lane');
  assert.equal(doesLevel2ItemCollide(ascentGift, 0, 1, false), false);

  // Verify altitude visual offsets strictly ascend with generous >= 2.6m vertical separation
  assert.ok(level2AltitudeToOffsetY(1) - level2AltitudeToOffsetY(0) >= 2.6);
  assert.ok(level2AltitudeToOffsetY(2) - level2AltitudeToOffsetY(1) >= 2.6);
});

test('Level 2 course never stacks hazards in the same lane, keeps fair row spacing, and never baits gifts into hazards', () => {
  for (const seed of [424242, 9001, 20262026, 77777]) {
    const course = generateLevel2Course(seed);
    const hazards = course.filter((item) => isLevel2HazardKind(item.kind));
    const flightGifts = course.filter(
      (item) =>
        (item.kind === 'gift' || item.kind === 'golden_gift') &&
        item.z > LEVEL2_FLIGHT_START_DISTANCE + 15,
    );

    // Group hazards by exact row z
    const rows = new Map<number, typeof hazards>();
    for (const h of hazards) {
      const list = rows.get(h.z) ?? [];
      list.push(h);
      rows.set(h.z, list);
    }

    const sortedZs = Array.from(rows.keys()).sort((a, b) => a - b);
    assert.ok(sortedZs.length >= 10, `seed=${seed}: expected at least 10 flight rows`);
    assert.ok(
      sortedZs[0] >= LEVEL2_FLIGHT_START_DISTANCE + 55,
      `seed=${seed}: first flight hazard must give a generous post-takeoff grace window`,
    );

    for (let i = 0; i < sortedZs.length; i++) {
      const rz = sortedZs[i];
      const row = rows.get(rz)!;
      const lanes = row.map((h) => h.lane);
      assert.equal(
        new Set(lanes).size,
        lanes.length,
        `seed=${seed}: row at z=${rz} must never stack multiple hazards vertically in the same lane`,
      );
      assert.ok(
        lanes.length <= 2,
        `seed=${seed}: row at z=${rz} must always leave at least 1 completely open lane`,
      );
      if (i > 0) {
        const gap = rz - sortedZs[i - 1];
        assert.ok(gap >= 33, `seed=${seed}: row gap ${gap}m at z=${rz} is too tight`);
      }
    }

    // Zero baited gift traps: no flight gift within 15m of a hazard in the same (lane, altitude)
    for (const gift of flightGifts) {
      for (const h of hazards) {
        if (h.lane === gift.lane && (h.altitude ?? 1) === (gift.altitude ?? 1)) {
          assert.ok(
            Math.abs(h.z - gift.z) >= 15.5,
            `seed=${seed}: gift at z=${gift.z} (${gift.lane},${gift.altitude}) baits straight into ${h.kind} at z=${h.z}`,
          );
        }
      }
    }
  }
});

