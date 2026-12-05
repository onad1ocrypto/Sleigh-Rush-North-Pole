import test from 'node:test';
import assert from 'node:assert/strict';
import {
  type AltitudeBand,
  type LaneIndex,
  isFullWidthHazard,
  isHazardKind,
} from './gameCore';
import {
  LEVEL10_AURORA_START_DISTANCE,
  LEVEL10_CONFIG,
  LEVEL10_FINISH_DISTANCE,
  LEVEL10_FLIGHT_START_DISTANCE,
  LEVEL10_RAMP_APPROACH_START,
  LEVEL10_RAMP_LIP_DISTANCE,
  applyCrosswindLanePush,
  generateLevel10Course,
  generateLevel10Crosswinds,
  isLevel10GroundHazard,
  isLevel10SkyHazardKind,
  level10DistanceAtSeconds,
  level10PathElevationAt,
  level10PhaseAtDistance,
  level10SpeedAtSeconds,
  sampleLevel10CrosswindAt,
} from './level10Core';

test('Level 10 speed curve, closed-form integral, elevation continuity, and ~90s 3-phase boundaries match cleanly', () => {
  assert.equal(LEVEL10_CONFIG.RUN_DURATION_MS, 90_000);
  assert.equal(LEVEL10_CONFIG.ASCENT_DURATION_SEC, 15.0);
  assert.equal(LEVEL10_CONFIG.FLIGHT_END_SEC, 75.0);

  // Numerical integration (midpoint rule) matches closed-form level10DistanceAtSeconds
  const steps = 1800;
  const totalSec = LEVEL10_CONFIG.RUN_DURATION_MS / 1000;
  const dt = totalSec / steps;
  let numericalDist = 0;
  for (let i = 0; i < steps; i++) {
    numericalDist += level10SpeedAtSeconds((i + 0.5) * dt) * dt;
  }
  assert.ok(
    Math.abs(numericalDist - LEVEL10_FINISH_DISTANCE) < 0.05,
    `integral mismatch: ${numericalDist} vs ${LEVEL10_FINISH_DISTANCE}`,
  );

  // Smooth C0 continuity at Escape -> Ramp -> Takeoff -> Cruise
  const eBeforeRamp = level10PathElevationAt(LEVEL10_RAMP_APPROACH_START - 0.01);
  const eAtRamp = level10PathElevationAt(LEVEL10_RAMP_APPROACH_START + 0.01);
  assert.ok(Math.abs(eBeforeRamp.y - eAtRamp.y) < 0.05);

  const eBeforeLip = level10PathElevationAt(LEVEL10_RAMP_LIP_DISTANCE - 0.01);
  const eAfterLip = level10PathElevationAt(LEVEL10_RAMP_LIP_DISTANCE + 0.01);
  assert.ok(Math.abs(eBeforeLip.y - eAfterLip.y) < 0.05);

  const eCruise = level10PathElevationAt(LEVEL10_FLIGHT_START_DISTANCE);
  assert.ok(Math.abs(eCruise.y - LEVEL10_CONFIG.CRUISE_ALTITUDE_Y) < 0.01);

  // Exact phase progression: escape (~15s) -> takeoff -> flight (~60s) -> aurora (~15s) -> finish
  assert.equal(level10PhaseAtDistance(0), 'escape');
  assert.equal(level10PhaseAtDistance(LEVEL10_RAMP_LIP_DISTANCE - 1), 'escape');
  assert.equal(level10PhaseAtDistance(LEVEL10_RAMP_LIP_DISTANCE + 1), 'takeoff');
  assert.equal(level10PhaseAtDistance(LEVEL10_FLIGHT_START_DISTANCE + 1), 'flight');
  assert.equal(level10PhaseAtDistance(LEVEL10_AURORA_START_DISTANCE - 1), 'flight');
  assert.equal(level10PhaseAtDistance(LEVEL10_AURORA_START_DISTANCE + 1), 'aurora');
  assert.equal(level10PhaseAtDistance(LEVEL10_FINISH_DISTANCE - 10), 'finish');
});

test('Level 10 crosswinds telegraph fairly, cover Final Flight, and stop before Aurora Finish', () => {
  const zonesA = generateLevel10Crosswinds(10102026);
  const zonesB = generateLevel10Crosswinds(10102026);
  assert.deepEqual(zonesA, zonesB);
  assert.ok(zonesA.length >= 6 && zonesA.length <= 14, `unexpected gust count ${zonesA.length}`);

  for (const cw of zonesA) {
    assert.ok(
      cw.telegraphStartZ >= LEVEL10_FLIGHT_START_DISTANCE + 80,
      'gusts must start well after takeoff',
    );
    assert.ok(
      cw.activeEndZ <= LEVEL10_AURORA_START_DISTANCE - 20,
      'gusts must settle completely before Aurora Finish',
    );
    assert.ok(cw.pushAtZ - cw.telegraphStartZ >= 70, 'gust must provide clear visual telegraph');
  }

  // Zero active or warning gusts inside Aurora Finish
  const auroraSample = sampleLevel10CrosswindAt(zonesA, LEVEL10_AURORA_START_DISTANCE + 20);
  assert.equal(auroraSample.direction, 0);
  assert.equal(auroraSample.activeStrength, 0);
  assert.equal(auroraSample.telegraphStrength, 0);
});

test('Level 10 Escape ground hazards obey fairness rules (no fallen_pine near takeoff, ramp entry clear, >= 1 open lane)', () => {
  const course = generateLevel10Course(10102026);
  const groundItems = course.filter((item) => item.z < LEVEL10_RAMP_LIP_DISTANCE);
  const groundHazards = groundItems.filter((item) => isHazardKind(item.kind));

  assert.ok(groundHazards.length >= 5, 'Escape phase must feature ground hazards');

  for (const h of groundHazards) {
    assert.ok(isLevel10GroundHazard(h), `unexpected hazard ${h.kind} during ground Escape`);
    // Ramp approach & ramp climb must stay hazard-free!
    assert.ok(
      h.z <= LEVEL10_RAMP_APPROACH_START - 20,
      `ground hazard ${h.kind} at z=${h.z} violates safe ramp runway`,
    );
    if (isFullWidthHazard(h.kind)) {
      assert.ok(
        h.z <= LEVEL10_RAMP_APPROACH_START - 54,
        `fallen_pine at z=${h.z} placed too close to takeoff ramp!`,
      );
    }
    if (h.kind === 'pine_branch') {
      assert.ok(h.lane === -1 || h.lane === 1, 'pine_branch must stay on outer lanes');
    }
  }

  // Never block all 3 lanes with single-lane hazards at the same z
  const singleLaneGround = groundHazards.filter((h) => !isFullWidthHazard(h.kind));
  for (const h of singleLaneGround) {
    const blocked = new Set(
      singleLaneGround.filter((other) => Math.abs(other.z - h.z) < 4).map((other) => other.lane),
    );
    assert.ok(blocked.size < 3, `Escape ground row at z=${h.z} blocked all 3 lanes`);
  }

  // At least one fallen_pine in Escape phase
  assert.ok(
    groundHazards.some((h) => h.kind === 'fallen_pine'),
    'Escape phase should test jumpable fallen_pine well before takeoff',
  );
});

test('Level 10 Final Flight & Aurora Finish obey sky hazard isolation, open navigable corridors, gust safety, and sparser Aurora finale', () => {
  const seed = 987654;
  const course = generateLevel10Course(seed);
  const crosswinds = generateLevel10Crosswinds(seed);

  const skyItems = course.filter((item) => item.z >= LEVEL10_RAMP_LIP_DISTANCE);
  const skyHazards = skyItems.filter((item) => isHazardKind(item.kind));
  const skyGifts = skyItems.filter((item) => item.kind === 'gift' || item.kind === 'golden_gift');

  assert.ok(skyHazards.length >= 28, 'Final Flight must feature substantial aerial hazard sequence');
  assert.ok(
    skyHazards.some((h) => h.kind === 'cloud_bank') &&
      skyHazards.some((h) => h.kind === 'hanging_icicles'),
  );
  for (const h of skyHazards) {
    assert.ok(isLevel10SkyHazardKind(h.kind), `unexpected sky hazard ${h.kind}`);
  }

  // Group sky hazards by row z
  const rows = new Map<number, typeof skyHazards>();
  for (const h of skyHazards) {
    const list = rows.get(h.z) ?? [];
    list.push(h);
    rows.set(h.z, list);
  }

  const allLanes: LaneIndex[] = [-1, 0, 1];
  const allAlts: AltitudeBand[] = [0, 1, 2];

  // Every row must leave open cells & must NOT block all 3 lanes on the same altitude
  for (const [z, row] of rows.entries()) {
    const blockedCells = new Set(row.map((h) => `${h.lane}:${h.altitude ?? 1}`));
    assert.ok(blockedCells.size < 9, `row at z=${z} blocked all 9 airspace cells`);

    // Must always keep at least one lane completely open at >=1 altitude AND at least 4 open cells
    assert.ok(9 - blockedCells.size >= 4, `row at z=${z} overly constricted`);
    for (const alt of allAlts) {
      const blockedLanesAtAlt = allLanes.filter((l) => blockedCells.has(`${l}:${alt}`)).length;
      assert.ok(blockedLanesAtAlt < 3, `row at z=${z} alt=${alt} blocked all 3 lanes`);
    }

    // Gust push corridor remains unobstructed, and gusts never pair with hanging_icicles during telegraph
    for (const cw of crosswinds) {
      assert.ok(
        z < cw.pushAtZ - 20 || z > cw.pushAtZ + 38,
        `sky hazard at z=${z} collides with gust push recovery zone [${cw.pushAtZ - 20}, ${cw.pushAtZ + 38}]`,
      );
      if (z >= cw.telegraphStartZ && z < cw.pushAtZ - 20) {
        assert.ok(
          row.every((h) => h.kind !== 'hanging_icicles'),
          `gust telegraph at z=${z} must not pair with hanging_icicles`,
        );
      }
    }
  }

  // Reachable 1-step path verification across every consecutive sky row
  const sortedZs = Array.from(rows.keys()).sort((a, b) => a - b);
  let reachable = new Set<string>(['0:1', '-1:1', '1:1', '0:2', '0:0']);
  for (const z of sortedZs) {
    const row = rows.get(z)!;
    const blocked = new Set(row.map((h) => `${h.lane}:${h.altitude ?? 1}`));

    // Account for any crosswind push between previous row and current row
    const activePush = crosswinds.find((cw) => cw.pushAtZ <= z && cw.pushAtZ > z - 55);
    const nextReachable = new Set<string>();
    for (const key of reachable) {
      const [lStr, aStr] = key.split(':');
      let baseLane = Number(lStr) as LaneIndex;
      const baseAlt = Number(aStr) as AltitudeBand;
      if (activePush) {
        baseLane = applyCrosswindLanePush(baseLane, activePush.direction);
      }
      for (const l of allLanes) {
        for (const a of allAlts) {
          if (Math.abs(l - baseLane) <= 1 && Math.abs(a - baseAlt) <= 1) {
            const targetKey = `${l}:${a}`;
            if (!blocked.has(targetKey)) {
              nextReachable.add(targetKey);
            }
          }
        }
      }
    }
    assert.ok(nextReachable.size > 0, `no fairly reachable safe path at sky row z=${z}`);
    reachable = nextReachable;
  }

  // Aurora Finish relaxes hazard density and ends with a clear celebratory gift ribbon
  const flightHazards = skyHazards.filter((h) => h.z < LEVEL10_AURORA_START_DISTANCE);
  const auroraHazards = skyHazards.filter((h) => h.z >= LEVEL10_AURORA_START_DISTANCE);
  const flightDensityPer100m =
    flightHazards.length / ((LEVEL10_AURORA_START_DISTANCE - LEVEL10_FLIGHT_START_DISTANCE) / 100);
  const auroraDensityPer100m =
    auroraHazards.length / ((LEVEL10_FINISH_DISTANCE - LEVEL10_AURORA_START_DISTANCE) / 100);
  assert.ok(
    auroraDensityPer100m < flightDensityPer100m * 0.5,
    `Aurora finish density (${auroraDensityPer100m.toFixed(2)}) must drop well below flight density (${flightDensityPer100m.toFixed(2)})`,
  );

  // Gifts must never overlap sky hazard hitboxes
  for (const g of skyGifts) {
    for (const h of skyHazards) {
      if (h.lane === g.lane && (h.altitude ?? 1) === (g.altitude ?? 1)) {
        assert.ok(
          Math.abs(h.z - g.z) >= 8,
          `sky gift at z=${g.z} too close to hazard at z=${h.z}`,
        );
      }
    }
  }
});
