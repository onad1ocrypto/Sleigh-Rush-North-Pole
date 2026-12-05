import crypto from 'node:crypto';
import {
  AltitudeBand,
  AuthoritativeRunState,
  COURSE_FINISH_DISTANCE,
  CourseItem,
  GAME_CONFIG,
  LaneIndex,
  LevelId,
  PlayerAction,
  RunEventNotice,
  RunStatus,
  calculateGiftPoints,
  distanceAtSeconds,
  generateCourse,
  getHazardHalfDepth,
  isFullWidthHazard,
  isHazardAvoided,
  isHazardKind,
  isSlipHazard,
  speedAtSeconds,
} from '../shared/gameCore';
import {
  LEVEL2_CONFIG,
  LEVEL2_FINISH_DISTANCE,
  LEVEL2_RAMP_LIP_DISTANCE,
  doesLevel2ItemCollide,
  generateLevel2Course,
  level2DistanceAtSeconds,
  level2PhaseAtDistance,
  level2SpeedAtSeconds,
} from '../shared/level2Core';
import {
  LEVEL3_CONFIG,
  LEVEL3_FINISH_DISTANCE,
  generateLevel3Course,
  level3DistanceAtSeconds,
  level3PhaseAtDistance,
  level3SpeedAtSeconds,
} from '../shared/level3Core';
import {
  LEVEL4_CONFIG,
  LEVEL4_FINISH_DISTANCE,
  LEVEL4_RAMP_LIP_DISTANCE,
  type Level4CrosswindZone,
  applyCrosswindLanePush,
  doesLevel4ItemCollide,
  generateLevel4Course,
  generateLevel4Crosswinds,
  level4DistanceAtSeconds,
  level4PhaseAtDistance,
  level4SpeedAtSeconds,
  sampleLevel4CrosswindAt,
} from '../shared/level4Core';
import {
  LEVEL5_CONFIG,
  LEVEL5_FINISH_DISTANCE,
  generateLevel5Course,
  level5DistanceAtSeconds,
  level5PhaseAtDistance,
  level5SpeedAtSeconds,
} from '../shared/level5Core';
import {
  LEVEL6_CONFIG,
  LEVEL6_FINISH_DISTANCE,
  LEVEL6_RAMP_LIP_DISTANCE,
  doesLevel6ItemCollide,
  generateLevel6Course,
  generateLevel6Crosswinds,
  level6DistanceAtSeconds,
  level6PhaseAtDistance,
  level6SpeedAtSeconds,
  sampleLevel6CrosswindAt,
} from '../shared/level6Core';
import {
  LEVEL7_CONFIG,
  LEVEL7_FINISH_DISTANCE,
  generateLevel7Course,
  level7DistanceAtSeconds,
  level7PhaseAtDistance,
  level7SpeedAtSeconds,
} from '../shared/level7Core';
import {
  LEVEL8_CONFIG,
  LEVEL8_FINISH_DISTANCE,
  generateLevel8Course,
  level8DistanceAtSeconds,
  level8PhaseAtDistance,
  level8SpeedAtSeconds,
} from '../shared/level8Core';
import {
  LEVEL9_CONFIG,
  LEVEL9_FINISH_DISTANCE,
  generateLevel9Course,
  level9DistanceAtSeconds,
  level9PhaseAtDistance,
  level9SpeedAtSeconds,
} from '../shared/level9Core';
import {
  LEVEL10_CONFIG,
  LEVEL10_FINISH_DISTANCE,
  LEVEL10_RAMP_LIP_DISTANCE,
  doesLevel10ItemCollide,
  generateLevel10Course,
  generateLevel10Crosswinds,
  isLevel10SkyHazardKind,
  level10DistanceAtSeconds,
  level10PhaseAtDistance,
  level10SpeedAtSeconds,
  sampleLevel10CrosswindAt,
} from '../shared/level10Core';

export interface StartRunResult {
  runId: string;
  sessionToken: string;
  level: LevelId;
  seed: number;
  course: CourseItem[];
  state: AuthoritativeRunState;
}

export interface ProcessInputPayload {
  runId: string;
  sessionToken?: string;
  seq: number;
  action: PlayerAction;
  clientTimeMs?: number;
}

export interface ProcessResult {
  accepted: boolean;
  reason?: string;
  state?: AuthoritativeRunState;
  events: RunEventNotice[];
}

interface InternalRunSession {
  runId: string;
  sessionToken: string;
  level: LevelId;
  durationMs: number;
  finishDistance: number;
  seed: number;
  course: CourseItem[];
  crosswinds: Level4CrosswindZone[];
  triggeredGustIds: Set<number>;
  status: RunStatus;
  createdAtMs: number;
  lastUpdatedWallMs: number;
  elapsedMs: number;
  distance: number;
  lane: LaneIndex;
  altitude: AltitudeBand;
  takeoffEmitted: boolean;
  jumpRemainingMs: number;
  duckRemainingMs: number;
  slipRemainingMs: number;
  invulnerableMs: number;
  lives: number;
  bonusScore: number; // Points from gifts + completion/life bonuses
  combo: number;
  maxCombo: number;
  gifts: number;
  goldenGifts: number;
  lastSeq: number;
  lastAction: PlayerAction | null;
  lastInputWallMs: number;
  recentInputTimes: number[];
  resolvedItems: Set<number>;
  recordedToLeaderboard: boolean;
}

const VALID_ACTIONS: ReadonlySet<string> = new Set(['left', 'right', 'jump', 'duck']);
const MAX_ACTIVE_SESSIONS = 500;
const SESSION_TTL_MS = 10 * 60_000;

function timingSafeEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export interface AuthoritativeRunEngineOptions {
  now?: () => number;
  onRunFinished?: (state: AuthoritativeRunState) => void;
}

export class AuthoritativeRunEngine {
  private readonly sessions = new Map<string, InternalRunSession>();
  private readonly now: () => number;
  private readonly onRunFinished?: (state: AuthoritativeRunState) => void;

  constructor(options: AuthoritativeRunEngineOptions = {}) {
    this.now = options.now ?? (() => Date.now());
    this.onRunFinished = options.onRunFinished;
  }

  private pruneExpiredSessions(): void {
    const current = this.now();
    for (const [id, session] of this.sessions.entries()) {
      if (current - session.lastUpdatedWallMs > SESSION_TTL_MS) {
        this.sessions.delete(id);
      }
    }
    if (this.sessions.size >= MAX_ACTIVE_SESSIONS) {
      const oldestKey = this.sessions.keys().next().value;
      if (oldestKey) this.sessions.delete(oldestKey);
    }
  }

  startRun(customSeed?: number, requestedLevel: LevelId = 1): StartRunResult {
    this.pruneExpiredSessions();
    const currentWall = this.now();
    const runId = crypto.randomUUID();
    const sessionToken = crypto.randomBytes(24).toString('hex');
    const level: LevelId =
      requestedLevel === 10
        ? 10
        : requestedLevel === 9
          ? 9
          : requestedLevel === 8
            ? 8
            : requestedLevel === 7
              ? 7
              : requestedLevel === 6
                ? 6
                : requestedLevel === 5
                  ? 5
                  : requestedLevel === 4
                    ? 4
                    : requestedLevel === 3
                      ? 3
                      : requestedLevel === 2
                        ? 2
                        : 1;
    const seed =
      typeof customSeed === 'number' && Number.isInteger(customSeed) && customSeed > 0
        ? customSeed >>> 0
        : crypto.randomInt(100_000, 2_147_000_000);

    const course =
      level === 10
        ? generateLevel10Course(seed)
        : level === 9
          ? generateLevel9Course(seed)
          : level === 8
            ? generateLevel8Course(seed)
            : level === 7
              ? generateLevel7Course(seed)
              : level === 6
                ? generateLevel6Course(seed)
                : level === 5
                  ? generateLevel5Course(seed)
                  : level === 4
                    ? generateLevel4Course(seed)
                    : level === 3
                      ? generateLevel3Course(seed)
                      : level === 2
                        ? generateLevel2Course(seed)
                        : generateCourse(seed);
    const crosswinds =
      level === 10
        ? generateLevel10Crosswinds(seed)
        : level === 6
          ? generateLevel6Crosswinds(seed)
          : level === 4
            ? generateLevel4Crosswinds(seed)
            : [];
    const durationMs =
      level === 10
        ? LEVEL10_CONFIG.RUN_DURATION_MS
        : level === 9
          ? LEVEL9_CONFIG.RUN_DURATION_MS
          : level === 8
            ? LEVEL8_CONFIG.RUN_DURATION_MS
            : level === 7
              ? LEVEL7_CONFIG.RUN_DURATION_MS
              : level === 6
                ? LEVEL6_CONFIG.RUN_DURATION_MS
                : level === 5
                  ? LEVEL5_CONFIG.RUN_DURATION_MS
                  : level === 4
                    ? LEVEL4_CONFIG.RUN_DURATION_MS
                    : level === 3
                      ? LEVEL3_CONFIG.RUN_DURATION_MS
                      : level === 2
                        ? LEVEL2_CONFIG.RUN_DURATION_MS
                        : GAME_CONFIG.RUN_DURATION_MS;
    const finishDistance =
      level === 10
        ? LEVEL10_FINISH_DISTANCE
        : level === 9
          ? LEVEL9_FINISH_DISTANCE
          : level === 8
            ? LEVEL8_FINISH_DISTANCE
            : level === 7
              ? LEVEL7_FINISH_DISTANCE
              : level === 6
                ? LEVEL6_FINISH_DISTANCE
                : level === 5
                  ? LEVEL5_FINISH_DISTANCE
                  : level === 4
                    ? LEVEL4_FINISH_DISTANCE
                    : level === 3
                      ? LEVEL3_FINISH_DISTANCE
                      : level === 2
                        ? LEVEL2_FINISH_DISTANCE
                        : COURSE_FINISH_DISTANCE;
    const session: InternalRunSession = {
      runId,
      sessionToken,
      level,
      durationMs,
      finishDistance,
      seed,
      course,
      crosswinds,
      triggeredGustIds: new Set<number>(),
      status: 'active',
      createdAtMs: currentWall,
      lastUpdatedWallMs: currentWall,
      elapsedMs: 0,
      distance: 0,
      lane: 0,
      altitude: level === 2 || level === 4 || level === 6 || level === 10 ? 1 : 0,
      takeoffEmitted: false,
      jumpRemainingMs: 0,
      duckRemainingMs: 0,
      slipRemainingMs: 0,
      invulnerableMs: 0,
      lives: GAME_CONFIG.MAX_LIVES,
      bonusScore: 0,
      combo: 0,
      maxCombo: 0,
      gifts: 0,
      goldenGifts: 0,
      lastSeq: 0,
      lastAction: null,
      lastInputWallMs: 0,
      recentInputTimes: [],
      resolvedItems: new Set<number>(),
      recordedToLeaderboard: false,
    };

    this.sessions.set(runId, session);
    return {
      runId,
      sessionToken,
      level,
      seed,
      course,
      state: this.toPublicState(session),
    };
  }

  verifySessionToken(runId: string, token: unknown): boolean {
    if (typeof runId !== 'string' || typeof token !== 'string') return false;
    const session = this.sessions.get(runId);
    if (!session) return false;
    return timingSafeEquals(session.sessionToken, token);
  }

  getRunState(runId: string): AuthoritativeRunState | null {
    const session = this.sessions.get(runId);
    if (!session) return null;
    this.advanceSessionToWallClock(session);
    return this.toPublicState(session);
  }

  tickRun(runId: string): { state: AuthoritativeRunState | null; events: RunEventNotice[] } {
    const session = this.sessions.get(runId);
    if (!session) return { state: null, events: [] };
    const events = this.advanceSessionToWallClock(session);
    return { state: this.toPublicState(session), events };
  }

  pauseRun(runId: string, sessionToken?: string, seq?: number): ProcessResult {
    const session = this.sessions.get(runId);
    if (!session) {
      return { accepted: false, reason: 'unknown_run', events: [] };
    }
    if (!sessionToken || !timingSafeEquals(session.sessionToken, sessionToken)) {
      return { accepted: false, reason: 'invalid_token', events: [] };
    }
    if (typeof seq === 'number') {
      if (!Number.isInteger(seq) || seq <= session.lastSeq) {
        return {
          accepted: false,
          reason: 'stale_or_replayed',
          state: this.toPublicState(session),
          events: [],
        };
      }
      session.lastSeq = seq;
    }
    if (session.status !== 'active') {
      return {
        accepted: false,
        reason: 'run_not_active',
        state: this.toPublicState(session),
        events: [],
      };
    }
    const events = this.advanceSessionToWallClock(session);
    if (session.status === 'active') {
      session.status = 'paused';
      session.lastUpdatedWallMs = this.now();
    }
    return { accepted: true, state: this.toPublicState(session), events };
  }

  resumeRun(runId: string, sessionToken?: string, seq?: number): ProcessResult {
    const session = this.sessions.get(runId);
    if (!session) {
      return { accepted: false, reason: 'unknown_run', events: [] };
    }
    if (!sessionToken || !timingSafeEquals(session.sessionToken, sessionToken)) {
      return { accepted: false, reason: 'invalid_token', events: [] };
    }
    if (typeof seq === 'number') {
      if (!Number.isInteger(seq) || seq <= session.lastSeq) {
        return {
          accepted: false,
          reason: 'stale_or_replayed',
          state: this.toPublicState(session),
          events: [],
        };
      }
      session.lastSeq = seq;
    }
    if (session.status !== 'paused') {
      return {
        accepted: false,
        reason: 'run_not_paused',
        state: this.toPublicState(session),
        events: [],
      };
    }
    session.status = 'active';
    session.lastUpdatedWallMs = this.now();
    return { accepted: true, state: this.toPublicState(session), events: [] };
  }

  processInput(payload: Partial<ProcessInputPayload>): ProcessResult {
    if (!payload || typeof payload !== 'object') {
      return { accepted: false, reason: 'malformed_payload', events: [] };
    }
    const { runId, sessionToken, seq, action, clientTimeMs } = payload;

    if (typeof runId !== 'string' || runId.length === 0) {
      return { accepted: false, reason: 'unknown_run', events: [] };
    }
    const session = this.sessions.get(runId);
    if (!session) {
      return { accepted: false, reason: 'unknown_run', events: [] };
    }
    if (typeof sessionToken !== 'string' || !timingSafeEquals(session.sessionToken, sessionToken)) {
      return {
        accepted: false,
        reason: 'invalid_token',
        events: [{ seq: Number.isInteger(seq) ? (seq as number) : 0, kind: 'rejected', reason: 'invalid_token' }],
      };
    }
    if (typeof action !== 'string' || !VALID_ACTIONS.has(action)) {
      return {
        accepted: false,
        reason: 'invalid_action',
        state: this.toPublicState(session),
        events: [{ seq: Number.isInteger(seq) ? (seq as number) : 0, kind: 'rejected', reason: 'invalid_action' }],
      };
    }
    if (typeof seq !== 'number' || !Number.isInteger(seq) || seq <= 0 || seq > 100_000) {
      return {
        accepted: false,
        reason: 'invalid_seq',
        state: this.toPublicState(session),
        events: [{ seq: 0, kind: 'rejected', reason: 'invalid_seq' }],
      };
    }
    if (seq <= session.lastSeq) {
      return {
        accepted: false,
        reason: 'stale_or_replayed',
        state: this.toPublicState(session),
        events: [{ seq, kind: 'rejected', reason: 'stale_or_replayed' }],
      };
    }

    // Advance simulation first up to current server wall clock
    const events = this.advanceSessionToWallClock(session);

    if (session.status !== 'active') {
      return {
        accepted: false,
        reason: 'run_not_active',
        state: this.toPublicState(session),
        events,
      };
    }

    // Validate optional client timestamp against server elapsed time
    if (clientTimeMs !== undefined) {
      if (typeof clientTimeMs !== 'number' || !Number.isFinite(clientTimeMs) || clientTimeMs < 0) {
        return {
          accepted: false,
          reason: 'invalid_timing',
          state: this.toPublicState(session),
          events: [...events, { seq, kind: 'rejected', reason: 'invalid_timing' }],
        };
      }
      if (clientTimeMs > session.elapsedMs + GAME_CONFIG.MAX_CLIENT_FUTURE_SKEW_MS) {
        return {
          accepted: false,
          reason: 'future_timestamp',
          state: this.toPublicState(session),
          events: [...events, { seq, kind: 'rejected', reason: 'future_timestamp' }],
        };
      }
      if (clientTimeMs < session.elapsedMs - GAME_CONFIG.MAX_CLIENT_STALE_SKEW_MS) {
        return {
          accepted: false,
          reason: 'stale_timestamp',
          state: this.toPublicState(session),
          events: [...events, { seq, kind: 'rejected', reason: 'stale_timestamp' }],
        };
      }
    }

    // Rate-limit impossible burst spam (in Level 2 & Level 4 flight, allow simultaneous orthogonal
    // lane + altitude chords like Left + Up without rejecting the second axis!)
    const currentWall = this.now();
    const isFlightAirborne =
      (session.level === 2 && session.distance >= LEVEL2_RAMP_LIP_DISTANCE - 8) ||
      (session.level === 4 && session.distance >= LEVEL4_RAMP_LIP_DISTANCE - 8) ||
      (session.level === 6 && session.distance >= LEVEL6_RAMP_LIP_DISTANCE - 8) ||
      (session.level === 10 && session.distance >= LEVEL10_RAMP_LIP_DISTANCE - 8);
    const isFlightOrthogonalChord =
      isFlightAirborne &&
      session.lastAction !== null &&
      ((session.lastAction === 'left' || session.lastAction === 'right') !==
        (action === 'left' || action === 'right'));

    if (
      !isFlightOrthogonalChord &&
      session.lastInputWallMs > 0 &&
      currentWall - session.lastInputWallMs < GAME_CONFIG.MIN_INPUT_INTERVAL_MS
    ) {
      return {
        accepted: false,
        reason: 'rate_limited',
        state: this.toPublicState(session),
        events: [...events, { seq, kind: 'rejected', reason: 'rate_limited' }],
      };
    }
    session.recentInputTimes = session.recentInputTimes.filter((t) => currentWall - t < 1000);
    if (session.recentInputTimes.length >= GAME_CONFIG.MAX_INPUTS_PER_SECOND) {
      return {
        accepted: false,
        reason: 'rate_limited',
        state: this.toPublicState(session),
        events: [...events, { seq, kind: 'rejected', reason: 'rate_limited' }],
      };
    }

    session.lastSeq = seq;
    session.lastAction = action as PlayerAction;
    session.lastInputWallMs = currentWall;
    session.recentInputTimes.push(currentWall);

    // Apply validated action to authoritative state
    if (action === 'left') {
      if (session.lane > -1) {
        session.lane = (session.lane - 1) as LaneIndex;
      }
    } else if (action === 'right') {
      if (session.lane < 1) {
        session.lane = (session.lane + 1) as LaneIndex;
      }
    } else if (action === 'jump') {
      if (isFlightAirborne) {
        if (session.altitude < 2) {
          session.altitude = (session.altitude + 1) as AltitudeBand;
        }
      } else if (session.jumpRemainingMs <= 120) {
        session.jumpRemainingMs = GAME_CONFIG.JUMP_DURATION_MS;
        session.duckRemainingMs = 0;
      }
    } else if (action === 'duck') {
      if (isFlightAirborne) {
        if (session.altitude > 0) {
          session.altitude = (session.altitude - 1) as AltitudeBand;
        }
      } else {
        session.duckRemainingMs = GAME_CONFIG.DUCK_DURATION_MS;
        session.jumpRemainingMs = 0;
      }
    }

    return {
      accepted: true,
      state: this.toPublicState(session),
      events,
    };
  }

  private advanceSessionToWallClock(session: InternalRunSession): RunEventNotice[] {
    if (session.status !== 'active') return [];
    const currentWall = this.now();
    const rawDeltaMs = Math.max(0, currentWall - session.lastUpdatedWallMs);
    session.lastUpdatedWallMs = currentWall;
    if (rawDeltaMs === 0) return [];

    // Step in deterministic <= 50ms substeps so fast movement never tunnels past items
    const events: RunEventNotice[] = [];
    let remaining = rawDeltaMs;

    while (remaining > 0 && session.status === 'active') {
      const stepMs = Math.min(remaining, 50);
      remaining -= stepMs;

      const prevDistance = session.distance;
      session.elapsedMs = Math.min(session.durationMs, session.elapsedMs + stepMs);
      session.distance =
        session.level === 10
          ? level10DistanceAtSeconds(session.elapsedMs / 1000)
          : session.level === 9
            ? level9DistanceAtSeconds(session.elapsedMs / 1000)
            : session.level === 8
              ? level8DistanceAtSeconds(session.elapsedMs / 1000)
              : session.level === 7
                ? level7DistanceAtSeconds(session.elapsedMs / 1000)
                : session.level === 6
                  ? level6DistanceAtSeconds(session.elapsedMs / 1000)
                  : session.level === 5
                    ? level5DistanceAtSeconds(session.elapsedMs / 1000)
                    : session.level === 4
                      ? level4DistanceAtSeconds(session.elapsedMs / 1000)
                      : session.level === 3
                        ? level3DistanceAtSeconds(session.elapsedMs / 1000)
                        : session.level === 2
                          ? level2DistanceAtSeconds(session.elapsedMs / 1000)
                          : distanceAtSeconds(session.elapsedMs / 1000);

      // Emit exact takeoff event when cresting the Level 2, 4, 6, or 10 launch ramp (preserve any crest altitude input!)
      const takeoffLipZ =
        session.level === 10
          ? LEVEL10_RAMP_LIP_DISTANCE
          : session.level === 6
            ? LEVEL6_RAMP_LIP_DISTANCE
            : session.level === 4
              ? LEVEL4_RAMP_LIP_DISTANCE
              : session.level === 2
                ? LEVEL2_RAMP_LIP_DISTANCE
                : Infinity;
      if (
        (session.level === 2 ||
          session.level === 4 ||
          session.level === 6 ||
          session.level === 10) &&
        !session.takeoffEmitted &&
        session.distance >= takeoffLipZ
      ) {
        session.takeoffEmitted = true;
        session.jumpRemainingMs = 0;
        session.duckRemainingMs = 0;
        events.push({
          seq: session.lastSeq,
          kind: 'takeoff',
          altitude: session.altitude,
          z: takeoffLipZ,
          lives: session.lives,
          combo: session.combo,
        });
      }

      // Level 4, 6, & 10 deterministic controllable crosswind gusts (environmental push, never a crash hazard)
      if (session.level === 4 || session.level === 6 || session.level === 10) {
        for (const cw of session.crosswinds) {
          if (
            !session.triggeredGustIds.has(cw.id) &&
            prevDistance < cw.pushAtZ &&
            session.distance >= cw.pushAtZ
          ) {
            session.triggeredGustIds.add(cw.id);
            session.lane = applyCrosswindLanePush(session.lane, cw.direction);
            events.push({
              seq: session.lastSeq,
              kind: 'gust',
              gustDirection: cw.direction,
              lane: session.lane,
              altitude: session.altitude,
              z: cw.pushAtZ,
              lives: session.lives,
              combo: session.combo,
            });
          }
        }
      }

      // Resolve course items swept across [prevDistance, session.distance]
      this.resolveOverlaps(session, prevDistance, session.distance, events);

      // Decay action timers after evaluating current substep
      session.jumpRemainingMs = Math.max(0, session.jumpRemainingMs - stepMs);
      session.duckRemainingMs = Math.max(0, session.duckRemainingMs - stepMs);
      session.slipRemainingMs = Math.max(0, session.slipRemainingMs - stepMs);
      session.invulnerableMs = Math.max(0, session.invulnerableMs - stepMs);

      if (session.status === 'active' && session.elapsedMs >= session.durationMs) {
        session.status = 'completed';
        session.distance = session.finishDistance;
        session.bonusScore +=
          GAME_CONFIG.COMPLETION_BONUS_POINTS + session.lives * GAME_CONFIG.LIFE_REMAINING_BONUS;
        events.push({
          seq: session.lastSeq,
          kind: 'completed',
          lives: session.lives,
          combo: session.combo,
          pointsDelta:
            GAME_CONFIG.COMPLETION_BONUS_POINTS + session.lives * GAME_CONFIG.LIFE_REMAINING_BONUS,
        });
        this.notifyFinished(session);
      }
    }

    return events;
  }

  private resolveOverlaps(
    session: InternalRunSession,
    prevZ: number,
    currZ: number,
    events: RunEventNotice[],
  ): void {
    const isLevel2Airborne =
      session.level === 2 && currZ >= LEVEL2_RAMP_LIP_DISTANCE;
    const isLevel4Airborne =
      session.level === 4 && currZ >= LEVEL4_RAMP_LIP_DISTANCE;
    const isLevel6Airborne =
      session.level === 6 && currZ >= LEVEL6_RAMP_LIP_DISTANCE;
    const isLevel10Airborne =
      session.level === 10 && currZ >= LEVEL10_RAMP_LIP_DISTANCE;
    for (const item of session.course) {
      if (item.z < prevZ - 2.5) continue;
      if (item.z > currZ + 2.5) break;
      if (session.resolvedItems.has(item.id)) continue;

      const isLevel10GroundItem =
        session.level === 10 &&
        item.z < LEVEL10_RAMP_LIP_DISTANCE &&
        !isLevel10SkyHazardKind(item.kind);

      const halfDepth =
        session.level === 10
          ? isLevel10GroundItem
            ? getHazardHalfDepth(item.kind)
            : item.kind === 'gift' || item.kind === 'golden_gift'
              ? LEVEL10_CONFIG.COLLISION_HALF_DEPTH_FLOATING_GIFT
              : item.kind === 'cloud_bank'
                ? LEVEL10_CONFIG.COLLISION_HALF_DEPTH_CLOUD
                : LEVEL10_CONFIG.COLLISION_HALF_DEPTH_ICICLES
          : session.level === 6
            ? item.kind === 'gift' || item.kind === 'golden_gift'
              ? LEVEL6_CONFIG.COLLISION_HALF_DEPTH_FLOATING_GIFT
              : item.kind === 'cloud_bank'
                ? LEVEL6_CONFIG.COLLISION_HALF_DEPTH_CLOUD
                : LEVEL6_CONFIG.COLLISION_HALF_DEPTH_ICICLES
            : session.level === 4
              ? item.kind === 'gift' || item.kind === 'golden_gift'
                ? LEVEL4_CONFIG.COLLISION_HALF_DEPTH_FLOATING_GIFT
                : item.kind === 'cloud_bank'
                  ? LEVEL4_CONFIG.COLLISION_HALF_DEPTH_CLOUD
                  : LEVEL4_CONFIG.COLLISION_HALF_DEPTH_ICICLES
              : session.level === 2
                ? item.kind === 'gift' || item.kind === 'golden_gift'
                  ? LEVEL2_CONFIG.COLLISION_HALF_DEPTH_FLOATING_GIFT
                  : item.kind === 'cloud_bank'
                    ? LEVEL2_CONFIG.COLLISION_HALF_DEPTH_CLOUD
                    : LEVEL2_CONFIG.COLLISION_HALF_DEPTH_ICICLES
                : getHazardHalfDepth(item.kind);

      // Swept overlap check between [prevZ, currZ] and [item.z - halfDepth, item.z + halfDepth]
      const overlapsZ = currZ >= item.z - halfDepth && prevZ <= item.z + halfDepth;
      if (!overlapsZ) continue;

      if (session.level === 10) {
        if (isLevel10GroundItem) {
          if (!isFullWidthHazard(item.kind) && item.lane !== session.lane) continue;
        } else if (
          !doesLevel10ItemCollide(item, session.lane, session.altitude, isLevel10Airborne)
        ) {
          continue;
        }
      } else if (session.level === 6) {
        if (!doesLevel6ItemCollide(item, session.lane, session.altitude, isLevel6Airborne)) {
          continue;
        }
      } else if (session.level === 4) {
        if (!doesLevel4ItemCollide(item, session.lane, session.altitude, isLevel4Airborne)) {
          continue;
        }
      } else if (session.level === 2) {
        if (!doesLevel2ItemCollide(item, session.lane, session.altitude, isLevel2Airborne)) {
          continue;
        }
      } else {
        if (!isFullWidthHazard(item.kind) && item.lane !== session.lane) continue;
      }

      if (item.kind === 'gift' || item.kind === 'golden_gift') {
        session.resolvedItems.add(item.id);
        session.combo += item.kind === 'golden_gift' ? 2 : 1;
        if (session.combo > session.maxCombo) {
          session.maxCombo = session.combo;
        }
        if (item.kind === 'golden_gift') {
          session.goldenGifts += 1;
        } else {
          session.gifts += 1;
        }
        const pts = calculateGiftPoints(item.kind, session.combo);
        session.bonusScore += pts;
        events.push({
          seq: session.lastSeq,
          kind: item.kind === 'golden_gift' ? 'golden_pickup' : 'pickup',
          itemId: item.id,
          lane: item.lane,
          altitude: item.altitude,
          z: item.z,
          pointsDelta: pts,
          combo: session.combo,
          lives: session.lives,
        });
      } else if (isHazardKind(item.kind)) {
        if (
          ((session.level !== 2 &&
            session.level !== 4 &&
            session.level !== 6 &&
            session.level !== 10) ||
            isLevel10GroundItem) &&
          isHazardAvoided(item.kind, session.jumpRemainingMs, session.duckRemainingMs)
        ) {
          continue;
        }

        // Ice patch triggers a brief controllable slip effect — NOT a crash and NO life lost
        if (isSlipHazard(item.kind)) {
          session.resolvedItems.add(item.id);
          session.slipRemainingMs = GAME_CONFIG.SLIP_DURATION_MS;
          events.push({
            seq: session.lastSeq,
            kind: 'slip',
            itemId: item.id,
            hazardKind: item.kind,
            lane: item.lane,
            z: item.z,
            combo: session.combo,
            lives: session.lives,
          });
          continue;
        }

        session.resolvedItems.add(item.id);
        if (session.invulnerableMs > 0) {
          continue;
        }
        session.lives = Math.max(0, session.lives - 1);
        session.combo = 0;
        session.invulnerableMs = GAME_CONFIG.INVULNERABLE_DURATION_MS;

        events.push({
          seq: session.lastSeq,
          kind: 'hit',
          itemId: item.id,
          hazardKind: item.kind,
          lane: item.lane,
          z: item.z,
          combo: 0,
          lives: session.lives,
        });

        if (session.lives <= 0) {
          session.status = 'failed';
          events.push({
            seq: session.lastSeq,
            kind: 'failed',
            lives: 0,
            combo: 0,
          });
          this.notifyFinished(session);
          return;
        }
      }
    }
  }

  private notifyFinished(session: InternalRunSession): void {
    if (session.recordedToLeaderboard) return;
    session.recordedToLeaderboard = true;
    if (this.onRunFinished) {
      this.onRunFinished(this.toPublicState(session));
    }
  }

  private computeScore(session: InternalRunSession): number {
    const distancePoints = Math.floor(session.distance * GAME_CONFIG.DISTANCE_POINTS_PER_METER);
    return distancePoints + session.bonusScore;
  }

  private toPublicState(session: InternalRunSession): AuthoritativeRunState {
    const speed =
      session.level === 10
        ? level10SpeedAtSeconds(session.elapsedMs / 1000)
        : session.level === 9
          ? level9SpeedAtSeconds(session.elapsedMs / 1000)
          : session.level === 8
            ? level8SpeedAtSeconds(session.elapsedMs / 1000)
            : session.level === 7
              ? level7SpeedAtSeconds(session.elapsedMs / 1000)
              : session.level === 6
                ? level6SpeedAtSeconds(session.elapsedMs / 1000)
                : session.level === 5
                  ? level5SpeedAtSeconds(session.elapsedMs / 1000)
                  : session.level === 4
                    ? level4SpeedAtSeconds(session.elapsedMs / 1000)
                    : session.level === 3
                      ? level3SpeedAtSeconds(session.elapsedMs / 1000)
                      : session.level === 2
                        ? level2SpeedAtSeconds(session.elapsedMs / 1000)
                        : speedAtSeconds(session.elapsedMs / 1000);
    const windSample =
      session.level === 10
        ? sampleLevel10CrosswindAt(session.crosswinds, session.distance)
        : session.level === 6
          ? sampleLevel6CrosswindAt(session.crosswinds, session.distance)
          : session.level === 4
            ? sampleLevel4CrosswindAt(session.crosswinds, session.distance)
            : null;
    return {
      runId: session.runId,
      level: session.level,
      phase:
        session.level === 10
          ? level10PhaseAtDistance(session.distance)
          : session.level === 9
            ? level9PhaseAtDistance(session.distance)
            : session.level === 8
              ? level8PhaseAtDistance(session.distance)
              : session.level === 7
                ? level7PhaseAtDistance(session.distance)
                : session.level === 6
                  ? level6PhaseAtDistance(session.distance)
                  : session.level === 5
                    ? level5PhaseAtDistance(session.distance)
                    : session.level === 4
                      ? level4PhaseAtDistance(session.distance)
                      : session.level === 3
                        ? level3PhaseAtDistance(session.distance)
                        : session.level === 2
                          ? level2PhaseAtDistance(session.distance)
                          : 'ground',
      seed: session.seed,
      status: session.status,
      elapsedMs: Math.round(session.elapsedMs),
      durationMs: session.durationMs,
      distance: Math.round(session.distance * 10) / 10,
      speed: Math.round(speed * 10) / 10,
      lane: session.lane,
      altitude: session.altitude,
      jumpRemainingMs: Math.round(session.jumpRemainingMs),
      duckRemainingMs: Math.round(session.duckRemainingMs),
      slipRemainingMs: Math.round(session.slipRemainingMs),
      invulnerableMs: Math.round(session.invulnerableMs),
      activeGustDirection:
        windSample && windSample.activeStrength > 0.05 ? windSample.direction : 0,
      gustWarningDirection:
        windSample && windSample.telegraphStrength > 0.05 && windSample.activeStrength <= 0.05
          ? windSample.direction
          : 0,
      lives: session.lives,
      maxLives: GAME_CONFIG.MAX_LIVES,
      score: this.computeScore(session),
      combo: session.combo,
      maxCombo: session.maxCombo,
      gifts: session.gifts,
      goldenGifts: session.goldenGifts,
      lastSeq: session.lastSeq,
      resolvedItemIds: Array.from(session.resolvedItems),
      verified: true,
      serverTimeMs: this.now(),
    };
  }
}
