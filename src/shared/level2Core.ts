import {
  type AltitudeBand,
  type CourseItem,
  type HazardKind,
  type LaneIndex,
  type Level2Phase,
  createSeededRng,
} from './gameCore';

export const LEVEL2_CONFIG = {
  RUN_DURATION_MS: 48_000,
  LANE_WIDTH: 3.6,
  BASE_SPEED: 20.5, // m/s at launch of mountain climb
  CREST_SPEED: 30.5, // m/s at launch ramp lip
  MAX_FLIGHT_SPEED: 35.0, // m/s near aurora finish arch
  ASCENT_DURATION_SEC: 10.5,
  TAKEOFF_DURATION_SEC: 1.7,
  // Crisp 3-tier flight altitude Y offsets (2.8m apart for unmistakable Low / Mid / High readability)
  ALTITUDE_OFFSETS: [-2.8, 0.0, 2.8] as readonly [number, number, number],
  // Base cruise altitude above the snow valley floor once airborne
  CRUISE_ALTITUDE_Y: 26.0,
  // Fair, tight longitudinal half-depths (meters) strictly smaller than decorative glows/wisps
  COLLISION_HALF_DEPTH_CLOUD: 0.76,
  COLLISION_HALF_DEPTH_ICICLES: 0.72,
  COLLISION_HALF_DEPTH_FLOATING_GIFT: 2.2,
} as const;

export function level2LaneToWorldX(lane: LaneIndex): number {
  return lane * LEVEL2_CONFIG.LANE_WIDTH;
}

export function level2AltitudeToOffsetY(altitude: AltitudeBand): number {
  return LEVEL2_CONFIG.ALTITUDE_OFFSETS[altitude];
}

/**
 * Smooth progressive speed curve (m/s) for Level 2:
 * - Brief, exhilarating acceleration up the snowy mountain ascent toward the ramp (0..10.5s)
 * - Brisk, rhythmic cruise acceleration through the Aurora sky flight (10.5..48s)
 */
export function level2SpeedAtSeconds(tSec: number): number {
  const durationSec = LEVEL2_CONFIG.RUN_DURATION_MS / 1000;
  const t = Math.max(0, Math.min(durationSec, tSec));
  const tCrest = LEVEL2_CONFIG.ASCENT_DURATION_SEC;

  if (t <= tCrest) {
    const u = t / tCrest;
    return LEVEL2_CONFIG.BASE_SPEED + (LEVEL2_CONFIG.CREST_SPEED - LEVEL2_CONFIG.BASE_SPEED) * u;
  }

  const uFlight = (t - tCrest) / (durationSec - tCrest);
  return (
    LEVEL2_CONFIG.CREST_SPEED +
    (LEVEL2_CONFIG.MAX_FLIGHT_SPEED - LEVEL2_CONFIG.CREST_SPEED) * uFlight
  );
}

/**
 * Closed-form integral of level2SpeedAtSeconds(t) from 0 to tSec (meters).
 * Guarantees exact deterministic distance <-> time mapping on server and client.
 */
export function level2DistanceAtSeconds(tSec: number): number {
  const durationSec = LEVEL2_CONFIG.RUN_DURATION_MS / 1000;
  const t = Math.max(0, Math.min(durationSec, tSec));
  const tCrest = LEVEL2_CONFIG.ASCENT_DURATION_SEC;
  const v0 = LEVEL2_CONFIG.BASE_SPEED;
  const vCrest = LEVEL2_CONFIG.CREST_SPEED;
  const vMax = LEVEL2_CONFIG.MAX_FLIGHT_SPEED;

  if (t <= tCrest) {
    const accel = (vCrest - v0) / tCrest;
    return v0 * t + 0.5 * accel * t * t;
  }

  const dCrest = 0.5 * (v0 + vCrest) * tCrest;
  const dt = t - tCrest;
  const flightAccel = (vMax - vCrest) / (durationSec - tCrest);
  return dCrest + vCrest * dt + 0.5 * flightAccel * dt * dt;
}

export const LEVEL2_RAMP_LIP_DISTANCE = level2DistanceAtSeconds(LEVEL2_CONFIG.ASCENT_DURATION_SEC);
export const LEVEL2_FLIGHT_START_DISTANCE = level2DistanceAtSeconds(
  LEVEL2_CONFIG.ASCENT_DURATION_SEC + LEVEL2_CONFIG.TAKEOFF_DURATION_SEC,
);
export const LEVEL2_FINISH_DISTANCE = level2DistanceAtSeconds(
  LEVEL2_CONFIG.RUN_DURATION_MS / 1000,
);
export const LEVEL2_RAMP_APPROACH_START = LEVEL2_RAMP_LIP_DISTANCE - 48;

/**
 * Continuous world Y elevation of the Level 2 mountain ascent path & launch ramp,
 * transitioning seamlessly into the airborne Aurora flight plane.
 */
export function level2PathElevationAt(distance: number): { y: number; pitchRad: number } {
  const lipZ = LEVEL2_RAMP_LIP_DISTANCE;
  const flightZ = LEVEL2_FLIGHT_START_DISTANCE;
  const rampStart = LEVEL2_RAMP_APPROACH_START;

  if (distance <= 0) {
    return { y: 0, pitchRad: 0.055 };
  }

  // Phase 1a: Steady snowy mountain climb (0 -> rampStart) rising from y=0 to y=11.5m
  if (distance < rampStart) {
    const u = distance / rampStart;
    const baseSlope = 11.5 / rampStart;
    const y = u * 11.5 + Math.sin(u * Math.PI) * 0.65;
    const dyDz = baseSlope + (Math.cos(u * Math.PI) * Math.PI * 0.65) / rampStart;
    return { y, pitchRad: Math.atan(dyDz) };
  }

  // Phase 1b: Iconic curved upward timber-and-stone ski-jump launch ramp (rampStart -> lipZ)
  // Curves smoothly from y=11.5m up to y=20.2m with an exhilarating ~19° upward ski-jump lip
  if (distance <= lipZ) {
    const span = lipZ - rampStart;
    const u = (distance - rampStart) / span;
    const y = 11.5 + 8.7 * (0.45 * u + 0.55 * u * u);
    const dyDz = (8.7 * (0.45 + 1.1 * u)) / span;
    return { y, pitchRad: Math.atan(dyDz) };
  }

  // Phase 1c -> 2: Smooth takeoff arc from ramp lip (y=20.2m) into high-altitude cruise (y=26.0m)
  if (distance < flightZ) {
    const span = flightZ - lipZ;
    const u = (distance - lipZ) / span;
    // Hermite-like smooth ascent cresting gently into horizontal level flight
    const smooth = 1 - Math.pow(1 - u, 2.4);
    const y = 20.2 + (LEVEL2_CONFIG.CRUISE_ALTITUDE_Y - 20.2) * smooth;
    const dyDz = ((LEVEL2_CONFIG.CRUISE_ALTITUDE_Y - 20.2) * 2.4 * Math.pow(1 - u, 1.4)) / span;
    return { y, pitchRad: Math.atan(dyDz) };
  }

  return { y: LEVEL2_CONFIG.CRUISE_ALTITUDE_Y, pitchRad: 0 };
}

export function level2PhaseAtDistance(distance: number): Level2Phase {
  if (distance < LEVEL2_RAMP_LIP_DISTANCE) return 'ascent';
  if (distance < LEVEL2_FLIGHT_START_DISTANCE) return 'takeoff';
  if (distance >= LEVEL2_FINISH_DISTANCE - 38) return 'finish';
  return 'flight';
}

export function isLevel2HazardKind(kind: CourseItem['kind']): kind is 'cloud_bank' | 'hanging_icicles' {
  return kind === 'cloud_bank' || kind === 'hanging_icicles';
}

/**
 * Pure collision check for Level 2 flight hazards & collectibles.
 * In airborne flight, both lane AND altitude band must match for a collision or pickup.
 * During mountain ascent (ground), lane match is sufficient.
 */
export function doesLevel2ItemCollide(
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
 * Deterministically generates the entire 48-second Level 2 ("Aurora Sky Run") course:
 * - Ascent phase (0..ramp lip): smooth welcoming present trails guiding Santa onto the summit launch ramp (no cheap ground clutter).
 * - Takeoff crest (lip..flight start): clear exhilarating sky arc with celebratory golden present at apex.
 * - Flight phase: ONLY the two defined Level 2 hazards (`cloud_bank`, `hanging_icicles`) plus floating star-patterned presents arranged in swooping sky arcs.
 * - Guaranteed safe reachable route (at most 1 lane OR 1 altitude shift from previous safe cell) and generous reaction spacing.
 * - `hanging_icicles` strictly spawn at mid (1) or high (2) altitude so players can always dive beneath or steer around them.
 * - Clear 75m aurora finish straightaway leading directly through the Aurora Finish Arch.
 */
export function generateLevel2Course(seed: number): CourseItem[] {
  const rng = createSeededRng((seed ^ 0x2026a2) >>> 0);
  const items: CourseItem[] = [];
  let nextId = 1;

  // 1. Ascent phase: inviting curving present ribbons building speed straight up the mountain path onto the launch ramp
  const ascentGifts: Array<{ z: number; lane: LaneIndex; golden?: boolean }> = [
    { z: 46, lane: 0 },
    { z: 55, lane: 0 },
    { z: 64, lane: 0 },
    { z: 102, lane: -1 },
    { z: 111, lane: -1 },
    { z: 120, lane: -1 },
    { z: 158, lane: 1 },
    { z: 167, lane: 1 },
    { z: 176, lane: 1 },
    // Straight center runway leading onto the snowy launch ramp lip
    { z: Math.round(LEVEL2_RAMP_APPROACH_START + 10), lane: 0 },
    { z: Math.round(LEVEL2_RAMP_APPROACH_START + 22), lane: 0 },
    { z: Math.round(LEVEL2_RAMP_APPROACH_START + 34), lane: 0, golden: true },
  ];
  for (const g of ascentGifts) {
    items.push({
      id: nextId++,
      kind: g.golden ? 'golden_gift' : 'gift',
      lane: g.lane,
      altitude: 1,
      z: g.z,
      colorIndex: nextId % 4,
    });
  }

  // Celebratory apex golden gift right after cresting the ramp into the aurora sky
  items.push({
    id: nextId++,
    kind: 'golden_gift',
    lane: 0,
    altitude: 1,
    z: Math.round(LEVEL2_RAMP_LIP_DISTANCE + 24),
    colorIndex: 0,
  });

  // 2. Airborne Aurora Sky Flight phase: strictly cloud_bank & hanging_icicles + safe guiding present arcs
  // Generous ~2.0s post-level-off grace window before the first flight obstacle arrives
  let z = Math.round(LEVEL2_FLIGHT_START_DISTANCE + 60);
  const maxHazardZ = LEVEL2_FINISH_DISTANCE - 78;
  const allLanes: LaneIndex[] = [-1, 0, 1];
  const allAltitudes: AltitudeBand[] = [0, 1, 2];

  let safeLane: LaneIndex = 0;
  let safeAlt: AltitudeBand = 1;
  let rowIndex = 0;

  const placedHazards: Array<{ kind: HazardKind; lane: LaneIndex; altitude: AltitudeBand; z: number }> = [];
  const pendingGifts: Array<{ kind: 'gift' | 'golden_gift'; lane: LaneIndex; altitude: AltitudeBand; z: number; colorIndex: number }> = [];

  while (z < maxHazardZ) {
    const flightProgress = Math.min(
      1,
      Math.max(0, (z - LEVEL2_FLIGHT_START_DISTANCE) / (maxHazardZ - LEVEL2_FLIGHT_START_DISTANCE)),
    );
    // Rhythmic, fair reaction spacing (~44m early -> ~36.5m late; > 1.05s reaction time at 31-35 m/s)
    const rowSpacing = 44 - flightProgress * 7.5 + (rng() - 0.5) * 2.4;

    // Choose next guaranteed safe flight cell reachable in AT MOST 1 single-axis move (1 lane OR 1 altitude)
    if (rowIndex > 0) {
      if (rng() < 0.52) {
        const nextLanes = allLanes.filter((l) => Math.abs(l - safeLane) <= 1);
        safeLane = nextLanes[Math.floor(rng() * nextLanes.length)];
      } else {
        const nextAlts = allAltitudes.filter((a) => Math.abs(a - safeAlt) <= 1);
        safeAlt = nextAlts[Math.floor(rng() * nextAlts.length)];
      }
    }

    // Enforce MAX 1 hazard per lane per row so meshes never vertically overlap or clip into each other!
    const rowHazards: Array<{ kind: HazardKind; lane: LaneIndex; altitude: AltitudeBand }> = [];
    const usedLanes = new Set<LaneIndex>();

    if (rowIndex === 0) {
      // Intro row 0: single clear storm cloud in center-mid; easy 1-step dodge right or climb over
      safeLane = 1;
      safeAlt = 1;
      rowHazards.push({ kind: 'cloud_bank', lane: 0, altitude: 1 });
      usedLanes.add(0);
    } else if (rowIndex === 1) {
      // Intro row 1: single crisp hanging icicle formation at high altitude so player cleanly glides underneath
      safeLane = 1;
      safeAlt = 0;
      rowHazards.push({ kind: 'hanging_icicles', lane: 1, altitude: 2 });
      usedLanes.add(1);
    } else {
      // 1-2 distinct-lane hazards early -> 2 distinct-lane hazards mid/late (ALWAYS >= 1 completely open lane
      // AND every occupied lane has 2 clear altitude bands for crystal-clear 3D readability)
      const desiredCount = flightProgress < 0.22 ? (rng() < 0.55 ? 2 : 1) : 2;

      // When safe altitude is low (0) or mid (1), frequently crown the safe lane with hanging icicles above
      // so diving under gleaming icicles feels iconic and unmistakable!
      if (safeAlt <= 1 && rng() < 0.52) {
        const icicleAlt: AltitudeBand = safeAlt === 0 ? (rng() < 0.65 ? 2 : 1) : 2;
        rowHazards.push({ kind: 'hanging_icicles', lane: safeLane, altitude: icicleAlt });
        usedLanes.add(safeLane);
      }

      let attempts = 0;
      while (rowHazards.length < desiredCount && attempts < 20) {
        attempts += 1;
        const openLanes = allLanes.filter((l) => !usedLanes.has(l));
        if (openLanes.length === 0) break;
        const lane = openLanes[Math.floor(rng() * openLanes.length)];

        // Keep balanced mix of cloud_bank and hanging_icicles across the run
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

    // Guiding airborne present trails strictly aligned with the verified SAFE (safeLane, safeAlt) corridor
    // — NEVER baiting the player into an oncoming hazard!
    if (rng() < 0.88) {
      const isGoldenArc = flightProgress > 0.12 && rng() < 0.24;
      if (isGoldenArc) {
        pendingGifts.push({
          kind: 'golden_gift',
          lane: safeLane,
          altitude: safeAlt,
          z: Math.round((rowZ + 1.5) * 10) / 10,
          colorIndex: 0,
        });
      } else {
        const arcOffsets = [-9, 0, 9];
        for (let g = 0; g < arcOffsets.length; g++) {
          const gz = Math.round((rowZ + arcOffsets[g]) * 10) / 10;
          if (gz > LEVEL2_FLIGHT_START_DISTANCE + 20 && gz < maxHazardZ + 12) {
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

  // Final safety filter: drop any flight gift that sits within 16m of a hazard in the exact same (lane, altitude)
  for (const g of pendingGifts) {
    const conflictsWithHazard = placedHazards.some(
      (h) => h.lane === g.lane && h.altitude === g.altitude && Math.abs(h.z - g.z) < 16,
    );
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

  // 3. Celebratory Aurora Finish Straightaway present arc leading straight through the Aurora Finish Arch
  const finishLeadStart = LEVEL2_FINISH_DISTANCE - 54;
  const finishArcAlts: AltitudeBand[] = [1, 2, 2, 1];
  for (let i = 0; i < finishArcAlts.length; i++) {
    items.push({
      id: nextId++,
      kind: i === finishArcAlts.length - 1 ? 'golden_gift' : 'gift',
      lane: 0,
      altitude: finishArcAlts[i],
      z: Math.round((finishLeadStart + i * 11) * 10) / 10,
      colorIndex: i % 4,
    });
  }

  items.sort((a, b) => a.z - b.z || a.id - b.id);
  return items;
}
