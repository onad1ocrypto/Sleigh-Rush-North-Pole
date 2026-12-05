import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LEVEL6_AURORA_START_DISTANCE,
  LEVEL6_CONFIG,
  LEVEL6_FINISH_DISTANCE,
  LEVEL6_FLIGHT_START_DISTANCE,
  LEVEL6_RAMP_LIP_DISTANCE,
  applyCrosswindLanePush,
  doesLevel6ItemCollide,
  generateLevel6Course,
  generateLevel6Crosswinds,
  isLevel6HazardKind,
  level6DistanceAtSeconds,
  level6PathElevationAt,
  level6PhaseAtDistance,
  level6SpeedAtSeconds,
  sampleLevel6CrosswindAt,
} from './level6Core';

test('Level 6 speed, distance, storm-to-aurora phase transition, and 75s duration are strictly continuous', () => {
  assert.equal(LEVEL6_CONFIG.RUN_DURATION_MS, 75_000);
  assert.equal(level6DistanceAtSeconds(0), 0);
  assert.ok(LEVEL6_FINISH_DISTANCE > 2200 && LEVEL6_FINISH_DISTANCE < 2600);

  let prevDist = -1;
  for (let t = 0; t <= 75; t += 0.5) {
    const speed = level6SpeedAtSeconds(t);
    const dist = level6DistanceAtSeconds(t);
    assert.ok(speed >= LEVEL6_CONFIG.BASE_SPEED - 0.01 && speed <= LEVEL6_CONFIG.MAX_FLIGHT_SPEED + 0.01);
    assert.ok(dist > prevDist, `distance must be strictly increasing at t=${t}`);
    prevDist = dist;
  }

  assert.equal(level6PhaseAtDistance(10), 'ascent');
  assert.equal(level6PhaseAtDistance(LEVEL6_RAMP_LIP_DISTANCE + 5), 'takeoff');
  assert.equal(level6PhaseAtDistance(LEVEL6_FLIGHT_START_DISTANCE + 120), 'storm');
  assert.equal(level6PhaseAtDistance(LEVEL6_AURORA_START_DISTANCE + 40), 'aurora');
  assert.equal(level6PhaseAtDistance(LEVEL6_FINISH_DISTANCE - 10), 'finish');
});

test('Level 6 village-to-sky launch elevation rises smoothly onto cruise altitude', () => {
  const start = level6PathElevationAt(0);
  assert.equal(start.y, 0);

  const lip = level6PathElevationAt(LEVEL6_RAMP_LIP_DISTANCE);
  assert.ok(lip.y > 18 && lip.y < 22, `expected launch ramp lip around 19.8m, got ${lip.y}`);
  assert.ok(lip.pitchRad > 0.15 && lip.pitchRad < 0.45);

  const cruise = level6PathElevationAt(LEVEL6_FLIGHT_START_DISTANCE + 50);
  assert.equal(cruise.y, LEVEL6_CONFIG.CRUISE_ALTITUDE_Y);
  assert.equal(cruise.pitchRad, 0);

  let prevY = -1;
  for (let d = 0; d <= LEVEL6_FLIGHT_START_DISTANCE + 20; d += 2) {
    const e = level6PathElevationAt(d);
    assert.ok(e.y >= prevY - 0.001, `elevation must rise smoothly at d=${d}`);
    prevY = e.y;
  }
});

test('Level 6 crosswinds vary left/right, telegraph clearly before pushing, and calm down before Aurora segment', () => {
  const zones = generateLevel6Crosswinds(6062026);
  assert.ok(zones.length >= 7 && zones.length <= 12, `expected 7..12 gusts, got ${zones.length}`);

  const dirs = new Set(zones.map((z) => z.direction));
  assert.equal(dirs.size, 2, 'Level 6 gusts must vary between left (-1) and right (+1)');

  for (let i = 0; i < zones.length; i++) {
    const z = zones[i];
    assert.ok(z.telegraphStartZ >= LEVEL6_FLIGHT_START_DISTANCE);
    assert.ok(z.activeStartZ - z.telegraphStartZ >= 55, 'telegraph must provide generous warning before push');
    assert.ok(z.pushAtZ > z.activeStartZ && z.pushAtZ < z.activeEndZ);
    assert.ok(z.activeEndZ <= LEVEL6_AURORA_START_DISTANCE, 'storm crosswinds must end before calm Aurora finale');
    if (i > 0) {
      assert.ok(z.telegraphStartZ > zones[i - 1].activeEndZ, 'crosswind zones must never overlap');
    }

    const duringTelegraph = sampleLevel6CrosswindAt(zones, (z.telegraphStartZ + z.activeStartZ) / 2);
    assert.equal(duringTelegraph.direction, z.direction);
    assert.ok(duringTelegraph.telegraphStrength > 0.2 && duringTelegraph.activeStrength === 0);

    const duringGust = sampleLevel6CrosswindAt(zones, z.pushAtZ);
    assert.equal(duringGust.direction, z.direction);
    assert.ok(duringGust.activeStrength > 0.3);
  }

  const auroraWind = sampleLevel6CrosswindAt(zones, LEVEL6_AURORA_START_DISTANCE + 60);
  assert.equal(auroraWind.direction, 0);
  assert.equal(applyCrosswindLanePush(0, 1), 1);
  assert.equal(applyCrosswindLanePush(1, 1), 1);
  assert.equal(applyCrosswindLanePush(0, -1), -1);
  assert.equal(applyCrosswindLanePush(-1, -1), -1);
});

test('Level 6 course reuses clouds, hanging icicles, and multi-altitude gifts with fair spacing and zero hitbox overlaps', () => {
  for (const seed of [6062026, 616161, 699999]) {
    const course = generateLevel6Course(seed);
    assert.deepEqual(course, generateLevel6Course(seed), 'course generator must be deterministic');

    const crosswinds = generateLevel6Crosswinds(seed);
    const hazards = course.filter((i) => isLevel6HazardKind(i.kind));
    const gifts = course.filter((i) => i.kind === 'gift' || i.kind === 'golden_gift');

    assert.ok(hazards.length >= 50, `expected rich 75s storm roster, got ${hazards.length}`);
    assert.ok(gifts.length >= 65, `expected abundant multi-altitude gifts, got ${gifts.length}`);

    const allowedKinds = new Set<string>(['cloud_bank', 'hanging_icicles', 'gift', 'golden_gift']);
    const giftAltitudes = new Set<number>();

    for (const item of course) {
      assert.ok(allowedKinds.has(item.kind), `unexpected Level 6 item kind: ${item.kind}`);
      if (item.kind === 'hanging_icicles') {
        assert.ok(item.altitude === 1 || item.altitude === 2, 'hanging icicles must occupy mid or high altitude');
      }
      if ((item.kind === 'gift' || item.kind === 'golden_gift') && item.z > LEVEL6_FLIGHT_START_DISTANCE) {
        giftAltitudes.add(item.altitude ?? 1);
      }
    }
    assert.equal(giftAltitudes.size, 3, 'airborne presents must span all 3 altitudes (LOW, MID, HIGH)');

    const rows = new Map<number, typeof hazards>();
    for (const h of hazards) {
      assert.ok(h.z >= LEVEL6_FLIGHT_START_DISTANCE + 50, 'no hazards during village ascent or takeoff');
      assert.ok(h.z <= LEVEL6_FINISH_DISTANCE - 88, 'clear finish corridor before Aurora Finish Gate');

      for (const cw of crosswinds) {
        assert.ok(
          h.z < cw.pushAtZ - 18 || h.z > cw.pushAtZ + 34,
          `hazard at z=${h.z} must not sit inside crosswind push recovery window`,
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

    for (const g of gifts) {
      if (g.z < LEVEL6_FLIGHT_START_DISTANCE) continue;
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
  }

  const icicles = { id: 1, kind: 'hanging_icicles' as const, lane: 0 as const, altitude: 2 as const, z: 420, colorIndex: 0 };
  assert.equal(doesLevel6ItemCollide(icicles, 0, 2, true), true);
  assert.equal(doesLevel6ItemCollide(icicles, 0, 1, true), false);
  assert.equal(doesLevel6ItemCollide(icicles, -1, 2, true), false);
});
