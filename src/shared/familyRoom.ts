import type { LevelId } from './gameCore';

export const FAMILY_ROOM_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days inactivity expiration
export const FAMILY_ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const MIN_FAMILY_ROOM_CODE_LENGTH = 5;
export const MAX_FAMILY_ROOM_CODE_LENGTH = 16;
export const FAMILY_ROOM_CODE_LENGTH = 6;
export const MAX_FAMILY_NICKNAME_LENGTH = 18;
export const MAX_FAMILY_ROOM_MEMBERS = 32;
export const MAX_VALID_RUN_SCORE = 500_000;

export interface FamilyRoomMemberRecord {
  memberId: string;
  nickname: string;
  isOwner: boolean;
  joinedAtMs: number;
  bestScore: number;
  bestGifts: number;
  bestGoldenGifts: number;
  bestLevel: LevelId;
  bestScoreAchievedAtMs: number | null;
  runsCount: number;
}

export interface FamilyRoomLeaderboardEntry {
  rank: number;
  memberId: string;
  nickname: string;
  isOwner: boolean;
  bestScore: number;
  bestGifts: number;
  bestGoldenGifts: number;
  bestLevel: LevelId;
  bestScoreAchievedAtMs: number | null;
  runsCount: number;
  isTied: boolean;
}

export interface FamilyRoomPublicView {
  code: string;
  createdAtMs: number;
  lastActivityAtMs: number;
  expiresAtMs: number;
  ownerMemberId: string;
  ownerNickname: string;
  members: FamilyRoomMemberRecord[];
  leaderboard: FamilyRoomLeaderboardEntry[];
}

export interface FamilyRoomSessionCredentials {
  code: string;
  memberId: string;
  nickname: string;
  memberToken: string;
  isOwner: boolean;
  ownerToken: string | null;
}

export interface PlayerProfileHistory {
  username: string;
  highestUnlockedLevel: LevelId;
  completedLevels: LevelId[];
  bestScore: number;
  updatedAtMs: number;
}

/**
 * Generates a default readable room code (6 chars) when needed as a suggestion.
 */
export function generateFamilyRoomCode(randomValues?: Uint8Array): string {
  const bytes = randomValues ?? new Uint8Array(FAMILY_ROOM_CODE_LENGTH);
  if (!randomValues) {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let code = '';
  for (let i = 0; i < FAMILY_ROOM_CODE_LENGTH; i += 1) {
    const idx = (bytes[i] ?? 0) % FAMILY_ROOM_CODE_ALPHABET.length;
    code += FAMILY_ROOM_CODE_ALPHABET[idx];
  }
  return code;
}

/**
 * Normalizes a custom room code (free user choice, uppercase letters/numbers/hyphens/underscores, 5..16 chars).
 */
export function normalizeFamilyRoomCode(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, MAX_FAMILY_ROOM_CODE_LENGTH);
}

/**
 * Validates that a room code is freely chosen with a minimum of 5 characters (5..16 chars).
 */
export function isValidFamilyRoomCode(code: unknown): boolean {
  if (typeof code !== 'string') return false;
  const cleaned = code.trim().toUpperCase();
  if (
    cleaned.length < MIN_FAMILY_ROOM_CODE_LENGTH ||
    cleaned.length > MAX_FAMILY_ROOM_CODE_LENGTH
  ) {
    return false;
  }
  return /^[A-Z0-9_-]+$/.test(cleaned);
}

/**
 * Sanitizes a family member nickname or player username into plain text (no HTML, control characters, or excessive length).
 */
export function sanitizeFamilyNickname(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\u0000-\u001F\u007F<>]/g, '')
    .replace(/[^A-Za-z0-9 _.-]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_FAMILY_NICKNAME_LENGTH);
}

export function isValidFamilyNickname(raw: unknown): boolean {
  const cleaned = sanitizeFamilyNickname(raw);
  return cleaned.length >= 1 && cleaned.length <= MAX_FAMILY_NICKNAME_LENGTH;
}

export function isFamilyRoomExpired(lastActivityAtMs: number, nowMs: number): boolean {
  return nowMs - lastActivityAtMs >= FAMILY_ROOM_TTL_MS;
}

/**
 * Computes the room leaderboard ordered by each member's personal best score (descending).
 * When two members tie on a positive best score, both are flagged with `isTied: true`,
 * share the same rank number, and are ordered by earliest achievement timestamp (`bestScoreAchievedAtMs` ascending).
 */
export function computeFamilyRoomLeaderboard(
  members: readonly FamilyRoomMemberRecord[],
): FamilyRoomLeaderboardEntry[] {
  const sorted = [...members].sort((a, b) => {
    if (b.bestScore !== a.bestScore) {
      return b.bestScore - a.bestScore;
    }
    if (a.bestScoreAchievedAtMs !== null && b.bestScoreAchievedAtMs !== null) {
      if (a.bestScoreAchievedAtMs !== b.bestScoreAchievedAtMs) {
        return a.bestScoreAchievedAtMs - b.bestScoreAchievedAtMs;
      }
    } else if (a.bestScoreAchievedAtMs !== null) {
      return -1;
    } else if (b.bestScoreAchievedAtMs !== null) {
      return 1;
    }
    if (a.joinedAtMs !== b.joinedAtMs) {
      return a.joinedAtMs - b.joinedAtMs;
    }
    return a.nickname.localeCompare(b.nickname);
  });

  const scoreCounts = new Map<number, number>();
  for (const m of sorted) {
    if (m.bestScore > 0) {
      scoreCounts.set(m.bestScore, (scoreCounts.get(m.bestScore) ?? 0) + 1);
    }
  }

  let currentRank = 1;
  return sorted.map((m, idx) => {
    if (idx > 0) {
      const prev = sorted[idx - 1]!;
      if (m.bestScore < prev.bestScore) {
        currentRank = idx + 1;
      }
    }
    const isTied = m.bestScore > 0 && (scoreCounts.get(m.bestScore) ?? 0) > 1;
    return {
      rank: currentRank,
      memberId: m.memberId,
      nickname: m.nickname,
      isOwner: m.isOwner,
      bestScore: m.bestScore,
      bestGifts: m.bestGifts,
      bestGoldenGifts: m.bestGoldenGifts,
      bestLevel: m.bestLevel,
      bestScoreAchievedAtMs: m.bestScoreAchievedAtMs,
      runsCount: m.runsCount,
      isTied,
    };
  });
}

/**
 * Formats remaining room lifetime in English for the lobby banner.
 */
export function formatFamilyRoomExpiry(expiresAtMs: number, nowMs: number = Date.now()): string {
  const remainingMs = Math.max(0, expiresAtMs - nowMs);
  if (remainingMs <= 0) {
    return 'Expired';
  }
  const totalHours = Math.floor(remainingMs / (60 * 60 * 1000));
  const days = Math.floor(totalHours / 24);
  const hours = totalHours % 24;
  if (days >= 1) {
    const dayLabel = days === 1 ? '1 day' : `${days} days`;
    const hourLabel = hours === 1 ? '1 hour' : `${hours} hours`;
    return hours > 0 ? `${dayLabel} ${hourLabel} left` : `${dayLabel} left`;
  }
  const minutes = Math.max(1, Math.floor((remainingMs % (60 * 60 * 1000)) / (60 * 1000)));
  const minLabel = minutes === 1 ? '1 min' : `${minutes} mins`;
  if (totalHours > 0) {
    const hourLabel = totalHours === 1 ? '1 hour' : `${totalHours} hours`;
    return `${hourLabel} ${minLabel} left`;
  }
  return `${minLabel} left`;
}
