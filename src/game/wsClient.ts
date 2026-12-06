import type {
  AuthoritativeRunState,
  CourseItem,
  LeaderboardEntry,
  LevelId,
  PlayerAction,
  RunEventNotice,
} from '../shared/gameCore';
import type { FamilyRoomPublicView } from '../shared/familyRoom';

export interface RunStartedPayload {
  runId: string;
  sessionToken: string;
  level: LevelId;
  seed: number;
  course: CourseItem[];
  state: AuthoritativeRunState;
}

export interface ServerCallbacks {
  onConnectionChange?: (status: 'connecting' | 'connected' | 'reconnecting' | 'fallback') => void;
  onRunStarted?: (payload: RunStartedPayload) => void;
  onStateUpdate?: (state: AuthoritativeRunState, events: RunEventNotice[]) => void;
  onRejected?: (reason: string, state?: AuthoritativeRunState, rejectedSeq?: number) => void;
  onError?: (message: string) => void;
  onRoomUpdated?: (room: FamilyRoomPublicView) => void;
  onRoomClosed?: (code: string, reason: 'closed_by_owner' | 'expired') => void;
  onRoomError?: (code: string, reason: string) => void;
}

/**
 * Same-origin WebSocket client for Netlify Server authoritative gameplay,
 * with automatic reconnect and transparent HTTP API fallback if WebSocket is unavailable.
 */
export class AuthoritativeServerClient {
  private ws: WebSocket | null = null;
  private callbacks: ServerCallbacks;
  private runId: string | null = null;
  private sessionToken: string | null = null;
  private subscribedRoomCode: string | null = null;
  private seq = 0;
  private closedByApp = false;
  private reconnectTimer: number | null = null;
  private httpPollTimer: number | null = null;
  private usingHttpFallback = false;

  constructor(callbacks: ServerCallbacks) {
    this.callbacks = callbacks;
  }

  connect(): void {
    this.closedByApp = false;
    this.callbacks.onConnectionChange?.('connecting');
    try {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = `${proto}//${window.location.host}/ws`;
      const socket = new WebSocket(url);
      this.ws = socket;

      socket.onopen = () => {
        if (!this.runId || !this.usingHttpFallback) {
          this.usingHttpFallback = false;
          this.stopHttpPoll();
        }
        this.callbacks.onConnectionChange?.('connected');
        if (this.subscribedRoomCode && socket.readyState === WebSocket.OPEN) {
          socket.send(
            JSON.stringify({
              type: 'subscribe_room',
              code: this.subscribedRoomCode,
            }),
          );
        }
      };

      socket.onmessage = (event) => {
        try {
          const msg = JSON.parse(String(event.data));
          this.handleMessage(msg);
        } catch {
          // Ignore malformed server frame
        }
      };

      socket.onclose = () => {
        this.ws = null;
        if (!this.closedByApp) {
          this.callbacks.onConnectionChange?.('reconnecting');
          this.scheduleReconnect();
        }
      };

      socket.onerror = () => {
        if (!this.closedByApp) {
          this.usingHttpFallback = true;
          this.callbacks.onConnectionChange?.('fallback');
        }
      };
    } catch {
      this.usingHttpFallback = true;
      this.callbacks.onConnectionChange?.('fallback');
    }
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer !== null) return;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.closedByApp && !this.ws) {
        this.connect();
      }
    }, 2000);
  }

  private handleMessage(msg: Record<string, unknown>): void {
    if (msg.type === 'run_started') {
      const payload = msg as unknown as RunStartedPayload;
      this.runId = payload.runId;
      this.sessionToken = payload.sessionToken;
      this.callbacks.onRunStarted?.(payload);
      this.flushQueue();
      return;
    }

    if (msg.type === 'state' && msg.state) {
      const state = msg.state as AuthoritativeRunState;
      if (!this.runId || state.runId !== this.runId) return;
      const events = Array.isArray(msg.events) ? (msg.events as RunEventNotice[]) : [];
      this.callbacks.onStateUpdate?.(state, events);
      return;
    }

    if (msg.type === 'rejected') {
      const state = msg.state as AuthoritativeRunState | undefined;
      if (state && this.runId && state.runId !== this.runId) return;
      const reason = typeof msg.reason === 'string' ? msg.reason : 'rejected';
      const events = Array.isArray(msg.events) ? (msg.events as RunEventNotice[]) : [];
      const rejectedEvent = events.find((e) => e.kind === 'rejected');
      this.callbacks.onRejected?.(reason, state, rejectedEvent?.seq);
      return;
    }

    if (msg.type === 'room_updated' && msg.room && typeof msg.room === 'object') {
      this.callbacks.onRoomUpdated?.(msg.room as FamilyRoomPublicView);
      return;
    }

    if (msg.type === 'room_closed') {
      const code = typeof msg.code === 'string' ? msg.code : '';
      const reason = msg.reason === 'expired' ? 'expired' : 'closed_by_owner';
      this.callbacks.onRoomClosed?.(code, reason);
      return;
    }

    if (msg.type === 'room_error') {
      const code = typeof msg.code === 'string' ? msg.code : '';
      const reason = typeof msg.reason === 'string' ? msg.reason : 'room_not_found';
      this.callbacks.onRoomError?.(code, reason);
      return;
    }

    if (msg.type === 'error' && typeof msg.reason === 'string') {
      this.callbacks.onError?.(msg.reason);
    }
  }

  private isWsOpen(): boolean {
    return this.ws !== null && this.ws.readyState === WebSocket.OPEN;
  }

  private startHttpPoll(): void {
    this.stopHttpPoll();
    this.httpPollTimer = window.setInterval(async () => {
      if (!this.runId || !this.sessionToken) return;
      try {
        const res = await fetch('/api/run/tick', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ runId: this.runId, sessionToken: this.sessionToken }),
        });
        if (!res.ok) return;
        const data = await res.json();
        if (data.state) {
          this.callbacks.onStateUpdate?.(data.state, data.events ?? []);
          if (data.state.status === 'completed' || data.state.status === 'failed') {
            this.stopHttpPoll();
          }
        }
      } catch {
        // Ignore transient poll error
      }
    }, 150);
  }

  private stopHttpPoll(): void {
    if (this.httpPollTimer !== null) {
      clearInterval(this.httpPollTimer);
      this.httpPollTimer = null;
    }
  }

  private queuedInputs: Array<{ seq: number; action: PlayerAction; clientTimeMs: number }> = [];
  private dispatchTimer: number | null = null;
  private lastDispatchAt = 0;

  async startRun(level: LevelId = 1): Promise<void> {
    this.seq = 0;
    this.runId = null;
    this.sessionToken = null;
    this.queuedInputs = [];
    this.stopHttpPoll();
    if (this.dispatchTimer !== null) {
      clearTimeout(this.dispatchTimer);
      this.dispatchTimer = null;
    }
    if (this.isWsOpen()) {
      this.usingHttpFallback = false;
      this.ws!.send(JSON.stringify({ type: 'start_run', level }));
      return;
    }

    // Fallback over same-origin HTTP API if WS is still connecting or unavailable
    const res = await fetch('/api/run/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ level }),
    });
    if (!res.ok) {
      throw new Error(`Failed to start server run (${res.status})`);
    }
    const payload = (await res.json()) as RunStartedPayload;
    this.runId = payload.runId;
    this.sessionToken = payload.sessionToken;
    this.usingHttpFallback = true;
    this.callbacks.onConnectionChange?.('fallback');
    this.callbacks.onRunStarted?.(payload);
    this.flushQueue();
    this.startHttpPoll();
  }

  sendInput(action: PlayerAction, clientTimeMs: number): number {
    this.seq += 1;
    const seq = this.seq;
    this.queuedInputs.push({ seq, action, clientTimeMs: Math.round(clientTimeMs) });
    this.flushQueue();
    return seq;
  }

  private flushQueue(): void {
    if (!this.runId || !this.sessionToken || this.queuedInputs.length === 0) return;

    const now = performance.now();
    const minSpacingMs = 40; // Generous jitter margin above server 15ms floor so double-taps & chords never rate-limit
    const waitMs = Math.max(0, minSpacingMs - (now - this.lastDispatchAt));
    if (waitMs > 0) {
      if (this.dispatchTimer === null) {
        this.dispatchTimer = window.setTimeout(() => {
          this.dispatchTimer = null;
          this.flushQueue();
        }, waitMs + 2);
      }
      return;
    }

    const next = this.queuedInputs.shift()!;
    this.lastDispatchAt = performance.now();

    if (!this.usingHttpFallback && this.isWsOpen()) {
      this.ws!.send(
        JSON.stringify({
          type: 'input',
          runId: this.runId,
          sessionToken: this.sessionToken,
          seq: next.seq,
          action: next.action,
          clientTimeMs: next.clientTimeMs,
        }),
      );
    } else if (this.usingHttpFallback) {
      void fetch('/api/run/input', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          runId: this.runId,
          sessionToken: this.sessionToken,
          seq: next.seq,
          action: next.action,
          clientTimeMs: next.clientTimeMs,
        }),
      })
        .then((r) => r.json())
        .then((data) => {
          if (data.state) {
            this.callbacks.onStateUpdate?.(data.state, data.events ?? []);
          }
        })
        .catch(() => {});
    }

    if (this.queuedInputs.length > 0 && this.dispatchTimer === null) {
      this.dispatchTimer = window.setTimeout(() => {
        this.dispatchTimer = null;
        this.flushQueue();
      }, minSpacingMs + 2);
    }
  }

  sendPause(): void {
    if (!this.runId || !this.sessionToken) return;
    this.queuedInputs = [];
    if (this.dispatchTimer !== null) {
      clearTimeout(this.dispatchTimer);
      this.dispatchTimer = null;
    }
    this.seq += 1;
    const seq = this.seq;
    if (!this.usingHttpFallback && this.isWsOpen()) {
      this.ws!.send(
        JSON.stringify({
          type: 'pause',
          runId: this.runId,
          sessionToken: this.sessionToken,
          seq,
        }),
      );
      return;
    }
    void fetch('/api/run/pause', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ runId: this.runId, sessionToken: this.sessionToken, seq }),
    }).catch(() => {});
  }

  sendResume(): void {
    if (!this.runId || !this.sessionToken) return;
    this.seq += 1;
    const seq = this.seq;
    if (!this.usingHttpFallback && this.isWsOpen()) {
      this.ws!.send(
        JSON.stringify({
          type: 'resume',
          runId: this.runId,
          sessionToken: this.sessionToken,
          seq,
        }),
      );
      return;
    }
    void fetch('/api/run/resume', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ runId: this.runId, sessionToken: this.sessionToken, seq }),
    }).catch(() => {});
  }

  async fetchLeaderboard(): Promise<LeaderboardEntry[]> {
    const res = await fetch('/api/leaderboard');
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data.entries) ? data.entries : [];
  }

  async claimRunName(name: string): Promise<LeaderboardEntry[]> {
    if (!this.runId || !this.sessionToken) return [];
    const res = await fetch('/api/run/claim-name', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        runId: this.runId,
        sessionToken: this.sessionToken,
        name,
      }),
    });
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data.entries) ? data.entries : [];
  }

  getActiveRunMeta(): { runId: string | null; sessionToken: string | null } {
    return { runId: this.runId, sessionToken: this.sessionToken };
  }

  subscribeToRoom(code: string | null): void {
    const normalized = code ? code.trim().toUpperCase() : null;
    this.subscribedRoomCode = normalized && normalized.length > 0 ? normalized : null;
    if (!this.isWsOpen()) return;
    if (this.subscribedRoomCode) {
      this.ws!.send(
        JSON.stringify({
          type: 'subscribe_room',
          code: this.subscribedRoomCode,
        }),
      );
    } else {
      this.ws!.send(JSON.stringify({ type: 'unsubscribe_room' }));
    }
  }

  dispose(): void {
    this.closedByApp = true;
    this.stopHttpPoll();
    if (this.dispatchTimer !== null) {
      clearTimeout(this.dispatchTimer);
      this.dispatchTimer = null;
    }
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
  }
}
