import {
  type CourseItem,
  GAME_CONFIG,
  type HazardKind,
  type LaneIndex,
  type Level5Phase,
  createSeededRng,
} from './gameCore';

export const LEVEL5_CONFIG = {
  RUN_DURATION_MS: 70_000, // ~70s Twisty North Pole Road
  LANE_WIDTH: GAME_CONFIG.LANE_WIDTH, // Exact same 3.3m 3-lane width as Level 1
  BASE_SPEED: 20.5, // m/s opening sky-to-road glide & first village stretch
  MAX_SPEED: 36.2, // Moderate top speed — challenge comes from S-bends, never unfair speed+density spikes
  LANDING_DURATION_SEC: 3.4, // Brief smooth descent from starry sky onto snowy village road
  LANDING_START_HEIGHT_Y: 15.5,
  // Peak curvature threshold above which hazards are shifted/skipped so blind apexes stay clear
  BLIND_APEX_CURVATURE_LIMIT: 0.0029,
  FALLEN_PINE_CURVATURE_LIMIT: 0.0010,
} as const;

/**
 * Smooth forward speed curve (m/s) for Level 5 (~70s Twisty North Pole Road).
 * Keeps opening landing & initial S-bend approachable while sustaining lively village momentum.
 */
export function level5SpeedAtSeconds(tSec: number): number {
  const durationSec = LEVEL5_CONFIG.RUN_DURATION_MS / 1000;
  const t = Math.max(0, Math.min(durationSec, tSec));
  const u = t / durationSec;
  const eased = u < 0.1 ? u * 0.5 : 0.05 + (u - 0.1) * (0.95 / 0.9);
  return LEVEL5_CONFIG.BASE_SPEED + (LEVEL5_CONFIG.MAX_SPEED - LEVEL5_CONFIG.BASE_SPEED) * eased;
}

/**
 * Closed-form integral of level5SpeedAtSeconds(t) from 0 to tSec (meters).
 * Guarantees exact deterministic distance <-> time mapping on server and client.
 */
export function level5DistanceAtSeconds(tSec: number): number {
  const durationSec = LEVEL5_CONFIG.RUN_DURATION_MS / 1000;
  const t = Math.max(0, Math.min(durationSec, tSec));
  const v0 = LEVEL5_CONFIG.BASE_SPEED;
  const dv = LEVEL5_CONFIG.MAX_SPEED - LEVEL5_CONFIG.BASE_SPEED;
  const tKnee = durationSec * 0.1; // 7s

  if (t <= tKnee) {
    return v0 * t + (dv * 0.25 * t * t) / durationSec;
  }

  const dKnee = v0 * tKnee + (dv * 0.25 * tKnee * tKnee) / durationSec;
  const dt = t - tKnee;
  const slope = (dv * (0.95 / 0.9)) / durationSec;
  const vKnee = v0 + dv * 0.05;
  return dKnee + vKnee * dt + 0.5 * slope * dt * dt;
}

export const LEVEL5_LANDING_END_DISTANCE = level5DistanceAtSeconds(
  LEVEL5_CONFIG.LANDING_DURATION_SEC,
);
export const LEVEL5_FINISH_DISTANCE = level5DistanceAtSeconds(
  LEVEL5_CONFIG.RUN_DURATION_MS / 1000,
);

/**
 * Smooth sky-to-road landing flare for the opening ~3.4 seconds of Level 5.
 * Returns from Level 4's night sky and settles cleanly onto the snowy North Pole road (y = 0, pitch = 0).
 */
export function level5LandingElevationAt(distance: number): {
  y: number;
  pitchRad: number;
  progress: number;
} {
  if (distance <= 0) {
    return { y: LEVEL5_CONFIG.LANDING_START_HEIGHT_Y, pitchRad: -0.16, progress: 0 };
  }
  if (distance >= LEVEL5_LANDING_END_DISTANCE) {
    return { y: 0, pitchRad: 0, progress: 1 };
  }
  const u = distance / LEVEL5_LANDING_END_DISTANCE;
  const rem = 1 - u;
  const y = LEVEL5_CONFIG.LANDING_START_HEIGHT_Y * rem * rem * (0.4 + 0.6 * rem);
  const dyDz =
    (-LEVEL5_CONFIG.LANDING_START_HEIGHT_Y * (0.8 * rem + 1.8 * rem * rem)) /
    LEVEL5_LANDING_END_DISTANCE;
  const pitchRad = Math.max(-0.22, Math.min(0.02, Math.atan(dyDz) * 0.85));
  return { y, pitchRad, progress: u };
}

export function level5PhaseAtDistance(distance: number): Level5Phase {
  if (distance < LEVEL5_LANDING_END_DISTANCE) return 'landing';
  if (distance >= LEVEL5_FINISH_DISTANCE - 52) return 'finish';
  return 'road';
}

export interface Level5CurveSegment {
  startZ: number;
  endZ: number;
  /** Lateral shift in meters (+ = right bend, - = left bend) */
  deltaX: number;
}

/**
 * Four distinct, wide, C²-smooth S-bend pairs interspersed with generous straightaways (~80-85m each)
 * across the ~70s (~1957m) Twisty North Pole Road.
 * Each bend uses a quintic smoothstep (zero slope & zero curvature at endpoints) so transitions
 * between straightaways and S-bends never jerk the camera, hide lanes, or push the player.
 */
export const LEVEL5_CURVE_SEGMENTS: readonly Level5CurveSegment[] = [
  // S-Bend 1 (Welcoming Village S): Right -> Left
  { startZ: 125, endZ: 305, deltaX: 28 },
  { startZ: 320, endZ: 505, deltaX: -36 },
  // Straightaway 1: 505..590m (85m setup straight)

  // S-Bend 2 (Snowy Cottage S): Left -> Right
  { startZ: 590, endZ: 780, deltaX: -32 },
  { startZ: 795, endZ: 990, deltaX: 38 },
  // Straightaway 2: 990..1075m (85m village plaza straight)

  // S-Bend 3 (Festive Lantern S): Right -> Left
  { startZ: 1075, endZ: 1265, deltaX: 34 },
  { startZ: 1280, endZ: 1475, deltaX: -38 },
  // Straightaway 3: 1475..1560m (85m straightaway)

  // S-Bend 4 (Final North Pole S): Left -> Right into Finish Straightaway
  { startZ: 1560, endZ: 1715, deltaX: -26 },
  { startZ: 1730, endZ: 1875, deltaX: 24 },
  // Finish Straightaway: 1875..1957m+ leading cleanly to the NETLIFY Finish Arch
];

export interface Level5RoadFrame {
  centerX: number;
  /** First derivative dX/dZ (bounded <= ~0.38 for sweeping S-curves with crisp forward sightline) */
  slopeDxDz: number;
  /** Second derivative d²X/dZ² (curvature for gentle banking and blind-apex obstacle avoidance) */
  curvature: number;
  /** World Y yaw angle (radians) aligning local -Z along the curved road tangent */
  yaw: number;
  /** Unit right vector components in XZ plane perpendicular to road tangent */
  rightX: number;
  rightZ: number;
}

/**
 * Evaluates the C²-smooth Level 5 road centerline, tangent slope, curvature,
 * yaw heading, and perpendicular right vector at any forward distance `z`.
 */
export function level5RoadFrameAt(z: number): Level5RoadFrame {
  let centerX = 0;
  let slopeDxDz = 0;
  let curvature = 0;

  for (let i = 0; i < LEVEL5_CURVE_SEGMENTS.length; i++) {
    const seg = LEVEL5_CURVE_SEGMENTS[i];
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
 * Deterministically generates the ~70-second Level 5 ("Twisty North Pole Road") course.
 * - Uses STRICTLY the exact 5 Level 1 obstacle kinds (`snowman`, `pine_branch`, `snowdrift`,
 *   `ice_patch`, `fallen_pine`) plus collectible `gift` & `golden_gift` — ZERO new obstacle types.
 * - Keeps the sky-to-road landing zone (0..138m) obstacle-free with a welcoming gift ribbon.
 * - Places obstacles progressively BEFORE or AFTER bends where sightlines are clear, skipping peak
 *   blind-curve apexes (`|curvature| > BLIND_APEX_CURVATURE_LIMIT`) so players always see hazards early.
 * - Slightly tighter fair straightaway patterns than Level 1 without spiking speed & density together,
 *   always guaranteeing a 1-step reachable safe lane.
 * - Places `fallen_pine` strictly on straight/low-curvature sections with generous approach & landing space.
 */
export function generateLevel5Course(seed: number): CourseItem[] {
  const rng = createSeededRng((seed ^ 0x5026a5) >>> 0);
  const items: CourseItem[] = [];
  let nextId = 1;

  // Welcoming post-landing gift ribbon down the opening snowy North Pole straightaway
  const welcomeGifts = [58, 70, 82, 95, 108];
  for (let i = 0; i < welcomeGifts.length; i++) {
    items.push({
      id: nextId++,
      kind: i === welcomeGifts.length - 1 ? 'golden_gift' : 'gift',
      lane: 0,
      z: welcomeGifts[i],
      colorIndex: i % 4,
    });
  }

  let z = 142;
  const maxZ = LEVEL5_FINISH_DISTANCE - 64;
  const allLanes: LaneIndex[] = [-1, 0, 1];
  const outerLanes: LaneIndex[] = [-1, 1];
  const singleLanePool: HazardKind[] = ['snowman', 'snowdrift', 'ice_patch', 'pine_branch'];
  const nonBranchPool: HazardKind[] = ['snowman', 'snowdrift', 'ice_patch'];
  const spawnedKinds = new Set<HazardKind>();

  let safeLane: LaneIndex = 0;
  let lastFallenPineZ = -999;
  let lastHazardZ = 0;
  let rowIndex = 0;

  while (z < maxZ) {
    const progress = Math.min(1, Math.max(0, (z - 142) / (maxZ - 142)));
    const frame = level5RoadFrameAt(z);
    const absCurv = Math.abs(frame.curvature);
    const absSlope = Math.abs(frame.slopeDxDz);

    // Avoid placing hazards right at high-curvature blind apexes: reward the sweeping apex
    // with a clean sightline gift arc along safeLane, then place the next hazard cleanly after the bend!
    if (absCurv > LEVEL5_CONFIG.BLIND_APEX_CURVATURE_LIMIT) {
      if (rng() < 0.65 && z - lastHazardZ >= 12) {
        const apexGiftZ = Math.round(z * 10) / 10;
        items.push({
          id: nextId++,
          kind: 'gift',
          lane: safeLane,
          z: apexGiftZ,
          colorIndex: rowIndex % 4,
        });
      }
      z += 15;
      continue;
    }

    const isCurveShoulder = absCurv > 0.0012 || absSlope > 0.16;
    const isStraightaway = absCurv < 0.0005 && absSlope < 0.05;

    // Slightly tighter, lively rhythm on straights (~24-29.5m) and extra breathing room near bends,
    // without ever spiking both speed and obstacle density unfairly at the same time.
    const baseSpacing = isStraightaway
      ? 28.8 - progress * 5.2
      : isCurveShoulder
        ? 31.5 - progress * 4.5
        : 29.8 - progress * 4.8;
    const spacing = Math.max(22.5, baseSpacing + (rng() - 0.5) * 2.6);

    // Smooth reachable lane transition (at most 1 lane step from previous safe lane)
    const reachableSafe = allLanes.filter((l) => Math.abs(l - safeLane) <= 1);
    safeLane = reachableSafe[Math.floor(rng() * reachableSafe.length)];

    const missingKind = (
      ['snowman', 'snowdrift', 'ice_patch', 'pine_branch', 'fallen_pine'] as HazardKind[]
    ).find((k) => !spawnedKinds.has(k));

    // Full-road jumpable fallen_pine ONLY on straight/low-curvature sightlines with generous approach & landing space
    const pineCandidateZ = Math.round((z + 5) * 10) / 10;
    const pineApproachFrame = level5RoadFrameAt(pineCandidateZ - 8);
    const pineFrame = level5RoadFrameAt(pineCandidateZ);
    const pineAheadFrame = level5RoadFrameAt(pineCandidateZ + 18);
    const canSpawnFallenPine =
      Math.abs(pineApproachFrame.curvature) < LEVEL5_CONFIG.FALLEN_PINE_CURVATURE_LIMIT &&
      Math.abs(pineFrame.curvature) < LEVEL5_CONFIG.FALLEN_PINE_CURVATURE_LIMIT &&
      Math.abs(pineFrame.slopeDxDz) < 0.14 &&
      Math.abs(pineAheadFrame.curvature) < LEVEL5_CONFIG.BLIND_APEX_CURVATURE_LIMIT &&
      pineCandidateZ - lastFallenPineZ >= 120 &&
      pineCandidateZ - lastHazardZ >= 25 &&
      pineCandidateZ < maxZ - 34;

    const wantFallenPine =
      canSpawnFallenPine &&
      rowIndex >= 4 &&
      (missingKind === 'fallen_pine' ||
        Math.abs(pineFrame.curvature) < 0.00025 ||
        rng() < 0.65);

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

      // Rewarding present after clean jump landing
      if (rng() < 0.78) {
        items.push({
          id: nextId++,
          kind: rng() < 0.34 ? 'golden_gift' : 'gift',
          lane: safeLane,
          z: Math.round((pineZ + 12.5) * 10) / 10,
          colorIndex: rowIndex % 4,
        });
      }

      rowIndex += 1;
      z = pineZ + 32;
      continue;
    }

    // Progressive challenge: 1 obstacle early & on curve shoulders, up to 2 obstacles on clear straights
    // (ALWAYS leaves safeLane open — NEVER a 3-lane wall!)
    const blockedCount =
      rowIndex < 3
        ? 1
        : isCurveShoulder
          ? rng() < 0.34
            ? 2
            : 1
          : progress < 0.25
            ? rng() < 0.45
              ? 2
              : 1
            : rng() < 0.66
              ? 2
              : 1;

    const candidateLanes = allLanes.filter((l) => l !== safeLane);
    const chosenLanes: LaneIndex[] =
      blockedCount === 1
        ? [candidateLanes[Math.floor(rng() * candidateLanes.length)]]
        : candidateLanes;

    const rowZ = Math.round(z * 10) / 10;
    let usedBranchInRow = false;

    for (let li = 0; li < chosenLanes.length; li++) {
      const lane = chosenLanes[li];
      let kind: HazardKind;
      if (missingKind && missingKind !== 'fallen_pine') {
        if (missingKind === 'pine_branch' && !outerLanes.includes(lane)) {
          kind = 'snowman';
        } else {
          kind = missingKind;
        }
      } else {
        const pool =
          outerLanes.includes(lane) && !usedBranchInRow ? singleLanePool : nonBranchPool;
        kind = pool[Math.floor(rng() * pool.length)];
      }
      if (kind === 'pine_branch') usedBranchInRow = true;

      items.push({
        id: nextId++,
        kind,
        lane,
        z: rowZ,
        colorIndex: Math.floor(rng() * 4),
      });
      spawnedKinds.add(kind);
    }
    lastHazardZ = rowZ;

    // Collectible presents strictly in safeLane (never colliding with or baiting into hazards)
    if (rng() < 0.82) {
      const isGolden = progress > 0.12 && rng() < 0.19;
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

  // Celebratory finish straightaway gifts leading cleanly through the North Pole NETLIFY Finish Arch
  const finishStart = LEVEL5_FINISH_DISTANCE - 48;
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
