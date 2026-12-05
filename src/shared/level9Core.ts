import {
  type CourseItem,
  GAME_CONFIG,
  type HazardKind,
  type LaneIndex,
  type Level9Phase,
  createSeededRng,
} from './gameCore';

export const LEVEL9_CONFIG = {
  RUN_DURATION_MS: 85_000, // ~85s Whiteout Village Run
  LANE_WIDTH: GAME_CONFIG.LANE_WIDTH, // Exact same 3.3m 3-lane width as Level 1
  BASE_SPEED: 20.8, // m/s emerging from deep pine forest edge onto village road
  MAX_SPEED: 37.2, // Capped pace; challenge comes from tighter rhythm & combined sequences
  TRANSITION_END_DISTANCE: 96, // Forest-exit -> snowy village transition distance
  // Strict curvature limits so turns stay wide, readable, and free of blind-apex traps
  BLIND_APEX_CURVATURE_LIMIT: 0.0022,
  FALLEN_PINE_CURVATURE_LIMIT: 0.00095,
} as const;

/**
 * Smooth forward speed curve (m/s) for Level 9 (~85s Whiteout Village Run).
 * Keeps speed bounded close to Levels 7-8 so storm navigation relies on reading patterns.
 */
export function level9SpeedAtSeconds(tSec: number): number {
  const durationSec = LEVEL9_CONFIG.RUN_DURATION_MS / 1000;
  const t = Math.max(0, Math.min(durationSec, tSec));
  const u = t / durationSec;
  const eased = u < 0.1 ? u * 0.5 : 0.05 + (u - 0.1) * (0.95 / 0.9);
  return LEVEL9_CONFIG.BASE_SPEED + (LEVEL9_CONFIG.MAX_SPEED - LEVEL9_CONFIG.BASE_SPEED) * eased;
}

/**
 * Closed-form integral of level9SpeedAtSeconds(t) from 0 to tSec (meters).
 * Guarantees exact deterministic distance <-> time mapping on server and client.
 */
export function level9DistanceAtSeconds(tSec: number): number {
  const durationSec = LEVEL9_CONFIG.RUN_DURATION_MS / 1000;
  const t = Math.max(0, Math.min(durationSec, tSec));
  const v0 = LEVEL9_CONFIG.BASE_SPEED;
  const dv = LEVEL9_CONFIG.MAX_SPEED - LEVEL9_CONFIG.BASE_SPEED;
  const tKnee = durationSec * 0.1; // 8.5s

  if (t <= tKnee) {
    return v0 * t + (dv * 0.25 * t * t) / durationSec;
  }

  const dKnee = v0 * tKnee + (dv * 0.25 * tKnee * tKnee) / durationSec;
  const dt = t - tKnee;
  const slope = (dv * (0.95 / 0.9)) / durationSec;
  const vKnee = v0 + dv * 0.05;
  return dKnee + vKnee * dt + 0.5 * slope * dt * dt;
}

export const LEVEL9_FINISH_DISTANCE = level9DistanceAtSeconds(
  LEVEL9_CONFIG.RUN_DURATION_MS / 1000,
);

export function level9PhaseAtDistance(distance: number): Level9Phase {
  if (distance < LEVEL9_CONFIG.TRANSITION_END_DISTANCE) return 'transition';
  if (distance >= LEVEL9_FINISH_DISTANCE - 54) return 'finish';
  return 'village';
}

/**
 * Forest-to-village transition factor (1.0 = emerging from Level 8 woods, 0.0 = open snowbound village).
 */
export function level9ForestExitAt(z: number): number {
  if (z <= 32) return 1.0;
  if (z >= 132) return 0.0;
  const u = (z - 32) / 100;
  return 1.0 - u * u * (3 - 2 * u);
}

export interface Level9CurveSegment {
  startZ: number;
  endZ: number;
  /** Lateral shift in meters (+ = right sweep, - = left sweep) */
  deltaX: number;
}

/**
 * Combination of crisp village straightaways and wide C²-smooth curves across ~85s (~2430m),
 * engineered to avoid blind bends while giving wide sightlines through the snowstorm.
 */
export const LEVEL9_CURVE_SEGMENTS: readonly Level9CurveSegment[] = [
  // 0..130m: Forest-exit opening straightaway into Snowy Village outskirts
  { startZ: 130, endZ: 350, deltaX: 34 }, // Wide Right sweep onto Village High Street
  // Positioning Straightaway 1: 350..500m (150m straight corridor)

  { startZ: 500, endZ: 730, deltaX: -34 }, // Wide Left sweep past lantern cottages
  { startZ: 750, endZ: 975, deltaX: 32 }, // Smooth reverse Right arc
  // Positioning Straightaway 2: 975..1140m (165m Market Square straightaway)

  { startZ: 1140, endZ: 1365, deltaX: -36 }, // Wide Left bend around festooned chalets
  // Positioning Straightaway 3: 1365..1520m (155m Lantern Avenue straightaway)

  { startZ: 1520, endZ: 1745, deltaX: 36 }, // Wide Right sweep
  { startZ: 1765, endZ: 1985, deltaX: -32 }, // Smooth reverse Left arc
  // Positioning Straightaway 4: 1985..2135m (150m Village Edge sprint)

  { startZ: 2135, endZ: 2325, deltaX: 24 }, // Gentle Right curve lining up the Finish Plaza
  // Finish Straightaway: 2325..~2430m+ leading straight through the North Pole NETLIFY Finish Arch
];

export interface Level9RoadFrame {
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

/**
 * Evaluates the C²-smooth Level 9 road centerline, tangent slope, curvature,
 * yaw heading, and perpendicular right vector at any forward distance `z`.
 */
export function level9RoadFrameAt(z: number): Level9RoadFrame {
  let centerX = 0;
  let slopeDxDz = 0;
  let curvature = 0;

  for (let i = 0; i < LEVEL9_CURVE_SEGMENTS.length; i++) {
    const seg = LEVEL9_CURVE_SEGMENTS[i];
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
 * Deterministically generates the ~85-second Level 9 ("Whiteout Village Run") course:
 * - Strictly uses the exact 5 Level 1 hazard kinds (`snowman`, `pine_branch`, `snowdrift`,
 *   `ice_patch`, `fallen_pine`) plus collectible `gift` & `golden_gift` — ZERO new hazard types.
 * - Keeps the forest-exit transition (0..112m) obstacle-free with a warm welcoming gift trail.
 * - Never places hazards at blind curve apexes (`|curvature| > BLIND_APEX_CURVATURE_LIMIT`) and keeps
 *   `fallen_pine` strictly solo on clear straightaways with >= 34m unobstructed post-jump landing runway.
 * - Escalates challenge via combined obstacle patterns (two-stage rhythmic sequences pairing lane
 *   dodges with outer-lane `pine_branch` ducks or shifted 2-lane blocks) and slightly tighter
 *   spacing (~20.5–25.5m) while always keeping a 1-step reachable safe lane and fair reaction window.
 */
export function generateLevel9Course(seed: number): CourseItem[] {
  const rng = createSeededRng((seed ^ 0x903e5f) >>> 0);
  const items: CourseItem[] = [];
  let nextId = 1;

  // Welcoming forest-exit gift trail guiding sleigh back into the snowy village street
  const welcomeGifts = [40, 53, 66, 80, 94];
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
  const maxZ = LEVEL9_FINISH_DISTANCE - 68;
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
    const frame = level9RoadFrameAt(z);
    const absCurv = Math.abs(frame.curvature);
    const absSlope = Math.abs(frame.slopeDxDz);

    // Keep tightest curve apexes obstacle-free with guiding safeLane gifts through the snowfall
    if (absCurv > LEVEL9_CONFIG.BLIND_APEX_CURVATURE_LIMIT) {
      if (rng() < 0.74 && z - lastHazardZ >= 12) {
        items.push({
          id: nextId++,
          kind: 'gift',
          lane: safeLane,
          z: Math.round(z * 10) / 10,
          colorIndex: rowIndex % 4,
        });
      }
      z += 14;
      continue;
    }

    const isCurveShoulder = absCurv > 0.0012 || absSlope > 0.16;
    const isStraightaway = absCurv < 0.00045 && absSlope < 0.045;

    // Slightly tighter storm rhythm (~20.5m - 25.5m) without blind corners
    const baseSpacing = isStraightaway
      ? 24.8 - progress * 3.8
      : isCurveShoulder
        ? 27.2 - progress * 3.2
        : 25.6 - progress * 3.4;
    const spacing = Math.max(20.5, baseSpacing + (rng() - 0.5) * 2.2);

    // Smooth 1-step reachable safe lane transition
    const reachableSafe = allLanes.filter((l) => Math.abs(l - safeLane) <= 1);
    safeLane = reachableSafe[Math.floor(rng() * reachableSafe.length)];

    const missingKind = (
      ['snowman', 'snowdrift', 'ice_patch', 'pine_branch', 'fallen_pine'] as HazardKind[]
    ).find((k) => !spawnedKinds.has(k));

    // Solo jumpable fallen_pine strictly on straight/low-curvature corridors with >= 34m landing clearance
    let pineCandidateZ = Math.round(Math.max(z + 5, lastHazardZ + 27.5) * 10) / 10;
    if (
      pineCandidateZ + 5 <= z + 14 &&
      Math.abs(level9RoadFrameAt(pineCandidateZ - 10).curvature) >=
        LEVEL9_CONFIG.FALLEN_PINE_CURVATURE_LIMIT &&
      Math.abs(level9RoadFrameAt(pineCandidateZ + 5 - 10).curvature) <
        LEVEL9_CONFIG.FALLEN_PINE_CURVATURE_LIMIT
    ) {
      pineCandidateZ = Math.round((pineCandidateZ + 5) * 10) / 10;
    }
    const pineApproachFrame = level9RoadFrameAt(pineCandidateZ - 10);
    const pineFrame = level9RoadFrameAt(pineCandidateZ);
    const pineLandingFrame = level9RoadFrameAt(pineCandidateZ + 24);
    const canSpawnFallenPine =
      pineCandidateZ <= z + 14 &&
      Math.abs(pineApproachFrame.curvature) < LEVEL9_CONFIG.FALLEN_PINE_CURVATURE_LIMIT &&
      Math.abs(pineFrame.curvature) < LEVEL9_CONFIG.FALLEN_PINE_CURVATURE_LIMIT &&
      Math.abs(pineFrame.slopeDxDz) < 0.14 &&
      Math.abs(pineLandingFrame.curvature) < LEVEL9_CONFIG.BLIND_APEX_CURVATURE_LIMIT &&
      pineCandidateZ - lastFallenPineZ >= 115 &&
      pineCandidateZ - lastHazardZ >= 27 &&
      pineCandidateZ < maxZ - 38;

    const wantFallenPine =
      canSpawnFallenPine &&
      rowIndex >= 4 &&
      (missingKind === 'fallen_pine' ||
        Math.abs(pineFrame.curvature) < 0.00035 ||
        rng() < 0.68);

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

      if (rng() < 0.84) {
        items.push({
          id: nextId++,
          kind: rng() < 0.36 ? 'golden_gift' : 'gift',
          lane: safeLane,
          z: Math.round((pineZ + 14.5) * 10) / 10,
          colorIndex: rowIndex % 4,
        });
      }

      rowIndex += 1;
      // Strict unobstructed post-landing recovery runway (>= 34m clear after fallen_pine)
      z = pineZ + 35;
      continue;
    }

    // More frequent combined two-stage patterns (lane dodge + outer-lane bough / rhythmic zig-zag)
    // placed only on wide straightaways or gentle curve approaches with clear reaction time (~18-20m)
    const rowZ = Math.round(z * 10) / 10;
    const stageGap = 18.0 + rng() * 2.2;
    const stage2Z = Math.round((rowZ + stageGap) * 10) / 10;
    const stage2Frame = level9RoadFrameAt(stage2Z);
    const canCombinedSequence =
      progress > 0.06 &&
      rowZ - lastSequenceZ >= 62 &&
      rowZ - lastHazardZ >= 23 &&
      stage2Z < maxZ - 34 &&
      absCurv < 0.0015 &&
      Math.abs(stage2Frame.curvature) < 0.0015 &&
      (isStraightaway ? rng() < 0.62 : rng() < 0.48);

    if (canCombinedSequence) {
      const cand1 = allLanes.filter((l) => l !== safeLane);
      const blockCount1 = rowIndex >= 2 && rng() < 0.66 ? 2 : 1;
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

      // Guide present right past Stage 1 safeLane, leading 1 lane over into Stage 2 safeLane2
      items.push({
        id: nextId++,
        kind: 'gift',
        lane: safeLane,
        z: Math.round((rowZ + 3.8) * 10) / 10,
        colorIndex: rowIndex % 4,
      });

      const shiftedOptions = allLanes.filter((l) => l !== safeLane && Math.abs(l - safeLane) <= 1);
      const safeLane2 =
        shiftedOptions.length > 0
          ? shiftedOptions[Math.floor(rng() * shiftedOptions.length)]
          : safeLane;
      safeLane = safeLane2;

      const cand2 = allLanes.filter((l) => l !== safeLane2);
      const blockCount2 = rng() < 0.64 ? 2 : 1;
      const chosen2: LaneIndex[] =
        blockCount2 === 1 ? [cand2[Math.floor(rng() * cand2.length)]] : cand2;

      // Pair combined pattern frequently with an outer-lane pine_branch duck/dodge option
      const stage2Hazards = pickRowHazards(chosen2);
      if (
        stage2Hazards.length === 2 &&
        !stage2Hazards.some((h) => h.kind === 'pine_branch') &&
        rng() < 0.48
      ) {
        const outerIdx = stage2Hazards.findIndex((h) => h.lane === -1 || h.lane === 1);
        if (outerIdx >= 0) {
          stage2Hazards[outerIdx] = { kind: 'pine_branch', lane: stage2Hazards[outerIdx].lane };
        }
      }

      for (const h of stage2Hazards) {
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
        kind: progress > 0.2 && rng() < 0.36 ? 'golden_gift' : 'gift',
        lane: safeLane2,
        z: Math.round((stage2Z + 4.8) * 10) / 10,
        colorIndex: (rowIndex + 1) % 4,
      });

      lastSequenceZ = rowZ;
      lastHazardZ = stage2Z;
      rowIndex += 2;
      z = stage2Z + Math.max(25, spacing + 2.5);
      continue;
    }

    // Standard single-row progressive obstacles (1 early / shoulders, frequent 2-lane blocks later)
    const blockedCount =
      rowIndex < 2
        ? 1
        : isCurveShoulder
          ? rng() < 0.44
            ? 2
            : 1
          : progress < 0.18
            ? rng() < 0.52
              ? 2
              : 1
            : rng() < 0.72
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
    if (rng() < 0.84) {
      const isGolden = progress > 0.12 && rng() < 0.22;
      if (isGolden) {
        items.push({
          id: nextId++,
          kind: 'golden_gift',
          lane: safeLane,
          z: Math.round((rowZ + 2.5) * 10) / 10,
          colorIndex: 0,
        });
      } else {
        const count = rng() < 0.5 ? 3 : 2;
        for (let g = 0; g < count; g++) {
          const gz = Math.round((rowZ - 5.2 + g * 5.8) * 10) / 10;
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
  const finishStart = LEVEL9_FINISH_DISTANCE - 48;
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
