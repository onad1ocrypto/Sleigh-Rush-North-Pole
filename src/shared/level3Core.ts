import {
  type CourseItem,
  GAME_CONFIG,
  type HazardKind,
  type LaneIndex,
  type Level3Phase,
  createSeededRng,
  isFullWidthHazard,
} from './gameCore';

export const LEVEL3_CONFIG = {
  RUN_DURATION_MS: 65_000,
  LANE_WIDTH: GAME_CONFIG.LANE_WIDTH, // Exact same 3.3m lane spacing as Level 1
  BASE_SPEED: 20.5, // m/s during opening sky-to-forest glide & touchdown
  MAX_SPEED: 35.8, // m/s deep in the pine forest
  LANDING_DURATION_SEC: 3.6, // Brief smooth descent from moonlit sky onto snowy road
  LANDING_START_HEIGHT_Y: 15.0,
} as const;

/**
 * Smooth forward speed curve (m/s) for Level 3 (~65s Pine Forest Run).
 * Keeps opening landing & first wide bend welcoming before building lively forest momentum.
 */
export function level3SpeedAtSeconds(tSec: number): number {
  const durationSec = LEVEL3_CONFIG.RUN_DURATION_MS / 1000;
  const t = Math.max(0, Math.min(durationSec, tSec));
  const u = t / durationSec;
  const eased = u < 0.12 ? u * 0.45 : 0.054 + (u - 0.12) * (0.946 / 0.88);
  return LEVEL3_CONFIG.BASE_SPEED + (LEVEL3_CONFIG.MAX_SPEED - LEVEL3_CONFIG.BASE_SPEED) * eased;
}

/**
 * Closed-form integral of level3SpeedAtSeconds(t) from 0 to tSec (meters).
 * Guarantees exact deterministic distance <-> time mapping on server and client.
 */
export function level3DistanceAtSeconds(tSec: number): number {
  const durationSec = LEVEL3_CONFIG.RUN_DURATION_MS / 1000;
  const t = Math.max(0, Math.min(durationSec, tSec));
  const v0 = LEVEL3_CONFIG.BASE_SPEED;
  const dv = LEVEL3_CONFIG.MAX_SPEED - LEVEL3_CONFIG.BASE_SPEED;
  const tKnee = durationSec * 0.12; // 7.8s

  if (t <= tKnee) {
    return v0 * t + (dv * 0.225 * t * t) / durationSec;
  }

  const dKnee = v0 * tKnee + (dv * 0.225 * tKnee * tKnee) / durationSec;
  const dt = t - tKnee;
  const slope = (dv * (0.946 / 0.88)) / durationSec;
  const vKnee = v0 + dv * 0.054;
  return dKnee + vKnee * dt + 0.5 * slope * dt * dt;
}

export const LEVEL3_LANDING_END_DISTANCE = level3DistanceAtSeconds(
  LEVEL3_CONFIG.LANDING_DURATION_SEC,
);
export const LEVEL3_FINISH_DISTANCE = level3DistanceAtSeconds(
  LEVEL3_CONFIG.RUN_DURATION_MS / 1000,
);

/**
 * Smooth sky-to-forest landing descent curve for the opening ~3.6 seconds of Level 3.
 * Touches down flush on the snowy forest road (y = 0, pitch = 0) with zero bounce or snap.
 */
export function level3LandingElevationAt(distance: number): {
  y: number;
  pitchRad: number;
  progress: number;
} {
  if (distance <= 0) {
    return { y: LEVEL3_CONFIG.LANDING_START_HEIGHT_Y, pitchRad: -0.16, progress: 0 };
  }
  if (distance >= LEVEL3_LANDING_END_DISTANCE) {
    return { y: 0, pitchRad: 0, progress: 1 };
  }
  const u = distance / LEVEL3_LANDING_END_DISTANCE;
  // Cubic ease-out landing flare: steeper glide early, velvety horizontal flare at touchdown
  const rem = 1 - u;
  const y = LEVEL3_CONFIG.LANDING_START_HEIGHT_Y * rem * rem * (0.4 + 0.6 * rem);
  const dyDz =
    (-LEVEL3_CONFIG.LANDING_START_HEIGHT_Y * (0.8 * rem + 1.8 * rem * rem)) /
    LEVEL3_LANDING_END_DISTANCE;
  // Gentle nose-down dive easing smoothly to level before runners kiss the snow
  const pitchRad = Math.max(-0.22, Math.min(0.02, Math.atan(dyDz) * 0.85));
  return { y, pitchRad, progress: u };
}

export function level3PhaseAtDistance(distance: number): Level3Phase {
  if (distance < LEVEL3_LANDING_END_DISTANCE) return 'landing';
  if (distance >= LEVEL3_FINISH_DISTANCE - 42) return 'finish';
  return 'forest';
}

interface CurveSegmentSpec {
  startZ: number;
  endZ: number;
  /** Lateral shift in meters (+ = right bend, - = left bend) */
  deltaX: number;
}

/**
 * Gentle, wide, C²-smooth sweeping forest curves across the 65-second Pine Forest Run.
 * Every segment uses a quintic smoothstep (0 velocity & 0 curvature at both endpoints)
 * so transitions are silky-smooth, lanes never vanish, and players always see far ahead.
 */
const LEVEL3_CURVE_SEGMENTS: readonly CurveSegmentSpec[] = [
  // Wide welcoming right sweep after landing (gentle intro curve)
  { startZ: 120, endZ: 340, deltaX: 28 },
  // Broad sweeping left bend into the evergreen grove
  { startZ: 390, endZ: 640, deltaX: -40 },
  // Graceful S-curve right through deeper pine woods
  { startZ: 690, endZ: 930, deltaX: 38 },
  // Long scenic left bend through misty deep forest
  { startZ: 985, endZ: 1235, deltaX: -42 },
  // Rhythmic right bend toward the outer mountain glade
  { startZ: 1290, endZ: 1520, deltaX: 36 },
  // Final gentle left sweep aligning cleanly into the straight finish avenue
  { startZ: 1570, endZ: 1755, deltaX: -20 },
];

export interface Level3RoadFrame {
  centerX: number;
  /** First derivative dX/dZ (bounded gently to <= ~0.28 so road stays wide & readable) */
  slopeDxDz: number;
  /** Second derivative d²X/dZ² (curvature magnitude for banking & obstacle sightline gating) */
  curvature: number;
  /** World Y yaw angle (radians) aligning local -Z along road tangent */
  yaw: number;
  /** Unit right vector components in XZ plane perpendicular to road tangent */
  rightX: number;
  rightZ: number;
}

/**
 * Evaluates the C²-smooth Level 3 forest road centerline, tangent slope, curvature,
 * yaw heading, and perpendicular right vector at any forward course distance `z`.
 */
export function level3RoadFrameAt(z: number): Level3RoadFrame {
  let centerX = 0;
  let slopeDxDz = 0;
  let curvature = 0;

  for (let i = 0; i < LEVEL3_CURVE_SEGMENTS.length; i++) {
    const seg = LEVEL3_CURVE_SEGMENTS[i];
    if (z <= seg.startZ) continue;
    if (z >= seg.endZ) {
      centerX += seg.deltaX;
      continue;
    }
    const len = seg.endZ - seg.startZ;
    const u = (z - seg.startZ) / len;
    // Quintic smoothstep: s(u) = 10u³ - 15u⁴ + 6u⁵ (C² continuous!)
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
 * Computes forest pine density multiplier [0..1] along the 65s course so the woods feel
 * progressively deeper and more atmospheric as Santa races further into the pine forest.
 */
export function level3ForestDensityAt(z: number): number {
  const u = Math.max(0, Math.min(1, z / Math.max(1, LEVEL3_FINISH_DISTANCE)));
  // Open landing glade -> gradually dense deep pine forest -> gentle opening before finish arch
  const deepRamp = Math.min(1, u / 0.55);
  const finishOpen = u > 0.92 ? 1 - ((u - 0.92) / 0.08) * 0.45 : 1;
  return (0.38 + 0.62 * deepRamp) * finishOpen;
}

/**
 * Deterministically generates the 65-second Level 3 ("Pine Forest Run") course.
 * - Uses STRICTLY the exact 5 Level 1 obstacle kinds (`snowman`, `pine_branch`, `snowdrift`,
 *   `ice_patch`, `fallen_pine`) plus collectible `gift` & `golden_gift` — ZERO new obstacle types.
 * - Keeps the sky-to-forest landing zone (0..135m) obstacle-free with welcoming gift ribbons.
 * - Introduces wide curves first, then progressively ramps familiar Level 1 obstacle patterns.
 * - Respects road curvature: avoids placing full-road `fallen_pine` or tight multi-lane rows
 *   at high-curvature bends so players ALWAYS have clear sightlines and fair reaction time!
 */
export function generateLevel3Course(seed: number): CourseItem[] {
  const rng = createSeededRng((seed ^ 0x3026f3) >>> 0);
  const items: CourseItem[] = [];
  let nextId = 1;

  // Welcoming post-landing gift trail down the opening forest straightaway
  const welcomeGifts = [62, 74, 86, 100, 112];
  for (let i = 0; i < welcomeGifts.length; i++) {
    items.push({
      id: nextId++,
      kind: i === welcomeGifts.length - 1 ? 'golden_gift' : 'gift',
      lane: 0,
      z: welcomeGifts[i],
      colorIndex: i % 4,
    });
  }

  let z = 148;
  const maxZ = LEVEL3_FINISH_DISTANCE - 68;
  const allLanes: LaneIndex[] = [-1, 0, 1];
  const outerLanes: LaneIndex[] = [-1, 1];

  const singleLanePool: HazardKind[] = ['snowman', 'snowdrift', 'ice_patch', 'pine_branch'];
  const spawnedKinds = new Set<HazardKind>();
  let safeLane: LaneIndex = 0;
  let lastFallenPineZ = -999;
  let lastHazardZ = 0;
  let rowIndex = 0;

  while (z < maxZ) {
    const progress = Math.min(1, Math.max(0, (z - 148) / (maxZ - 148)));
    const frame = level3RoadFrameAt(z);
    const absCurv = Math.abs(frame.curvature);
    const absSlope = Math.abs(frame.slopeDxDz);
    const isBending = absCurv > 0.0011 || absSlope > 0.16;

    // Extra breathing space on curves so players always read upcoming obstacles early!
    const curveBuffer = isBending ? 5.5 : 0;
    const spacing = 31.5 - progress * 7.5 + curveBuffer + (rng() - 0.5) * 3.0;

    // Smooth reachable lane transitions (at most 1 lane step per row)
    const reachableSafe = allLanes.filter((l) => Math.abs(l - safeLane) <= 1);
    safeLane = reachableSafe[Math.floor(rng() * reachableSafe.length)];

    // Guarantee all 5 Level 1 obstacle kinds appear cleanly across the forest run
    const missingKind = (
      ['snowman', 'snowdrift', 'ice_patch', 'pine_branch', 'fallen_pine'] as HazardKind[]
    ).find((k) => !spawnedKinds.has(k));

    // Full-road jumpable fallen pine ONLY on straight/low-curvature sightlines with generous clearance
    const pineCandidateZ = Math.round((z + 4) * 10) / 10;
    const pineCandidateCurv = Math.abs(level3RoadFrameAt(pineCandidateZ).curvature);
    const canSpawnFallenPine =
      absCurv < 0.0011 &&
      pineCandidateCurv < 0.0011 &&
      z - lastFallenPineZ >= 125 &&
      z - lastHazardZ >= 28 &&
      z < maxZ - 36;

    const wantFallenPine =
      canSpawnFallenPine &&
      ((missingKind === 'fallen_pine' && rowIndex >= 4) ||
        (rowIndex >= 4 && rng() < (progress < 0.3 ? 0.24 : 0.30)));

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

      // Clear lead-in and post-jump gifts on safeLane
      if (rng() < 0.72) {
        items.push({
          id: nextId++,
          kind: rng() < 0.3 ? 'golden_gift' : 'gift',
          lane: safeLane,
          z: Math.round((pineZ + 12.5) * 10) / 10,
          colorIndex: rowIndex % 4,
        });
      }

      rowIndex += 1;
      z = pineZ + 33;
      continue;
    }

    // Early intro curves stay light (1 obstacle); deeper forest builds up to 2 obstacles (never 3!)
    const blockedCount =
      rowIndex < 3 || isBending
        ? 1
        : progress < 0.28
          ? rng() < 0.55
            ? 1
            : 2
          : rng() < 0.62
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
          outerLanes.includes(lane) && !usedBranchInRow
            ? singleLanePool
            : (['snowman', 'snowdrift', 'ice_patch'] as HazardKind[]);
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

    // Collectible gift trails strictly in safeLane (never blocking or baiting into hazards)
    if (rng() < 0.8) {
      const isGolden = progress > 0.12 && rng() < 0.18;
      if (isGolden) {
        items.push({
          id: nextId++,
          kind: 'golden_gift',
          lane: safeLane,
          z: Math.round((rowZ + 2.0) * 10) / 10,
          colorIndex: 0,
        });
      } else {
        const count = rng() < 0.5 ? 3 : 2;
        for (let g = 0; g < count; g++) {
          const gz = Math.round((rowZ - 6 + g * 6.5) * 10) / 10;
          if (gz > 125 && gz < maxZ + 10) {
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

  // Celebratory finish straightaway gifts leading cleanly through the Pine Forest Finish Arch
  const finishStart = LEVEL3_FINISH_DISTANCE - 48;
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
