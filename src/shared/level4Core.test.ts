import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LEVEL4_CONFIG,
  LEVEL4_FINISH_DISTANCE,
  LEVEL4_FLIGHT_START_DISTANCE,
  LEVEL4_RAMP_LIP_DISTANCE,
  applyCrosswindLanePush,
  doesLevel4ItemCollide,
  generateLevel4Course,
  generateLevel4Crosswinds,
  isLevel4HazardKind,
  level4DistanceAtSeconds,
  level4PathElevationAt,
  level4PhaseAtDistance,
  level4SpeedAtSeconds,
  sampleLevel4CrosswindAt,
} from './level4Core';

test('Level 4 speed, distance, and 70s duration are strictly monotonic and continuous', () => {
  assert.equal(LEVEL4_CONFIG.RUN_DURATION_MS, 70_000);
  assert.equal(level4DistanceAtSeconds(0), 0);
  assert.ok(LEVEL4_FINISH_DISTANCE > 2000 && LEVEL4_FINISH_DISTANCE < 2500);

  let prevDist = -1;
  for (let t = 0; t <= 70; t += 0.5) {
    const speed = level4SpeedAtSeconds(t);
    const dist = level4DistanceAtSeconds(t);
    assert.ok(speed >= LEVEL4_CONFIG.BASE_SPEED - 0.01 && speed <= LEVEL4_CONFIG.MAX_FLIGHT_SPEED + 0.01);
    assert.ok(dist > prevDist, `distance must be strictly increasing at t=${t}`);
    prevDist = dist;
  }

  assert.equal(level4PhaseAtDistance(10), 'ascent');
  assert.equal(level4PhaseAtDistance(LEVEL4_RAMP_LIP_DISTANCE + 5), 'takeoff');
  assert.equal(level4PhaseAtDistance(LEVEL4_FLIGHT_START_DISTANCE + 120), 'flight');
  assert.equal(level4PhaseAtDistance(LEVEL4_FINISH_DISTANCE - 10), 'finish');
});

test('Level 4 forest-to-sky launch elevation rises smoothly onto cruise altitude', () => {
  const start = level4PathElevationAt(0);
  assert.equal(start.y, 0);

  const lip = level4PathElevationAt(LEVEL4_RAMP_LIP_DISTANCE);
  assert.ok(lip.y > 18 && lip.y < 22, `expected launch ramp lip around 19.8m, got ${lip.y}`);
  assert.ok(lip.pitchRad > 0.15 && lip.pitchRad < 0.45);

  const cruise = level4PathElevationAt(LEVEL4_FLIGHT_START_DISTANCE + 50);
  assert.equal(cruise.y, LEVEL4_CONFIG.CRUISE_ALTITUDE_Y);
  assert.equal(cruise.pitchRad, 0);

  // Verify continuity across ramp lip and flight start
  let prevY = -1;
  for (let d = 0; d <= LEVEL4_FLIGHT_START_DISTANCE + 20; d += 2) {
    const e = level4PathElevationAt(d);
    assert.ok(e.y >= prevY - 0.001, `elevation must rise smoothly at d=${d}`);
    prevY = e.y;
  }
});

test('Level 4 crosswind zones telegraph before pushing, stay bounded, and allow controllable lane clamping', () => {
  const zones = generateLevel4Crosswinds(404404);
  assert.ok(zones.length >= 6 && zones.length <= 10, `expected 6..10 crosswinds, got ${zones.length}`);

  for (let i = 0; i < zones.length; i++) {
    const z = zones[i];
    assert.ok(z.direction === -1 || z.direction === 1);
    assert.ok(z.telegraphStartZ >= LEVEL4_FLIGHT_START_DISTANCE);
    assert.ok(z.activeStartZ - z.telegraphStartZ >= 50, 'telegraph must give clear early warning');
    assert.ok(z.pushAtZ > z.activeStartZ && z.pushAtZ < z.activeEndZ);
    assert.ok(z.activeEndZ < LEVEL4_FINISH_DISTANCE - 100, 'finish approach must be calm');
    if (i > 0) {
      assert.ok(z.telegraphStartZ > zones[i - 1].activeEndZ, 'crosswind zones must not overlap');
    }

    const duringTelegraph = sampleLevel4CrosswindAt(zones, (z.telegraphStartZ + z.activeStartZ) / 2);
    assert.equal(duringTelegraph.direction, z.direction);
    assert.ok(duringTelegraph.telegraphStrength > 0.2 && duringTelegraph.activeStrength === 0);

    const duringGust = sampleLevel4CrosswindAt(zones, z.pushAtZ);
    assert.equal(duringGust.direction, z.direction);
    assert.ok(duringGust.activeStrength > 0.3);
  }

  assert.equal(applyCrosswindLanePush(0, 1), 1);
  assert.equal(applyCrosswindLanePush(1, 1), 1);
  assert.equal(applyCrosswindLanePush(0, -1), -1);
  assert.equal(applyCrosswindLanePush(-1, -1), -1);
});

test('Level 4 course emits strictly clouds, hanging icicles, and multi-altitude gifts with fair spacing and gust safety', () => {
  const seed = 442026;
  const course = generateLevel4Course(seed);
  const courseRepeat = generateLevel4Course(seed);
  assert.deepEqual(course, courseRepeat, 'course generator must be deterministic');

  const crosswinds = generateLevel4Crosswinds(seed);
  const hazards = course.filter((i) => isLevel4HazardKind(i.kind));
  const gifts = course.filter((i) => i.kind === 'gift' || i.kind === 'golden_gift');

  assert.ok(hazards.length >= 45, `expected rich 70s hazard roster, got ${hazards.length}`);
  assert.ok(gifts.length >= 60, `expected abundant multi-altitude gifts, got ${gifts.length}`);

  const allowedKinds = new Set<string>(['cloud_bank', 'hanging_icicles', 'gift', 'golden_gift']);
  const giftAltitudes = new Set<number>();

  for (const item of course) {
    assert.ok(allowedKinds.has(item.kind), `unexpected Level 4 item kind: ${item.kind}`);
    if (item.kind === 'hanging_icicles') {
      assert.ok(item.altitude === 1 || item.altitude === 2, 'hanging icicles must spawn at mid or high altitude');
    }
    if ((item.kind === 'gift' || item.kind === 'golden_gift') && item.z > LEVEL4_FLIGHT_START_DISTANCE) {
      giftAltitudes.add(item.altitude ?? 1);
    }
  }
  assert.equal(giftAltitudes.size, 3, 'airborne presents must span all 3 altitudes (LOW, MID, HIGH)');

  // Group hazards by row Z and verify <= 2 per row, unique lanes, and no hazards during crosswind push impulse
  const rows = new Map<number, typeof hazards>();
  for (const h of hazards) {
    assert.ok(h.z >= LEVEL4_FLIGHT_START_DISTANCE + 50, 'no hazards during forest ascent or takeoff');
    assert.ok(h.z <= LEVEL4_FINISH_DISTANCE - 90, 'clear finish straightaway before Aurora Finish Gate');

    for (const cw of crosswinds) {
      assert.ok(
        h.z < cw.pushAtZ - 18 || h.z > cw.pushAtZ + 34,
        `hazard at z=${h.z} must not sit inside crosswind push recovery window [${cw.pushAtZ - 18}, ${cw.pushAtZ + 34}]`,
      );
    }

    const list = rows.get(h.z) ?? [];
    list.push(h);
    rows.set(h.z, list);
  }

  for (const [rowZ, list] of rows.entries()) {
    assert.ok(list.length <= 2, `row at z=${rowZ} must leave at least 1 open lane`);
    const lanes = new Set(list.map((h) => h.lane));
    assert.equal(lanes.size, list.length, `row at z=${rowZ} must never stack two hazards in the same lane`);
  }

  // Verify Level 2-matched lane & altitude dimensions and >= 18m gift-to-hazard separation
  assert.equal(LEVEL4_CONFIG.LANE_WIDTH, 3.6);
  assert.deepEqual(LEVEL4_CONFIG.ALTITUDE_OFFSETS, [-2.8, 0.0, 2.8]);

  for (const g of gifts) {
    if (g.z < LEVEL4_FLIGHT_START_DISTANCE) continue;
    for (const h of hazards) {
      if (h.lane === g.lane && h.altitude === g.altitude) {
        assert.ok(Math.abs(h.z - g.z) >= 17.9, `gift at z=${g.z} conflicts with hazard at z=${h.z}`);
      }
      if (
        h.kind === 'cloud_bank' &&
        h.lane === g.lane &&
        Math.abs((h.altitude ?? 1) - (g.altitude ?? 1)) === 1
      ) {
        assert.ok(
          Math.abs(h.z - g.z) >= 3.9,
          `gift at z=${g.z} sits too close vertically to storm cloud at z=${h.z}`,
        );
      }
    }
  }

  // Verify pure 3D collision logic
  const cloud = { id: 1, kind: 'cloud_bank' as const, lane: 0 as const, altitude: 1 as const, z: 400, colorIndex: 0 };
  assert.equal(doesLevel4ItemCollide(cloud, 0, 1, true), true);
  assert.equal(doesLevel4ItemCollide(cloud, 0, 2, true), false);
  assert.equal(doesLevel4ItemCollide(cloud, 1, 1, true), false);
});
