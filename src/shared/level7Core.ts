import {
  type CourseItem,
  GAME_CONFIG,
  type HazardKind,
  type LaneIndex,
  type Level7Phase,
  createSeededRng,
} from './gameCore';

export const LEVEL7_CONFIG = {
  RUN_DURATION_MS: 75_000, // ~75s Twilight Village Loop
  LANE_WIDTH: GAME_CONFIG.LANE_WIDTH, // Exact same 3.3m 3-lane width as Level 1
  BASE_SPEED: 20.6, // m/s opening twilight sky-to-village glide & village entry
  MAX_SPEED: 36.8, // Lively looping pace with generous cornering sightlines
  LANDING_DURATION_SEC: 3.4, // Brief smooth descent from Level 6 Aurora sky onto snowy village road
  LANDING_START_HEIGHT_Y: 16.5,
  // Curvature gates so blind apexes stay obstacle-free and fallen_pine stays on straightaways
  BLIND_APEX_CURVATURE_LIMIT: 0.0028,
  FALLEN_PINE_CURVATURE_LIMIT: 0.0010,
} as const;

/**
 * Smooth forward speed curve (m/s) for Level 7 (~75s Twilight Village Loop).
 */
export function level7SpeedAtSeconds(tSec: number): number {
  const durationSec = LEVEL7_CONFIG.RUN_DURATION_MS / 1000;
  const t = Math.max(0, Math.min(durationSec, tSec));
  const u = t / durationSec;
  const eased = u < 0.1 ? u * 0.5 : 0.05 + (u - 0.1) * (0.95 / 0.9);
  return LEVEL7_CONFIG.BASE_SPEED + (LEVEL7_CONFIG.MAX_SPEED - LEVEL7_CONFIG.BASE_SPEED) * eased;
}

/**
 * Closed-form integral of level7SpeedAtSeconds(t) from 0 to tSec (meters).
 * Guarantees exact deterministic distance <-> time mapping on server and client.
 */
export function level7DistanceAtSeconds(tSec: number): number {
  const durationSec = LEVEL7_CONFIG.RUN_DURATION_MS / 1000;
  const t = Math.max(0, Math.min(durationSec, tSec));
  const v0 = LEVEL7_CONFIG.BASE_SPEED;
  const dv = LEVEL7_CONFIG.MAX_SPEED - LEVEL7_CONFIG.BASE_SPEED;
  const tKnee = durationSec * 0.1; // 7.5s

  if (t <= tKnee) {
    return v0 * t + (dv * 0.25 * t * t) / durationSec;
  }

  const dKnee = v0 * tKnee + (dv * 0.25 * tKnee * tKnee) / durationSec;
  const dt = t - tKnee;
  const slope = (dv * (0.95 / 0.9)) / durationSec;
  const vKnee = v0 + dv * 0.05;
  return dKnee + vKnee * dt + 0.5 * slope * dt * dt;
}

export const LEVEL7_LANDING_END_DISTANCE = level7DistanceAtSeconds(
  LEVEL7_CONFIG.LANDING_DURATION_SEC,
);
export const LEVEL7_FINISH_DISTANCE = level7DistanceAtSeconds(
  LEVEL7_CONFIG.RUN_DURATION_MS / 1000,
);

/**
 * Smooth sky-to-road landing flare for the opening ~3.4 seconds of Level 7.
 * Descends gently from Level 6's Aurora sky onto the snowy twilight village road (y = 0, pitch = 0).
 */
export function level7LandingElevationAt(distance: number): {
  y: number;
  pitchRad: number;
  progress: number;
} {
  if (distance <= 0) {
    return { y: LEVEL7_CONFIG.LANDING_START_HEIGHT_Y, pitchRad: -0.16, progress: 0 };
  }
  if (distance >= LEVEL7_LANDING_END_DISTANCE) {
    return { y: 0, pitchRad: 0, progress: 1 };
  }
  const u = distance / LEVEL7_LANDING_END_DISTANCE;
  const rem = 1 - u;
  const y = LEVEL7_CONFIG.LANDING_START_HEIGHT_Y * rem * rem * (0.4 + 0.6 * rem);
  const dyDz =
    (-LEVEL7_CONFIG.LANDING_START_HEIGHT_Y * (0.8 * rem + 1.8 * rem * rem)) /
    LEVEL7_LANDING_END_DISTANCE;
  const pitchRad = Math.max(-0.22, Math.min(0.02, Math.atan(dyDz) * 0.85));
  return { y, pitchRad, progress: u };
}

export function level7PhaseAtDistance(distance: number): Level7Phase {
  if (distance < LEVEL7_LANDING_END_DISTANCE) return 'landing';
  if (distance >= LEVEL7_FINISH_DISTANCE - 52) return 'finish';
  return 'village';
}

export interface Level7CurveSegment {
  startZ: number;
  endZ: number;
  /** Lateral shift in meters (+ = right sweep, - = left sweep) */
  deltaX: number;
}

/**
 * Wide alternating left-right village loop curves separated by generous alignment straightaways
 * across the ~75s (~2130m) Twilight Village Loop.
 * Each bend uses a C²-continuous quintic smoothstep so slope and curvature ease smoothly from 0
 * at every straightaway boundary—no sudden camera whips or disappearing lanes.
 */
export const LEVEL7_CURVE_SEGMENTS: readonly Level7CurveSegment[] = [
  // Opening Village Entry Straight: 0..135m (touchdown & cozy warm-up)
  // Loop Arc 1 (Wide Right Sweep around outer cottages):
  { startZ: 135, endZ: 345, deltaX: 38 },
  // Positioning Straightaway 1: 345..455m (110m clear line-up straight)

  // Loop Arc 2 & 3 (Grand Left -> Right Village Perimeter Loop):
  { startZ: 455, endZ: 675, deltaX: -48 },
  { startZ: 695, endZ: 910, deltaX: 44 },
  // Positioning Straightaway 2: 910..1025m (115m central twilight square straight)

  // Loop Arc 4 & 5 (Lantern Boulevard Left -> Right Sweep):
  { startZ: 1025, endZ: 1245, deltaX: -46 },
  { startZ: 1265, endZ: 1480, deltaX: 44 },
  // Positioning Straightaway 3: 1480..1590m (110m snowy pines straightaway)

  // Loop Arc 6 & 7 (Return Sweep Left -> Right into Finish Plaza):
  { startZ: 1590, endZ: 1795, deltaX: -38 },
  { startZ: 1815, endZ: 2005, deltaX: 28 },
  // Finish Straightaway: 2005..~2130m+ leading straight through the North Pole NETLIFY Finish Arch
];

export interface Level7RoadFrame {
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
 * Evaluates the C²-smooth Level 7 road centerline, tangent slope, curvature,
 * yaw heading, and perpendicular right vector at any forward distance `z`.
 */
export function level7RoadFrameAt(z: number): Level7RoadFrame {
  let centerX = 0;
  let slopeDxDz = 0;
  let curvature = 0;

  for (let i = 0; i < LEVEL7_CURVE_SEGMENTS.length; i++) {
    const seg = LEVEL7_CURVE_SEGMENTS[i];
    if (z <= seg.startZ) continue;
    if (z >= seg.endZ) {
      centerX += seg.deltaX;
      continue;
    }
    const len = seg.endZ - seg.startZ;
    const u = (z - seg.startZ) / len;
    // Quintic smoothstep: s(u) = 10u³ - 15u⁴ + 6u⁵ (C² continuous)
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
 * Deterministically generates the ~75-second Level 7 ("Twilight Village Loop") course:
 * - Reuses STRICTLY the exact 5 Level 1 obstacle kinds (`snowman`, `pine_branch`, `snowdrift`,
 *   `ice_patch`, `fallen_pine`) plus collectible `gift` & `golden_gift` — ZERO new hazard types.
 * - Keeps the sky-to-village landing zone (0..138m) obstacle-free with a warm welcome gift ribbon.
 * - Avoids blind apexes (`|curvature| > BLIND_APEX_CURVATURE_LIMIT`) and keeps `fallen_pine`
 *   strictly on low-curvature straight sections.
 * - Occasionally schedules readable two-stage obstacle sequences on clear sightlines with generous
 *   between-stage reaction spacing (~18.5–22m) and always guarantees a 1-step reachable safe lane.
 */
export function generateLevel7Course(seed: number): CourseItem[] {
  const rng = createSeededRng((seed ^ 0x7026b7) >>> 0);
  const items: CourseItem[] = [];
  let nextId = 1;

  // Welcoming twilight touchdown gift trail on the opening snowy village straightaway
  const welcomeGifts = [56, 68, 80, 94, 108];
  for (let i = 0; i < welcomeGifts.length; i++) {
    items.push({
      id: nextId++,
      kind: i === welcomeGifts.length - 1 ? 'golden_gift' : 'gift',
      lane: 0,
      z: welcomeGifts[i],
      colorIndex: i % 4,
    });
  }

  let z = 144;
  const maxZ = LEVEL7_FINISH_DISTANCE - 68;
  const allLanes: LaneIndex[] = [-1, 0, 1];
  const outerLanes: LaneIndex[] = [-1, 1];
  const singleLanePool: HazardKind[] = ['snowman', 'snowdrift', 'ice_patch', 'pine_branch'];
  const nonBranchPool: HazardKind[] = ['snowman', 'snowdrift', 'ice_patch'];
  const spawnedKinds = new Set<HazardKind>();

  let safeLane: LaneIndex = 0;
  let lastFallenPineZ = -999;
  let lastTwoStageZ = -999;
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
    const progress = Math.min(1, Math.max(0, (z - 144) / (maxZ - 144)));
    const frame = level7RoadFrameAt(z);
    const absCurv = Math.abs(frame.curvature);
    const absSlope = Math.abs(frame.slopeDxDz);

    // Keep tight/sweeping apexes obstacle-free with a guiding crescent gift ribbon along safeLane
    if (absCurv > LEVEL7_CONFIG.BLIND_APEX_CURVATURE_LIMIT) {
      if (rng() < 0.68 && z - lastHazardZ >= 12) {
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

    const isCurveShoulder = absCurv > 0.0012 || absSlope > 0.16;
    const isStraightaway = absCurv < 0.0005 && absSlope < 0.05;

    const baseSpacing = isStraightaway
      ? 29.0 - progress * 4.5
      : isCurveShoulder
        ? 32.0 - progress * 4.0
        : 30.2 - progress * 4.2;
    const spacing = Math.max(23.5, baseSpacing + (rng() - 0.5) * 2.6);

    // Smooth 1-step reachable lane shift
    const reachableSafe = allLanes.filter((l) => Math.abs(l - safeLane) <= 1);
    safeLane = reachableSafe[Math.floor(rng() * reachableSafe.length)];

    const missingKind = (
      ['snowman', 'snowdrift', 'ice_patch', 'pine_branch', 'fallen_pine'] as HazardKind[]
    ).find((k) => !spawnedKinds.has(k));

    // Jumpable full-road fallen_pine strictly on clear straight/low-curvature approach & landing zones
    const pineCandidateZ = Math.round((z + 5) * 10) / 10;
    const pineApproachFrame = level7RoadFrameAt(pineCandidateZ - 8);
    const pineFrame = level7RoadFrameAt(pineCandidateZ);
    const pineAheadFrame = level7RoadFrameAt(pineCandidateZ + 18);
    const canSpawnFallenPine =
      Math.abs(pineApproachFrame.curvature) < LEVEL7_CONFIG.FALLEN_PINE_CURVATURE_LIMIT &&
      Math.abs(pineFrame.curvature) < LEVEL7_CONFIG.FALLEN_PINE_CURVATURE_LIMIT &&
      Math.abs(pineFrame.slopeDxDz) < 0.14 &&
      Math.abs(pineAheadFrame.curvature) < LEVEL7_CONFIG.BLIND_APEX_CURVATURE_LIMIT &&
      pineCandidateZ - lastFallenPineZ >= 128 &&
      pineCandidateZ - lastHazardZ >= 26 &&
      pineCandidateZ < maxZ - 36;

    const wantFallenPine =
      canSpawnFallenPine &&
      rowIndex >= 4 &&
      (missingKind === 'fallen_pine' ||
        Math.abs(pineFrame.curvature) < 0.00025 ||
        rng() < 0.58);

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

      if (rng() < 0.78) {
        items.push({
          id: nextId++,
          kind: rng() < 0.34 ? 'golden_gift' : 'gift',
          lane: safeLane,
          z: Math.round((pineZ + 13.0) * 10) / 10,
          colorIndex: rowIndex % 4,
        });
      }

      rowIndex += 1;
      z = pineZ + 32;
      continue;
    }

    // Occasional fair two-stage pattern on clear sightlines with generous reaction window (~19-22m apart)
    const rowZ = Math.round(z * 10) / 10;
    const stageGap = 19.5 + rng() * 2.5; // ~0.60-0.78s reaction time between Stage 1 & Stage 2
    const stage2Z = Math.round((rowZ + stageGap) * 10) / 10;
    const stage2Frame = level7RoadFrameAt(stage2Z);
    const canTwoStage =
      progress > 0.14 &&
      rowZ - lastTwoStageZ >= 105 &&
      rowZ - lastHazardZ >= 24 &&
      stage2Z < maxZ - 32 &&
      absCurv < 0.0014 &&
      Math.abs(stage2Frame.curvature) < 0.0014 &&
      rng() < 0.42;

    if (canTwoStage) {
      const cand1 = allLanes.filter((l) => l !== safeLane);
      const blockCount1 = rng() < 0.55 ? 2 : 1;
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

      // Guide present right at Stage 1 safeLane, then step by <= 1 lane into Stage 2 safeLane2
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
      const chosen2: LaneIndex[] =
        rng() < 0.5 ? [cand2[Math.floor(rng() * cand2.length)]] : cand2;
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
        kind: progress > 0.28 && rng() < 0.35 ? 'golden_gift' : 'gift',
        lane: safeLane2,
        z: Math.round((stage2Z + 5.2) * 10) / 10,
        colorIndex: (rowIndex + 1) % 4,
      });

      lastTwoStageZ = rowZ;
      lastHazardZ = stage2Z;
      rowIndex += 2;
      z = stage2Z + 33;
      continue;
    }

    // Standard single-row progressive obstacles (1 early & on curve shoulders, up to 2 on straightaways)
    const blockedCount =
      rowIndex < 3
        ? 1
        : isCurveShoulder
          ? rng() < 0.35
            ? 2
            : 1
          : progress < 0.25
            ? rng() < 0.45
              ? 2
              : 1
            : rng() < 0.64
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
      const isGolden = progress > 0.12 && rng() < 0.20;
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
          const gz = Math.round((rowZ - 5.5 + g * 6.0) * 10) / 10;
          if (gz > 125 && gz < maxZ + 8) {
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

  // Celebratory twilight village finish ribbon leading cleanly through the North Pole NETLIFY Finish Arch
  const finishStart = LEVEL7_FINISH_DISTANCE - 48;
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
