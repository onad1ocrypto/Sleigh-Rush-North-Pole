import {
  type AltitudeBand,
  type CourseItem,
  GAME_CONFIG,
  type HazardKind,
  type LaneIndex,
  type Level10Phase,
  createSeededRng,
  isFullWidthHazard,
} from './gameCore';
import {
  type Level4CrosswindZone,
  type Level4WindSample,
  applyCrosswindLanePush,
  doesLevel4ItemCollide,
  isLevel4HazardKind,
  sampleLevel4CrosswindAt,
} from './level4Core';

export type Level10CrosswindZone = Level4CrosswindZone;
export type Level10WindSample = Level4WindSample;

export { applyCrosswindLanePush };

export const LEVEL10_CONFIG = {
  RUN_DURATION_MS: 90_000, // ~90s Final Aurora Delivery (15s Escape + 60s Flight + 15s Aurora Finish)
  GROUND_LANE_WIDTH: GAME_CONFIG.LANE_WIDTH, // Exact 3.3m lane spacing matching ground entities
  FLIGHT_LANE_WIDTH: 3.6, // Exact 3.6m aerial lane spacing matching sky hazards
  BASE_SPEED: 20.5, // m/s opening on snowy blizzard Level 9 road
  CREST_SPEED: 29.8, // m/s cresting the launch ramp at t = 15s
  MAX_FLIGHT_SPEED: 37.2, // Capped peak pace (same top speed already introduced in Level 9)
  ASCENT_DURATION_SEC: 15.0, // ~15s Escape ground road -> launch ramp lip
  TAKEOFF_DURATION_SEC: 1.7, // Smooth ground-to-air transition arc into sky flight
  FLIGHT_END_SEC: 75.0, // ~60s Final Flight ends at t = 75s, leaving 15s for Aurora Finish
  ALTITUDE_OFFSETS: [-2.8, 0.0, 2.8] as readonly [number, number, number],
  CRUISE_ALTITUDE_Y: 28.0,
  COLLISION_HALF_DEPTH_CLOUD: 0.74,
  COLLISION_HALF_DEPTH_ICICLES: 0.68,
  COLLISION_HALF_DEPTH_FLOATING_GIFT: 2.25,
} as const;

export function level10AltitudeToOffsetY(altitude: AltitudeBand): number {
  return LEVEL10_CONFIG.ALTITUDE_OFFSETS[altitude];
}

/**
 * Smooth, graduated speed curve (m/s) across all 90 seconds of Level 10:
 * - 0..15s (Escape + ramp): ramps gently from 20.5 -> 29.8 m/s so ground jumps/ducks read clearly
 * - 15..75s (Final Flight): ramps gradually from 29.8 -> 37.2 m/s (never sudden spikes)
 * - 75..90s (Aurora Finish): steady 37.2 m/s glide through the final gift trail & NETLIFY Gate
 */
export function level10SpeedAtSeconds(tSec: number): number {
  const durationSec = LEVEL10_CONFIG.RUN_DURATION_MS / 1000;
  const t = Math.max(0, Math.min(durationSec, tSec));
  const tCrest = LEVEL10_CONFIG.ASCENT_DURATION_SEC;
  const tAurora = LEVEL10_CONFIG.FLIGHT_END_SEC;

  if (t <= tCrest) {
    const u = t / tCrest;
    return LEVEL10_CONFIG.BASE_SPEED + (LEVEL10_CONFIG.CREST_SPEED - LEVEL10_CONFIG.BASE_SPEED) * u;
  }

  if (t <= tAurora) {
    const u = (t - tCrest) / (tAurora - tCrest);
    return (
      LEVEL10_CONFIG.CREST_SPEED +
      (LEVEL10_CONFIG.MAX_FLIGHT_SPEED - LEVEL10_CONFIG.CREST_SPEED) * u
    );
  }

  return LEVEL10_CONFIG.MAX_FLIGHT_SPEED;
}

/**
 * Exact closed-form integral of level10SpeedAtSeconds(t) from 0 to tSec (meters).
 * Guarantees identical deterministic distance <-> time mapping on server and client.
 */
export function level10DistanceAtSeconds(tSec: number): number {
  const durationSec = LEVEL10_CONFIG.RUN_DURATION_MS / 1000;
  const t = Math.max(0, Math.min(durationSec, tSec));
  const tCrest = LEVEL10_CONFIG.ASCENT_DURATION_SEC;
  const tAurora = LEVEL10_CONFIG.FLIGHT_END_SEC;
  const v0 = LEVEL10_CONFIG.BASE_SPEED;
  const vCrest = LEVEL10_CONFIG.CREST_SPEED;
  const vMax = LEVEL10_CONFIG.MAX_FLIGHT_SPEED;

  if (t <= tCrest) {
    const accel = (vCrest - v0) / tCrest;
    return v0 * t + 0.5 * accel * t * t;
  }

  const dCrest = 0.5 * (v0 + vCrest) * tCrest;
  if (t <= tAurora) {
    const dt = t - tCrest;
    const flightAccel = (vMax - vCrest) / (tAurora - tCrest);
    return dCrest + vCrest * dt + 0.5 * flightAccel * dt * dt;
  }

  const dAurora = dCrest + 0.5 * (vCrest + vMax) * (tAurora - tCrest);
  return dAurora + vMax * (t - tAurora);
}

export const LEVEL10_RAMP_LIP_DISTANCE = level10DistanceAtSeconds(
  LEVEL10_CONFIG.ASCENT_DURATION_SEC,
);
export const LEVEL10_FLIGHT_START_DISTANCE = level10DistanceAtSeconds(
  LEVEL10_CONFIG.ASCENT_DURATION_SEC + LEVEL10_CONFIG.TAKEOFF_DURATION_SEC,
);
export const LEVEL10_AURORA_START_DISTANCE = level10DistanceAtSeconds(
  LEVEL10_CONFIG.FLIGHT_END_SEC,
);
export const LEVEL10_FINISH_DISTANCE = level10DistanceAtSeconds(
  LEVEL10_CONFIG.RUN_DURATION_MS / 1000,
);
export const LEVEL10_RAMP_APPROACH_START = LEVEL10_RAMP_LIP_DISTANCE - 52;

export function level10LaneToWorldX(lane: LaneIndex, distance: number): number {
  const blend = Math.max(
    0,
    Math.min(
      1,
      (distance - (LEVEL10_RAMP_LIP_DISTANCE - 10)) /
        (LEVEL10_FLIGHT_START_DISTANCE - (LEVEL10_RAMP_LIP_DISTANCE - 10)),
    ),
  );
  const width =
    LEVEL10_CONFIG.GROUND_LANE_WIDTH +
    (LEVEL10_CONFIG.FLIGHT_LANE_WIDTH - LEVEL10_CONFIG.GROUND_LANE_WIDTH) * blend;
  return lane * width;
}

/**
 * Continuous world Y elevation leaving the blizzard village escape road (0..rampStart),
 * climbing smoothly up the snow-timber launch ramp (rampStart..lipZ), and arcing into
 * Final Flight cruise altitude (y = 28m).
 */
export function level10PathElevationAt(distance: number): { y: number; pitchRad: number } {
  const lipZ = LEVEL10_RAMP_LIP_DISTANCE;
  const flightZ = LEVEL10_FLIGHT_START_DISTANCE;
  const rampStart = LEVEL10_RAMP_APPROACH_START;

  if (distance <= 0) {
    return { y: 0, pitchRad: 0.02 };
  }

  // Phase 1a: Blizzard Escape road (0..rampStart) rising gently y = 0..6.4m (~1.1 deg)
  // Kept gentle so fallen_pine jumps & ground hazards remain 100% readable
  if (distance < rampStart) {
    const u = distance / rampStart;
    const baseSlope = 6.4 / rampStart;
    const y = u * 6.4;
    return { y, pitchRad: Math.atan(baseSlope) };
  }

  // Phase 1b: Smooth launch ramp (rampStart..lipZ) climbing y = 6.4m..19.2m
  if (distance <= lipZ) {
    const span = lipZ - rampStart;
    const u = (distance - rampStart) / span;
    const y = 6.4 + 12.8 * (0.42 * u + 0.58 * u * u);
    const dyDz = (12.8 * (0.42 + 1.16 * u)) / span;
    return { y, pitchRad: Math.atan(dyDz) };
  }

  // Phase 1c -> 2: Smooth takeoff arc from ramp lip (y=19.2m) to Final Flight cruise (y=28.0m)
  if (distance < flightZ) {
    const span = flightZ - lipZ;
    const u = (distance - lipZ) / span;
    const smooth = 1 - Math.pow(1 - u, 2.35);
    const y = 19.2 + (LEVEL10_CONFIG.CRUISE_ALTITUDE_Y - 19.2) * smooth;
    const dyDz = ((LEVEL10_CONFIG.CRUISE_ALTITUDE_Y - 19.2) * 2.35 * Math.pow(1 - u, 1.35)) / span;
    return { y, pitchRad: Math.atan(dyDz) };
  }

  return { y: LEVEL10_CONFIG.CRUISE_ALTITUDE_Y, pitchRad: 0 };
}

export function level10PhaseAtDistance(distance: number): Level10Phase {
  if (distance < LEVEL10_RAMP_LIP_DISTANCE) return 'escape';
  if (distance < LEVEL10_FLIGHT_START_DISTANCE) return 'takeoff';
  if (distance >= LEVEL10_FINISH_DISTANCE - 48) return 'finish';
  if (distance >= LEVEL10_AURORA_START_DISTANCE) return 'aurora';
  return 'flight';
}

export function isLevel10SkyHazardKind(
  kind: CourseItem['kind'],
): kind is 'cloud_bank' | 'hanging_icicles' {
  return isLevel4HazardKind(kind);
}

export function doesLevel10ItemCollide(
  item: CourseItem,
  playerLane: LaneIndex,
  playerAltitude: AltitudeBand,
  isAirborne: boolean,
): boolean {
  return doesLevel4ItemCollide(item, playerLane, playerAltitude, isAirborne);
}

/**
 * Deterministically schedules varied, fair left/right crosswind gusts across Level 10's
 * ~60-second Final Flight section:
 * - Begins ~210m into flight so players settle smoothly after the Escape ramp takeoff.
 * - Displays ~68m (~1.9-2.2s) of clear visual wind telegraph ribbons before each 1-lane push.
 * - Stops completely well before LEVEL10_AURORA_START_DISTANCE so the Aurora Finish phase
 *   is serene, joyful, and uninterrupted.
 */
export function generateLevel10Crosswinds(seed: number): Level10CrosswindZone[] {
  const rng = createSeededRng((seed ^ 0x10a10f) >>> 0);
  const zones: Level10CrosswindZone[] = [];

  const firstPushZ = Math.round(LEVEL10_FLIGHT_START_DISTANCE + 210);
  const lastAllowedPushZ = Math.round(LEVEL10_AURORA_START_DISTANCE - 95);
  let nextPushZ = firstPushZ;
  let dir: -1 | 1 = rng() < 0.5 ? -1 : 1;
  let id = 1;

  while (nextPushZ <= lastAllowedPushZ) {
    const activeStartZ = nextPushZ - 14;
    const telegraphStartZ = activeStartZ - 68;
    const activeEndZ = nextPushZ + 44;

    zones.push({
      id: id++,
      direction: dir,
      telegraphStartZ,
      activeStartZ,
      pushAtZ: nextPushZ,
      activeEndZ,
    });

    // Alternates frequently so players can counter-steer naturally without getting pinned
    dir = rng() < 0.76 ? (dir === 1 ? -1 : 1) : dir;
    const progress = (nextPushZ - firstPushZ) / Math.max(1, lastAllowedPushZ - firstPushZ);
    // Graduated cadence: ~215m early flight -> ~170m peak late flight
    const spacing = 215 - progress * 45 + (rng() - 0.5) * 18;
    nextPushZ = Math.round(nextPushZ + spacing);
  }

  return zones;
}

export function sampleLevel10CrosswindAt(
  zones: readonly Level10CrosswindZone[],
  distance: number,
): Level10WindSample {
  return sampleLevel4CrosswindAt(zones, distance);
}

/**
 * Deterministically generates the complete ~90-second Level 10 ("Final Aurora Delivery") course:
 * 1. Escape (~15s, 0..377.25m):
 *    - Ground road hazards strictly reuse Level 1's 5 mechanics (`snowman`, `pine_branch`,
 *      `snowdrift`, `ice_patch`, `fallen_pine`).
 *    - Guarantees safe clear approach to the launch ramp and NEVER places `fallen_pine`
 *      at or right before takeoff (`fallen_pine` z <= LEVEL10_RAMP_APPROACH_START - 56).
 *    - Places ramp-guiding gifts leading up the ramp + celebratory takeoff apex arc.
 * 2. Final Flight (~60s, ~428.8m..2387.25m):
 *    - Graduated highest-challenge aerial patterns combining `cloud_bank`, `hanging_icicles`,
 *      and crosswind gusts (`generateLevel10Crosswinds`).
 *    - Always preserves a 1-step reachable safe `(lane, altitude)` corridor, never closes all
 *      lanes/altitudes simultaneously, protects gust corridors (`>= 38m` clear), and avoids
 *      pairing gusts with overhead icicle traps.
 * 3. Aurora Finish (~15s, 2387.25m..2945.25m):
 *    - Crosswinds stop; obstacle density drops sharply; grand celebratory gift ribbon leads
 *      through the carved-ice NETLIFY Aurora Finish Gate.
 */
export function generateLevel10Course(seed: number): CourseItem[] {
  const rng = createSeededRng((seed ^ 0x10c0de) >>> 0);
  const crosswinds = generateLevel10Crosswinds(seed);
  const items: CourseItem[] = [];
  let nextId = 1;

  // =========================================================================
  // PHASE 1: ESCAPE (~15s Ground Blizzard Road -> Launch Ramp Takeoff)
  // =========================================================================
  for (let i = 0; i < 3; i++) {
    items.push({
      id: nextId++,
      kind: 'gift',
      lane: 0,
      z: 28 + i * 10,
      colorIndex: i % 4,
    });
  }

  const escapeMaxHazardZ = Math.round(LEVEL10_RAMP_APPROACH_START - 24);
  const fallenPineMaxZ = Math.round(LEVEL10_RAMP_APPROACH_START - 56);
  const allLanes: LaneIndex[] = [-1, 0, 1];
  const outerLanes: LaneIndex[] = [-1, 1];
  const groundPool: HazardKind[] = ['snowman', 'snowdrift', 'ice_patch', 'pine_branch'];
  const groundNoBranch: HazardKind[] = ['snowman', 'snowdrift', 'ice_patch'];

  let groundSafeLane: LaneIndex = 0;
  let groundRow = 0;
  let placedEscapeFallenPine = false;
  let gz = 70;

  while (gz <= escapeMaxHazardZ) {
    // Guarantee a memorable jumpable fallen_pine mid-Escape, far away from the takeoff ramp!
    if (
      !placedEscapeFallenPine &&
      groundRow >= 3 &&
      gz >= 152 &&
      gz <= fallenPineMaxZ
    ) {
      const pineZ = Math.round((gz + 8) * 10) / 10;
      if (pineZ <= fallenPineMaxZ) {
        items.push({
          id: nextId++,
          kind: 'fallen_pine',
          lane: 0,
          z: pineZ,
          colorIndex: groundRow % 4,
        });
        items.push({
          id: nextId++,
          kind: 'golden_gift',
          lane: groundSafeLane,
          z: Math.round((pineZ + 12.5) * 10) / 10,
          colorIndex: groundRow % 4,
        });
        placedEscapeFallenPine = true;
        groundRow += 1;
        gz = pineZ + 32;
        continue;
      }
    }

    const reachable = allLanes.filter((l) => Math.abs(l - groundSafeLane) <= 1);
    groundSafeLane = reachable[Math.floor(rng() * reachable.length)];
    // Guide final ground row back toward center/adjacent before the straight ramp entry
    if (gz > escapeMaxHazardZ - 28) {
      groundSafeLane = 0;
    }

    const blockedCount = groundRow === 0 ? 1 : rng() < 0.62 ? 2 : 1;
    const candLanes = allLanes.filter((l) => l !== groundSafeLane);
    if (rng() < 0.5) candLanes.reverse();
    const chosen = candLanes.slice(0, blockedCount);

    let usedBranch = false;
    for (const lane of chosen) {
      let kind: HazardKind;
      if (groundRow === 0) {
        kind = 'snowman';
      } else if (groundRow === 1 && outerLanes.includes(lane)) {
        kind = 'pine_branch';
      } else if (groundRow === 2 && !outerLanes.includes(lane)) {
        kind = 'snowdrift';
      } else if (outerLanes.includes(lane) && !usedBranch) {
        kind = groundPool[Math.floor(rng() * groundPool.length)];
      } else {
        kind = groundNoBranch[Math.floor(rng() * groundNoBranch.length)];
      }
      if (kind === 'pine_branch') usedBranch = true;

      items.push({
        id: nextId++,
        kind,
        lane,
        z: Math.round(gz * 10) / 10,
        colorIndex: Math.floor(rng() * 4),
      });
    }

    if (rng() < 0.85) {
      items.push({
        id: nextId++,
        kind: groundRow % 4 === 3 ? 'golden_gift' : 'gift',
        lane: groundSafeLane,
        z: Math.round((gz + 3.2) * 10) / 10,
        colorIndex: groundRow % 4,
      });
    }

    groundRow += 1;
    gz += 24.5 + (rng() - 0.5) * 2.5;
  }

  // Clean obstacle-free ramp approach & climb gifts guiding onto launch ramp -> takeoff apex
  const rampGifts: Array<{ z: number; lane: LaneIndex; golden?: boolean }> = [
    { z: Math.round(LEVEL10_RAMP_APPROACH_START - 12), lane: 0 },
    { z: Math.round(LEVEL10_RAMP_APPROACH_START + 6), lane: 0 },
    { z: Math.round(LEVEL10_RAMP_APPROACH_START + 22), lane: 0 },
    { z: Math.round(LEVEL10_RAMP_APPROACH_START + 38), lane: 0, golden: true },
  ];
  for (const rg of rampGifts) {
    items.push({
      id: nextId++,
      kind: rg.golden ? 'golden_gift' : 'gift',
      lane: rg.lane,
      z: rg.z,
      colorIndex: nextId % 4,
    });
  }

  // Celebratory takeoff apex arc (airborne gifts immediately after leaving ramp lip)
  const apexBase = Math.round(LEVEL10_RAMP_LIP_DISTANCE + 17);
  const apexArc: Array<{ dz: number; alt: AltitudeBand; golden?: boolean }> = [
    { dz: 0, alt: 1 },
    { dz: 14, alt: 2, golden: true },
    { dz: 28, alt: 1 },
  ];
  for (const a of apexArc) {
    items.push({
      id: nextId++,
      kind: a.golden ? 'golden_gift' : 'gift',
      lane: 0,
      altitude: a.alt,
      z: apexBase + a.dz,
      colorIndex: nextId % 4,
    });
  }

  // =========================================================================
  // PHASE 2 & 3: FINAL FLIGHT (~60s) -> AURORA FINISH (~15s)
  // =========================================================================
  let z = Math.round(LEVEL10_FLIGHT_START_DISTANCE + 56);
  const maxSkyHazardZ = Math.round(LEVEL10_FINISH_DISTANCE - 165); // Last ~4.5s completely clear for final gift parade
  const allAltitudes: AltitudeBand[] = [0, 1, 2];

  let safeLane: LaneIndex = 0;
  let safeAlt: AltitudeBand = 1;
  let rowIndex = 0;

  const placedSkyHazards: Array<{ kind: HazardKind; lane: LaneIndex; altitude: AltitudeBand; z: number }> = [];
  const pendingSkyGifts: Array<{
    kind: 'gift' | 'golden_gift';
    lane: LaneIndex;
    altitude: AltitudeBand;
    z: number;
    colorIndex: number;
  }> = [];

  while (z < maxSkyHazardZ) {
    const inAurora = z >= LEVEL10_AURORA_START_DISTANCE;
    const flightProgress = Math.min(
      1,
      Math.max(
        0,
        (z - LEVEL10_FLIGHT_START_DISTANCE) /
          Math.max(1, LEVEL10_AURORA_START_DISTANCE - LEVEL10_FLIGHT_START_DISTANCE),
      ),
    );

    // Clear corridor around active crosswind gust push + recovery ribbon in drifted lane
    const nearGustPush = crosswinds.find(
      (cw) => z >= cw.pushAtZ - 22 && z <= cw.pushAtZ + 40,
    );
    if (nearGustPush) {
      const shiftedLane = applyCrosswindLanePush(safeLane, nearGustPush.direction);
      const ribbonZ = Math.round((nearGustPush.pushAtZ + 12) * 10) / 10;
      const altWave: AltitudeBand[] =
        safeAlt === 0 ? [0, 1, 0] : safeAlt === 2 ? [2, 1, 2] : [1, 2, 1];
      for (let i = 0; i < 3; i++) {
        const presentZ = Math.round((ribbonZ + i * 10.5) * 10) / 10;
        if (presentZ < maxSkyHazardZ - 8) {
          pendingSkyGifts.push({
            kind: i === 1 ? 'golden_gift' : 'gift',
            lane: shiftedLane,
            altitude: altWave[i],
            z: presentZ,
            colorIndex: (rowIndex + i) % 4,
          });
        }
      }
      safeLane = shiftedLane;
      safeAlt = altWave[2];
      z = Math.round(nearGustPush.pushAtZ + 52);
      rowIndex += 1;
      continue;
    }

    // Graduated rhythm:
    // - Flight opens cleanly (40m) then tightens smoothly to peak finale (~31.5m)
    // - Aurora Finish immediately relaxes density (~52m spacing) to reward the player
    const rowSpacing = inAurora
      ? 52 + (rng() - 0.5) * 3.0
      : 40.5 - flightProgress * 9.0 + (rng() - 0.5) * 2.2;

    const prevSafeLane = safeLane;
    const prevSafeAlt = safeAlt;

    // Advance safe corridor by AT MOST 1 step along 1 axis so every row stays fairly reachable
    if (rowIndex > 0) {
      if (rng() < 0.52) {
        const nextLanes = allLanes.filter((l) => Math.abs(l - safeLane) <= 1);
        safeLane = nextLanes[Math.floor(rng() * nextLanes.length)];
      } else {
        const nextAlts = allAltitudes.filter((a) => Math.abs(a - safeAlt) <= 1);
        safeAlt = nextAlts[Math.floor(rng() * nextAlts.length)];
      }
    }

    // Check if approaching a gust telegraph window; never pair gusts with tricky icicle traps!
    const upcomingGust = crosswinds.find(
      (cw) => z >= cw.telegraphStartZ && z < cw.pushAtZ - 22,
    );
    const protectedLanes = new Set<LaneIndex>([safeLane]);
    if (upcomingGust) {
      protectedLanes.add(applyCrosswindLanePush(safeLane, upcomingGust.direction));
    }

    const rowHazards: Array<{ kind: HazardKind; lane: LaneIndex; altitude: AltitudeBand }> = [];
    const usedLanes = new Set<LaneIndex>();

    if (rowIndex === 0) {
      // Gentle first sky encounter after Escape takeoff
      safeLane = 1;
      safeAlt = 1;
      rowHazards.push({ kind: 'cloud_bank', lane: 0, altitude: 1 });
      usedLanes.add(0);
    } else if (rowIndex === 1 && !upcomingGust) {
      safeLane = 1;
      safeAlt = 0;
      rowHazards.push({ kind: 'hanging_icicles', lane: 1, altitude: 2 });
      usedLanes.add(1);
    } else if (rowIndex === 2 && !upcomingGust) {
      safeLane = 0;
      safeAlt = 0;
      rowHazards.push({ kind: 'hanging_icicles', lane: 0, altitude: 2 });
      rowHazards.push({ kind: 'cloud_bank', lane: -1, altitude: 1 });
      usedLanes.add(0);
      usedLanes.add(-1);
    } else {
      // Graduated challenge curve:
      // - Under gust telegraph: strictly 1 cloud_bank outside protected lanes (never icicle curtains!)
      // - Early flight (< 20%): 1-2 hazards
      // - Mid-to-peak flight (20%..100%): mostly 2 lanes + layered extra altitude block (up to 3 total hazards,
      //   ALWAYS leaving >= 1 full open lane OR multiple open cells, and keeping (safeLane, safeAlt) clear!)
      // - Aurora Finish: relaxes cleanly to 1 breathable scenic gate
      const desiredTotal = upcomingGust
        ? 1
        : inAurora
          ? 1
          : flightProgress < 0.2
            ? rng() < 0.65
              ? 2
              : 1
            : flightProgress > 0.38 && rng() < 0.42
              ? 3
              : 2;

      // Overhead hanging icicle curtains over safe LOW/MID paths when no gust is active
      if (!upcomingGust && safeAlt <= 1 && rng() < (inAurora ? 0.25 : 0.58)) {
        const icicleAlt: AltitudeBand = safeAlt === 0 ? (rng() < 0.7 ? 2 : 1) : 2;
        rowHazards.push({ kind: 'hanging_icicles', lane: safeLane, altitude: icicleAlt });
        usedLanes.add(safeLane);
      }

      // Guarantee at least one completely open escape lane when NOT blocking all 3 lanes
      const blockedOtherLanesTarget = Math.min(2, desiredTotal);
      let attempts = 0;
      while (rowHazards.length < blockedOtherLanesTarget && attempts < 20) {
        attempts += 1;
        const candidateLanes = allLanes.filter(
          (l) => !usedLanes.has(l) && (!upcomingGust || !protectedLanes.has(l)),
        );
        if (candidateLanes.length === 0) break;
        const lane = candidateLanes[Math.floor(rng() * candidateLanes.length)];

        // Never use icicles while a gust is telegraphing
        const kind: HazardKind = upcomingGust
          ? 'cloud_bank'
          : rng() < 0.54
            ? 'cloud_bank'
            : 'hanging_icicles';
        const candidateAlts: AltitudeBand[] =
          kind === 'hanging_icicles' ? [1, 2] : allAltitudes;
        const validAlts = candidateAlts.filter((a) => !(lane === safeLane && a === safeAlt));
        if (validAlts.length === 0) continue;

        const altitude = validAlts[Math.floor(rng() * validAlts.length)];
        usedLanes.add(lane);
        rowHazards.push({ kind, lane, altitude });
      }

      // For peak 3-hazard rows (when >1 lane already has an item and not inAurora / not gusting):
      // stack a second altitude obstacle in one of the ALREADY-USED non-safe lanes (never blocking all 3 lanes on a single altitude!),
      // OR place a cloud_bank at a distinct non-safe altitude so >= 1 lane + safe cell always remain navigable.
      if (!upcomingGust && !inAurora && rowHazards.length < desiredTotal) {
        const occupiedNonSafeLanes = Array.from(usedLanes).filter((l) => l !== safeLane);
        for (const lane of occupiedNonSafeLanes) {
          if (rowHazards.length >= desiredTotal) break;
          const usedAltsInLane = new Set(
            rowHazards.filter((h) => h.lane === lane).map((h) => h.altitude),
          );
          const extraAlt = allAltitudes.find((a) => !usedAltsInLane.has(a));
          if (extraAlt !== undefined) {
            rowHazards.push({
              kind: extraAlt === 2 ? 'hanging_icicles' : 'cloud_bank',
              lane,
              altitude: extraAlt,
            });
          }
        }
      }
    }

    const rowZ = Math.round(z * 10) / 10;
    for (const h of rowHazards) {
      placedSkyHazards.push({ kind: h.kind, lane: h.lane, altitude: h.altitude, z: rowZ });
      items.push({
        id: nextId++,
        kind: h.kind,
        lane: h.lane,
        altitude: h.altitude,
        z: rowZ,
        colorIndex: Math.floor(rng() * 4),
      });
    }

    // Multi-altitude airborne present arcs strictly along reachable safe cells
    if (rng() < 0.9) {
      const safeLaneHasHazard = rowHazards.some((h) => h.lane === safeLane);
      const isVerticalShift = prevSafeAlt !== safeAlt && prevSafeLane === safeLane;
      const isLaneShift = prevSafeLane !== safeLane && prevSafeAlt === safeAlt;

      if (!safeLaneHasHazard && (inAurora || flightProgress > 0.08) && rng() < 0.34) {
        const crestAlt: AltitudeBand =
          safeAlt < 2 ? ((safeAlt + 1) as AltitudeBand) : ((safeAlt - 1) as AltitudeBand);
        const swoopPts: Array<{ dz: number; alt: AltitudeBand; golden?: boolean }> = [
          { dz: -9.5, alt: safeAlt },
          { dz: 0, alt: crestAlt, golden: true },
          { dz: 9.5, alt: safeAlt },
        ];
        for (let g = 0; g < swoopPts.length; g++) {
          const itemZ = Math.round((rowZ + swoopPts[g].dz) * 10) / 10;
          if (itemZ > LEVEL10_FLIGHT_START_DISTANCE + 24 && itemZ < maxSkyHazardZ + 12) {
            pendingSkyGifts.push({
              kind: swoopPts[g].golden ? 'golden_gift' : 'gift',
              lane: safeLane,
              altitude: swoopPts[g].alt,
              z: itemZ,
              colorIndex: (rowIndex + g) % 4,
            });
          }
        }
      } else if (isVerticalShift) {
        const arcPts: Array<{ dz: number; alt: AltitudeBand }> = [
          { dz: -10, alt: prevSafeAlt },
          { dz: 0, alt: safeAlt },
          { dz: 10, alt: safeAlt },
        ];
        for (let g = 0; g < arcPts.length; g++) {
          const itemZ = Math.round((rowZ + arcPts[g].dz) * 10) / 10;
          if (itemZ > LEVEL10_FLIGHT_START_DISTANCE + 24 && itemZ < maxSkyHazardZ + 12) {
            pendingSkyGifts.push({
              kind: 'gift',
              lane: safeLane,
              altitude: arcPts[g].alt,
              z: itemZ,
              colorIndex: (rowIndex + g) % 4,
            });
          }
        }
      } else if (isLaneShift) {
        const arcPts: Array<{ dz: number; lane: LaneIndex }> = [
          { dz: -10, lane: prevSafeLane },
          { dz: 0, lane: safeLane },
          { dz: 10, lane: safeLane },
        ];
        for (let g = 0; g < arcPts.length; g++) {
          const itemZ = Math.round((rowZ + arcPts[g].dz) * 10) / 10;
          if (itemZ > LEVEL10_FLIGHT_START_DISTANCE + 24 && itemZ < maxSkyHazardZ + 12) {
            pendingSkyGifts.push({
              kind: 'gift',
              lane: arcPts[g].lane,
              altitude: safeAlt,
              z: itemZ,
              colorIndex: (rowIndex + g) % 4,
            });
          }
        }
      } else {
        const offsets = [-9, 0, 9];
        for (let g = 0; g < offsets.length; g++) {
          const itemZ = Math.round((rowZ + offsets[g]) * 10) / 10;
          if (itemZ > LEVEL10_FLIGHT_START_DISTANCE + 24 && itemZ < maxSkyHazardZ + 12) {
            pendingSkyGifts.push({
              kind: 'gift',
              lane: safeLane,
              altitude: safeAlt,
              z: itemZ,
              colorIndex: (rowIndex + g) % 4,
            });
          }
        }
      }
    }

    rowIndex += 1;
    z += rowSpacing;
  }

  // Strict hitbox-separation filter so gifts NEVER spawn inside cloud_bank or hanging_icicles
  for (const g of pendingSkyGifts) {
    const conflictsWithHazard = placedSkyHazards.some((h) => {
      if (h.lane !== g.lane) return false;
      const dz = Math.abs(h.z - g.z);
      if (h.altitude === g.altitude) return dz < 18;
      if (h.kind === 'cloud_bank' && Math.abs(h.altitude - g.altitude) === 1) return dz < 4;
      return false;
    });
    if (!conflictsWithHazard) {
      items.push({
        id: nextId++,
        kind: g.kind,
        lane: g.lane,
        altitude: g.altitude,
        z: g.z,
        colorIndex: g.colorIndex,
      });
    }
  }

  // =========================================================================
  // FINAL CELEBRATORY AURORA GIFT TRAIL -> CARVED-ICE NETLIFY FINISH GATE
  // =========================================================================
  const finishLeadStart = LEVEL10_FINISH_DISTANCE - 118;
  const finishArcAlts: AltitudeBand[] = [0, 1, 2, 1, 0, 1, 2, 1];
  for (let i = 0; i < finishArcAlts.length; i++) {
    items.push({
      id: nextId++,
      kind: i === 2 || i === 6 || i === finishArcAlts.length - 1 ? 'golden_gift' : 'gift',
      lane: 0,
      altitude: finishArcAlts[i],
      z: Math.round((finishLeadStart + i * 14.5) * 10) / 10,
      colorIndex: i % 4,
    });
  }

  items.sort((a, b) => a.z - b.z || a.id - b.id);
  return items;
}

export function isLevel10GroundHazard(item: CourseItem): boolean {
  return (
    item.z < LEVEL10_RAMP_LIP_DISTANCE &&
    !isLevel10SkyHazardKind(item.kind) &&
    item.kind !== 'gift' &&
    item.kind !== 'golden_gift' &&
    (isFullWidthHazard(item.kind) ||
      item.kind === 'snowman' ||
      item.kind === 'pine_branch' ||
      item.kind === 'snowdrift' ||
      item.kind === 'ice_patch')
  );
}
