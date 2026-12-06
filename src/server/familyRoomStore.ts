import crypto from 'node:crypto';
import type { LevelId } from '../shared/gameCore';
import {
  FAMILY_ROOM_TTL_MS,
  MAX_FAMILY_ROOM_MEMBERS,
  MAX_VALID_RUN_SCORE,
  computeFamilyRoomLeaderboard,
  isFamilyRoomExpired,
  isValidFamilyNickname,
  isValidFamilyRoomCode,
  normalizeFamilyRoomCode,
  sanitizeFamilyNickname,
  type FamilyRoomMemberRecord,
  type FamilyRoomPublicView,
  type FamilyRoomSessionCredentials,
  type PlayerProfileHistory,
} from '../shared/familyRoom';

const BLOB_STORE_NAME = 'sleigh-rush-family-rooms';
const ROOM_KEY_PREFIX = 'room-v1:';
const PROFILE_KEY_PREFIX = 'profile-v1:';

interface StoredMemberRecord extends FamilyRoomMemberRecord {
  memberTokenHash: string;
}

interface StoredFamilyRoom {
  code: string;
  createdAtMs: number;
  lastActivityAtMs: number;
  expiresAtMs: number;
  ownerMemberId: string;
  ownerNickname: string;
  ownerTokenHash: string;
  members: StoredMemberRecord[];
  submittedRunIds: string[];
}

export interface CreateRoomResult {
  ok: boolean;
  reason?: 'invalid_code' | 'code_already_exists' | 'invalid_nickname';
  room?: FamilyRoomPublicView;
  credentials?: FamilyRoomSessionCredentials;
}

export interface JoinRoomResult {
  ok: boolean;
  reason?: 'invalid_code' | 'room_not_found' | 'room_expired' | 'invalid_nickname' | 'room_full';
  room?: FamilyRoomPublicView;
  credentials?: FamilyRoomSessionCredentials;
}

export interface GetRoomResult {
  ok: boolean;
  reason?: 'invalid_code' | 'room_not_found' | 'room_expired';
  room?: FamilyRoomPublicView;
}

export interface SubmitRoomScoreInput {
  code: string;
  memberId: string;
  memberToken: string;
  runId: string;
  score: number;
  gifts?: number;
  goldenGifts?: number;
  level?: LevelId;
}

export interface SubmitRoomScoreResult {
  ok: boolean;
  reason?:
    | 'invalid_code'
    | 'room_not_found'
    | 'room_expired'
    | 'unregistered_member'
    | 'invalid_token'
    | 'invalid_score'
    | 'invalid_run_id'
    | 'duplicate_run';
  updatedBest?: boolean;
  room?: FamilyRoomPublicView;
}

export interface CloseRoomResult {
  ok: boolean;
  reason?: 'invalid_code' | 'room_not_found' | 'room_expired' | 'unauthorized_owner';
}

export interface FamilyRoomBlobAdapter {
  get<T = StoredFamilyRoom>(key: string): Promise<T | null>;
  set<T = StoredFamilyRoom>(key: string, value: T): Promise<void>;
  delete(key: string): Promise<void>;
}

export interface FamilyRoomStoreOptions {
  now?: () => number;
  adapter?: FamilyRoomBlobAdapter;
}

export interface FamilyRoomStore {
  createRoom(rawCustomCode: unknown, rawOwnerNickname?: unknown): Promise<CreateRoomResult>;
  joinRoom(
    rawCode: unknown,
    rawNickname: unknown,
    existingMemberId?: unknown,
    existingMemberToken?: unknown,
  ): Promise<JoinRoomResult>;
  getRoom(rawCode: unknown): Promise<GetRoomResult>;
  submitScore(input: SubmitRoomScoreInput): Promise<SubmitRoomScoreResult>;
  closeRoom(rawCode: unknown, rawOwnerToken: unknown): Promise<CloseRoomResult>;
  getOrCreateProfile(rawUsername: unknown): Promise<{
    ok: boolean;
    reason?: 'invalid_username';
    profile?: PlayerProfileHistory;
  }>;
  recordProfileProgress(
    rawUsername: unknown,
    level: LevelId,
    completed: boolean,
    score: number,
  ): Promise<{
    ok: boolean;
    reason?: 'invalid_username';
    profile?: PlayerProfileHistory;
  }>;
}

function hashSecret(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function generateSecretToken(): string {
  return crypto.randomBytes(24).toString('hex');
}

function toPublicView(stored: StoredFamilyRoom): FamilyRoomPublicView {
  const members: FamilyRoomMemberRecord[] = stored.members.map((m) => ({
    memberId: m.memberId,
    nickname: m.nickname,
    isOwner: m.isOwner,
    joinedAtMs: m.joinedAtMs,
    bestScore: m.bestScore,
    bestGifts: m.bestGifts,
    bestGoldenGifts: m.bestGoldenGifts,
    bestLevel: m.bestLevel,
    bestScoreAchievedAtMs: m.bestScoreAchievedAtMs,
    runsCount: m.runsCount,
  }));
  return {
    code: stored.code,
    createdAtMs: stored.createdAtMs,
    lastActivityAtMs: stored.lastActivityAtMs,
    expiresAtMs: stored.expiresAtMs,
    ownerMemberId: stored.ownerMemberId,
    ownerNickname: stored.ownerNickname,
    members,
    leaderboard: computeFamilyRoomLeaderboard(members),
  };
}

function createDefaultBlobAdapter(): FamilyRoomBlobAdapter {
  const memoryMap = new Map<string, string>();

  async function tryGetNetlifyStore() {
    if (!process.env.NETLIFY && !process.env.NETLIFY_BLOBS_CONTEXT && !process.env.SITE_ID) {
      return null;
    }
    try {
      const mod = await import('@netlify/blobs');
      return mod.getStore({
        name: BLOB_STORE_NAME,
        consistency: 'strong',
      });
    } catch {
      return null;
    }
  }

  return {
    async get<T = StoredFamilyRoom>(key: string): Promise<T | null> {
      const blobStore = await tryGetNetlifyStore();
      if (blobStore) {
        try {
          const data = await blobStore.get(key, { type: 'json', consistency: 'strong' });
          if (data && typeof data === 'object') {
            memoryMap.set(key, JSON.stringify(data));
            return data as T;
          }
          return null;
        } catch {
          // Fall back to memory cache if blob read fails transiently
        }
      }
      const raw = memoryMap.get(key);
      return raw ? (JSON.parse(raw) as T) : null;
    },

    async set<T = StoredFamilyRoom>(key: string, value: T): Promise<void> {
      const serialized = JSON.stringify(value);
      memoryMap.set(key, serialized);
      const blobStore = await tryGetNetlifyStore();
      if (blobStore) {
        try {
          await blobStore.setJSON(key, value);
        } catch {
          // Keep in-memory state intact if blob write fails transiently
        }
      }
    },

    async delete(key: string): Promise<void> {
      memoryMap.delete(key);
      const blobStore = await tryGetNetlifyStore();
      if (blobStore) {
        try {
          await blobStore.delete(key);
        } catch {
          // Ignore delete errors on already-removed keys
        }
      }
    },
  };
}

export function createFamilyRoomStore(options: FamilyRoomStoreOptions = {}): FamilyRoomStore {
  const now = options.now ?? (() => Date.now());
  const adapter = options.adapter ?? createDefaultBlobAdapter();

  const roomLocks = new Map<string, Promise<unknown>>();

  async function withRoomLock<T>(lockKey: string, task: () => Promise<T>): Promise<T> {
    const prev = roomLocks.get(lockKey) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const chained = prev.then(() => gate, () => gate);
    roomLocks.set(lockKey, chained);

    await prev.catch(() => {});
    try {
      return await task();
    } finally {
      release();
      if (roomLocks.get(lockKey) === chained) {
        roomLocks.delete(lockKey);
      }
    }
  }

  function roomKey(code: string): string {
    return `${ROOM_KEY_PREFIX}${code}`;
  }

  function profileKey(username: string): string {
    return `${PROFILE_KEY_PREFIX}${username.toLowerCase()}`;
  }

  async function loadActiveRoomOrDeleteIfExpired(
    code: string,
    currentMs: number,
  ): Promise<
    | { status: 'found'; room: StoredFamilyRoom }
    | { status: 'not_found' }
    | { status: 'expired' }
  > {
    const key = roomKey(code);
    const stored = await adapter.get<StoredFamilyRoom>(key);
    if (!stored) {
      return { status: 'not_found' };
    }
    if (isFamilyRoomExpired(stored.lastActivityAtMs, currentMs) || currentMs >= stored.expiresAtMs) {
      await adapter.delete(key);
      return { status: 'expired' };
    }
    return { status: 'found', room: stored };
  }

  return {
    async createRoom(rawCustomCode: unknown, rawOwnerNickname?: unknown): Promise<CreateRoomResult> {
      const code = normalizeFamilyRoomCode(rawCustomCode);
      if (!isValidFamilyRoomCode(code)) {
        return { ok: false, reason: 'invalid_code' };
      }

      const cleanedNick = sanitizeFamilyNickname(rawOwnerNickname);
      const ownerNickname = cleanedNick.length > 0 ? cleanedNick : 'Room Host';
      const currentMs = now();

      return withRoomLock(code, async () => {
        const existingLoaded = await loadActiveRoomOrDeleteIfExpired(code, currentMs);
        if (existingLoaded.status === 'found') {
          return { ok: false, reason: 'code_already_exists' };
        }

        const ownerMemberId = crypto.randomUUID();
        const memberToken = generateSecretToken();
        const ownerToken = generateSecretToken();

        const ownerRecord: StoredMemberRecord = {
          memberId: ownerMemberId,
          nickname: ownerNickname,
          isOwner: true,
          joinedAtMs: currentMs,
          bestScore: 0,
          bestGifts: 0,
          bestGoldenGifts: 0,
          bestLevel: 1,
          bestScoreAchievedAtMs: null,
          runsCount: 0,
          memberTokenHash: hashSecret(memberToken),
        };

        const storedRoom: StoredFamilyRoom = {
          code,
          createdAtMs: currentMs,
          lastActivityAtMs: currentMs,
          expiresAtMs: currentMs + FAMILY_ROOM_TTL_MS,
          ownerMemberId,
          ownerNickname,
          ownerTokenHash: hashSecret(ownerToken),
          members: [ownerRecord],
          submittedRunIds: [],
        };

        await adapter.set(roomKey(code), storedRoom);

        return {
          ok: true,
          room: toPublicView(storedRoom),
          credentials: {
            code,
            memberId: ownerMemberId,
            nickname: ownerNickname,
            memberToken,
            isOwner: true,
            ownerToken,
          },
        };
      });
    },

    async getRoom(rawCode: unknown): Promise<GetRoomResult> {
      const code = normalizeFamilyRoomCode(rawCode);
      if (!isValidFamilyRoomCode(code)) {
        return { ok: false, reason: 'invalid_code' };
      }
      return withRoomLock(code, async () => {
        const currentMs = now();
        const loaded = await loadActiveRoomOrDeleteIfExpired(code, currentMs);
        if (loaded.status === 'not_found') {
          return { ok: false, reason: 'room_not_found' };
        }
        if (loaded.status === 'expired') {
          return { ok: false, reason: 'room_expired' };
        }
        return { ok: true, room: toPublicView(loaded.room) };
      });
    },

    async joinRoom(
      rawCode: unknown,
      rawNickname: unknown,
      existingMemberId?: unknown,
      existingMemberToken?: unknown,
    ): Promise<JoinRoomResult> {
      const code = normalizeFamilyRoomCode(rawCode);
      if (!isValidFamilyRoomCode(code)) {
        return { ok: false, reason: 'invalid_code' };
      }
      if (!isValidFamilyNickname(rawNickname)) {
        return { ok: false, reason: 'invalid_nickname' };
      }
      const nickname = sanitizeFamilyNickname(rawNickname);

      return withRoomLock(code, async () => {
        const currentMs = now();
        const loaded = await loadActiveRoomOrDeleteIfExpired(code, currentMs);
        if (loaded.status === 'not_found') {
          return { ok: false, reason: 'room_not_found' };
        }
        if (loaded.status === 'expired') {
          return { ok: false, reason: 'room_expired' };
        }

        const room = loaded.room;

        if (
          typeof existingMemberId === 'string' &&
          typeof existingMemberToken === 'string' &&
          existingMemberId.length > 0 &&
          existingMemberToken.length > 0
        ) {
          const existing = room.members.find(
            (m) => m.memberId === existingMemberId && m.memberTokenHash === hashSecret(existingMemberToken),
          );
          if (existing) {
            existing.nickname = nickname;
            if (existing.isOwner) {
              room.ownerNickname = nickname;
            }
            room.lastActivityAtMs = currentMs;
            room.expiresAtMs = currentMs + FAMILY_ROOM_TTL_MS;
            await adapter.set(roomKey(code), room);
            return {
              ok: true,
              room: toPublicView(room),
              credentials: {
                code,
                memberId: existing.memberId,
                nickname: existing.nickname,
                memberToken: existingMemberToken,
                isOwner: existing.isOwner,
                ownerToken: null,
              },
            };
          }
        }

        if (room.members.length >= MAX_FAMILY_ROOM_MEMBERS) {
          return { ok: false, reason: 'room_full' };
        }

        let finalNickname = nickname;
        const existingNames = new Set(room.members.map((m) => m.nickname.toLowerCase()));
        if (existingNames.has(finalNickname.toLowerCase())) {
          let suffix = 2;
          while (existingNames.has(`${nickname.slice(0, 15)} ${suffix}`.toLowerCase())) {
            suffix += 1;
          }
          finalNickname = `${nickname.slice(0, 15)} ${suffix}`;
        }

        const memberId = crypto.randomUUID();
        const memberToken = generateSecretToken();
        const newMember: StoredMemberRecord = {
          memberId,
          nickname: finalNickname,
          isOwner: false,
          joinedAtMs: currentMs,
          bestScore: 0,
          bestGifts: 0,
          bestGoldenGifts: 0,
          bestLevel: 1,
          bestScoreAchievedAtMs: null,
          runsCount: 0,
          memberTokenHash: hashSecret(memberToken),
        };

        room.members.push(newMember);
        room.lastActivityAtMs = currentMs;
        room.expiresAtMs = currentMs + FAMILY_ROOM_TTL_MS;
        await adapter.set(roomKey(code), room);

        return {
          ok: true,
          room: toPublicView(room),
          credentials: {
            code,
            memberId,
            nickname: finalNickname,
            memberToken,
            isOwner: false,
            ownerToken: null,
          },
        };
      });
    },

    async submitScore(input: SubmitRoomScoreInput): Promise<SubmitRoomScoreResult> {
      const code = normalizeFamilyRoomCode(input.code);
      if (!isValidFamilyRoomCode(code)) {
        return { ok: false, reason: 'invalid_code' };
      }

      if (typeof input.runId !== 'string' || input.runId.trim().length < 4 || input.runId.length > 128) {
        return { ok: false, reason: 'invalid_run_id' };
      }

      if (
        typeof input.score !== 'number' ||
        !Number.isFinite(input.score) ||
        !Number.isInteger(input.score) ||
        input.score < 0 ||
        input.score > MAX_VALID_RUN_SCORE
      ) {
        return { ok: false, reason: 'invalid_score' };
      }

      return withRoomLock(code, async () => {
        const currentMs = now();
        const loaded = await loadActiveRoomOrDeleteIfExpired(code, currentMs);
        if (loaded.status === 'not_found') {
          return { ok: false, reason: 'room_not_found' };
        }
        if (loaded.status === 'expired') {
          return { ok: false, reason: 'room_expired' };
        }

        const room = loaded.room;
        const member = room.members.find((m) => m.memberId === input.memberId);
        if (!member) {
          return { ok: false, reason: 'unregistered_member' };
        }

        if (
          typeof input.memberToken !== 'string' ||
          input.memberToken.length === 0 ||
          member.memberTokenHash !== hashSecret(input.memberToken)
        ) {
          return { ok: false, reason: 'invalid_token' };
        }

        const cleanRunId = input.runId.trim();
        if (room.submittedRunIds.includes(cleanRunId)) {
          return { ok: false, reason: 'duplicate_run' };
        }

        room.submittedRunIds.push(cleanRunId);
        if (room.submittedRunIds.length > 500) {
          room.submittedRunIds = room.submittedRunIds.slice(-500);
        }

        member.runsCount += 1;
        let updatedBest = false;

        const cleanGifts =
          typeof input.gifts === 'number' && Number.isInteger(input.gifts) && input.gifts >= 0
            ? input.gifts
            : 0;
        const cleanGoldenGifts =
          typeof input.goldenGifts === 'number' &&
          Number.isInteger(input.goldenGifts) &&
          input.goldenGifts >= 0
            ? input.goldenGifts
            : 0;
        const cleanLevel: LevelId =
          input.level === 10
            ? 10
            : input.level === 9
              ? 9
              : input.level === 8
                ? 8
                : input.level === 7
                  ? 7
                  : input.level === 6
                    ? 6
                    : input.level === 5
                      ? 5
                      : input.level === 4
                        ? 4
                        : input.level === 3
                          ? 3
                          : input.level === 2
                            ? 2
                            : 1;

        if (input.score > member.bestScore || member.bestScoreAchievedAtMs === null) {
          if (input.score > member.bestScore) {
            updatedBest = true;
          }
          member.bestScore = input.score;
          member.bestGifts = cleanGifts;
          member.bestGoldenGifts = cleanGoldenGifts;
          member.bestLevel = cleanLevel;
          member.bestScoreAchievedAtMs = currentMs;
        }

        room.lastActivityAtMs = currentMs;
        room.expiresAtMs = currentMs + FAMILY_ROOM_TTL_MS;
        await adapter.set(roomKey(code), room);

        return {
          ok: true,
          updatedBest,
          room: toPublicView(room),
        };
      });
    },

    async closeRoom(rawCode: unknown, rawOwnerToken: unknown): Promise<CloseRoomResult> {
      const code = normalizeFamilyRoomCode(rawCode);
      if (!isValidFamilyRoomCode(code)) {
        return { ok: false, reason: 'invalid_code' };
      }

      return withRoomLock(code, async () => {
        const currentMs = now();
        const loaded = await loadActiveRoomOrDeleteIfExpired(code, currentMs);
        if (loaded.status === 'not_found') {
          return { ok: false, reason: 'room_not_found' };
        }
        if (loaded.status === 'expired') {
          return { ok: false, reason: 'room_expired' };
        }

        if (
          typeof rawOwnerToken !== 'string' ||
          rawOwnerToken.length === 0 ||
          loaded.room.ownerTokenHash !== hashSecret(rawOwnerToken)
        ) {
          return { ok: false, reason: 'unauthorized_owner' };
        }

        await adapter.delete(roomKey(code));
        return { ok: true };
      });
    },

    async getOrCreateProfile(rawUsername: unknown) {
      if (!isValidFamilyNickname(rawUsername)) {
        return { ok: false, reason: 'invalid_username' as const };
      }
      const username = sanitizeFamilyNickname(rawUsername);
      const key = profileKey(username);

      return withRoomLock(key, async () => {
        const existing = await adapter.get<PlayerProfileHistory>(key);
        if (existing) {
          return { ok: true, profile: existing };
        }
        const created: PlayerProfileHistory = {
          username,
          highestUnlockedLevel: 1,
          completedLevels: [],
          bestScore: 0,
          updatedAtMs: now(),
        };
        await adapter.set(key, created);
        return { ok: true, profile: created };
      });
    },

    async recordProfileProgress(
      rawUsername: unknown,
      level: LevelId,
      completed: boolean,
      score: number,
    ) {
      if (!isValidFamilyNickname(rawUsername)) {
        return { ok: false, reason: 'invalid_username' as const };
      }
      const username = sanitizeFamilyNickname(rawUsername);
      const key = profileKey(username);

      return withRoomLock(key, async () => {
        const currentMs = now();
        const existing = (await adapter.get<PlayerProfileHistory>(key)) ?? {
          username,
          highestUnlockedLevel: 1 as LevelId,
          completedLevels: [] as LevelId[],
          bestScore: 0,
          updatedAtMs: currentMs,
        };

        const cleanScore =
          typeof score === 'number' &&
          Number.isFinite(score) &&
          Number.isInteger(score) &&
          score >= 0 &&
          score <= MAX_VALID_RUN_SCORE
            ? score
            : 0;

        let highest = existing.highestUnlockedLevel;
        const completedSet = new Set<LevelId>(existing.completedLevels);

        if (completed && level <= highest) {
          completedSet.add(level);
          if (level < 10 && level + 1 > highest) {
            highest = (level + 1) as LevelId;
          }
        }

        const updated: PlayerProfileHistory = {
          username: existing.username,
          highestUnlockedLevel: highest,
          completedLevels: Array.from(completedSet).sort((a, b) => a - b),
          bestScore: Math.max(existing.bestScore, cleanScore),
          updatedAtMs: currentMs,
        };

        await adapter.set(key, updated);
        return { ok: true, profile: updated };
      });
    },
  };
}
