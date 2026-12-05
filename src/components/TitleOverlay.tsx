import React, { useEffect, useState } from 'react';
import type { LeaderboardEntry, LevelId } from '../shared/gameCore';
import {
  LEVEL_CATALOG,
  countUnlockedLevels,
  isLevelUnlocked,
} from '../shared/levelCatalog';
import type { HudSnapshot } from '../game/SleighRushEngine';

interface TitleOverlayProps {
  hud: HudSnapshot;
  leaderboard: LeaderboardEntry[];
  onStart: () => void;
  onStartLevel: (level: LevelId) => void;
  onRefreshLeaderboard: () => void;
  onRetryEngine?: () => void;
}

const HERO_IMAGE_SRC = '/assets/aistudio/sleigh-rush-homepage-hero-four-reindeer_874f4fa7.png';

export const TitleOverlay: React.FC<TitleOverlayProps> = ({
  hud,
  leaderboard,
  onStart,
  onStartLevel,
  onRefreshLeaderboard,
  onRetryEngine,
}) => {
  const [showLevels, setShowLevels] = useState(false);
  const [showBoard, setShowBoard] = useState(false);
  const [heroFailed, setHeroFailed] = useState(false);

  const unlockedCount = countUnlockedLevels(hud);
  const engineDisabled = !hud.modelsReady || Boolean(hud.modelError);

  useEffect(() => {
    if (!showLevels && !showBoard) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowLevels(false);
        setShowBoard(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showLevels, showBoard]);

  const toggleLevels = () => {
    setShowBoard(false);
    setShowLevels((prev) => !prev);
  };

  const toggleBoard = () => {
    setShowLevels(false);
    setShowBoard((prev) => {
      const next = !prev;
      if (next) onRefreshLeaderboard();
      return next;
    });
  };

  return (
    <div className="fixed inset-0 z-20 overflow-hidden bg-[#0b1b36]">
      <h1 className="sr-only">Sleigh Rush: North Pole Run</h1>

      {/* Full-bleed Title / Front Page Hero Artwork */}
      {!heroFailed && (
        <>
          {/* Landscape / Desktop: full-bleed cover anchored left so "SLEIGH RUSH" never clips */}
          <img
            src={HERO_IMAGE_SRC}
            alt="Sleigh Rush: North Pole Run — Santa and four reindeer racing down a snowy North Pole village road"
            referrerPolicy="no-referrer"
            onError={() => setHeroFailed(true)}
            className="pointer-events-none absolute inset-0 hidden h-full w-full select-none object-cover object-left md:block"
          />

          {/* Narrow portrait mobile: ambient fill + full uncropped hero artwork */}
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center bg-[#0d2244] pb-44 md:hidden">
            <img
              src={HERO_IMAGE_SRC}
              alt=""
              aria-hidden="true"
              referrerPolicy="no-referrer"
              className="absolute inset-0 h-full w-full scale-110 select-none object-cover object-center opacity-45 blur-xl"
            />
            <div
              aria-hidden="true"
              className="absolute inset-0 bg-gradient-to-b from-[#0a1c3a]/55 via-transparent to-[#071326]/90"
            />
            <img
              src={HERO_IMAGE_SRC}
              alt="Sleigh Rush: North Pole Run — Santa and four reindeer racing down a snowy North Pole village road"
              referrerPolicy="no-referrer"
              onError={() => setHeroFailed(true)}
              className="relative z-10 max-h-[60vh] w-full select-none object-contain shadow-[0_20px_50px_rgba(4,12,26,0.7)]"
            />
          </div>
        </>
      )}

      {/* Measured bottom & lower-left scrim so the single-column menu stays effortlessly legible */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-[42%] bg-gradient-to-t from-[#071326]/92 via-[#071326]/45 to-transparent md:h-[36%]"
      />

      {/* Foreground interactive layer */}
      <div className="relative z-10 flex h-full w-full flex-col justify-between px-4 py-5 sm:px-8 sm:py-7">
        {/* Fallback title lockup ONLY if the hero image fails to load */}
        <div className="flex flex-col items-center pt-1 sm:pt-3">
          {heroFailed && (
            <div className="rounded-2xl border-2 border-[#f2c14e] bg-[#102542]/92 px-8 py-4 text-center shadow-2xl">
              <div className="font-display text-4xl font-bold tracking-wide text-[#fff8e8] sm:text-5xl">
                SLEIGH RUSH
              </div>
              <div className="mt-1 text-sm font-extrabold tracking-[0.28em] text-[#ffe285]">
                NORTH POLE RUN
              </div>
            </div>
          )}
        </div>

        {/* Center error banner ONLY if WebGL context or a required GLB fails */}
        {hud.modelError && (
          <div
            role="alert"
            className="mx-auto max-w-lg rounded-2xl border-2 border-[#f26b6b] bg-[#1e0d14]/95 px-5 py-4 text-center text-sm text-[#ffe3e3] shadow-2xl"
          >
            <p className="font-bold uppercase tracking-wider text-[#ff9191]">
              {hud.modelError.toLowerCase().includes('webgl')
                ? '3D Graphics (WebGL) Unavailable'
                : 'Required 3D Asset Missing'}
            </p>
            <p className="mt-1">{hud.modelError}</p>
            {hud.modelError.toLowerCase().includes('webgl') && onRetryEngine && (
              <button
                type="button"
                onClick={onRetryEngine}
                className="mt-3 cursor-pointer rounded-xl border border-[#ffe285]/70 bg-[#2d1a24] px-4 py-1.5 text-xs font-bold tracking-wide text-[#ffe9b3] transition-colors hover:bg-[#442535]"
              >
                Retry 3D Graphics
              </button>
            )}
          </div>
        )}

        {/* Single-Column Title Menu + Bottom Control Hint */}
        <div className="flex flex-col items-center gap-3 pb-1 md:items-start md:pb-2">
          <nav
            aria-label="Main menu"
            data-testid="title-menu-column"
            className="flex w-full max-w-[272px] flex-col gap-2.5 sm:max-w-[292px]"
          >
            <button
              type="button"
              data-start="true"
              disabled={engineDisabled}
              onClick={(e) => {
                e.currentTarget.blur();
                onStart();
              }}
              className="font-display w-full cursor-pointer whitespace-nowrap rounded-2xl border-2 border-[#ffe285] bg-[#d61f2c] px-6 py-3 text-lg font-bold tracking-wide text-[#fff9ec] shadow-[0_5px_0_#7a121b,0_14px_26px_rgba(4,12,26,0.72)] transition-transform duration-150 hover:-translate-y-0.5 hover:bg-[#e62937] active:translate-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ffe285] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {hud.modelsReady
                ? 'Launch Sleigh'
                : hud.modelError
                  ? '3D Engine Unavailable'
                  : 'Loading 3D Sleigh...'}
            </button>

            <button
              type="button"
              onClick={(e) => {
                e.currentTarget.blur();
                toggleLevels();
              }}
              className="font-display w-full cursor-pointer whitespace-nowrap rounded-2xl border-2 border-[#7af5d8]/75 bg-[#0e2a3c]/95 px-6 py-2.5 text-base font-bold tracking-wide text-[#effffb] shadow-[0_4px_0_#071724,0_10px_20px_rgba(4,12,26,0.58)] transition-transform duration-150 hover:-translate-y-0.5 hover:bg-[#143d57] active:translate-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7af5d8]"
            >
              Select Level
            </button>

            <button
              type="button"
              onClick={(e) => {
                e.currentTarget.blur();
                toggleBoard();
              }}
              className="font-display w-full cursor-pointer whitespace-nowrap rounded-2xl border-2 border-[#e8b84b]/75 bg-[#0e2240]/95 px-6 py-2.5 text-base font-bold tracking-wide text-[#f6e8c3] shadow-[0_4px_0_#071326,0_10px_20px_rgba(4,12,26,0.55)] transition-transform duration-150 hover:-translate-y-0.5 hover:bg-[#17345e] active:translate-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ffe285]"
            >
              Leaderboard
            </button>
          </nav>

          {hud.bestScore > 0 && (
            <div className="text-xs font-bold tracking-[0.14em] text-[#ffe285] drop-shadow-[0_2px_4px_rgba(0,0,0,0.95)] tabular-nums md:pl-1">
              Best Run &middot; {hud.bestScore.toLocaleString()}
            </div>
          )}

          <p className="w-full text-center text-xs font-semibold tracking-wide text-[#eef6ff] drop-shadow-[0_2px_6px_rgba(4,12,26,0.95)] sm:text-sm md:text-left md:pl-1">
            A / D or Arrows Switch Lanes &middot; Space / Up Jump &middot; S / Down Duck &middot; P Pause
          </p>
        </div>
      </div>

      {/* Single-Column Level Select Modal */}
      {showLevels && (
        <div
          className="fixed inset-0 z-30 flex items-center justify-center bg-[#061020]/75 p-4"
          onClick={() => setShowLevels(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Select Level"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl border-2 border-[#7af5d8]/70 bg-[#0b1b33]/96 p-5 text-[#f8f5ec] shadow-2xl"
          >
            <div className="mb-3 flex items-center justify-between gap-4">
              <div>
                <h2 className="font-display text-lg font-bold tracking-wide text-[#effffb]">
                  Select Level
                </h2>
                <p className="text-xs font-medium text-[#9ec4e8] tabular-nums">
                  {unlockedCount} / {LEVEL_CATALOG.length} Unlocked
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowLevels(false)}
                aria-label="Close level select"
                className="cursor-pointer whitespace-nowrap shrink-0 rounded-lg border border-white/20 bg-[#173154] px-3 py-1.5 text-xs font-bold text-[#f8f5ec] transition-colors hover:bg-[#214574]"
              >
                Close
              </button>
            </div>

            <div className="flex max-h-[58vh] flex-col gap-2 overflow-y-auto pr-1">
              {LEVEL_CATALOG.map((item) => {
                const unlocked = isLevelUnlocked(item.id, hud);
                const disabled = !unlocked || engineDisabled;
                return (
                  <button
                    key={item.id}
                    type="button"
                    disabled={disabled}
                    onClick={(e) => {
                      e.currentTarget.blur();
                      setShowLevels(false);
                      onStartLevel(item.id);
                    }}
                    className={`flex w-full items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-left transition-colors ${
                      unlocked
                        ? 'cursor-pointer border-[#7af5d8]/35 bg-[#132b4d] text-[#f8f5ec] hover:border-[#7af5d8] hover:bg-[#1a3b68] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7af5d8]'
                        : 'cursor-not-allowed border-white/10 bg-[#0d1d36]/75 text-[#7a96b8] opacity-65'
                    } disabled:cursor-not-allowed`}
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      <span
                        className={`font-display shrink-0 text-sm font-bold tabular-nums ${
                          unlocked ? 'text-[#ffe285]' : 'text-[#6c86a6]'
                        }`}
                      >
                        {item.label}
                      </span>
                      <span className="truncate text-sm font-semibold">{item.name}</span>
                    </span>
                    <span
                      className={`shrink-0 text-xs font-bold tracking-wide ${
                        unlocked ? 'text-[#7af5d8]' : 'text-[#7a96b8]'
                      }`}
                    >
                      {unlocked ? 'Play' : 'Locked'}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Server-Verified Leaderboard Modal */}
      {showBoard && (
        <div
          className="fixed inset-0 z-30 flex items-center justify-center bg-[#061020]/75 p-4"
          onClick={() => setShowBoard(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Verified North Pole Runs"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl border-2 border-[#e8b84b]/75 bg-[#0b1b33]/96 p-5 text-[#f8f5ec] shadow-2xl"
          >
            <div className="mb-3 flex items-center justify-between gap-4">
              <h2 className="font-display text-lg font-bold tracking-wide text-[#ffe08a]">
                Verified North Pole Runs
              </h2>
              <button
                type="button"
                onClick={() => setShowBoard(false)}
                aria-label="Close leaderboard"
                className="cursor-pointer whitespace-nowrap shrink-0 rounded-lg border border-[#e8b84b]/40 bg-[#173154] px-3 py-1.5 text-xs font-bold text-[#f8f5ec] transition-colors hover:bg-[#214574]"
              >
                Close
              </button>
            </div>
            {leaderboard.length === 0 ? (
              <p className="py-4 text-center text-sm text-[#b9d0ea]">
                No completed runs yet. Finish a 60-second sprint to post the first verified score!
              </p>
            ) : (
              <ol className="max-h-60 space-y-1.5 overflow-y-auto pr-1 text-sm">
                {leaderboard.slice(0, 8).map((entry, idx) => (
                  <li
                    key={entry.id}
                    className="flex items-center justify-between rounded-lg bg-[#142c4c] px-3 py-1.5"
                  >
                    <span className="flex items-center gap-2 font-semibold">
                      <span className="w-5 text-xs font-bold text-[#f2c14e]">#{idx + 1}</span>
                      <span className="max-w-[140px] truncate">{entry.name}</span>
                    </span>
                    <span className="flex items-center gap-3 tabular-nums">
                      <span className="text-xs text-[#9ec4e8]">
                        {entry.gifts + entry.goldenGifts} gifts
                      </span>
                      <span className="font-bold text-[#ffe285]">
                        {entry.score.toLocaleString()}
                      </span>
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
