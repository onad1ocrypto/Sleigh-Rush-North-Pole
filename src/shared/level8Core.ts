import {
  type CourseItem,
  GAME_CONFIG,
  type HazardKind,
  type LaneIndex,
  type Level8Phase,
  createSeededRng,
} from './gameCore';

export const LEVEL8_CONFIG = {
  RUN_DURATION_MS: 80_000, // ~80s Deep Pine Descent
  LANE_WIDTH: GAME_CONFIG.LANE_WIDTH, // Exact same 3.3m 3-lane width as Level 1
  BASE_SPEED: 20.6, // m/s leaving the Twilight Village edge seamlessly
  CRUISE_SPEED: 34.2, // Base cruise speed once up to forest pace
  MAX_SPEED: 37.0, // Strict momentum ceiling so downhill surges never outrun hazard readability
  TRANSITION_END_DISTANCE: 92, // Leaving twilight village perimeter into deep pine woodland
  // Horizontal & vertical blind-sightline limits for fair hazard placement
  BLIND_APEX_CURVATURE_LIMIT: 0.0028,
  BLIND_CREST_CURVATURE_Y_LIMIT: 0.00055,
  FALLEN_PINE_CURVATURE_LIMIT: 0.0011,
} as const;

interface SpeedPulseWindow {
  startT: number;
  endT: number;
  amp: number; // + = downhill momentum surge, - = short uphill ease
}

/**
 * C¹-smooth cosine-bell speed modulations (`0.5 * amp * (1 - cos(2π u))`) aligned with
 * the course's three long descents and two short climbs.
 * Peak sum never exceeds LEVEL8_CONFIG.MAX_SPEED (37.0 m/s).
 */
const SPEED_PULSE_WINDOWS: readonly SpeedPulseWindow[] = [
  { startT: 5.5, endT: 22.5, amp: 2.5 }, // Descent 1 surge
  { startT: 22.5, endT: 30.0, amp: -1.4 }, // Climb 1 gentle ease
  { startT: 30.0, endT: 50.0, amp: 2.7 }, // Descent 2 surge
  { startT: 50.0, endT: 56.5, amp: -1.2 }, // Climb 2 gentle ease
  { startT: 56.5, endT: 74.0, amp: 2.8 }, // Descent 3 surge (peaks cleanly at 34.2 + 2.8 = 37.0 m/s)
];

function baseCruiseSpeedAtSeconds(t: number): number {
  const v0 = LEVEL8_CONFIG.BASE_SPEED; // 20.6
  const vKnee = 23.0;
  const vCruise = LEVEL8_CONFIG.CRUISE_SPEED; // 34.2
  if (t <= 8) {
    return v0 + ((vKnee - v0) / 8) * t;
  }
  if (t <= 58) {
    return vKnee + ((vCruise - vKnee) / 50) * (t - 8);
  }
  return vCruise;
}

function baseCruiseDistanceAtSeconds(t: number): number {
  const v0 = LEVEL8_CONFIG.BASE_SPEED;
  const vKnee = 23.0;
  const vCruise = LEVEL8_CONFIG.CRUISE_SPEED;
  if (t <= 8) {
    const accel0 = (vKnee - v0) / 8;
    return v0 * t + 0.5 * accel0 * t * t;
  }
  const d8 = 0.5 * (v0 + vKnee) * 8;
  if (t <= 58) {
    const dt = t - 8;
    const accel1 = (vCruise - vKnee) / 50;
    return d8 + vKnee * dt + 0.5 * accel1 * dt * dt;
  }
  const d58 = d8 + 0.5 * (vKnee + vCruise) * 50;
  return d58 + vCruise * (t - 58);
}

/**
 * Deterministic forward speed curve (m/s) for Level 8 (~80s Deep Pine Descent).
 * Increases smoothly through downhill sections with a strict maximum ceiling of 37.0 m/s.
 */
export function level8SpeedAtSeconds(tSec: number): number {
  const durationSec = LEVEL8_CONFIG.RUN_DURATION_MS / 1000;
  const t = Math.max(0, Math.min(durationSec, tSec));
  let speed = baseCruiseSpeedAtSeconds(t);

  for (let i = 0; i < SPEED_PULSE_WINDOWS.length; i++) {
    const w = SPEED_PULSE_WINDOWS[i];
    if (t > w.startT && t < w.endT) {
      const u = (t - w.startT) / (w.endT - w.startT);
      speed += w.amp * 0.5 * (1 - Math.cos(Math.PI * 2 * u));
    }
  }

  return Math.max(LEVEL8_CONFIG.BASE_SPEED, Math.min(LEVEL8_CONFIG.MAX_SPEED, speed));
}

/**
 * Exact closed-form integral of level8SpeedAtSeconds(t) from 0 to tSec (meters).
 * Guarantees zero drift between server and client across the entire 80-second descent.
 */
export function level8DistanceAtSeconds(tSec: number): number {
  const durationSec = LEVEL8_CONFIG.RUN_DURATION_MS / 1000;
  const t = Math.max(0, Math.min(durationSec, tSec));
  let dist = baseCruiseDistanceAtSeconds(t);

  for (let i = 0; i < SPEED_PULSE_WINDOWS.length; i++) {
    const w = SPEED_PULSE_WINDOWS[i];
    if (t <= w.startT) continue;
    const span = w.endT - w.startT;
    if (t >= w.endT) {
      dist += 0.5 * w.amp * span;
    } else {
      const dt = t - w.startT;
      const k = (Math.PI * 2) / span;
      dist += 0.5 * w.amp * (dt - Math.sin(k * dt) / k);
    }
  }

  return dist;
}

export const LEVEL8_FINISH_DISTANCE = level8DistanceAtSeconds(
  LEVEL8_CONFIG.RUN_DURATION_MS / 1000,
);

export function level8PhaseAtDistance(distance: number): Level8Phase {
  if (distance < LEVEL8_CONFIG.TRANSITION_END_DISTANCE) return 'transition';
  if (distance >= LEVEL8_FINISH_DISTANCE - 54) return 'finish';
  return 'descent';
}

export interface Level8ElevationSegment {
  startZ: number;
  endZ: number;
  /** Vertical elevation delta in meters (- = downhill descent, + = short climb) */
  deltaY: number;
}

/**
 * Smooth multi-stage downhill alpine route with 3 long descents, 2 short gentle climbs,
 * and level transition/finish sections using C² quintic smoothsteps.
 */
export const LEVEL8_ELEVATION_SEGMENTS: readonly Level8ElevationSegment[] = [
  // Village Exit Flat: 0..115m (leaves Level 7 cottages seamlessly)
  { startZ: 115, endZ: 565, deltaY: -22.5 }, // Long Smooth Descent 1
  { startZ: 630, endZ: 800, deltaY: 6.5 }, // Short Gentle Climb 1
  { startZ: 840, endZ: 1440, deltaY: -26.5 }, // Long Smooth Descent 2
  { startZ: 1475, endZ: 1650, deltaY: 6.2 }, // Short Gentle Climb 2
  { startZ: 1700, endZ: 2265, deltaY: -25.0 }, // Long Smooth Descent 3
  // Finish Straight Plaza: 2265m..end (level y = -61.3m approaching Finish Arch)
];

/**
 * Crest-to-drop transition zones where the path pitches down over a summit;
 * kept hazard-free so the player never encounters an obstacle right behind a blind crest.
 */
const BLIND_CREST_WINDOWS: ReadonlyArray<readonly [number, number]> = [
  [785, 880],
  [1635, 1730],
];

export interface Level8ElevationSample {
  y: number;
  /** Vertical slope dy/dz (- = downhill, + = uphill) */
  dyDz: number;
  /** Vertical curvature d²y/dz² */
  curvatureY: number;
  /** Gentle nose pitch angle (radians; + = nose up, - = nose down) */
  pitchRad: number;
}

export function level8ElevationAt(z: number): Level8ElevationSample {
  let y = 0;
  let dyDz = 0;
  let curvatureY = 0;

  for (let i = 0; i < LEVEL8_ELEVATION_SEGMENTS.length; i++) {
    const seg = LEVEL8_ELEVATION_SEGMENTS[i];
    if (z <= seg.startZ) continue;
    if (z >= seg.endZ) {
      y += seg.deltaY;
      continue;
    }
    const len = seg.endZ - seg.startZ;
    const u = (z - seg.startZ) / len;
    const u2 = u * u;
    const u3 = u2 * u;
    const s = u3 * (10 + u * (-15 + 6 * u));
    const dsDu = 30 * u2 * (1 - u) * (1 - u);
    const d2sDu2 = 60 * u * (1 - u) * (1 - 2 * u);

    y += seg.deltaY * s;
    dyDz += (seg.deltaY * dsDu) / len;
    curvatureY += (seg.deltaY * d2sDu2) / (len * len);
  }

  const pitchRad = Math.atan(dyDz);
  return { y, dyDz, curvatureY, pitchRad };
}

export interface Level8CurveSegment {
  startZ: number;
  endZ: number;
  /** Lateral shift in meters (+ = right sweep, - = left sweep) */
  deltaX: number;
}

/**
 * Alternating C²-smooth horizontal S-bends interleaved with clear setup straightaways
 * across the ~80s (~2453m) Deep Pine Descent.
 */
export const LEVEL8_CURVE_SEGMENTS: readonly Level8CurveSegment[] = [
  // 0..125m: Village Exit Straightaway
  // S-Bend 1 (Left -> Right through Descent 1)
  { startZ: 125, endZ: 330, deltaX: -36 },
  { startZ: 350, endZ: 565, deltaX: 44 },
  // Positioning Straightaway 1: 565..695m (130m over Climb 1 approach)

  // S-Bend 2 (Left -> Right into Descent 2)
  { startZ: 695, endZ: 905, deltaX: -38 },
  { startZ: 925, endZ: 1140, deltaX: 42 },
  // Positioning Straightaway 2: 1140..1265m (125m high-speed sightline straight)

  // S-Bend 3 (Right -> Left through Descent 2 & Climb 2 base)
  { startZ: 1265, endZ: 1475, deltaX: 40 },
  { startZ: 1495, endZ: 1705, deltaX: -44 },
  // Positioning Straightaway 3: 1705..1845m (140m setup straight into Descent 3)

  // S-Bend 4 (Left -> Right through Descent 3)
  { startZ: 1845, endZ: 2045, deltaX: -38 },
  { startZ: 2065, endZ: 2265, deltaX: 34 },
  // Finish Straightaway: 2265..~2453m+ leading cleanly to the North Pole NETLIFY Finish Arch
];

export interface Level8RoadFrame {
  centerX: number;
  /** First derivative dX/dZ */
  slopeDxDz: number;
  /** Second derivative d²X/dZ² */
  curvature: number;
  /** World Y yaw angle (radians) aligning local -Z along the curved road tangent */
  yaw: number;
  /** Unit right vector components in XZ plane perpendicular to road tangent */
  rightX: number;
  rightZ: number;
}

export function level8RoadFrameAt(z: number): Level8RoadFrame {
  let centerX = 0;
  let slopeDxDz = 0;
  let curvature = 0;

  for (let i = 0; i < LEVEL8_CURVE_SEGMENTS.length; i++) {
    const seg = LEVEL8_CURVE_SEGMENTS[i];
    if (z <= seg.startZ) continue;
    if (z >= seg.endZ) {
      centerX += seg.deltaX;
      continue;
    }
    const len = seg.endZ - seg.startZ;
    const u = (z - seg.startZ) / len;
    const u2 = u * u;
    const u3 = u2 * u;
    const s = u3 * (10 + u * (-15 + 6 * u));
    const dsDu = 30 * u2 * (1 - u) * (1 - u);
    const d2sDu2 = 60 * u * (1 - u) * (1 - 2 * u);

    centerX += seg.deltaX * s;
    slopeDxDz += (seg.deltaX * dsDu) / len;
    curvature += (seg.deltaX * d2sDu2) / (len * len);
  }

  const invLen = 1 / Math.hypot(slopeDxDz, 1);
  const yaw = -Math.atan(slopeDxDz);
  return {
    centerX,
    slopeDxDz,
    curvature,
    yaw,
    rightX: invLen,
    rightZ: slopeDxDz * invLen,
  };
}

/**
 * Forest density multiplier (0.35 near village exit -> 1.0 deep in pine woodland).
 */
export function level8ForestDensityAt(z: number): number {
  if (z <= 50) return 0.32;
  if (z >= 150) return 1.0;
  const u = (z - 50) / 100;
  return 0.32 + 0.68 * (u * u * (3 - 2 * u));
}

export function isLevel8BlindCrestZone(z: number): boolean {
  for (let i = 0; i < BLIND_CREST_WINDOWS.length; i++) {
    const [a, b] = BLIND_CREST_WINDOWS[i];
    if (z >= a && z <= b) return true;
  }
  const elev = level8ElevationAt(z);
  return Math.abs(elev.curvatureY) > LEVEL8_CONFIG.BLIND_CREST_CURVATURE_Y_LIMIT;
}

/**
 * Deterministically generates the ~80-second Level 8 ("Deep Pine Descent") course:
 * - Strictly uses the exact 5 Level 1 hazard types (`snowman`, `pine_branch`, `snowdrift`,
 *   `ice_patch`, `fallen_pine`) plus collectible `gift` & `golden_gift`.
 * - Leaves the village-exit transition (0..108m) hazard-free with a warm welcoming gift ribbon.
 * - Never places hazards on tight curve apexes (`|curvature| > BLIND_APEX_CURVATURE_LIMIT`) or
 *   blind crest / sharp drop transitions (`isLevel8BlindCrestZone`).
 * - Places slightly punchier patterns before/after S-bends and along clear descent corridors
 *   while always keeping a 1-step reachable safe lane and clean reaction spacing.
 * - Keeps jump-mandatory `fallen_pine` strictly solo with a wide obstacle-free landing runway.
 */
export function generateLevel8Course(seed: number): CourseItem[] {
  const rng = createSeededRng((seed ^ 0x802a9d) >>> 0);
  const items: CourseItem[] = [];
  let nextId = 1;

  // Welcoming village-exit gift ribbon guiding into Deep Pine Descent
  const welcomeGifts = [38, 51, 64, 78, 92];
  for (let i = 0; i < welcomeGifts.length; i++) {
    items.push({
      id: nextId++,
      kind: i === welcomeGifts.length - 1 ? 'golden_gift' : 'gift',
      lane: 0,
      z: welcomeGifts[i],
      colorIndex: i % 4,
    });
  }

  let z = 114;
  const maxZ = LEVEL8_FINISH_DISTANCE - 68;
  const allLanes: LaneIndex[] = [-1, 0, 1];
  const outerLanes: LaneIndex[] = [-1, 1];
  const singleLanePool: HazardKind[] = ['snowman', 'snowdrift', 'ice_patch', 'pine_branch'];
  const nonBranchPool: HazardKind[] = ['snowman', 'snowdrift', 'ice_patch'];
  const spawnedKinds = new Set<HazardKind>();

  let safeLane: LaneIndex = 0;
  let lastFallenPineZ = -999;
  let lastSequenceZ = -999;
  let lastHazardZ = 0;
  let rowIndex = 0;

  const pickRowHazards = (
    chosenLanes: LaneIndex[],
    forcedMissing?: HazardKind,
  ): Array<{ kind: HazardKind; lane: LaneIndex }> => {
    const row: Array<{ kind: HazardKind; lane: LaneIndex }> = [];
    let usedBranchInRow = false;
    for (let li = 0; li < chosenLanes.length; li++) {
      const lane = chosenLanes[li];
      let kind: HazardKind;
      if (forcedMissing && forcedMissing !== 'fallen_pine') {
        if (forcedMissing === 'pine_branch' && !outerLanes.includes(lane)) {
          kind = 'snowman';
        } else {
          kind = forcedMissing;
        }
      } else {
        const pool =
          outerLanes.includes(lane) && !usedBranchInRow ? singleLanePool : nonBranchPool;
        kind = pool[Math.floor(rng() * pool.length)];
      }
      if (kind === 'pine_branch') usedBranchInRow = true;
      row.push({ kind, lane });
    }
    return row;
  };

  while (z < maxZ) {
    const progress = Math.min(1, Math.max(0, (z - 114) / (maxZ - 114)));
    const frame = level8RoadFrameAt(z);
    const absCurv = Math.abs(frame.curvature);
    const absSlope = Math.abs(frame.slopeDxDz);
    const blindCrest = isLevel8BlindCrestZone(z);

    // Keep tight S-bend apexes and climb-to-descent blind crests hazard-free with guiding safeLane gifts
    if (absCurv > LEVEL8_CONFIG.BLIND_APEX_CURVATURE_LIMIT || blindCrest) {
      if (rng() < 0.72 && z - lastHazardZ >= 12) {
        items.push({
          id: nextId++,
          kind: 'gift',
          lane: safeLane,
          z: Math.round(z * 10) / 10,
          colorIndex: rowIndex % 4,
        });
      }
      z += 15;
      continue;
    }

    const curvAhead = Math.abs(level8RoadFrameAt(z + 24).curvature);
    const curvBehind = Math.abs(level8RoadFrameAt(z - 24).curvature);
    const nearBendEntryOrExit =
      (curvAhead > 0.0014 || curvBehind > 0.0014) &&
      absCurv <= LEVEL8_CONFIG.BLIND_APEX_CURVATURE_LIMIT;
    const isStraightaway = absCurv < 0.0005 && absSlope < 0.05;

    // Slightly punchier descent rhythm while keeping generous reaction window (>= 22.5m)
    const baseSpacing = nearBendEntryOrExit
      ? 26.8 - progress * 3.0
      : isStraightaway
        ? 27.5 - progress * 4.0
        : 28.8 - progress * 3.5;
    const spacing = Math.max(22.5, baseSpacing + (rng() - 0.5) * 2.4);

    // Always allow reaching next safe lane in at most 1 lane switch
    const reachableSafe = allLanes.filter((l) => Math.abs(l - safeLane) <= 1);
    safeLane = reachableSafe[Math.floor(rng() * reachableSafe.length)];

    const missingKind = (
      ['snowman', 'snowdrift', 'ice_patch', 'pine_branch', 'fallen_pine'] as HazardKind[]
    ).find((k) => !spawnedKinds.has(k));

    // Jumpable full-road fallen_pine strictly on clear low-curvature steady slopes with wide landing zone
    let pineCandidateZ = Math.round(Math.max(z + 5, lastHazardZ + 28.5) * 10) / 10;
    if (
      pineCandidateZ + 5 <= z + 14 &&
      Math.abs(level8RoadFrameAt(pineCandidateZ - 10).curvature) >=
        LEVEL8_CONFIG.FALLEN_PINE_CURVATURE_LIMIT &&
      Math.abs(level8RoadFrameAt(pineCandidateZ + 5 - 10).curvature) <
        LEVEL8_CONFIG.FALLEN_PINE_CURVATURE_LIMIT
    ) {
      pineCandidateZ = Math.round((pineCandidateZ + 5) * 10) / 10;
    }
    const pineApproachFrame = level8RoadFrameAt(pineCandidateZ - 10);
    const pineFrame = level8RoadFrameAt(pineCandidateZ);
    const pineLandingFrame = level8RoadFrameAt(pineCandidateZ + 22);
    const pineElev = level8ElevationAt(pineCandidateZ);
    const canSpawnFallenPine =
      pineCandidateZ <= z + 14 &&
      Math.abs(pineApproachFrame.curvature) < LEVEL8_CONFIG.FALLEN_PINE_CURVATURE_LIMIT &&
      Math.abs(pineFrame.curvature) < LEVEL8_CONFIG.FALLEN_PINE_CURVATURE_LIMIT &&
      Math.abs(pineFrame.slopeDxDz) < 0.18 &&
      Math.abs(pineLandingFrame.curvature) < LEVEL8_CONFIG.BLIND_APEX_CURVATURE_LIMIT &&
      !isLevel8BlindCrestZone(pineCandidateZ - 10) &&
      !isLevel8BlindCrestZone(pineCandidateZ) &&
      !isLevel8BlindCrestZone(pineCandidateZ + 18) &&
      pineElev.dyDz <= 0.025 &&
      pineCandidateZ - lastFallenPineZ >= 110 &&
      pineCandidateZ - lastHazardZ >= 28 &&
      pineCandidateZ < maxZ - 36;

    const wantFallenPine =
      canSpawnFallenPine &&
      rowIndex >= 4 &&
      (missingKind === 'fallen_pine' ||
        Math.abs(pineFrame.curvature) < 0.0004 ||
        rng() < 0.72);

    if (wantFallenPine) {
      const pineZ = pineCandidateZ;
      items.push({
        id: nextId++,
        kind: 'fallen_pine',
        lane: 0,
        z: pineZ,
        colorIndex: Math.floor(rng() * 4),
      });
      spawnedKinds.add('fallen_pine');
      lastFallenPineZ = pineZ;
      lastHazardZ = pineZ;

      if (rng() < 0.82) {
        items.push({
          id: nextId++,
          kind: rng() < 0.36 ? 'golden_gift' : 'gift',
          lane: safeLane,
          z: Math.round((pineZ + 14.5) * 10) / 10,
          colorIndex: rowIndex % 4,
        });
      }

      rowIndex += 1;
      // Strict clear post-landing zone (>= 35m before any next hazard)
      z = pineZ + 35;
      continue;
    }

    // Readable staggered pre-/post-bend or straightaway two-stage lane shift (never paired with fallen_pine)
    const rowZ = Math.round(z * 10) / 10;
    const stageGap = 20.5 + rng() * 2.5;
    const stage2Z = Math.round((rowZ + stageGap) * 10) / 10;
    const stage2Frame = level8RoadFrameAt(stage2Z);
    const canTwoStage =
      progress > 0.10 &&
      !(rowZ >= 540 && rowZ <= 595 && lastFallenPineZ < 500) &&
      !(rowZ >= 2245 && lastFallenPineZ < 2200) &&
      rowZ - lastSequenceZ >= 95 &&
      rowZ - lastHazardZ >= 26 &&
      stage2Z < maxZ - 34 &&
      absCurv < 0.0018 &&
      Math.abs(stage2Frame.curvature) < 0.0018 &&
      !isLevel8BlindCrestZone(stage2Z) &&
      (nearBendEntryOrExit || rng() < 0.44);

    if (canTwoStage) {
      const cand1 = allLanes.filter((l) => l !== safeLane);
      const blockCount1 = rng() < 0.58 ? 2 : 1;
      const chosen1: LaneIndex[] =
        blockCount1 === 1 ? [cand1[Math.floor(rng() * cand1.length)]] : cand1;
      for (const h of pickRowHazards(chosen1, missingKind)) {
        items.push({
          id: nextId++,
          kind: h.kind,
          lane: h.lane,
          z: rowZ,
          colorIndex: Math.floor(rng() * 4),
        });
        spawnedKinds.add(h.kind);
      }

      items.push({
        id: nextId++,
        kind: 'gift',
        lane: safeLane,
        z: Math.round((rowZ + 4.2) * 10) / 10,
        colorIndex: rowIndex % 4,
      });

      const shiftedOptions = allLanes.filter((l) => l !== safeLane && Math.abs(l - safeLane) <= 1);
      const safeLane2 =
        shiftedOptions.length > 0
          ? shiftedOptions[Math.floor(rng() * shiftedOptions.length)]
          : safeLane;
      safeLane = safeLane2;

      const cand2 = allLanes.filter((l) => l !== safeLane2);
      const chosen2: LaneIndex[] =
        rng() < 0.56 ? [cand2[Math.floor(rng() * cand2.length)]] : cand2;
      for (const h of pickRowHazards(chosen2)) {
        items.push({
          id: nextId++,
          kind: h.kind,
          lane: h.lane,
          z: stage2Z,
          colorIndex: Math.floor(rng() * 4),
        });
        spawnedKinds.add(h.kind);
      }

      items.push({
        id: nextId++,
        kind: progress > 0.22 && rng() < 0.36 ? 'golden_gift' : 'gift',
        lane: safeLane2,
        z: Math.round((stage2Z + 5.4) * 10) / 10,
        colorIndex: (rowIndex + 1) % 4,
      });

      lastSequenceZ = rowZ;
      lastHazardZ = stage2Z;
      rowIndex += 2;
      z = stage2Z + 33;
      continue;
    }

    // Standard single-row progressive obstacle row (1 early & on steeper shoulders, up to 2 on straight/pre-post bends)
    const blockedCount =
      rowIndex < 3
        ? 1
        : absCurv > 0.0014
          ? rng() < 0.38
            ? 2
            : 1
          : nearBendEntryOrExit
            ? rng() < 0.62
              ? 2
              : 1
            : progress < 0.22
              ? rng() < 0.45
                ? 2
                : 1
              : rng() < 0.68
                ? 2
                : 1;

    const candidateLanes = allLanes.filter((l) => l !== safeLane);
    const chosenLanes: LaneIndex[] =
      blockedCount === 1
        ? [candidateLanes[Math.floor(rng() * candidateLanes.length)]]
        : candidateLanes;

    for (const h of pickRowHazards(chosenLanes, missingKind)) {
      items.push({
        id: nextId++,
        kind: h.kind,
        lane: h.lane,
        z: rowZ,
        colorIndex: Math.floor(rng() * 4),
      });
      spawnedKinds.add(h.kind);
    }
    lastHazardZ = rowZ;

    // Safe-lane collectible gifts (never overlapping hazards)
    if (rng() < 0.82) {
      const isGolden = progress > 0.12 && rng() < 0.22;
      if (isGolden) {
        items.push({
          id: nextId++,
          kind: 'golden_gift',
          lane: safeLane,
          z: Math.round((rowZ + 2.6) * 10) / 10,
          colorIndex: 0,
        });
      } else {
        const count = rng() < 0.5 ? 3 : 2;
        for (let g = 0; g < count; g++) {
          const gz = Math.round((rowZ - 5.5 + g * 6.0) * 10) / 10;
          if (gz > 100 && gz < maxZ + 8) {
            items.push({
              id: nextId++,
              kind: 'gift',
              lane: safeLane,
              z: gz,
              colorIndex: (rowIndex + g) % 4,
            });
          }
        }
      }
    }

    rowIndex += 1;
    z += spacing;
  }

  // Celebratory finish ribbon leading cleanly down the straight through the North Pole NETLIFY Arch
  const finishStart = LEVEL8_FINISH_DISTANCE - 50;
  for (let i = 0; i < 4; i++) {
    items.push({
      id: nextId++,
      kind: i === 3 ? 'golden_gift' : 'gift',
      lane: 0,
      z: Math.round((finishStart + i * 9.5) * 10) / 10,
      colorIndex: i % 4,
    });
  }

  items.sort((a, b) => a.z - b.z || a.id - b.id);
  return items;
}
