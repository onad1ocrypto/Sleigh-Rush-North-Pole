import { useCallback, useEffect, useRef, useState } from 'react';
import {
  FamilyRoomModal,
  type FamilyRoomModalMode,
} from './components/FamilyRoomModal';
import { GameHud } from './components/GameHud';
import { TitleOverlay } from './components/TitleOverlay';
import { type HudSnapshot, SleighRushEngine } from './game/SleighRushEngine';
import {
  isValidFamilyRoomCode,
  normalizeFamilyRoomCode,
  sanitizeFamilyNickname,
  type FamilyRoomPublicView,
  type FamilyRoomSessionCredentials,
  type PlayerProfileHistory,
} from './shared/familyRoom';
import {
  COURSE_FINISH_DISTANCE,
  GAME_CONFIG,
  type LeaderboardEntry,
  type LevelId,
  type PlayerAction,
} from './shared/gameCore';

const FAMILY_ROOM_SESSION_STORAGE_KEY = 'sleigh_rush_family_room_session_v1';
const ACTIVE_USERNAME_STORAGE_KEY = 'sleigh_rush_active_username_v1';
const PROFILES_MAP_STORAGE_KEY = 'sleigh_rush_profiles_map_v1';

const INITIAL_HUD: HudSnapshot = {
  screen: 'title',
  outcome: 'none',
  level: 1,
  phase: 'ground',
  altitude: 1,
  level2Unlocked: false,
  level3Unlocked: false,
  level4Unlocked: false,
  level5Unlocked: false,
  level6Unlocked: false,
  level7Unlocked: false,
  level8Unlocked: false,
  level9Unlocked: false,
  level10Unlocked: false,
  activeGustDirection: 0,
  gustWarningDirection: 0,
  showFlightHint: false,
  score: 0,
  bestScore: 0,
  gifts: 0,
  goldenGifts: 0,
  combo: 0,
  maxCombo: 0,
  lives: GAME_CONFIG.MAX_LIVES,
  maxLives: GAME_CONFIG.MAX_LIVES,
  distance: 0,
  totalDistance: Math.round(COURSE_FINISH_DISTANCE),
  timeRemainingSec: Math.round(GAME_CONFIG.RUN_DURATION_MS / 1000),
  speed: Math.round(GAME_CONFIG.BASE_SPEED),
  lane: 0,
  verified: false,
  runId: null,
  muted: false,
  bannerText: null,
  bannerTone: 'info',
  modelsReady: false,
  modelError: null,
  inspections: [],
};

function clampLevelId(n: unknown): LevelId {
  const num = typeof n === 'number' && Number.isFinite(n) ? Math.floor(n) : 1;
  return Math.max(1, Math.min(10, num)) as LevelId;
}

function loadSavedActiveUsername(): string | null {
  try {
    const raw = window.localStorage.getItem(ACTIVE_USERNAME_STORAGE_KEY);
    if (!raw) return null;
    const clean = sanitizeFamilyNickname(raw);
    return clean.length > 0 ? clean : null;
  } catch {
    return null;
  }
}

function saveActiveUsername(username: string | null): void {
  try {
    if (!username) {
      window.localStorage.removeItem(ACTIVE_USERNAME_STORAGE_KEY);
    } else {
      window.localStorage.setItem(ACTIVE_USERNAME_STORAGE_KEY, username);
    }
  } catch {
    // Ignore storage write errors
  }
}

function loadCachedProfilesMap(): Record<string, PlayerProfileHistory> {
  try {
    const raw = window.localStorage.getItem(PROFILES_MAP_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, PlayerProfileHistory>;
    if (!parsed || typeof parsed !== 'object') return {};
    return parsed;
  } catch {
    return {};
  }
}

function getCachedProfileForUsername(username: string): PlayerProfileHistory | null {
  const clean = sanitizeFamilyNickname(username);
  if (!clean) return null;
  const map = loadCachedProfilesMap();
  const existing = map[clean.toLowerCase()];
  if (!existing) return null;
  return {
    username: clean,
    highestUnlockedLevel: clampLevelId(existing.highestUnlockedLevel),
    completedLevels: Array.isArray(existing.completedLevels)
      ? existing.completedLevels.map((l) => clampLevelId(l))
      : [],
    bestScore:
      typeof existing.bestScore === 'number' && Number.isFinite(existing.bestScore)
        ? Math.max(0, Math.round(existing.bestScore))
        : 0,
    updatedAtMs:
      typeof existing.updatedAtMs === 'number' && Number.isFinite(existing.updatedAtMs)
        ? existing.updatedAtMs
        : Date.now(),
  };
}

function saveCachedProfile(profile: PlayerProfileHistory): void {
  try {
    const clean = sanitizeFamilyNickname(profile.username);
    if (!clean) return;
    const map = loadCachedProfilesMap();
    map[clean.toLowerCase()] = {
      ...profile,
      username: clean,
      highestUnlockedLevel: clampLevelId(profile.highestUnlockedLevel),
    };
    window.localStorage.setItem(PROFILES_MAP_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage write errors
  }
}

function mergePlayerProfiles(
  username: string,
  a: PlayerProfileHistory | null,
  b: PlayerProfileHistory | null,
): PlayerProfileHistory {
  const clean = sanitizeFamilyNickname(username) || username;
  const highestUnlockedLevel = clampLevelId(
    Math.max(a?.highestUnlockedLevel ?? 1, b?.highestUnlockedLevel ?? 1),
  );
  const completedSet = new Set<LevelId>([
    ...(a?.completedLevels ?? []),
    ...(b?.completedLevels ?? []),
  ]);
  for (let lvl = 1; lvl < highestUnlockedLevel; lvl += 1) {
    completedSet.add(lvl as LevelId);
  }
  return {
    username: clean,
    highestUnlockedLevel,
    completedLevels: Array.from(completedSet).sort((x, y) => x - y) as LevelId[],
    bestScore: Math.max(a?.bestScore ?? 0, b?.bestScore ?? 0),
    updatedAtMs: Math.max(a?.updatedAtMs ?? 0, b?.updatedAtMs ?? 0, Date.now()),
  };
}

function loadSavedRoomCredentials(): FamilyRoomSessionCredentials | null {
  try {
    const raw = window.localStorage.getItem(FAMILY_ROOM_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<FamilyRoomSessionCredentials>;
    if (
      parsed &&
      typeof parsed.code === 'string' &&
      isValidFamilyRoomCode(parsed.code) &&
      typeof parsed.memberId === 'string' &&
      typeof parsed.nickname === 'string' &&
      typeof parsed.memberToken === 'string'
    ) {
      return {
        code: parsed.code,
        memberId: parsed.memberId,
        nickname: parsed.nickname,
        memberToken: parsed.memberToken,
        isOwner: Boolean(parsed.isOwner),
        ownerToken: typeof parsed.ownerToken === 'string' ? parsed.ownerToken : null,
      };
    }
  } catch {
    // Ignore storage read errors
  }
  return null;
}

function saveRoomCredentials(creds: FamilyRoomSessionCredentials | null): void {
  try {
    if (!creds) {
      window.localStorage.removeItem(FAMILY_ROOM_SESSION_STORAGE_KEY);
    } else {
      window.localStorage.setItem(FAMILY_ROOM_SESSION_STORAGE_KEY, JSON.stringify(creds));
    }
  } catch {
    // Ignore storage write errors
  }
}

export default function App() {
  const canvasMountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<SleighRushEngine | null>(null);
  const hudScreenRef = useRef<HudSnapshot['screen']>('title');
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);

  const [hud, setHud] = useState<HudSnapshot>(INITIAL_HUD);
  const [showHint, setShowHint] = useState(true);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);

  // Per-Username Level History state
  const [activeUsername, setActiveUsername] = useState<string | null>(() =>
    loadSavedActiveUsername(),
  );
  const activeUsernameRef = useRef<string | null>(activeUsername);
  activeUsernameRef.current = activeUsername;

  const playerProfileRef = useRef<PlayerProfileHistory | null>(
    activeUsername ? getCachedProfileForUsername(activeUsername) : null,
  );

  // Family Christmas Room state (authoritatively stored on Netlify Server / Netlify Blobs)
  const [roomModalOpen, setRoomModalOpen] = useState(false);
  const [roomModalMode, setRoomModalMode] = useState<FamilyRoomModalMode>('create');
  const [initialJoinCode, setInitialJoinCode] = useState('');
  const [activeRoom, setActiveRoom] = useState<FamilyRoomPublicView | null>(null);
  const [roomCredentials, setRoomCredentials] = useState<FamilyRoomSessionCredentials | null>(() =>
    loadSavedRoomCredentials(),
  );
  const roomCredentialsRef = useRef<FamilyRoomSessionCredentials | null>(roomCredentials);
  roomCredentialsRef.current = roomCredentials;

  const [wsStatus, setWsStatus] = useState<'connecting' | 'connected' | 'reconnecting' | 'fallback'>(
    'connecting',
  );
  const [roomNotice, setRoomNotice] = useState<string | null>(null);
  const [roomSubmissionStatus, setRoomSubmissionStatus] = useState<string | null>(null);
  const lastSubmittedRunIdRef = useRef<string | null>(null);
  const lastProfileProgressRunIdRef = useRef<string | null>(null);

  const applyProfileToEngine = useCallback((profile: PlayerProfileHistory | null) => {
    playerProfileRef.current = profile;
    if (profile) {
      saveCachedProfile(profile);
      engineRef.current?.syncPlayerProfile(profile.highestUnlockedLevel, profile.bestScore);
    } else {
      engineRef.current?.syncPlayerProfile(1, 0);
    }
  }, []);

  const recordRunProgressForActiveUser = useCallback(
    async (snapshot: HudSnapshot, engine: SleighRushEngine) => {
      const username = activeUsernameRef.current;
      const completed = snapshot.outcome === 'completed';
      if (!username) {
        // Without a username, only Level 1 remains unlocked in Select Level
        engine.syncPlayerProfile(1, snapshot.bestScore);
        return;
      }

      const runCreds = engine.getActiveRunCredentials();
      const runId = snapshot.runId ?? runCreds.runId ?? `local-profile-${Date.now()}`;
      if (lastProfileProgressRunIdRef.current === runId) return;
      lastProfileProgressRunIdRef.current = runId;

      const currentProfile =
        playerProfileRef.current ??
        getCachedProfileForUsername(username) ?? {
          username,
          highestUnlockedLevel: 1 as LevelId,
          completedLevels: [] as LevelId[],
          bestScore: 0,
          updatedAtMs: Date.now(),
        };

      let nextHighest = currentProfile.highestUnlockedLevel;
      const completedSet = new Set<LevelId>(currentProfile.completedLevels);
      if (completed && snapshot.level <= currentProfile.highestUnlockedLevel) {
        completedSet.add(snapshot.level);
        if (snapshot.level < 10) {
          nextHighest = clampLevelId(
            Math.max(currentProfile.highestUnlockedLevel, snapshot.level + 1),
          );
        }
      }
      const optimisticProfile: PlayerProfileHistory = {
        username,
        highestUnlockedLevel: nextHighest,
        completedLevels: Array.from(completedSet).sort((a, b) => a - b) as LevelId[],
        bestScore: Math.max(currentProfile.bestScore, snapshot.score),
        updatedAtMs: Date.now(),
      };
      applyProfileToEngine(optimisticProfile);

      try {
        const res = await fetch(`/api/profiles/${encodeURIComponent(username)}/progress`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            runId: snapshot.runId ?? runCreds.runId ?? undefined,
            sessionToken: runCreds.sessionToken ?? undefined,
            level: snapshot.level,
            completed,
            score: snapshot.score,
          }),
        });
        if (res.ok) {
          const data = (await res.json()) as {
            ok?: boolean;
            profile?: PlayerProfileHistory;
          };
          if (data.ok && data.profile && activeUsernameRef.current === username) {
            const merged = mergePlayerProfiles(username, optimisticProfile, data.profile);
            applyProfileToEngine(merged);
          }
        }
      } catch {
        // Local optimistic profile is already saved and synced
      }
    },
    [applyProfileToEngine],
  );

  const handleLoginUsername = useCallback(
    async (rawUsername: string): Promise<{ ok: boolean; error?: string }> => {
      const clean = sanitizeFamilyNickname(rawUsername);
      if (!clean) {
        return {
          ok: false,
          error: 'Username must be 1–18 letters or numbers.',
        };
      }

      const localCached = getCachedProfileForUsername(clean);
      let serverProfile: PlayerProfileHistory | null = null;
      try {
        const res = await fetch('/api/profiles/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: clean }),
        });
        if (res.ok) {
          const data = (await res.json()) as {
            ok?: boolean;
            profile?: PlayerProfileHistory;
          };
          if (data.ok && data.profile) {
            serverProfile = data.profile;
          }
        }
      } catch {
        // Offline or transient failure: fall back to per-username cache or fresh Level 1 profile
      }

      const finalProfile = mergePlayerProfiles(clean, localCached, serverProfile);

      // If local cache for this exact username had higher progress than a fresh server record, sync up to server
      if (
        serverProfile &&
        finalProfile.highestUnlockedLevel > serverProfile.highestUnlockedLevel
      ) {
        for (let lvl = 1; lvl < finalProfile.highestUnlockedLevel; lvl += 1) {
          void fetch(`/api/profiles/${encodeURIComponent(clean)}/progress`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              level: lvl,
              completed: true,
              score: finalProfile.bestScore,
            }),
          }).catch(() => {});
        }
      }

      saveActiveUsername(finalProfile.username);
      setActiveUsername(finalProfile.username);
      activeUsernameRef.current = finalProfile.username;
      applyProfileToEngine(finalProfile);
      return { ok: true };
    },
    [applyProfileToEngine],
  );

  const handleLogoutUsername = useCallback(() => {
    saveActiveUsername(null);
    setActiveUsername(null);
    activeUsernameRef.current = null;
    applyProfileToEngine(null);
  }, [applyProfileToEngine]);

  const clearRoomSession = useCallback((notice: string | null = null) => {
    saveRoomCredentials(null);
    setRoomCredentials(null);
    roomCredentialsRef.current = null;
    setActiveRoom(null);
    setRoomSubmissionStatus(null);
    if (notice !== null) {
      setRoomNotice(notice);
    }
    engineRef.current?.subscribeToFamilyRoom(null);
  }, []);

  const submitFinishedRunToRoom = useCallback(
    async (snapshot: HudSnapshot, engine: SleighRushEngine) => {
      const creds = roomCredentialsRef.current;
      if (!creds) return;

      const runCreds = engine.getActiveRunCredentials();
      const runId = snapshot.runId ?? runCreds.runId ?? `local-run-${Date.now()}`;
      if (lastSubmittedRunIdRef.current === runId) return;
      lastSubmittedRunIdRef.current = runId;

      setRoomSubmissionStatus('Submitting score to Family Room...');
      try {
        const res = await fetch(`/api/family-rooms/${creds.code}/scores`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            memberId: creds.memberId,
            memberToken: creds.memberToken,
            runId,
            sessionToken: runCreds.sessionToken ?? '',
            score: snapshot.score,
            gifts: snapshot.gifts,
            goldenGifts: snapshot.goldenGifts,
            level: snapshot.level,
          }),
        });
        if (res.status === 410 || res.status === 404) {
          clearRoomSession(
            res.status === 410
              ? 'Room has expired after 7 days of inactivity.'
              : 'Room has been closed by the owner.',
          );
          return;
        }
        const data = (await res.json()) as {
          ok?: boolean;
          updatedBest?: boolean;
          room?: FamilyRoomPublicView;
        };
        if (res.ok && data.ok && data.room) {
          setActiveRoom(data.room);
          setRoomSubmissionStatus(
            data.updatedBest
              ? `Score ${snapshot.score.toLocaleString()} saved — New Personal Best in Family Room!`
              : `Score ${snapshot.score.toLocaleString()} submitted to Family Room.`,
          );
        } else {
          setRoomSubmissionStatus('Failed to save score to Family Room.');
        }
      } catch {
        setRoomSubmissionStatus('Connection lost while submitting score to room.');
      }
    },
    [clearRoomSession],
  );

  const refreshLeaderboard = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    void engine
      .fetchLeaderboard()
      .then((entries) => setLeaderboard(entries))
      .catch(() => {});
  }, []);

  const mountEngine = useCallback(() => {
    const mountEl = canvasMountRef.current;
    if (!mountEl) return;

    if (engineRef.current) {
      engineRef.current.dispose();
      engineRef.current = null;
    }

    try {
      const engine = new SleighRushEngine(mountEl, {
        onHudUpdate: (snapshot) => {
          const prevScreen = hudScreenRef.current;
          hudScreenRef.current = snapshot.screen;
          setHud(snapshot);
          if (prevScreen !== 'gameover' && snapshot.screen === 'gameover') {
            void engine
              .fetchLeaderboard()
              .then((entries) => setLeaderboard(entries))
              .catch(() => {});
            void recordRunProgressForActiveUser(snapshot, engine);
            void submitFinishedRunToRoom(snapshot, engine);
          }
        },
        onConnectionChange: (status) => {
          setWsStatus(status);
        },
        onRoomUpdated: (room) => {
          setActiveRoom(room);
        },
        onRoomClosed: (_code, reason) => {
          clearRoomSession(
            reason === 'expired'
              ? 'Room automatically expired after 7 days of inactivity and its data was deleted.'
              : 'Room was closed by the owner and all room data has been deleted.',
          );
        },
      });

      engineRef.current = engine;
      const existingProfile = playerProfileRef.current;
      if (activeUsernameRef.current && existingProfile) {
        engine.syncPlayerProfile(existingProfile.highestUnlockedLevel, existingProfile.bestScore);
      } else {
        engine.syncPlayerProfile(1, 0);
      }

      if (roomCredentialsRef.current) {
        engine.subscribeToFamilyRoom(roomCredentialsRef.current.code);
      }
      void engine
        .fetchLeaderboard()
        .then((entries) => setLeaderboard(entries))
        .catch(() => {});
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : 'WebGL2 3D graphics context could not be created in this browser.';
      setHud((prev) => ({
        ...prev,
        modelsReady: false,
        modelError: message,
      }));
      void fetch('/api/leaderboard')
        .then((res) => (res.ok ? (res.json() as Promise<{ entries?: LeaderboardEntry[] }>) : null))
        .then((data) => {
          if (data?.entries) setLeaderboard(data.entries);
        })
        .catch(() => {});
    }
  }, [clearRoomSession, recordRunProgressForActiveUser, submitFinishedRunToRoom]);

  // Mount Three.js WebGLRenderer once in isolated container (never torn down by React HUD updates)
  useEffect(() => {
    mountEngine();
    return () => {
      engineRef.current?.dispose();
      engineRef.current = null;
    };
  }, [mountEngine]);

  // Sync saved activeUsername with server on initial load
  useEffect(() => {
    const initialUser = loadSavedActiveUsername();
    if (initialUser) {
      void handleLoginUsername(initialUser);
    }
  }, [handleLoginUsername]);

  // Restore active room from server on initial page load & check ?room=CODE invite URL parameter
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const inviteCodeParam = normalizeFamilyRoomCode(params.get('room'));
    const saved = loadSavedRoomCredentials();

    if (inviteCodeParam && isValidFamilyRoomCode(inviteCodeParam)) {
      if (saved && saved.code === inviteCodeParam) {
        void fetch(`/api/family-rooms/${saved.code}`)
          .then(async (res) => {
            if (!res.ok) {
              clearRoomSession();
              setInitialJoinCode(inviteCodeParam);
              setRoomModalMode('join');
              setRoomModalOpen(true);
              return;
            }
            const data = (await res.json()) as { ok?: boolean; room?: FamilyRoomPublicView };
            if (data.ok && data.room) {
              setActiveRoom(data.room);
              engineRef.current?.subscribeToFamilyRoom(data.room.code);
              setRoomModalMode('lobby');
              setRoomModalOpen(true);
            }
          })
          .catch(() => {});
      } else {
        setInitialJoinCode(inviteCodeParam);
        setRoomModalMode('join');
        setRoomModalOpen(true);
      }
      return;
    }

    if (saved) {
      void fetch(`/api/family-rooms/${saved.code}`)
        .then(async (res) => {
          if (res.status === 404 || res.status === 410) {
            clearRoomSession(
              res.status === 410
                ? 'Previous room expired after 7 days of inactivity.'
                : 'Previous room was closed by the owner.',
            );
            return;
          }
          if (!res.ok) return;
          const data = (await res.json()) as { ok?: boolean; room?: FamilyRoomPublicView };
          if (data.ok && data.room) {
            setActiveRoom(data.room);
            engineRef.current?.subscribeToFamilyRoom(data.room.code);
          }
        })
        .catch(() => {});
    }
  }, [clearRoomSession]);

  // Auto-hide first-run control hint after 7 seconds of active play
  useEffect(() => {
    if (hud.screen !== 'playing' || !showHint) return;
    const timer = window.setTimeout(() => setShowHint(false), 7000);
    return () => clearTimeout(timer);
  }, [hud.screen, showHint]);

  const handleAction = useCallback((action: PlayerAction) => {
    engineRef.current?.triggerAction(action);
  }, []);

  const handleRestartCurrent = useCallback(() => {
    setRoomSubmissionStatus(null);
    void engineRef.current?.startNewRun();
  }, []);

  const handleStartLevel = useCallback((level: LevelId) => {
    setRoomSubmissionStatus(null);
    void engineRef.current?.startNewRun(level);
  }, []);

  const handleOpenFamilyRoom = useCallback(
    (mode: FamilyRoomModalMode) => {
      setRoomNotice(null);
      if (activeRoom) {
        setRoomModalMode('lobby');
      } else {
        setRoomModalMode(mode);
      }
      setRoomModalOpen(true);
    },
    [activeRoom],
  );

  const handleCreateFamilyRoom = useCallback(
    async (customCode: string): Promise<{ ok: boolean; error?: string }> => {
      const cleanCode = normalizeFamilyRoomCode(customCode);
      if (!isValidFamilyRoomCode(cleanCode)) {
        return {
          ok: false,
          error: 'Room code must be at least 5 characters (maximum 16 letters or numbers).',
        };
      }
      try {
        const res = await fetch('/api/family-rooms', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            code: cleanCode,
            nickname: activeUsernameRef.current ?? undefined,
          }),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          reason?: string;
          room?: FamilyRoomPublicView;
          credentials?: FamilyRoomSessionCredentials;
        };
        if (!res.ok || !data.ok || !data.room || !data.credentials) {
          return {
            ok: false,
            error:
              data.reason === 'code_already_exists'
                ? 'That room code is already in use. Please choose another room code.'
                : data.reason === 'invalid_code'
                  ? 'Room code must be at least 5 characters (letters, numbers, hyphen, or underscore).'
                  : 'Failed to create Family Room.',
          };
        }
        saveRoomCredentials(data.credentials);
        setRoomCredentials(data.credentials);
        roomCredentialsRef.current = data.credentials;
        setActiveRoom(data.room);
        setRoomNotice(null);
        engineRef.current?.subscribeToFamilyRoom(data.room.code);
        return { ok: true };
      } catch {
        return { ok: false, error: 'Failed to reach Netlify Server.' };
      }
    },
    [],
  );

  const handleJoinFamilyRoom = useCallback(
    async (code: string, nickname: string): Promise<{ ok: boolean; error?: string }> => {
      const cleanCode = normalizeFamilyRoomCode(code);
      try {
        const existing = roomCredentialsRef.current;
        const res = await fetch(`/api/family-rooms/${cleanCode}/join`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            nickname,
            memberId: existing?.code === cleanCode ? existing.memberId : undefined,
            memberToken: existing?.code === cleanCode ? existing.memberToken : undefined,
          }),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          reason?: string;
          room?: FamilyRoomPublicView;
          credentials?: FamilyRoomSessionCredentials;
        };
        if (!res.ok || !data.ok || !data.room || !data.credentials) {
          const msg =
            data.reason === 'invalid_code'
              ? 'Invalid room code. Please enter a room code with at least 5 characters.'
              : data.reason === 'room_expired'
                ? 'This room has expired (over 7 days of inactivity).'
                : data.reason === 'room_not_found'
                  ? 'Room code not found or has been closed by the owner.'
                  : data.reason === 'room_full'
                    ? 'This room is full.'
                    : 'Invalid nickname.';
          return { ok: false, error: msg };
        }
        const mergedCreds: FamilyRoomSessionCredentials = {
          ...data.credentials,
          ownerToken:
            existing?.code === cleanCode && existing.ownerToken
              ? existing.ownerToken
              : data.credentials.ownerToken,
        };
        saveRoomCredentials(mergedCreds);
        setRoomCredentials(mergedCreds);
        roomCredentialsRef.current = mergedCreds;
        setActiveRoom(data.room);
        setRoomNotice(null);
        engineRef.current?.subscribeToFamilyRoom(data.room.code);
        return { ok: true };
      } catch {
        return { ok: false, error: 'Failed to reach Netlify Server.' };
      }
    },
    [],
  );

  const handleRefreshFamilyRoom = useCallback(async () => {
    const creds = roomCredentialsRef.current;
    if (!creds) return;
    try {
      const res = await fetch(`/api/family-rooms/${creds.code}`);
      if (res.status === 404 || res.status === 410) {
        clearRoomSession(
          res.status === 410
            ? 'Room has expired after 7 days of inactivity.'
            : 'Room has been closed by the owner.',
        );
        return;
      }
      if (!res.ok) return;
      const data = (await res.json()) as { ok?: boolean; room?: FamilyRoomPublicView };
      if (data.ok && data.room) {
        setActiveRoom(data.room);
        engineRef.current?.subscribeToFamilyRoom(data.room.code);
      }
    } catch {
      // Ignore transient refresh error
    }
  }, [clearRoomSession]);

  const handleCloseRoomByOwner = useCallback(async (): Promise<{
    ok: boolean;
    error?: string;
  }> => {
    const creds = roomCredentialsRef.current;
    if (!creds || !creds.ownerToken) {
      return { ok: false, error: 'Only the room owner can close this room.' };
    }
    try {
      const res = await fetch(`/api/family-rooms/${creds.code}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ownerToken: creds.ownerToken }),
      });
      if (!res.ok) {
        return { ok: false, error: 'Failed to close room on server.' };
      }
      clearRoomSession('Room closed and all room data has been deleted from the server.');
      return { ok: true };
    } catch {
      return { ok: false, error: 'Failed to reach server to close room.' };
    }
  }, [clearRoomSession]);

  // Unified keyboard listener with edge-triggered actions and blur cleanup
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      // Allow normal typing when filling the optional leaderboard name field or Family Room inputs
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
        return;
      }

      if (e.key === 'Escape' && document.querySelector('[data-testid="family-room-modal"]')) {
        setRoomModalOpen(false);
        return;
      }

      const code = e.code;
      const key = e.key.toLowerCase();
      if (
        code === 'ArrowLeft' ||
        code === 'ArrowRight' ||
        code === 'ArrowUp' ||
        code === 'ArrowDown' ||
        code === 'Space' ||
        key === ' '
      ) {
        e.preventDefault();
      }

      // Edge-trigger via native e.repeat (never sticks across focus/IME changes)
      if (e.repeat) return;

      const screen = hudScreenRef.current;
      const engine = engineRef.current;
      if (!engine) return;

      if (code === 'KeyM' || key === 'm') {
        engine.toggleMute();
        return;
      }

      if (screen === 'title') {
        if (document.querySelector('[role="dialog"]')) return;
        if (code === 'Enter' || code === 'Space' || key === 'enter' || key === ' ') {
          void engine.startNewRun(1);
        }
        return;
      }

      if (screen === 'paused') {
        if (code === 'Escape' || code === 'KeyP' || key === 'escape' || key === 'p') {
          engine.resume();
        } else if (code === 'KeyR' || key === 'r') {
          void engine.startNewRun();
        }
        return;
      }

      if (screen === 'gameover') {
        if (document.querySelector('[data-testid="family-room-modal"]')) return;
        if (
          code === 'Enter' ||
          code === 'Space' ||
          code === 'KeyR' ||
          key === 'enter' ||
          key === 'r'
        ) {
          void engine.startNewRun();
        }
        return;
      }

      // Active gameplay controls
      if (code === 'ArrowLeft' || code === 'KeyA' || key === 'arrowleft' || key === 'a') {
        engine.triggerAction('left');
      } else if (code === 'ArrowRight' || code === 'KeyD' || key === 'arrowright' || key === 'd') {
        engine.triggerAction('right');
      } else if (
        code === 'Space' ||
        code === 'ArrowUp' ||
        code === 'KeyW' ||
        key === ' ' ||
        key === 'arrowup' ||
        key === 'w'
      ) {
        engine.triggerAction('jump');
      } else if (code === 'ArrowDown' || code === 'KeyS' || key === 'arrowdown' || key === 's') {
        engine.triggerAction('duck');
      } else if (code === 'Escape' || code === 'KeyP' || key === 'escape' || key === 'p') {
        engine.pause();
      } else if (code === 'KeyR' || key === 'r') {
        void engine.startNewRun();
      }
    };

    window.addEventListener('keydown', onKeyDown, { passive: false });

    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  // Instant mid-swipe touch controls (triggers immediately on touchmove without waiting for lift)
  const onTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (hudScreenRef.current !== 'playing') return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('button, input, [role="dialog"]')) {
      touchStartRef.current = null;
      return;
    }
    const t = e.touches[0];
    if (!t) return;
    touchStartRef.current = { x: t.clientX, y: t.clientY };
  };

  const onTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (hudScreenRef.current !== 'playing' || !touchStartRef.current) return;
    const t = e.touches[0];
    if (!t) return;
    const dx = t.clientX - touchStartRef.current.x;
    const dy = t.clientY - touchStartRef.current.y;

    const minSwipe = 26;
    if (Math.abs(dx) < minSwipe && Math.abs(dy) < minSwipe) return;

    touchStartRef.current = null;
    if (Math.abs(dx) > Math.abs(dy)) {
      handleAction(dx > 0 ? 'right' : 'left');
    } else {
      handleAction(dy < 0 ? 'jump' : 'duck');
    }
  };

  const onTouchEnd = () => {
    touchStartRef.current = null;
  };

  const handleClaimName = useCallback(async (name: string) => {
    const engine = engineRef.current;
    if (!engine) return;
    const entries = await engine.claimRunName(name);
    if (entries.length > 0) setLeaderboard(entries);
  }, []);

  return (
    <main
      className="relative h-screen w-screen overflow-hidden bg-[#0b192c]"
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMove}
      onTouchEnd={onTouchEnd}
    >
      {/* Isolated WebGL canvas host */}
      <div
        ref={canvasMountRef}
        data-testid="game-canvas-host"
        className="fixed inset-0 h-full w-full"
      />

      {hud.screen === 'title' ? (
        <TitleOverlay
          hud={hud}
          leaderboard={leaderboard}
          activeRoom={activeRoom}
          activeUsername={activeUsername}
          onLoginUsername={handleLoginUsername}
          onLogoutUsername={handleLogoutUsername}
          onStart={() => handleStartLevel(1)}
          onStartLevel={handleStartLevel}
          onRefreshLeaderboard={refreshLeaderboard}
          onOpenFamilyRoom={handleOpenFamilyRoom}
          onRetryEngine={mountEngine}
        />
      ) : (
        <GameHud
          hud={hud}
          showControlHint={showHint}
          leaderboard={leaderboard}
          activeRoom={activeRoom}
          roomSubmissionStatus={roomSubmissionStatus}
          onOpenFamilyRoom={() => handleOpenFamilyRoom('lobby')}
          onDismissHint={() => setShowHint(false)}
          onDismissFlightHint={() => engineRef.current?.dismissFlightHint()}
          onAction={handleAction}
          onPause={() => engineRef.current?.pause()}
          onResume={() => engineRef.current?.resume()}
          onRestart={handleRestartCurrent}
          onStartLevel={handleStartLevel}
          onTitle={() => engineRef.current?.returnToTitle()}
          onToggleMute={() => engineRef.current?.toggleMute()}
          onClaimName={handleClaimName}
        />
      )}

      <FamilyRoomModal
        isOpen={roomModalOpen}
        initialMode={roomModalMode}
        initialJoinCode={initialJoinCode}
        activeRoom={activeRoom}
        credentials={roomCredentials}
        activeUsername={activeUsername}
        wsStatus={wsStatus}
        roomNotice={roomNotice}
        onCloseModal={() => setRoomModalOpen(false)}
        onCreateRoom={handleCreateFamilyRoom}
        onJoinRoom={handleJoinFamilyRoom}
        onRefreshRoom={handleRefreshFamilyRoom}
        onCloseRoomByOwner={handleCloseRoomByOwner}
        onLeaveRoomLocal={() => clearRoomSession(null)}
        onPlayInRoom={() => {
          setRoomModalOpen(false);
          if (hud.screen === 'title' || hud.screen === 'gameover') {
            handleStartLevel(hud.level || 1);
          }
        }}
      />
    </main>
  );
}
