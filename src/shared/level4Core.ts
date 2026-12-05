import {
  type AltitudeBand,
  type CourseItem,
  type HazardKind,
  type LaneIndex,
  type Level4Phase,
  createSeededRng,
} from './gameCore';

export interface Level4CrosswindZone {
  id: number;
  /** -1 pushes sleigh left toward lane -1; +1 pushes sleigh right toward lane +1 */
  direction: -1 | 1;
  /** Distance (m) when wind-stream telegraph ribbons & warning start appearing (~2.0s before push) */
  telegraphStartZ: number;
  /** Distance (m) when the wind stream enters full active crossflow */
  activeStartZ: number;
  /** Exact deterministic distance (m) when the brief, controllable 1-lane crosswind push applies */
  pushAtZ: number;
  /** Distance (m) when the crosswind dies back down */
  activeEndZ: number;
}

export interface Level4WindSample {
  /** Current visual/physical wind direction (-1 left, 0 calm, +1 right) */
  direction: -1 | 0 | 1;
  /** 0..1 telegraph ramp strength (for early swirling wind ribbons before gust peaks) */
  telegraphStrength: number;
  /** 0..1 active gust strength (peaks smoothly across activeStartZ..activeEndZ) */
  activeStrength: number;
  /** Active zone reference if inside telegraph or active window */
  zone: Level4CrosswindZone | null;
}

export const LEVEL4_CONFIG = {
  RUN_DURATION_MS: 70_000, // ~70s advanced Aurora Flight
  LANE_WIDTH: 3.6, // Exact Level 2 lane width matching the 11.4m snow road deck
  BASE_SPEED: 20.5, // m/s leaving the pine forest clearing
  CREST_SPEED: 29.0, // m/s cresting the short forest launch ramp
  MAX_FLIGHT_SPEED: 34.5, // Fair top speed: challenge comes from patterns & gusts, never unfair speed spikes
  ASCENT_DURATION_SEC: 7.2, // Brief smooth ramp out of the pine forest
  TAKEOFF_DURATION_SEC: 1.8, // Smooth upward climb into multi-layer aurora clouds
  // Crisp 3-tier flight altitude Y offsets matching Level 2's proven muscle memory
  ALTITUDE_OFFSETS: [-2.8, 0.0, 2.8] as readonly [number, number, number],
  // Elevated cruise altitude above the lower cloud sea & distant alpine valley
  CRUISE_ALTITUDE_Y: 28.0,
  // Tight, fair longitudinal half-depths strictly inside visual silhouettes (never larger than ice/cloud core)
  COLLISION_HALF_DEPTH_CLOUD: 0.74,
  COLLISION_HALF_DEPTH_ICICLES: 0.68,
  COLLISION_HALF_DEPTH_FLOATING_GIFT: 2.25,
} as const;

export function level4LaneToWorldX(lane: LaneIndex): number {
  return lane * LEVEL4_CONFIG.LANE_WIDTH;
}

export function level4AltitudeToOffsetY(altitude: AltitudeBand): number {
  return LEVEL4_CONFIG.ALTITUDE_OFFSETS[altitude];
}

/**
 * Smooth, fair progressive speed curve (m/s) for Level 4 (~70s).
 */
export function level4SpeedAtSeconds(tSec: number): number {
  const durationSec = LEVEL4_CONFIG.RUN_DURATION_MS / 1000;
  const t = Math.max(0, Math.min(durationSec, tSec));
  const tCrest = LEVEL4_CONFIG.ASCENT_DURATION_SEC;

  if (t <= tCrest) {
    const u = t / tCrest;
    return LEVEL4_CONFIG.BASE_SPEED + (LEVEL4_CONFIG.CREST_SPEED - LEVEL4_CONFIG.BASE_SPEED) * u;
  }

  const uFlight = (t - tCrest) / (durationSec - tCrest);
  return (
    LEVEL4_CONFIG.CREST_SPEED +
    (LEVEL4_CONFIG.MAX_FLIGHT_SPEED - LEVEL4_CONFIG.CREST_SPEED) * uFlight
  );
}

/**
 * Exact closed-form integral of level4SpeedAtSeconds(t) from 0 to tSec (meters).
 */
export function level4DistanceAtSeconds(tSec: number): number {
  const durationSec = LEVEL4_CONFIG.RUN_DURATION_MS / 1000;
  const t = Math.max(0, Math.min(durationSec, tSec));
  const tCrest = LEVEL4_CONFIG.ASCENT_DURATION_SEC;
  const v0 = LEVEL4_CONFIG.BASE_SPEED;
  const vCrest = LEVEL4_CONFIG.CREST_SPEED;
  const vMax = LEVEL4_CONFIG.MAX_FLIGHT_SPEED;

  if (t <= tCrest) {
    const accel = (vCrest - v0) / tCrest;
    return v0 * t + 0.5 * accel * t * t;
  }

  const dCrest = 0.5 * (v0 + vCrest) * tCrest;
  const dt = t - tCrest;
  const flightAccel = (vMax - vCrest) / (durationSec - tCrest);
  return dCrest + vCrest * dt + 0.5 * flightAccel * dt * dt;
}

export const LEVEL4_RAMP_LIP_DISTANCE = level4DistanceAtSeconds(LEVEL4_CONFIG.ASCENT_DURATION_SEC);
export const LEVEL4_FLIGHT_START_DISTANCE = level4DistanceAtSeconds(
  LEVEL4_CONFIG.ASCENT_DURATION_SEC + LEVEL4_CONFIG.TAKEOFF_DURATION_SEC,
);
export const LEVEL4_FINISH_DISTANCE = level4DistanceAtSeconds(
  LEVEL4_CONFIG.RUN_DURATION_MS / 1000,
);
export const LEVEL4_RAMP_APPROACH_START = LEVEL4_RAMP_LIP_DISTANCE - 48;

/**
 * Continuous world Y elevation leaving the snowy pine forest over a brief, smooth launch ramp
 * and ascending cleanly into the elevated Aurora cloud flight corridor (y = 31m).
 */
export function level4PathElevationAt(distance: number): { y: number; pitchRad: number } {
  const lipZ = LEVEL4_RAMP_LIP_DISTANCE;
  const flightZ = LEVEL4_FLIGHT_START_DISTANCE;
  const rampStart = LEVEL4_RAMP_APPROACH_START;

  if (distance <= 0) {
    return { y: 0, pitchRad: 0.04 };
  }

  // Phase 1a: Short pine forest clearing climb (0 -> rampStart) rising gently from y=0 to y=9.2m
  if (distance < rampStart) {
    const u = distance / rampStart;
    const baseSlope = 9.2 / rampStart;
    const y = u * 9.2 + Math.sin(u * Math.PI) * 0.45;
    const dyDz = baseSlope + (Math.cos(u * Math.PI) * Math.PI * 0.45) / rampStart;
    return { y, pitchRad: Math.atan(dyDz) };
  }

  // Phase 1b: Smooth upward snow-timber launch ramp out of the pines (rampStart -> lipZ)
  // Curves smoothly from y=9.2m up to y=19.8m
  if (distance <= lipZ) {
    const span = lipZ - rampStart;
    const u = (distance - rampStart) / span;
    const y = 9.2 + 10.6 * (0.42 * u + 0.58 * u * u);
    const dyDz = (10.6 * (0.42 + 1.16 * u)) / span;
    return { y, pitchRad: Math.atan(dyDz) };
  }

  // Phase 1c -> 2: Smooth takeoff ascent arc from ramp lip (y=19.8m) to Aurora cloud cruise (y=31.0m)
  if (distance < flightZ) {
    const span = flightZ - lipZ;
    const u = (distance - lipZ) / span;
    const smooth = 1 - Math.pow(1 - u, 2.35);
    const y = 19.8 + (LEVEL4_CONFIG.CRUISE_ALTITUDE_Y - 19.8) * smooth;
    const dyDz = ((LEVEL4_CONFIG.CRUISE_ALTITUDE_Y - 19.8) * 2.35 * Math.pow(1 - u, 1.35)) / span;
    return { y, pitchRad: Math.atan(dyDz) };
  }

  return { y: LEVEL4_CONFIG.CRUISE_ALTITUDE_Y, pitchRad: 0 };
}

export function level4PhaseAtDistance(distance: number): Level4Phase {
  if (distance < LEVEL4_RAMP_LIP_DISTANCE) return 'ascent';
  if (distance < LEVEL4_FLIGHT_START_DISTANCE) return 'takeoff';
  if (distance >= LEVEL4_FINISH_DISTANCE - 42) return 'finish';
  return 'flight';
}

export function isLevel4HazardKind(kind: CourseItem['kind']): kind is 'cloud_bank' | 'hanging_icicles' {
  return kind === 'cloud_bank' || kind === 'hanging_icicles';
}

/**
 * Pure collision check for Level 4 flight hazards & airborne presents.
 * Strictly requires matching lane AND altitude band once airborne — never larger than the 3D hazard.
 */
export function doesLevel4ItemCollide(
  item: CourseItem,
  playerLane: LaneIndex,
  playerAltitude: AltitudeBand,
  isAirborne: boolean,
): boolean {
  if (item.lane !== playerLane) return false;
  if (!isAirborne) return true;
  const itemAlt: AltitudeBand = item.altitude ?? 1;
  return itemAlt === playerAltitude;
}

/**
 * Deterministically schedules 7 well-spaced crosswind gust zones across the 70s Aurora Flight.
 * - First gust introduces itself cleanly after ~17s of flight so players first settle into clouds & icicles.
 * - Each gust telegraphs with visible wind ribbons & blowing snow ~64m (~2.0s) before pushing!
 * - Alternates left/right organically so crosswinds feel lively and readable.
 * - Last gust finishes > 140m before the NETLIFY Aurora Finish Gate so the grand finish approach is calm.
 */
export function generateLevel4Crosswinds(seed: number): Level4CrosswindZone[] {
  const rng = createSeededRng((seed ^ 0x404a7e) >>> 0);
  const zones: Level4CrosswindZone[] = [];

  const firstPushZ = Math.round(LEVEL4_FLIGHT_START_DISTANCE + 280);
  const lastAllowedPushZ = Math.round(LEVEL4_FINISH_DISTANCE - 185);
  let nextPushZ = firstPushZ;
  let dir: -1 | 1 = rng() < 0.5 ? 1 : -1;
  let id = 1;

  while (nextPushZ <= lastAllowedPushZ) {
    const activeStartZ = nextPushZ - 14;
    const telegraphStartZ = activeStartZ - 58; // ~1.8-2.0s clear visual wind telegraph before push
    const activeEndZ = nextPushZ + 44;

    zones.push({
      id: id++,
      direction: dir,
      telegraphStartZ,
      activeStartZ,
      pushAtZ: nextPushZ,
      activeEndZ,
    });

    // Mostly alternate direction for fair, engaging left/right rhythm
    dir = rng() < 0.78 ? (dir === 1 ? -1 : 1) : dir;
    const progress = (nextPushZ - firstPushZ) / Math.max(1, lastAllowedPushZ - firstPushZ);
    // Spacing narrows gently from ~245m early to ~195m late (7-8 gusts across the 70s flight)
    const spacing = 245 - progress * 48 + (rng() - 0.5) * 26;
    nextPushZ = Math.round(nextPushZ + spacing);
  }

  return zones;
}

/**
 * Evaluates smooth crosswind telegraph & active gust strength at any course distance.
 */
export function sampleLevel4CrosswindAt(
  zones: readonly Level4CrosswindZone[],
  distance: number,
): Level4WindSample {
  for (const zone of zones) {
    if (distance < zone.telegraphStartZ) {
      return { direction: 0, telegraphStrength: 0, activeStrength: 0, zone: null };
    }
    if (distance <= zone.activeEndZ) {
      let telegraphStrength = 0;
      let activeStrength = 0;

      if (distance < zone.activeStartZ) {
        const u = (distance - zone.telegraphStartZ) / Math.max(1, zone.activeStartZ - zone.telegraphStartZ);
        telegraphStrength = Math.max(0, Math.min(1, u));
      } else {
        telegraphStrength = 1;
        const span = Math.max(1, zone.activeEndZ - zone.activeStartZ);
        const u = (distance - zone.activeStartZ) / span;
        // Fast attack into pushAtZ, smooth decay toward activeEndZ
        activeStrength = Math.sin(Math.max(0, Math.min(1, u)) * Math.PI);
      }

      return {
        direction: zone.direction,
        telegraphStrength,
        activeStrength,
        zone,
      };
    }
  }
  return { direction: 0, telegraphStrength: 0, activeStrength: 0, zone: null };
}

/**
 * Clamped 1-lane crosswind impulse helper shared by server and client prediction.
 */
export function applyCrosswindLanePush(lane: LaneIndex, direction: -1 | 1): LaneIndex {
  const next = lane + direction;
  if (next < -1) return -1;
  if (next > 1) return 1;
  return next as LaneIndex;
}

/**
 * Deterministically generates the entire 70-second Level 4 ("Aurora Flight") course:
 * - Short pine forest launch ramp (0..ramp lip) with welcoming teal/gold present ribbon onto the ramp.
 * - Multi-layer Aurora Flight phase:
 *   - Strictly uses `cloud_bank` (dense storm cloud), `hanging_icicles` (icicle curtain under ice cloud),
 *     plus `gift` / `golden_gift` airborne presents arranged in multi-altitude swooping arcs.
 *   - Progressive escalation:
 *     - Early (0..22%): single hazards introducing cloud layers & hanging icicle curtains cleanly.
 *     - Mid (22..60%): layered 2-lane cloud + icicle gates interleaved with telegraphed crosswind corridors.
 *     - Late (60..100%): dynamic multi-tier cloud/icicle weaves + crosswind gusts + high-reward diagonal gift arcs.
 *   - Fairness guarantees:
 *     - NEVER blocks all 3 lanes or traps the player without a 1-step reachable safe cell.
 *     - MAX 1 hazard per lane per row so meshes never vertically clip into each other.
 *     - `hanging_icicles` strictly occupy mid (1) or high (2) altitude so players can always dive under or steer past.
 *     - Around every crosswind `pushAtZ`, hazards leave BOTH the pre-gust safe lane AND post-gust drifted lane open,
 *       with >= 32m recovery runway so the player ALWAYS has time to counter-steer!
 *     - Clean 90m celebratory finish corridor leading directly through the wide NETLIFY Aurora Finish Gate.
 */
export function generateLevel4Course(seed: number): CourseItem[] {
  const rng = createSeededRng((seed ^ 0x404c91) >>> 0);
  const crosswinds = generateLevel4Crosswinds(seed);
  const items: CourseItem[] = [];
  let nextId = 1;

  // 1. Short snowy pine forest departure & ramp lead-in presents (smoothly guiding straight onto the launch ramp)
  const rampGifts: Array<{ z: number; lane: LaneIndex; golden?: boolean }> = [
    { z: 34, lane: 0 },
    { z: 44, lane: 0 },
    { z: 54, lane: 0 },
    { z: 76, lane: 1 },
    { z: 86, lane: 1 },
    { z: 96, lane: 1 },
    { z: Math.round(LEVEL4_RAMP_APPROACH_START - 2), lane: 0 },
    { z: Math.round(LEVEL4_RAMP_APPROACH_START + 10), lane: 0 },
    { z: Math.round(LEVEL4_RAMP_APPROACH_START + 22), lane: 0 },
    { z: Math.round(LEVEL4_RAMP_APPROACH_START + 34), lane: 0, golden: true },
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

  // Celebratory takeoff apex arc (mid -> high golden -> mid) rising into the aurora cloud layers
  const apexBase = Math.round(LEVEL4_RAMP_LIP_DISTANCE + 20);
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

  // 2. Advanced Multi-Layer Aurora Flight (clouds, icicle curtains, crosswind-safe spacing, multi-altitude gift arcs)
  let z = Math.round(LEVEL4_FLIGHT_START_DISTANCE + 64);
  const maxHazardZ = LEVEL4_FINISH_DISTANCE - 96;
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
    const flightProgress = Math.min(
      1,
      Math.max(0, (z - LEVEL4_FLIGHT_START_DISTANCE) / (maxHazardZ - LEVEL4_FLIGHT_START_DISTANCE)),
    );

    // Check if this Z lies inside a crosswind push recovery buffer — if so, place a graceful
    // wind-riding gift ribbon instead of a cheap collision hazard!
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

    // Fair rhythmic spacing scaling smoothly with flight depth (44m early -> 36.5m late; always > 1.05s reaction!)
    const rowSpacing = 44 - flightProgress * 7.5 + (rng() - 0.5) * 2.4;
    const prevSafeLane = safeLane;
    const prevSafeAlt = safeAlt;

    // Advance safe corridor by AT MOST 1 single-axis step so route is always cleanly reachable
    if (rowIndex > 0) {
      if (rng() < 0.52) {
        const nextLanes = allLanes.filter((l) => Math.abs(l - safeLane) <= 1);
        safeLane = nextLanes[Math.floor(rng() * nextLanes.length)];
      } else {
        const nextAlts = allAltitudes.filter((a) => Math.abs(a - safeAlt) <= 1);
        safeAlt = nextAlts[Math.floor(rng() * nextAlts.length)];
      }
    }

    // If a gust is telegraphing right ahead, protect BOTH safeLane and post-gust drifted lane!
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
      // Intro row 0: single bold storm cloud bank in center-mid — clear 1-step dodge left/right or climb over
      safeLane = -1;
      safeAlt = 1;
      rowHazards.push({ kind: 'cloud_bank', lane: 0, altitude: 1 });
      usedLanes.add(0);
    } else if (rowIndex === 1) {
      // Intro row 1: crisp hanging icicle curtain at high altitude above left lane so diving under reads cleanly
      safeLane = -1;
      safeAlt = 0;
      rowHazards.push({ kind: 'hanging_icicles', lane: -1, altitude: 2 });
      usedLanes.add(-1);
    } else if (rowIndex === 2) {
      // Intro row 2: storm cloud on right + icicle curtain on center-high, wide open safe route
      safeLane = 0;
      safeAlt = 0;
      rowHazards.push({ kind: 'hanging_icicles', lane: 0, altitude: 2 });
      rowHazards.push({ kind: 'cloud_bank', lane: 1, altitude: 1 });
      usedLanes.add(0);
      usedLanes.add(1);
    } else {
      // Escalate pattern complexity gradually: 1-2 hazards early, mostly 2 distinct-lane hazards mid/late
      // ALWAYS max 1 hazard per lane and ALWAYS >= 1 completely open lane
      const desiredCount = upcomingGust
        ? 1
        : flightProgress < 0.2
          ? rng() < 0.55
            ? 2
            : 1
          : 2;

      // Iconic multi-layer cloud & icicle weave: when flying LOW or MID, hang an icicle curtain overhead
      if (!upcomingGust && safeAlt <= 1 && rng() < 0.5) {
        const icicleAlt: AltitudeBand = safeAlt === 0 ? (rng() < 0.65 ? 2 : 1) : 2;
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

        const kind: HazardKind = rng() < 0.54 ? 'cloud_bank' : 'hanging_icicles';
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

    // Audited Multi-Altitude Airborne Present Arcs:
    // Every gift arc strictly guides along the verified reachable safe corridor, returns cleanly
    // to (safeLane, safeAlt) so it NEVER traps the player for the next row, and never clips hazards!
    if (rng() < 0.9) {
      const safeLaneHasHazard = rowHazards.some((h) => h.lane === safeLane);
      const isVerticalShift = prevSafeAlt !== safeAlt && prevSafeLane === safeLane;
      const isLaneShift = prevSafeLane !== safeLane && prevSafeAlt === safeAlt;

      if (!safeLaneHasHazard && flightProgress > 0.1 && rng() < 0.28) {
        // Rewarding symmetrical climb/dive swoop crowning with a golden gift in a 100% open column
        const crestAlt: AltitudeBand =
          safeAlt < 2 ? ((safeAlt + 1) as AltitudeBand) : ((safeAlt - 1) as AltitudeBand);
        const swoopPts: Array<{ dz: number; alt: AltitudeBand; golden?: boolean }> = [
          { dz: -10, alt: safeAlt },
          { dz: 0, alt: crestAlt, golden: true },
          { dz: 10, alt: safeAlt },
        ];
        for (let g = 0; g < swoopPts.length; g++) {
          const gz = Math.round((rowZ + swoopPts[g].dz) * 10) / 10;
          if (gz > LEVEL4_FLIGHT_START_DISTANCE + 24 && gz < maxHazardZ + 12) {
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
        // Guiding vertical transition arc (prevSafeAlt -> safeAlt -> safeAlt)
        const arcPts: Array<{ dz: number; alt: AltitudeBand }> = [
          { dz: -10.5, alt: prevSafeAlt },
          { dz: 0, alt: safeAlt },
          { dz: 10.5, alt: safeAlt },
        ];
        for (let g = 0; g < arcPts.length; g++) {
          const gz = Math.round((rowZ + arcPts[g].dz) * 10) / 10;
          if (gz > LEVEL4_FLIGHT_START_DISTANCE + 24 && gz < maxHazardZ + 12) {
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
        // Guiding diagonal lane-weave arc (prevSafeLane -> safeLane -> safeLane)
        const arcPts: Array<{ dz: number; lane: LaneIndex }> = [
          { dz: -10.5, lane: prevSafeLane },
          { dz: 0, lane: safeLane },
          { dz: 10.5, lane: safeLane },
        ];
        for (let g = 0; g < arcPts.length; g++) {
          const gz = Math.round((rowZ + arcPts[g].dz) * 10) / 10;
          if (gz > LEVEL4_FLIGHT_START_DISTANCE + 24 && gz < maxHazardZ + 12) {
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
        // Clean 3-gift guiding stream dead-center through the verified safe corridor
        const offsets = [-9.5, 0, 9.5];
        for (let g = 0; g < offsets.length; g++) {
          const gz = Math.round((rowZ + offsets[g]) * 10) / 10;
          if (gz > LEVEL4_FLIGHT_START_DISTANCE + 24 && gz < maxHazardZ + 12) {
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

  // Final safety filter: NEVER place an airborne present within 18m of a hazard in the exact same (lane, altitude),
  // nor within 4m of a cloud_bank in the exact same lane at an adjacent altitude (clean silhouette separation!)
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

  // 3. Celebratory multi-altitude Aurora Finish Arc leading straight through the NETLIFY Aurora Finish Gate
  const finishLeadStart = LEVEL4_FINISH_DISTANCE - 64;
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
