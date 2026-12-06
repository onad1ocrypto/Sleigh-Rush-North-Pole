import type http from 'node:http';
import express, { type Express } from 'express';
import { WebSocketServer, WebSocket } from 'ws';
import { AuthoritativeRunEngine } from './runEngine';
import { createLeaderboardStore, type LeaderboardStore } from './leaderboard';
import {
  createFamilyRoomStore,
  type FamilyRoomStore,
  type FamilyRoomStoreOptions,
} from './familyRoomStore';
import {
  normalizeFamilyRoomCode,
  type FamilyRoomPublicView,
} from '../shared/familyRoom';
import type { LevelId, PlayerAction } from '../shared/gameCore';

export interface GameServerBundle {
  app: Express;
  engine: AuthoritativeRunEngine;
  leaderboard: LeaderboardStore;
  familyRooms: FamilyRoomStore;
  attachWebSocket: (server: http.Server) => WebSocketServer;
}

export interface CreateGameServerOptions {
  now?: () => number;
  familyRoomStoreOptions?: FamilyRoomStoreOptions;
}

interface WsClientContext {
  activeRunId: string | null;
  sessionToken: string | null;
  tickTimer: ReturnType<typeof setInterval> | null;
  subscribedRoomCode: string | null;
}

const MAX_WS_PAYLOAD_BYTES = 4096;

function parseLevelId(raw: unknown): LevelId {
  return raw === 10
    ? 10
    : raw === 9
      ? 9
      : raw === 8
        ? 8
        : raw === 7
          ? 7
          : raw === 6
            ? 6
            : raw === 5
              ? 5
              : raw === 4
                ? 4
                : raw === 3
                  ? 3
                  : raw === 2
                    ? 2
                    : 1;
}

export function createGameServer(options: CreateGameServerOptions = {}): GameServerBundle {
  const now = options.now ?? (() => Date.now());
  const leaderboard = createLeaderboardStore();
  const familyRooms = createFamilyRoomStore({
    now,
    ...options.familyRoomStoreOptions,
  });
  const roomSubscribers = new Map<string, Set<WebSocket>>();

  const engine = new AuthoritativeRunEngine({
    now,
    onRunFinished: (state) => {
      if (state.score > 0) {
        void leaderboard.recordVerifiedRun({
          runId: state.runId,
          name: 'North Pole Pilot',
          score: state.score,
          gifts: state.gifts,
          goldenGifts: state.goldenGifts,
          maxCombo: state.maxCombo,
          distance: Math.round(state.distance),
          completed: state.status === 'completed',
        });
      }
    },
  });

  function sendJson(ws: WebSocket, payload: unknown): void {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }

  function addRoomSubscriber(code: string, ws: WebSocket, ctx: WsClientContext): void {
    removeRoomSubscriber(ws, ctx);
    let set = roomSubscribers.get(code);
    if (!set) {
      set = new Set<WebSocket>();
      roomSubscribers.set(code, set);
    }
    set.add(ws);
    ctx.subscribedRoomCode = code;
  }

  function removeRoomSubscriber(ws: WebSocket, ctx: WsClientContext): void {
    const prevCode = ctx.subscribedRoomCode;
    if (!prevCode) return;
    ctx.subscribedRoomCode = null;
    const set = roomSubscribers.get(prevCode);
    if (set) {
      set.delete(ws);
      if (set.size === 0) {
        roomSubscribers.delete(prevCode);
      }
    }
  }

  function broadcastRoomUpdated(room: FamilyRoomPublicView): void {
    const set = roomSubscribers.get(room.code);
    if (!set || set.size === 0) return;
    for (const client of set) {
      sendJson(client, {
        type: 'room_updated',
        code: room.code,
        room,
      });
    }
  }

  function broadcastRoomClosed(code: string, reason: 'closed_by_owner' | 'expired'): void {
    const set = roomSubscribers.get(code);
    if (!set || set.size === 0) return;
    for (const client of set) {
      sendJson(client, {
        type: 'room_closed',
        code,
        reason,
      });
    }
    roomSubscribers.delete(code);
  }

  const app = express();
  app.use(express.json({ limit: '16kb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'sleigh-rush-netlify-server',
      runtime: process.env.NETLIFY ? 'netlify-server' : 'local-node-server',
      websocketPath: '/ws',
    });
  });

  app.get('/api/leaderboard', async (_req, res) => {
    const entries = await leaderboard.list();
    res.json({ entries });
  });

  // HTTP fallback routes (mirroring the WebSocket protocol, still strictly server-authoritative)
  app.post('/api/run/start', (req, res) => {
    const level = parseLevelId(req.body?.level);
    const started = engine.startRun(undefined, level);
    res.status(201).json(started);
  });

  app.post('/api/run/input', (req, res) => {
    const body = req.body ?? {};
    const result = engine.processInput({
      runId: body.runId,
      sessionToken: body.sessionToken,
      seq: body.seq,
      action: body.action as PlayerAction,
      clientTimeMs: body.clientTimeMs,
    });
    res.status(result.accepted ? 200 : 400).json(result);
  });

  app.post('/api/run/pause', (req, res) => {
    const body = req.body ?? {};
    const result = engine.pauseRun(body.runId, body.sessionToken, body.seq);
    res.status(result.accepted ? 200 : 400).json(result);
  });

  app.post('/api/run/resume', (req, res) => {
    const body = req.body ?? {};
    const result = engine.resumeRun(body.runId, body.sessionToken, body.seq);
    res.status(result.accepted ? 200 : 400).json(result);
  });

  app.post('/api/run/tick', (req, res) => {
    const body = req.body ?? {};
    if (!engine.verifySessionToken(body.runId, body.sessionToken)) {
      res.status(401).json({ accepted: false, reason: 'invalid_token' });
      return;
    }
    const ticked = engine.tickRun(body.runId);
    if (!ticked.state) {
      res.status(404).json({ accepted: false, reason: 'unknown_run' });
      return;
    }
    res.json({ accepted: true, ...ticked });
  });

  // Players can attach a display name ONLY to an already server-verified run they own
  app.post('/api/run/claim-name', async (req, res) => {
    const body = req.body ?? {};
    const runId = typeof body.runId === 'string' ? body.runId : '';
    const sessionToken = typeof body.sessionToken === 'string' ? body.sessionToken : '';
    const name = typeof body.name === 'string' ? body.name : '';

    if (!engine.verifySessionToken(runId, sessionToken)) {
      res.status(401).json({ ok: false, reason: 'invalid_token' });
      return;
    }
    const state = engine.getRunState(runId);
    if (!state || (state.status !== 'completed' && state.status !== 'failed')) {
      res.status(409).json({ ok: false, reason: 'run_not_finished' });
      return;
    }
    const updated = await leaderboard.updateNameForRun(runId, name);
    res.json({ ok: true, entry: updated, entries: await leaderboard.list() });
  });

  // ============================================================================
  // Player Username & Level History API Routes (Per-Username Level Unlocks)
  // ============================================================================

  app.post('/api/profiles/login', async (req, res) => {
    const username = req.body?.username;
    const result = await familyRooms.getOrCreateProfile(username);
    if (!result.ok || !result.profile) {
      res.status(400).json({ ok: false, reason: result.reason ?? 'invalid_username' });
      return;
    }
    res.json({ ok: true, profile: result.profile });
  });

  app.get('/api/profiles/:username', async (req, res) => {
    const result = await familyRooms.getOrCreateProfile(req.params.username);
    if (!result.ok || !result.profile) {
      res.status(400).json({ ok: false, reason: result.reason ?? 'invalid_username' });
      return;
    }
    res.json({ ok: true, profile: result.profile });
  });

  app.post('/api/profiles/:username/progress', async (req, res) => {
    const body = req.body ?? {};
    const runId = typeof body.runId === 'string' ? body.runId.trim() : '';
    const sessionToken = typeof body.sessionToken === 'string' ? body.sessionToken : '';

    let levelToRecord: LevelId = parseLevelId(body.level);
    let completedToRecord = Boolean(body.completed);
    let scoreToRecord = typeof body.score === 'number' ? body.score : 0;

    if (runId) {
      const engineState = engine.getRunState(runId);
      if (engineState) {
        if (sessionToken && !engine.verifySessionToken(runId, sessionToken)) {
          res.status(401).json({ ok: false, reason: 'invalid_run_token' });
          return;
        }
        levelToRecord = engineState.level;
        completedToRecord = engineState.status === 'completed';
        scoreToRecord = engineState.score;
      }
    }

    const result = await familyRooms.recordProfileProgress(
      req.params.username,
      levelToRecord,
      completedToRecord,
      scoreToRecord,
    );
    if (!result.ok || !result.profile) {
      res.status(400).json({ ok: false, reason: result.reason ?? 'invalid_username' });
      return;
    }
    res.json({ ok: true, profile: result.profile });
  });

  // ============================================================================
  // Family Christmas Room API Routes (Netlify Server + Netlify Blobs backed)
  // ============================================================================

  app.post('/api/family-rooms', async (req, res) => {
    const customCode = req.body?.code;
    const nickname = req.body?.nickname;
    const created = await familyRooms.createRoom(customCode, nickname);
    if (!created.ok || !created.room || !created.credentials) {
      const status = created.reason === 'code_already_exists' ? 409 : 400;
      res.status(status).json({ ok: false, reason: created.reason ?? 'invalid_code' });
      return;
    }
    res.status(201).json({
      ok: true,
      room: created.room,
      credentials: created.credentials,
    });
  });

  app.get('/api/family-rooms/:code', async (req, res) => {
    const code = normalizeFamilyRoomCode(req.params.code);
    const result = await familyRooms.getRoom(code);
    if (!result.ok || !result.room) {
      if (result.reason === 'room_expired') {
        broadcastRoomClosed(code, 'expired');
        res.status(410).json({ ok: false, reason: 'room_expired' });
        return;
      }
      const status = result.reason === 'invalid_code' ? 400 : 404;
      res.status(status).json({ ok: false, reason: result.reason ?? 'room_not_found' });
      return;
    }
    res.json({ ok: true, room: result.room });
  });

  app.post('/api/family-rooms/:code/join', async (req, res) => {
    const code = normalizeFamilyRoomCode(req.params.code);
    const body = req.body ?? {};
    const result = await familyRooms.joinRoom(
      code,
      body.nickname,
      body.memberId,
      body.memberToken,
    );
    if (!result.ok || !result.room || !result.credentials) {
      if (result.reason === 'room_expired') {
        broadcastRoomClosed(code, 'expired');
        res.status(410).json({ ok: false, reason: 'room_expired' });
        return;
      }
      const status =
        result.reason === 'invalid_code' || result.reason === 'invalid_nickname'
          ? 400
          : result.reason === 'room_full'
            ? 409
            : 404;
      res.status(status).json({ ok: false, reason: result.reason ?? 'room_not_found' });
      return;
    }
    broadcastRoomUpdated(result.room);
    res.json({
      ok: true,
      room: result.room,
      credentials: result.credentials,
    });
  });

  app.post('/api/family-rooms/:code/scores', async (req, res) => {
    const code = normalizeFamilyRoomCode(req.params.code);
    const body = req.body ?? {};
    const memberId = typeof body.memberId === 'string' ? body.memberId : '';
    const memberToken = typeof body.memberToken === 'string' ? body.memberToken : '';
    const runId = typeof body.runId === 'string' ? body.runId.trim() : '';
    const sessionToken = typeof body.sessionToken === 'string' ? body.sessionToken : '';

    if (!runId) {
      res.status(400).json({ ok: false, reason: 'invalid_run_id' });
      return;
    }

    // If the run exists in AuthoritativeRunEngine, enforce sessionToken ownership & authoritative score
    const engineState = engine.getRunState(runId);
    let scoreToRecord: number;
    let giftsToRecord: number;
    let goldenGiftsToRecord: number;
    let levelToRecord: LevelId;
    let verifiedByEngine = false;

    if (engineState) {
      if (sessionToken && !engine.verifySessionToken(runId, sessionToken)) {
        res.status(401).json({ ok: false, reason: 'invalid_run_token' });
        return;
      }
      if (engineState.status !== 'completed' && engineState.status !== 'failed') {
        res.status(409).json({ ok: false, reason: 'run_not_finished' });
        return;
      }
      if (
        typeof body.score === 'number' &&
        Number.isFinite(body.score) &&
        body.score !== engineState.score
      ) {
        res.status(400).json({ ok: false, reason: 'invalid_score' });
        return;
      }
      scoreToRecord = engineState.score;
      giftsToRecord = engineState.gifts;
      goldenGiftsToRecord = engineState.goldenGifts;
      levelToRecord = engineState.level;
      verifiedByEngine = true;
    } else {
      scoreToRecord = typeof body.score === 'number' ? body.score : NaN;
      giftsToRecord = typeof body.gifts === 'number' ? body.gifts : 0;
      goldenGiftsToRecord = typeof body.goldenGifts === 'number' ? body.goldenGifts : 0;
      levelToRecord = parseLevelId(body.level);
    }

    const result = await familyRooms.submitScore({
      code,
      memberId,
      memberToken,
      runId,
      score: scoreToRecord,
      gifts: giftsToRecord,
      goldenGifts: goldenGiftsToRecord,
      level: levelToRecord,
    });

    if (!result.ok || !result.room) {
      if (result.reason === 'room_expired') {
        broadcastRoomClosed(code, 'expired');
        res.status(410).json({ ok: false, reason: 'room_expired' });
        return;
      }
      const status =
        result.reason === 'invalid_code' ||
        result.reason === 'invalid_score' ||
        result.reason === 'invalid_run_id'
          ? 400
          : result.reason === 'unregistered_member' || result.reason === 'invalid_token'
            ? 403
            : result.reason === 'duplicate_run'
              ? 409
              : 404;
      res.status(status).json({ ok: false, reason: result.reason ?? 'room_not_found' });
      return;
    }

    broadcastRoomUpdated(result.room);
    res.json({
      ok: true,
      updatedBest: Boolean(result.updatedBest),
      verifiedByEngine,
      room: result.room,
    });
  });

  const handleCloseRoom = async (req: express.Request, res: express.Response) => {
    const code = normalizeFamilyRoomCode(req.params.code);
    const ownerToken =
      typeof req.body?.ownerToken === 'string'
        ? req.body.ownerToken
        : typeof req.headers['x-owner-token'] === 'string'
          ? req.headers['x-owner-token']
          : '';
    const result = await familyRooms.closeRoom(code, ownerToken);
    if (!result.ok) {
      if (result.reason === 'room_expired') {
        broadcastRoomClosed(code, 'expired');
        res.status(410).json({ ok: false, reason: 'room_expired' });
        return;
      }
      const status =
        result.reason === 'invalid_code'
          ? 400
          : result.reason === 'unauthorized_owner'
            ? 403
            : 404;
      res.status(status).json({ ok: false, reason: result.reason ?? 'room_not_found' });
      return;
    }
    broadcastRoomClosed(code, 'closed_by_owner');
    res.json({ ok: true, code });
  };

  app.delete('/api/family-rooms/:code', handleCloseRoom);
  app.post('/api/family-rooms/:code/close', handleCloseRoom);

  function attachWebSocket(server: http.Server): WebSocketServer {
    const wss = new WebSocketServer({
      server,
      path: '/ws',
      maxPayload: MAX_WS_PAYLOAD_BYTES,
    });

    wss.on('connection', (ws) => {
      const ctx: WsClientContext = {
        activeRunId: null,
        sessionToken: null,
        tickTimer: null,
        subscribedRoomCode: null,
      };

      const stopTicker = () => {
        if (ctx.tickTimer) {
          clearInterval(ctx.tickTimer);
          ctx.tickTimer = null;
        }
      };

      const startTicker = () => {
        stopTicker();
        ctx.tickTimer = setInterval(() => {
          if (!ctx.activeRunId) return;
          const ticked = engine.tickRun(ctx.activeRunId);
          if (!ticked.state) {
            stopTicker();
            return;
          }
          sendJson(ws, {
            type: 'state',
            state: ticked.state,
            events: ticked.events,
          });
          if (ticked.state.status === 'completed' || ticked.state.status === 'failed') {
            stopTicker();
          }
        }, 100);
      };

      sendJson(ws, {
        type: 'connected',
        serverTimeMs: now(),
        runtime: process.env.NETLIFY ? 'netlify-server' : 'local-node-server',
      });

      ws.on('message', (rawData) => {
        let msg: Record<string, unknown>;
        try {
          const text = typeof rawData === 'string' ? rawData : rawData.toString('utf8');
          if (text.length > MAX_WS_PAYLOAD_BYTES) {
            sendJson(ws, { type: 'error', reason: 'payload_too_large' });
            return;
          }
          const parsed = JSON.parse(text);
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            sendJson(ws, { type: 'error', reason: 'invalid_json_object' });
            return;
          }
          msg = parsed as Record<string, unknown>;
        } catch {
          sendJson(ws, { type: 'error', reason: 'invalid_json' });
          return;
        }

        const type = msg.type;
        if (type === 'start_run') {
          const level = parseLevelId(msg.level);
          const started = engine.startRun(undefined, level);
          ctx.activeRunId = started.runId;
          ctx.sessionToken = started.sessionToken;
          startTicker();
          sendJson(ws, {
            type: 'run_started',
            ...started,
          });
          return;
        }

        if (type === 'input') {
          const runId = typeof msg.runId === 'string' ? msg.runId : ctx.activeRunId ?? '';
          const sessionToken =
            typeof msg.sessionToken === 'string' ? msg.sessionToken : ctx.sessionToken ?? '';
          const result = engine.processInput({
            runId,
            sessionToken,
            seq: msg.seq as number,
            action: msg.action as PlayerAction,
            clientTimeMs: msg.clientTimeMs as number | undefined,
          });
          sendJson(ws, {
            type: result.accepted ? 'state' : 'rejected',
            accepted: result.accepted,
            reason: result.reason,
            state: result.state,
            events: result.events,
          });
          return;
        }

        if (type === 'pause') {
          const runId = typeof msg.runId === 'string' ? msg.runId : ctx.activeRunId ?? '';
          const sessionToken =
            typeof msg.sessionToken === 'string' ? msg.sessionToken : ctx.sessionToken ?? '';
          const result = engine.pauseRun(runId, sessionToken, msg.seq as number | undefined);
          sendJson(ws, {
            type: result.accepted ? 'state' : 'rejected',
            accepted: result.accepted,
            reason: result.reason,
            state: result.state,
            events: result.events,
          });
          return;
        }

        if (type === 'resume') {
          const runId = typeof msg.runId === 'string' ? msg.runId : ctx.activeRunId ?? '';
          const sessionToken =
            typeof msg.sessionToken === 'string' ? msg.sessionToken : ctx.sessionToken ?? '';
          const result = engine.resumeRun(runId, sessionToken, msg.seq as number | undefined);
          if (result.accepted) startTicker();
          sendJson(ws, {
            type: result.accepted ? 'state' : 'rejected',
            accepted: result.accepted,
            reason: result.reason,
            state: result.state,
            events: result.events,
          });
          return;
        }

        if (type === 'subscribe_room') {
          const code = normalizeFamilyRoomCode(msg.code);
          void familyRooms.getRoom(code).then((result) => {
            if (result.ok && result.room) {
              addRoomSubscriber(result.room.code, ws, ctx);
              sendJson(ws, {
                type: 'room_updated',
                code: result.room.code,
                room: result.room,
              });
            } else if (result.reason === 'room_expired') {
              removeRoomSubscriber(ws, ctx);
              broadcastRoomClosed(code, 'expired');
              sendJson(ws, {
                type: 'room_closed',
                code,
                reason: 'expired',
              });
            } else {
              removeRoomSubscriber(ws, ctx);
              sendJson(ws, {
                type: 'room_error',
                code,
                reason: result.reason ?? 'room_not_found',
              });
            }
          });
          return;
        }

        if (type === 'unsubscribe_room') {
          removeRoomSubscriber(ws, ctx);
          sendJson(ws, { type: 'room_unsubscribed' });
          return;
        }

        if (type === 'ping') {
          sendJson(ws, { type: 'pong', serverTimeMs: now() });
          return;
        }

        sendJson(ws, { type: 'error', reason: 'unknown_message_type' });
      });

      ws.on('close', () => {
        stopTicker();
        removeRoomSubscriber(ws, ctx);
      });

      ws.on('error', () => {
        stopTicker();
        removeRoomSubscriber(ws, ctx);
      });
    });

    return wss;
  }

  return { app, engine, leaderboard, familyRooms, attachWebSocket };
}

