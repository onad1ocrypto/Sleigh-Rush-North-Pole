import type http from 'node:http';
import express, { type Express } from 'express';
import { WebSocketServer, WebSocket } from 'ws';
import { AuthoritativeRunEngine } from './runEngine';
import { createLeaderboardStore, type LeaderboardStore } from './leaderboard';
import type { PlayerAction } from '../shared/gameCore';

export interface GameServerBundle {
  app: Express;
  engine: AuthoritativeRunEngine;
  leaderboard: LeaderboardStore;
  attachWebSocket: (server: http.Server) => WebSocketServer;
}

interface WsClientContext {
  activeRunId: string | null;
  sessionToken: string | null;
  tickTimer: ReturnType<typeof setInterval> | null;
}

const MAX_WS_PAYLOAD_BYTES = 4096;

export function createGameServer(): GameServerBundle {
  const leaderboard = createLeaderboardStore();
  const engine = new AuthoritativeRunEngine({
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
    const level =
      req.body?.level === 10
        ? 10
        : req.body?.level === 9
          ? 9
          : req.body?.level === 8
            ? 8
            : req.body?.level === 7
              ? 7
              : req.body?.level === 6
                ? 6
                : req.body?.level === 5
                  ? 5
                  : req.body?.level === 4
                    ? 4
                    : req.body?.level === 3
                      ? 3
                      : req.body?.level === 2
                        ? 2
                        : 1;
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

  function sendJson(ws: WebSocket, payload: unknown): void {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }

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
        serverTimeMs: Date.now(),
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
          const level =
            msg.level === 10
              ? 10
              : msg.level === 9
                ? 9
                : msg.level === 8
                  ? 8
                  : msg.level === 7
                    ? 7
                    : msg.level === 6
                      ? 6
                      : msg.level === 5
                        ? 5
                        : msg.level === 4
                          ? 4
                          : msg.level === 3
                            ? 3
                            : msg.level === 2
                              ? 2
                              : 1;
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

        if (type === 'ping') {
          sendJson(ws, { type: 'pong', serverTimeMs: Date.now() });
          return;
        }

        sendJson(ws, { type: 'error', reason: 'unknown_message_type' });
      });

      ws.on('close', () => {
        stopTicker();
      });

      ws.on('error', () => {
        stopTicker();
      });
    });

    return wss;
  }

  return { app, engine, leaderboard, attachWebSocket };
}
