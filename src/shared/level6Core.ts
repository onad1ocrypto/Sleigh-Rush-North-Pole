import {
  type AltitudeBand,
  type CourseItem,
  type HazardKind,
  type LaneIndex,
  type Level6Phase,
  createSeededRng,
} from './gameCore';
import {
  type Level4CrosswindZone,
  type Level4WindSample,
  applyCrosswindLanePush,
  doesLevel4ItemCollide,
  isLevel4HazardKind,
  sampleLevel4CrosswindAt,
} from './level4Core';

export type Level6CrosswindZone = Level4CrosswindZone;
export type Level6WindSample = Level4WindSample;

export { applyCrosswindLanePush };

export const LEVEL6_CONFIG = {
  RUN_DURATION_MS: 75_000, // ~75s Storm Flight -> Calm Aurora finale
  LANE_WIDTH: 3.6, // Exact Level 2/4 flight lane width matching the 11.4m snow road deck
  BASE_SPEED: 20.5, // m/s leaving the snowy North Pole village road
  CREST_SPEED: 29.5, // m/s cresting the launch ramp
  MAX_FLIGHT_SPEED: 35.8, // Fair top speed: tension comes from varied gusts & layered clouds/icicles
  ASCENT_DURATION_SEC: 6.4, // Brief smooth village road -> launch ramp climb into flight
  TAKEOFF_DURATION_SEC: 1.7, // Smooth upward takeoff arc into storm sky
  ALTITUDE_OFFSETS: [-2.8, 0.0, 2.8] as readonly [number, number, number],
  CRUISE_ALTITUDE_Y: 28.0,
  COLLISION_HALF_DEPTH_CLOUD: 0.74,
  COLLISION_HALF_DEPTH_ICICLES: 0.68,
  COLLISION_HALF_DEPTH_FLOATING_GIFT: 2.25,
} as const;

export function level6LaneToWorldX(lane: LaneIndex): number {
  return lane * LEVEL6_CONFIG.LANE_WIDTH;
}

export function level6AltitudeToOffsetY(altitude: AltitudeBand): number {
  return LEVEL6_CONFIG.ALTITUDE_OFFSETS[altitude];
}

/**
 * Smooth, progressive speed curve (m/s) for Level 6 (~75s).
 */
export function level6SpeedAtSeconds(tSec: number): number {
  const durationSec = LEVEL6_CONFIG.RUN_DURATION_MS / 1000;
  const t = Math.max(0, Math.min(durationSec, tSec));
  const tCrest = LEVEL6_CONFIG.ASCENT_DURATION_SEC;

  if (t <= tCrest) {
    const u = t / tCrest;
    return LEVEL6_CONFIG.BASE_SPEED + (LEVEL6_CONFIG.CREST_SPEED - LEVEL6_CONFIG.BASE_SPEED) * u;
  }

  const uFlight = (t - tCrest) / (durationSec - tCrest);
  return (
    LEVEL6_CONFIG.CREST_SPEED +
    (LEVEL6_CONFIG.MAX_FLIGHT_SPEED - LEVEL6_CONFIG.CREST_SPEED) * uFlight
  );
}

/**
 * Exact closed-form integral of level6SpeedAtSeconds(t) from 0 to tSec (meters).
 */
export function level6DistanceAtSeconds(tSec: number): number {
  const durationSec = LEVEL6_CONFIG.RUN_DURATION_MS / 1000;
  const t = Math.max(0, Math.min(durationSec, tSec));
  const tCrest = LEVEL6_CONFIG.ASCENT_DURATION_SEC;
  const v0 = LEVEL6_CONFIG.BASE_SPEED;
  const vCrest = LEVEL6_CONFIG.CREST_SPEED;
  const vMax = LEVEL6_CONFIG.MAX_FLIGHT_SPEED;

  if (t <= tCrest) {
    const accel = (vCrest - v0) / tCrest;
    return v0 * t + 0.5 * accel * t * t;
  }

  const dCrest = 0.5 * (v0 + vCrest) * tCrest;
  const dt = t - tCrest;
  const flightAccel = (vMax - vCrest) / (durationSec - tCrest);
  return dCrest + vCrest * dt + 0.5 * flightAccel * dt * dt;
}

export const LEVEL6_RAMP_LIP_DISTANCE = level6DistanceAtSeconds(LEVEL6_CONFIG.ASCENT_DURATION_SEC);
export const LEVEL6_FLIGHT_START_DISTANCE = level6DistanceAtSeconds(
  LEVEL6_CONFIG.ASCENT_DURATION_SEC + LEVEL6_CONFIG.TAKEOFF_DURATION_SEC,
);
export const LEVEL6_FINISH_DISTANCE = level6DistanceAtSeconds(
  LEVEL6_CONFIG.RUN_DURATION_MS / 1000,
);
export const LEVEL6_RAMP_APPROACH_START = LEVEL6_RAMP_LIP_DISTANCE - 48;
/** Calm luminous Aurora finale begins ~80% of the way into flight (~14s before Finish Gate). */
export const LEVEL6_AURORA_START_DISTANCE = Math.round(
  LEVEL6_FLIGHT_START_DISTANCE + (LEVEL6_FINISH_DISTANCE - LEVEL6_FLIGHT_START_DISTANCE) * 0.805,
);

/**
 * Continuous world Y elevation leaving the snowy North Pole village road over the launch ramp
 * and climbing cleanly into Storm Flight cruise altitude (y = 28m).
 */
export function level6PathElevationAt(distance: number): { y: number; pitchRad: number } {
  const lipZ = LEVEL6_RAMP_LIP_DISTANCE;
  const flightZ = LEVEL6_FLIGHT_START_DISTANCE;
  const rampStart = LEVEL6_RAMP_APPROACH_START;

  if (distance <= 0) {
    return { y: 0, pitchRad: 0.03 };
  }

  // Phase 1a: Brief snowy North Pole departure road (0 -> rampStart) rising gently y=0..8.6m
  if (distance < rampStart) {
    const u = distance / rampStart;
    const baseSlope = 8.6 / rampStart;
    const y = u * 8.6 + Math.sin(u * Math.PI) * 0.4;
    const dyDz = baseSlope + (Math.cos(u * Math.PI) * Math.PI * 0.4) / rampStart;
    return { y, pitchRad: Math.atan(dyDz) };
  }

  // Phase 1b: Smooth snow-timber launch ramp (rampStart -> lipZ) rising y=8.6m..19.8m
  if (distance <= lipZ) {
    const span = lipZ - rampStart;
    const u = (distance - rampStart) / span;
    const y = 8.6 + 11.2 * (0.42 * u + 0.58 * u * u);
    const dyDz = (11.2 * (0.42 + 1.16 * u)) / span;
    return { y, pitchRad: Math.atan(dyDz) };
  }

  // Phase 1c -> 2: Smooth takeoff arc from ramp lip (y=19.8m) to Storm Flight cruise (y=28.0m)
  if (distance < flightZ) {
    const span = flightZ - lipZ;
    const u = (distance - lipZ) / span;
    const smooth = 1 - Math.pow(1 - u, 2.35);
    const y = 19.8 + (LEVEL6_CONFIG.CRUISE_ALTITUDE_Y - 19.8) * smooth;
    const dyDz = ((LEVEL6_CONFIG.CRUISE_ALTITUDE_Y - 19.8) * 2.35 * Math.pow(1 - u, 1.35)) / span;
    return { y, pitchRad: Math.atan(dyDz) };
  }

  return { y: LEVEL6_CONFIG.CRUISE_ALTITUDE_Y, pitchRad: 0 };
}

export function level6PhaseAtDistance(distance: number): Level6Phase {
  if (distance < LEVEL6_RAMP_LIP_DISTANCE) return 'ascent';
  if (distance < LEVEL6_FLIGHT_START_DISTANCE) return 'takeoff';
  if (distance >= LEVEL6_FINISH_DISTANCE - 42) return 'finish';
  if (distance >= LEVEL6_AURORA_START_DISTANCE) return 'aurora';
  return 'storm';
}

export function isLevel6HazardKind(
  kind: CourseItem['kind'],
): kind is 'cloud_bank' | 'hanging_icicles' {
  return isLevel4HazardKind(kind);
}

export function doesLevel6ItemCollide(
  item: CourseItem,
  playerLane: LaneIndex,
  playerAltitude: AltitudeBand,
  isAirborne: boolean,
): boolean {
  return doesLevel4ItemCollide(item, playerLane, playerAltitude, isAirborne);
}

/**
 * Deterministically schedules 8–9 varied left/right crosswind gusts across Level 6's storm section.
 * - Starts ~180m after takeoff so players first get comfortable with storm clouds & hanging icicles.
 * - Every gust displays ~64m (~1.9–2.1s) of swirling wind ribbons & snow streaks before applying a
 *   brief, controllable 1-lane push, allowing immediate player counter-steer.
 * - Crosswinds settle down completely before LEVEL6_AURORA_START_DISTANCE so the Aurora finale &
 *   Finish Gate approach feel serene and triumphant.
 */
export function generateLevel6Crosswinds(seed: number): Level6CrosswindZone[] {
  const rng = createSeededRng((seed ^ 0x606f1e) >>> 0);
  const zones: Level6CrosswindZone[] = [];

  const firstPushZ = Math.round(LEVEL6_FLIGHT_START_DISTANCE + 195);
  const lastAllowedPushZ = Math.round(LEVEL6_AURORA_START_DISTANCE - 92);
  let nextPushZ = firstPushZ;
  let dir: -1 | 1 = rng() < 0.5 ? -1 : 1;
  let id = 1;

  while (nextPushZ <= lastAllowedPushZ) {
    const activeStartZ = nextPushZ - 14;
    const telegraphStartZ = activeStartZ - 64; // ~2.0s clear visual wind telegraph before push
    const activeEndZ = nextPushZ + 44;

    zones.push({
      id: id++,
      direction: dir,
      telegraphStartZ,
      activeStartZ,
      pushAtZ: nextPushZ,
      activeEndZ,
    });

    // Varied left/right rhythm (frequently alternates so gusts never feel monotonous)
    dir = rng() < 0.72 ? (dir === 1 ? -1 : 1) : dir;
    const progress = (nextPushZ - firstPushZ) / Math.max(1, lastAllowedPushZ - firstPushZ);
    // Slightly more active cadence than Level 4 (198m early -> 158m peak storm)
    const spacing = 198 - progress * 40 + (rng() - 0.5) * 20;
    nextPushZ = Math.round(nextPushZ + spacing);
  }

  return zones;
}

export function sampleLevel6CrosswindAt(
  zones: readonly Level6CrosswindZone[],
  distance: number,
): Level6WindSample {
  return sampleLevel4CrosswindAt(zones, distance);
}

/**
 * Deterministically generates the 75-second Level 6 ("Storm Flight") course:
 * - Short snowy village road & launch ramp gifts smoothly guiding into takeoff.
 * - Storm Flight segment:
 *   - Strictly reuses `cloud_bank` & `hanging_icicles` plus multi-altitude `gift`/`golden_gift` arcs.
 *   - Slightly tighter & more layered cloud/icicle combinations than Level 4 while ALWAYS leaving
 *     a 1-step reachable safe cell and never blocking all 3 lanes or all altitudes.
 *   - Leaves >= 32m recovery runway around every crosswind `pushAtZ` with both pre-gust & drifted lanes open.
 * - Calm Aurora Finale segment (`z >= LEVEL6_AURORA_START_DISTANCE`):
 *   - Crosswinds cease; gentler spacing + scenic aurora present arc guiding through the NETLIFY Finish Gate.
 */
export function generateLevel6Course(seed: number): CourseItem[] {
  const rng = createSeededRng((seed ^ 0x606b8d) >>> 0);
  const crosswinds = generateLevel6Crosswinds(seed);
  const items: CourseItem[] = [];
  let nextId = 1;

  // 1. Short snowy village departure & launch ramp gift trail
  const rampGifts: Array<{ z: number; lane: LaneIndex; golden?: boolean }> = [
    { z: 30, lane: 0 },
    { z: 40, lane: 0 },
    { z: 50, lane: 0 },
    { z: 68, lane: -1 },
    { z: 78, lane: -1 },
    { z: 88, lane: -1 },
    { z: Math.round(LEVEL6_RAMP_APPROACH_START - 2), lane: 0 },
    { z: Math.round(LEVEL6_RAMP_APPROACH_START + 10), lane: 0 },
    { z: Math.round(LEVEL6_RAMP_APPROACH_START + 22), lane: 0 },
    { z: Math.round(LEVEL6_RAMP_APPROACH_START + 34), lane: 0, golden: true },
  ];
  for (const g of rampGifts) {
    items.push({
      id: nextId++,
      kind: g.golden ? 'golden_gift' : 'gift',
      lane: g.lane,
      altitude: 1,
      z: g.z,
      colorIndex: nextId % 4,
    });
  }

  // Celebratory takeoff apex arc rising above the timber ramp into Storm Flight
  const apexBase = Math.round(LEVEL6_RAMP_LIP_DISTANCE + 18);
  const apexArc: Array<{ dz: number; alt: AltitudeBand; golden?: boolean }> = [
    { dz: 0, alt: 1 },
    { dz: 13, alt: 2, golden: true },
    { dz: 26, alt: 1 },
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

  // 2. Storm Flight + Calm Aurora Finale
  let z = Math.round(LEVEL6_FLIGHT_START_DISTANCE + 58);
  const maxHazardZ = LEVEL6_FINISH_DISTANCE - 92;
  const allLanes: LaneIndex[] = [-1, 0, 1];
  const allAltitudes: AltitudeBand[] = [0, 1, 2];

  let safeLane: LaneIndex = 0;
  let safeAlt: AltitudeBand = 1;
  let rowIndex = 0;

  const placedHazards: Array<{ kind: HazardKind; lane: LaneIndex; altitude: AltitudeBand; z: number }> = [];
  const pendingGifts: Array<{
    kind: 'gift' | 'golden_gift';
    lane: LaneIndex;
    altitude: AltitudeBand;
    z: number;
    colorIndex: number;
  }> = [];

  while (z < maxHazardZ) {
    const inAurora = z >= LEVEL6_AURORA_START_DISTANCE;
    const stormProgress = Math.min(
      1,
      Math.max(
        0,
        (z - LEVEL6_FLIGHT_START_DISTANCE) /
          Math.max(1, LEVEL6_AURORA_START_DISTANCE - LEVEL6_FLIGHT_START_DISTANCE),
      ),
    );

    // Keep crosswind push + recovery corridor open with a guiding gift ribbon in the drifted lane
    const nearGustPush = crosswinds.find(
      (cw) => z >= cw.pushAtZ - 18 && z <= cw.pushAtZ + 34,
    );
    if (nearGustPush) {
      const shiftedLane = applyCrosswindLanePush(safeLane, nearGustPush.direction);
      const ribbonZ = Math.round((nearGustPush.pushAtZ + 12) * 10) / 10;
      const altWave: AltitudeBand[] =
        safeAlt === 0 ? [0, 1, 0] : safeAlt === 2 ? [2, 1, 2] : [1, 2, 1];
      for (let i = 0; i < 3; i++) {
        const gz = Math.round((ribbonZ + i * 10) * 10) / 10;
        if (gz < maxHazardZ - 8) {
          pendingGifts.push({
            kind: i === 1 ? 'golden_gift' : 'gift',
            lane: shiftedLane,
            altitude: altWave[i],
            z: gz,
            colorIndex: (rowIndex + i) % 4,
          });
        }
      }
      safeLane = shiftedLane;
      safeAlt = altWave[2];
      z = Math.round(nearGustPush.pushAtZ + 48);
      rowIndex += 1;
      continue;
    }

    // Tighter & slightly denser rhythmic spacing during peak Storm (41.5m early -> 33.5m late storm),
    // then opening cleanly (~43m) in the serene Aurora finale!
    const rowSpacing = inAurora
      ? 43 + (rng() - 0.5) * 2.5
      : 41.5 - stormProgress * 8.0 + (rng() - 0.5) * 2.2;

    const prevSafeLane = safeLane;
    const prevSafeAlt = safeAlt;

    // Advance safe corridor by AT MOST 1 step along a single axis so the path is always fairly reachable
    if (rowIndex > 0) {
      if (rng() < 0.52) {
        const nextLanes = allLanes.filter((l) => Math.abs(l - safeLane) <= 1);
        safeLane = nextLanes[Math.floor(rng() * nextLanes.length)];
      } else {
        const nextAlts = allAltitudes.filter((a) => Math.abs(a - safeAlt) <= 1);
        safeAlt = nextAlts[Math.floor(rng() * nextAlts.length)];
      }
    }

    // Protect BOTH safeLane and drifted lane whenever a gust is telegraphing
    const upcomingGust = crosswinds.find(
      (cw) => z >= cw.telegraphStartZ && z < cw.pushAtZ - 18,
    );
    const protectedLanes = new Set<LaneIndex>([safeLane]);
    if (upcomingGust) {
      protectedLanes.add(applyCrosswindLanePush(safeLane, upcomingGust.direction));
    }

    const rowHazards: Array<{ kind: HazardKind; lane: LaneIndex; altitude: AltitudeBand }> = [];
    const usedLanes = new Set<LaneIndex>();

    if (rowIndex === 0) {
      safeLane = 1;
      safeAlt = 1;
      rowHazards.push({ kind: 'cloud_bank', lane: 0, altitude: 1 });
      usedLanes.add(0);
    } else if (rowIndex === 1) {
      safeLane = 1;
      safeAlt = 0;
      rowHazards.push({ kind: 'hanging_icicles', lane: 1, altitude: 2 });
      usedLanes.add(1);
    } else if (rowIndex === 2) {
      safeLane = 0;
      safeAlt = 0;
      rowHazards.push({ kind: 'hanging_icicles', lane: 0, altitude: 2 });
      rowHazards.push({ kind: 'cloud_bank', lane: -1, altitude: 1 });
      usedLanes.add(0);
      usedLanes.add(-1);
    } else {
      // Calm Aurora finale scales back to breathable 1-hazard scenic gates;
      // Storm Flight steps up smoothly to layered 2-lane cloud + icicle gates.
      const desiredCount = upcomingGust
        ? 1
        : inAurora
          ? 1
          : stormProgress < 0.14
            ? rng() < 0.65
              ? 2
              : 1
            : 2;

      // Overhead hanging icicle curtains over safe LOW/MID flight paths (creates signature dive-under storm weaving!)
      if (!upcomingGust && safeAlt <= 1 && rng() < (inAurora ? 0.35 : 0.56)) {
        const icicleAlt: AltitudeBand = safeAlt === 0 ? (rng() < 0.68 ? 2 : 1) : 2;
        rowHazards.push({ kind: 'hanging_icicles', lane: safeLane, altitude: icicleAlt });
        usedLanes.add(safeLane);
      }

      let attempts = 0;
      while (rowHazards.length < desiredCount && attempts < 20) {
        attempts += 1;
        const candidateLanes = allLanes.filter(
          (l) => !usedLanes.has(l) && (!upcomingGust || !protectedLanes.has(l)),
        );
        if (candidateLanes.length === 0) break;
        const lane = candidateLanes[Math.floor(rng() * candidateLanes.length)];

        const kind: HazardKind = rng() < 0.52 ? 'cloud_bank' : 'hanging_icicles';
        const candidateAlts: AltitudeBand[] =
          kind === 'hanging_icicles' ? [1, 2] : allAltitudes;
        const validAlts = candidateAlts.filter((a) => !(lane === safeLane && a === safeAlt));
        if (validAlts.length === 0) continue;

        const altitude = validAlts[Math.floor(rng() * validAlts.length)];
        usedLanes.add(lane);
        rowHazards.push({ kind, lane, altitude });
      }
    }

    const rowZ = Math.round(z * 10) / 10;
    for (const h of rowHazards) {
      placedHazards.push({ kind: h.kind, lane: h.lane, altitude: h.altitude, z: rowZ });
      items.push({
        id: nextId++,
        kind: h.kind,
        lane: h.lane,
        altitude: h.altitude,
        z: rowZ,
        colorIndex: Math.floor(rng() * 4),
      });
    }

    // Multi-altitude airborne present arcs strictly along reachable open cells
    if (rng() < 0.9) {
      const safeLaneHasHazard = rowHazards.some((h) => h.lane === safeLane);
      const isVerticalShift = prevSafeAlt !== safeAlt && prevSafeLane === safeLane;
      const isLaneShift = prevSafeLane !== safeLane && prevSafeAlt === safeAlt;

      if (!safeLaneHasHazard && (inAurora || stormProgress > 0.08) && rng() < 0.32) {
        const crestAlt: AltitudeBand =
          safeAlt < 2 ? ((safeAlt + 1) as AltitudeBand) : ((safeAlt - 1) as AltitudeBand);
        const swoopPts: Array<{ dz: number; alt: AltitudeBand; golden?: boolean }> = [
          { dz: -9.5, alt: safeAlt },
          { dz: 0, alt: crestAlt, golden: true },
          { dz: 9.5, alt: safeAlt },
        ];
        for (let g = 0; g < swoopPts.length; g++) {
          const gz = Math.round((rowZ + swoopPts[g].dz) * 10) / 10;
          if (gz > LEVEL6_FLIGHT_START_DISTANCE + 24 && gz < maxHazardZ + 12) {
            pendingGifts.push({
              kind: swoopPts[g].golden ? 'golden_gift' : 'gift',
              lane: safeLane,
              altitude: swoopPts[g].alt,
              z: gz,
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
          const gz = Math.round((rowZ + arcPts[g].dz) * 10) / 10;
          if (gz > LEVEL6_FLIGHT_START_DISTANCE + 24 && gz < maxHazardZ + 12) {
            pendingGifts.push({
              kind: 'gift',
              lane: safeLane,
              altitude: arcPts[g].alt,
              z: gz,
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
          const gz = Math.round((rowZ + arcPts[g].dz) * 10) / 10;
          if (gz > LEVEL6_FLIGHT_START_DISTANCE + 24 && gz < maxHazardZ + 12) {
            pendingGifts.push({
              kind: 'gift',
              lane: arcPts[g].lane,
              altitude: safeAlt,
              z: gz,
              colorIndex: (rowIndex + g) % 4,
            });
          }
        }
      } else {
        const offsets = [-9, 0, 9];
        for (let g = 0; g < offsets.length; g++) {
          const gz = Math.round((rowZ + offsets[g]) * 10) / 10;
          if (gz > LEVEL6_FLIGHT_START_DISTANCE + 24 && gz < maxHazardZ + 12) {
            pendingGifts.push({
              kind: 'gift',
              lane: safeLane,
              altitude: safeAlt,
              z: gz,
              colorIndex: (rowIndex + g) % 4,
            });
          }
        }
      }
    }

    rowIndex += 1;
    z += rowSpacing;
  }

  // Final strict hitbox-separation safety filter: never place gifts inside clouds or icicle curtains
  for (const g of pendingGifts) {
    const conflictsWithHazard = placedHazards.some((h) => {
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

  // 3. Calm Aurora Finale Finish Arc leading through the NETLIFY Aurora Finish Gate
  const finishLeadStart = LEVEL6_FINISH_DISTANCE - 64;
  const finishArcAlts: AltitudeBand[] = [0, 1, 2, 1, 1];
  for (let i = 0; i < finishArcAlts.length; i++) {
    items.push({
      id: nextId++,
      kind: i === 2 || i === finishArcAlts.length - 1 ? 'golden_gift' : 'gift',
      lane: 0,
      altitude: finishArcAlts[i],
      z: Math.round((finishLeadStart + i * 11.5) * 10) / 10,
      colorIndex: i % 4,
    });
  }

  items.sort((a, b) => a.z - b.z || a.id - b.id);
  return items;
}
