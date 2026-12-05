import { useCallback, useEffect, useRef, useState } from 'react';
import { GameHud } from './components/GameHud';
import { TitleOverlay } from './components/TitleOverlay';
import { type HudSnapshot, SleighRushEngine } from './game/SleighRushEngine';
import {
  COURSE_FINISH_DISTANCE,
  GAME_CONFIG,
  type LeaderboardEntry,
  type LevelId,
  type PlayerAction,
} from './shared/gameCore';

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

export default function App() {
  const canvasMountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<SleighRushEngine | null>(null);
  const hudScreenRef = useRef<HudSnapshot['screen']>('title');
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);

  const [hud, setHud] = useState<HudSnapshot>(INITIAL_HUD);
  const [showHint, setShowHint] = useState(true);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);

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
          }
        },
      });

      engineRef.current = engine;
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
  }, []);

  // Mount Three.js WebGLRenderer once in isolated container (never torn down by React HUD updates)
  useEffect(() => {
    mountEngine();
    return () => {
      engineRef.current?.dispose();
      engineRef.current = null;
    };
  }, [mountEngine]);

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
    void engineRef.current?.startNewRun();
  }, []);

  const handleStartLevel = useCallback((level: LevelId) => {
    void engineRef.current?.startNewRun(level);
  }, []);

  // Unified keyboard listener with edge-triggered actions and blur cleanup
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      // Allow normal typing when filling the optional leaderboard name field
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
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
          onStart={() => handleStartLevel(1)}
          onStartLevel2={() => handleStartLevel(2)}
          onStartLevel3={() => handleStartLevel(3)}
          onStartLevel4={() => handleStartLevel(4)}
          onStartLevel5={() => handleStartLevel(5)}
          onStartLevel6={() => handleStartLevel(6)}
          onStartLevel7={() => handleStartLevel(7)}
          onStartLevel8={() => handleStartLevel(8)}
          onStartLevel9={() => handleStartLevel(9)}
          onStartLevel10={() => handleStartLevel(10)}
          onRefreshLeaderboard={refreshLeaderboard}
          onRetryEngine={mountEngine}
        />
      ) : (
        <GameHud
          hud={hud}
          showControlHint={showHint}
          leaderboard={leaderboard}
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
    </main>
  );
}
