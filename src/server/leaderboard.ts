import crypto from 'node:crypto';
import type { LeaderboardEntry } from '../shared/gameCore';

const MAX_ENTRIES = 15;
const STORE_NAME = 'sleigh-rush-leaderboard';
const STORE_KEY = 'top-runs-v1';

export interface LeaderboardStore {
  list(): Promise<LeaderboardEntry[]>;
  recordVerifiedRun(entry: Omit<LeaderboardEntry, 'id' | 'recordedAt'>): Promise<LeaderboardEntry>;
  updateNameForRun(runId: string, name: string): Promise<LeaderboardEntry | null>;
}

export function sanitizePlayerName(raw: unknown): string {
  if (typeof raw !== 'string') return 'North Pole Pilot';
  const cleaned = raw
    .replace(/[^A-Za-z0-9 _-]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 18);
  return cleaned.length > 0 ? cleaned : 'North Pole Pilot';
}

function sortAndTrim(entries: LeaderboardEntry[]): LeaderboardEntry[] {
  return [...entries]
    .sort((a, b) => b.score - a.score || b.distance - a.distance)
    .slice(0, MAX_ENTRIES);
}

/**
 * Attempts to load the Netlify Blobs store when running inside a Netlify Server runtime.
 * Falls back transparently to an in-memory store in local development and unit tests.
 */
async function tryGetNetlifyBlobsStore() {
  if (!process.env.NETLIFY && !process.env.NETLIFY_BLOBS_CONTEXT && !process.env.SITE_ID) {
    return null;
  }
  try {
    const mod = await import('@netlify/blobs');
    return mod.getStore(STORE_NAME);
  } catch {
    return null;
  }
}

export function createLeaderboardStore(): LeaderboardStore {
  let memoryEntries: LeaderboardEntry[] = [];

  async function readAll(): Promise<LeaderboardEntry[]> {
    const blobStore = await tryGetNetlifyBlobsStore();
    if (blobStore) {
      try {
        const data = await blobStore.get(STORE_KEY, { type: 'json' });
        if (Array.isArray(data)) {
          memoryEntries = data as LeaderboardEntry[];
          return memoryEntries;
        }
      } catch {
        // Fall through to memory cache if blob read fails temporarily
      }
    }
    return memoryEntries;
  }

  async function writeAll(entries: LeaderboardEntry[]): Promise<void> {
    const trimmed = sortAndTrim(entries);
    memoryEntries = trimmed;
    const blobStore = await tryGetNetlifyBlobsStore();
    if (blobStore) {
      try {
        await blobStore.setJSON(STORE_KEY, trimmed);
      } catch {
        // Keep in-memory state intact even if blob write fails
      }
    }
  }

  return {
    async list(): Promise<LeaderboardEntry[]> {
      const all = await readAll();
      return sortAndTrim(all);
    },

    async recordVerifiedRun(
      partial: Omit<LeaderboardEntry, 'id' | 'recordedAt'>,
    ): Promise<LeaderboardEntry> {
      const existing = await readAll();
      const already = existing.find((e) => e.runId === partial.runId);
      if (already) return already;

      const entry: LeaderboardEntry = {
        ...partial,
        id: crypto.randomUUID(),
        name: sanitizePlayerName(partial.name),
        recordedAt: new Date().toISOString(),
      };
      await writeAll([...existing, entry]);
      return entry;
    },

    async updateNameForRun(runId: string, rawName: string): Promise<LeaderboardEntry | null> {
      const existing = await readAll();
      const target = existing.find((e) => e.runId === runId);
      if (!target) return null;
      const updated: LeaderboardEntry = {
        ...target,
        name: sanitizePlayerName(rawName),
      };
      const next = existing.map((e) => (e.runId === runId ? updated : e));
      await writeAll(next);
      return updated;
    },
  };
}
