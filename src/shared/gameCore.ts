export type LevelId = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10;

export type LaneIndex = -1 | 0 | 1;

export type AltitudeBand = 0 | 1 | 2;

export type Level2Phase = 'ascent' | 'takeoff' | 'flight' | 'finish';

export type Level3Phase = 'landing' | 'forest' | 'finish';

export type Level4Phase = 'ascent' | 'takeoff' | 'flight' | 'finish';

export type Level5Phase = 'landing' | 'road' | 'finish';

export type Level6Phase = 'ascent' | 'takeoff' | 'storm' | 'aurora' | 'finish';

export type Level7Phase = 'landing' | 'village' | 'finish';

export type Level8Phase = 'transition' | 'descent' | 'finish';

export type Level9Phase = 'transition' | 'village' | 'finish';

export type Level10Phase = 'escape' | 'takeoff' | 'flight' | 'aurora' | 'finish';

export type PlayerAction = 'left' | 'right' | 'jump' | 'duck';

export type HazardKind =
  | 'snowman'
  | 'pine_branch'
  | 'snowdrift'
  | 'ice_patch'
  | 'fallen_pine'
  | 'cloud_bank'
  | 'hanging_icicles';

export type CourseItemKind = 'gift' | 'golden_gift' | HazardKind;

export interface CourseItem {
  id: number;
  kind: CourseItemKind;
  lane: LaneIndex;
  altitude?: AltitudeBand; // Used during Level 2, Level 4 & Level 6 flight (0 = low, 1 = mid, 2 = high)
  z: number; // Forward distance in meters along the course
  colorIndex: number; // Visual variation index (0..3)
}

export type RunStatus = 'active' | 'paused' | 'completed' | 'failed';

export interface RunEventNotice {
  seq: number;
  kind:
    | 'pickup'
    | 'golden_pickup'
    | 'hit'
    | 'slip'
    | 'takeoff'
    | 'gust'
    | 'completed'
    | 'failed'
    | 'rejected';
  itemId?: number;
  hazardKind?: HazardKind;
  lane?: LaneIndex;
  altitude?: AltitudeBand;
  gustDirection?: -1 | 1;
  z?: number;
  pointsDelta?: number;
  combo?: number;
  lives?: number;
  reason?: string;
}

export interface AuthoritativeRunState {
  runId: string;
  level: LevelId;
  phase:
    | 'ground'
    | Level2Phase
    | Level3Phase
    | Level4Phase
    | Level5Phase
    | Level6Phase
    | Level7Phase
    | Level8Phase
    | Level9Phase
    | Level10Phase;
  seed: number;
  status: RunStatus;
  elapsedMs: number;
  durationMs: number;
  distance: number;
  speed: number;
  lane: LaneIndex;
  altitude: AltitudeBand;
  jumpRemainingMs: number;
  duckRemainingMs: number;
  slipRemainingMs: number;
  invulnerableMs: number;
  activeGustDirection?: -1 | 0 | 1;
  gustWarningDirection?: -1 | 0 | 1;
  lives: number;
  maxLives: number;
  score: number;
  combo: number;
  maxCombo: number;
  gifts: number;
  goldenGifts: number;
  lastSeq: number;
  resolvedItemIds: number[];
  verified: boolean;
  serverTimeMs: number;
}

export interface LeaderboardEntry {
  id: string;
  runId: string;
  name: string;
  score: number;
  gifts: number;
  goldenGifts: number;
  maxCombo: number;
  distance: number;
  completed: boolean;
  recordedAt: string;
}

export const GAME_CONFIG = {
  RUN_DURATION_MS: 60_000,
  MAX_LIVES: 3,
  LANE_WIDTH: 3.3,
  BASE_SPEED: 20.5, // m/s at t = 0
  MAX_SPEED: 36.5, // m/s at t = 60s
  JUMP_DURATION_MS: 740,
  DUCK_DURATION_MS: 700,
  SLIP_DURATION_MS: 1150,
  INVULNERABLE_DURATION_MS: 1350,
  // Tight, fair per-obstacle longitudinal half-depths (meters) matching each 3D silhouette
  COLLISION_HALF_DEPTH_SNOWMAN: 0.78,
  COLLISION_HALF_DEPTH_PINE_BRANCH: 0.72,
  COLLISION_HALF_DEPTH_SNOWDRIFT: 0.88,
  COLLISION_HALF_DEPTH_ICE_PATCH: 1.05,
  COLLISION_HALF_DEPTH_FALLEN_PINE: 0.62,
  COLLISION_HALF_DEPTH_CLOUD: 0.82,
  COLLISION_HALF_DEPTH_ICICLES: 0.78,
  COLLISION_HALF_DEPTH_GIFT: 1.95,
  GIFT_BASE_POINTS: 100,
  GOLDEN_GIFT_BASE_POINTS: 350,
  DISTANCE_POINTS_PER_METER: 2,
  COMPLETION_BONUS_POINTS: 1000,
  LIFE_REMAINING_BONUS: 250,
  MAX_COMBO_MULTIPLIER: 5,
  MIN_INPUT_INTERVAL_MS: 15,
  MAX_INPUTS_PER_SECOND: 24,
  MAX_CLIENT_FUTURE_SKEW_MS: 650,
  MAX_CLIENT_STALE_SKEW_MS: 1800,
} as const;

export function laneToWorldX(lane: LaneIndex): number {
  return lane * GAME_CONFIG.LANE_WIDTH;
}

/**
 * Smooth forward speed curve (m/s) as a function of elapsed run time in seconds.
 * Gentle opening 6 seconds so the first run feels immediately approachable.
 */
export function speedAtSeconds(tSec: number): number {
  const clamped = Math.max(0, Math.min(GAME_CONFIG.RUN_DURATION_MS / 1000, tSec));
  const u = clamped / (GAME_CONFIG.RUN_DURATION_MS / 1000);
  // Ease-in-out acceleration curve
  const eased = u < 0.1 ? u * 0.5 : 0.05 + (u - 0.1) * (0.95 / 0.9);
  return GAME_CONFIG.BASE_SPEED + (GAME_CONFIG.MAX_SPEED - GAME_CONFIG.BASE_SPEED) * eased;
}

/**
 * Closed-form integral of speedAtSeconds(t) from 0 to tSec (meters).
 * Guarantees exact deterministic distance <-> time mapping on server and client.
 */
export function distanceAtSeconds(tSec: number): number {
  const durationSec = GAME_CONFIG.RUN_DURATION_MS / 1000;
  const t = Math.max(0, Math.min(durationSec, tSec));
  const v0 = GAME_CONFIG.BASE_SPEED;
  const dv = GAME_CONFIG.MAX_SPEED - GAME_CONFIG.BASE_SPEED;
  const tKnee = durationSec * 0.1; // 6s

  if (t <= tKnee) {
    // speed(x) = v0 + dv * (0.5 * x / durationSec)
    return v0 * t + (dv * 0.25 * t * t) / durationSec;
  }

  const dKnee = v0 * tKnee + (dv * 0.25 * tKnee * tKnee) / durationSec;
  const dt = t - tKnee;
  const slope = (dv * (0.95 / 0.9)) / durationSec;
  const vKnee = v0 + dv * 0.05;
  return dKnee + vKnee * dt + 0.5 * slope * dt * dt;
}

export const COURSE_FINISH_DISTANCE = distanceAtSeconds(GAME_CONFIG.RUN_DURATION_MS / 1000);

export function comboMultiplier(combo: number): number {
  if (combo <= 1) return 1;
  return Math.min(GAME_CONFIG.MAX_COMBO_MULTIPLIER, 1 + Math.floor(combo / 3) * 0.5);
}

/**
 * Deterministic 32-bit PRNG (Mulberry32) shared by server and client.
 */
export function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Deterministically generates the entire ~60-second course from a server seed using
 * strictly the five defined obstacle types:
 * - snowman (single lane, switch lane to dodge)
 * - pine_branch (single roadside lane at head height, duck or switch lane)
 * - snowdrift (prominent staked snow mound in one lane, switch lane to dodge)
 * - ice_patch (cracked glossy pale-blue ice in one lane, switch lane or experience brief controllable slip)
 * - fallen_pine (solo full-road fallen pine tree across all 3 lanes, must jump; generous approach & landing runway)
 */
export function generateCourse(seed: number): CourseItem[] {
  const rng = createSeededRng(seed);
  const items: CourseItem[] = [];
  let nextId = 1;

  // Opening welcome trail of 3 center-lane gifts so first 2.5 seconds feel rewarding
  for (let i = 0; i < 3; i++) {
    items.push({
      id: nextId++,
      kind: 'gift',
      lane: 0,
      z: 34 + i * 9,
      colorIndex: i % 4,
    });
  }

  let z = 76;
  const maxZ = COURSE_FINISH_DISTANCE - 42;
  const allLanes: LaneIndex[] = [-1, 0, 1];
  const singleLaneHazards: HazardKind[] = ['snowman', 'snowdrift', 'pine_branch', 'ice_patch'];
  const nonBranchHazards: HazardKind[] = ['snowman', 'snowdrift', 'ice_patch'];

  let lastOpenLane: LaneIndex = 0;
  let rowIndex = 0;
  let rowsSinceFallenPine = 0;

  while (z < maxZ) {
    const progress = Math.min(1, z / COURSE_FINISH_DISTANCE);

    // Generous, readable reaction distance scaling smoothly with speed
    const baseSpacing = 32 - progress * 10.5 + (rng() - 0.5) * 3.0;

    // Schedule full-road jumpable fallen pine tree on intro row 4 and periodically every 4-5 rows
    const shouldSpawnFallenPine =
      rowIndex === 4 || (rowIndex > 4 && rowsSinceFallenPine >= 4 && (rowsSinceFallenPine >= 5 || rng() < 0.52));

    if (shouldSpawnFallenPine && z + 14 < maxZ) {
      // Extra pre-approach reaction clearance before every full-road fallen pine
      const pineZ = Math.round((z + 10) * 10) / 10;
      items.push({
        id: nextId++,
        kind: 'fallen_pine',
        lane: 0, // Spans all 3 lanes
        z: pineZ,
        colorIndex: Math.floor(rng() * 4),
      });

      // Rewarding present after a clean jump landing
      const rewardZ = Math.round((pineZ + 11.5) * 10) / 10;
      if (rewardZ < maxZ) {
        items.push({
          id: nextId++,
          kind: progress > 0.15 && rng() < 0.38 ? 'golden_gift' : 'gift',
          lane: lastOpenLane,
          z: rewardZ,
          colorIndex: Math.floor(rng() * 4),
        });
      }

      rowsSinceFallenPine = 0;
      rowIndex += 1;
      // Generous post-landing recovery runway before next obstacle row
      z = pineZ + Math.max(28, baseSpacing + 6);
      continue;
    }

    // Pick a guaranteed safe lane reachable in at most 1 lane switch from previous safe lane
    const reachableSafe = allLanes.filter((l) => Math.abs(l - lastOpenLane) <= 1);
    const openLane = reachableSafe[Math.floor(rng() * reachableSafe.length)];
    lastOpenLane = openLane;

    // Early intro rows present 1 obstacle at a time; ramp smoothly to occasional 2-lane patterns
    const twoHazardChance = rowIndex < 4 ? 0 : 0.2 + progress * 0.48;
    const hazardCount = rng() < twoHazardChance ? 2 : 1;

    const candidateHazardLanes = allLanes.filter((l) => l !== openLane);
    if (rng() < 0.5) {
      candidateHazardLanes.reverse();
    }

    // For intro row 2 (pine_branch), guarantee an outer lane (-1 or 1) so the roadside bough reads immediately
    let chosenHazardLanes = candidateHazardLanes.slice(0, hazardCount);
    if (rowIndex === 2 && chosenHazardLanes[0] === 0) {
      const outerCandidate = candidateHazardLanes.find((l) => l !== 0);
      if (outerCandidate !== undefined) {
        chosenHazardLanes = [outerCandidate];
      }
    }

    for (const lane of chosenHazardLanes) {
      let kind: HazardKind;
      if (rowIndex === 0) {
        kind = 'snowman';
      } else if (rowIndex === 1) {
        kind = 'snowdrift';
      } else if (rowIndex === 2) {
        kind = lane === 0 ? 'snowdrift' : 'pine_branch';
      } else if (rowIndex === 3) {
        kind = 'ice_patch';
      } else if (lane === 0) {
        // Keep pine_branch on outer lanes (-1 / 1) where the snowy limb overhangs cleanly from the roadside
        kind = nonBranchHazards[Math.floor(rng() * nonBranchHazards.length)];
      } else {
        kind = singleLaneHazards[Math.floor(rng() * singleLaneHazards.length)];
      }

      items.push({
        id: nextId++,
        kind,
        lane,
        z: Math.round(z * 10) / 10,
        colorIndex: Math.floor(rng() * 4),
      });
    }

    // Place collectible presents strictly in the open safe lane (never as obstacle piles)
    if (rng() < 0.78) {
      const isGolden = progress > 0.12 && rng() < 0.16;
      const trailCount = isGolden ? 1 : rng() < 0.45 ? 3 : 2;
      for (let g = 0; g < trailCount; g++) {
        const gz = z - 4 + g * 5.2;
        if (gz > 28 && gz < maxZ) {
          items.push({
            id: nextId++,
            kind: isGolden ? 'golden_gift' : 'gift',
            lane: openLane,
            z: Math.round(gz * 10) / 10,
            colorIndex: Math.floor(rng() * 4),
          });
        }
      }
    }

    rowsSinceFallenPine += 1;
    rowIndex += 1;
    z += baseSpacing;
  }

  // Sort strictly by z then id for fast deterministic window scans
  items.sort((a, b) => a.z - b.z || a.id - b.id);
  return items;
}

export function isHazardKind(kind: CourseItemKind): kind is HazardKind {
  return (
    kind === 'snowman' ||
    kind === 'pine_branch' ||
    kind === 'snowdrift' ||
    kind === 'ice_patch' ||
    kind === 'fallen_pine' ||
    kind === 'cloud_bank' ||
    kind === 'hanging_icicles'
  );
}

export function isFullWidthHazard(kind: CourseItemKind): boolean {
  return kind === 'fallen_pine';
}

export function isSlipHazard(kind: CourseItemKind): boolean {
  return kind === 'ice_patch';
}

export function getHazardHalfDepth(kind: CourseItemKind): number {
  switch (kind) {
    case 'snowman':
      return GAME_CONFIG.COLLISION_HALF_DEPTH_SNOWMAN;
    case 'pine_branch':
      return GAME_CONFIG.COLLISION_HALF_DEPTH_PINE_BRANCH;
    case 'snowdrift':
      return GAME_CONFIG.COLLISION_HALF_DEPTH_SNOWDRIFT;
    case 'ice_patch':
      return GAME_CONFIG.COLLISION_HALF_DEPTH_ICE_PATCH;
    case 'fallen_pine':
      return GAME_CONFIG.COLLISION_HALF_DEPTH_FALLEN_PINE;
    case 'cloud_bank':
      return GAME_CONFIG.COLLISION_HALF_DEPTH_CLOUD;
    case 'hanging_icicles':
      return GAME_CONFIG.COLLISION_HALF_DEPTH_ICICLES;
    default:
      return GAME_CONFIG.COLLISION_HALF_DEPTH_GIFT;
  }
}

/**
 * Pure hazard clearance rule shared by server and client:
 * - fallen_pine (full-road fallen tree): cleared ONLY by jumping (jumpRemainingMs > 0)
 * - pine_branch (head-height snowy bough): cleared by ducking (duckRemainingMs > 0) or switching lanes
 * - ice_patch (slick cracked ice): avoided by switching lanes or jumping over; hitting it triggers brief controllable slip (not a crash)
 * - snowman & snowdrift: solid 1-lane obstacles avoided by switching lanes
 */
export function isHazardAvoided(
  kind: CourseItemKind,
  jumpRemainingMs: number,
  duckRemainingMs: number,
): boolean {
  if (kind === 'fallen_pine' || kind === 'ice_patch') {
    return jumpRemainingMs > 0;
  }
  if (kind === 'pine_branch') {
    return duckRemainingMs > 0;
  }
  if (kind === 'snowman' || kind === 'snowdrift') {
    return false;
  }
  return true;
}

export function calculateGiftPoints(kind: 'gift' | 'golden_gift', nextCombo: number): number {
  const base =
    kind === 'golden_gift'
      ? GAME_CONFIG.GOLDEN_GIFT_BASE_POINTS
      : GAME_CONFIG.GIFT_BASE_POINTS;
  return Math.round(base * comboMultiplier(nextCombo));
}
