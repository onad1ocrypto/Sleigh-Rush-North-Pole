import React, { useState } from 'react';
import type { LeaderboardEntry } from '../shared/gameCore';
import type { HudSnapshot } from '../game/SleighRushEngine';

interface TitleOverlayProps {
  hud: HudSnapshot;
  leaderboard: LeaderboardEntry[];
  onStart: () => void;
  onStartLevel2: () => void;
  onStartLevel3: () => void;
  onStartLevel4: () => void;
  onStartLevel5: () => void;
  onStartLevel6: () => void;
  onStartLevel7: () => void;
  onStartLevel8: () => void;
  onStartLevel9: () => void;
  onStartLevel10: () => void;
  onRefreshLeaderboard: () => void;
  onRetryEngine?: () => void;
}

const HERO_IMAGE_SRC = '/assets/aistudio/sleigh-rush-homepage-hero-four-reindeer_874f4fa7.png';

export const TitleOverlay: React.FC<TitleOverlayProps> = ({
  hud,
  leaderboard,
  onStart,
  onStartLevel2,
  onStartLevel3,
  onStartLevel4,
  onStartLevel5,
  onStartLevel6,
  onStartLevel7,
  onStartLevel8,
  onStartLevel9,
  onStartLevel10,
  onRefreshLeaderboard,
  onRetryEngine,
}) => {
  const [showBoard, setShowBoard] = useState(false);
  const [heroFailed, setHeroFailed] = useState(false);

  const toggleBoard = () => {
    const next = !showBoard;
    setShowBoard(next);
    if (next) onRefreshLeaderboard();
  };

  return (
    <div className="fixed inset-0 z-20 overflow-hidden bg-[#0b1b36]">
      <h1 className="sr-only">Sleigh Rush: North Pole Run</h1>

      {/* Full-bleed Title / Front Page Hero Artwork */}
      {!heroFailed && (
        <>
          {/* Landscape / Desktop: full-bleed cover anchored left so "SLEIGH RUSH" never clips on 16:10 viewports */}
          <img
            src={HERO_IMAGE_SRC}
            alt="Sleigh Rush: North Pole Run — Santa and four reindeer racing down a snowy North Pole village road"
            referrerPolicy="no-referrer"
            onError={() => setHeroFailed(true)}
            className="pointer-events-none absolute inset-0 hidden h-full w-full select-none object-cover object-left md:block"
          />

          {/* Narrow portrait mobile: seamless blurred ambient fill + full uncropped hero artwork */}
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center bg-[#0d2244] pb-24 md:hidden">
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
              className="relative z-10 max-h-[68vh] w-full select-none object-contain shadow-[0_20px_50px_rgba(4,12,26,0.7)]"
            />
          </div>
        </>
      )}

      {/* Measured bottom contrast scrim so CTA buttons and hint stay effortlessly legible without darkening the artwork */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-[34%] bg-gradient-to-t from-[#071326]/90 via-[#071326]/40 to-transparent"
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

        {/* Optional compact server-verified leaderboard modal on Title screen */}
        {showBoard && (
          <div
            role="dialog"
            aria-label="Verified North Pole Runs"
            className="mx-auto w-full max-w-md rounded-2xl border-2 border-[#e8b84b]/75 bg-[#0b1b33]/95 p-5 text-[#f8f5ec] shadow-2xl backdrop-blur-md"
          >
            <div className="mb-3 flex items-center justify-between gap-4">
              <h2 className="font-display text-lg font-bold tracking-wide text-[#ffe08a]">
                Verified North Pole Runs
              </h2>
              <button
                type="button"
                onClick={toggleBoard}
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
              <ol className="max-h-52 space-y-1.5 overflow-y-auto pr-1 text-sm">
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
        )}

        {/* Bottom CTA & clean unboxed control hint */}
        <div className="flex flex-col items-center gap-3 pb-1 sm:pb-2">
          <div className="flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              data-start="true"
              disabled={!hud.modelsReady || Boolean(hud.modelError)}
              onClick={(e) => {
                e.currentTarget.blur();
                onStart();
              }}
              className="font-display cursor-pointer whitespace-nowrap shrink-0 rounded-2xl border-2 border-[#ffe285] bg-[#d61f2c] px-9 py-3.5 text-xl font-bold tracking-wide text-[#fff9ec] shadow-[0_6px_0_#7a121b,0_14px_28px_rgba(4,12,26,0.72)] transition-transform duration-150 hover:-translate-y-0.5 hover:bg-[#e62937] active:translate-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ffe285] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {hud.modelsReady
                ? 'Launch Sleigh'
                : hud.modelError
                  ? '3D Engine Unavailable'
                  : 'Loading 3D Sleigh...'}
            </button>

            {hud.level2Unlocked && (
              <button
                type="button"
                disabled={!hud.modelsReady || Boolean(hud.modelError)}
                onClick={(e) => {
                  e.currentTarget.blur();
                  onStartLevel2();
                }}
                className="font-display cursor-pointer whitespace-nowrap shrink-0 rounded-2xl border-2 border-[#7af5d8] bg-[#12685e]/94 px-6 py-3.5 text-base font-bold tracking-wide text-[#effffb] shadow-[0_5px_0_#093933,0_12px_24px_rgba(4,12,26,0.62)] backdrop-blur-sm transition-transform duration-150 hover:-translate-y-0.5 hover:bg-[#188074] active:translate-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7af5d8] disabled:cursor-not-allowed disabled:opacity-60"
              >
                Level 2: Aurora Sky
              </button>
            )}

            {hud.level3Unlocked && (
              <button
                type="button"
                disabled={!hud.modelsReady || Boolean(hud.modelError)}
                onClick={(e) => {
                  e.currentTarget.blur();
                  onStartLevel3();
                }}
                className="font-display cursor-pointer whitespace-nowrap shrink-0 rounded-2xl border-2 border-[#86f2a6] bg-[#1b693c]/94 px-6 py-3.5 text-base font-bold tracking-wide text-[#f2fff6] shadow-[0_5px_0_#0d3b20,0_12px_24px_rgba(4,12,26,0.62)] backdrop-blur-sm transition-transform duration-150 hover:-translate-y-0.5 hover:bg-[#22824b] active:translate-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#86f2a6] disabled:cursor-not-allowed disabled:opacity-60"
              >
                Level 3: Pine Forest
              </button>
            )}

            {hud.level4Unlocked && (
              <button
                type="button"
                disabled={!hud.modelsReady || Boolean(hud.modelError)}
                onClick={(e) => {
                  e.currentTarget.blur();
                  onStartLevel4();
                }}
                className="font-display cursor-pointer whitespace-nowrap shrink-0 rounded-2xl border-2 border-[#8eeeff] bg-[#165e82]/94 px-6 py-3.5 text-base font-bold tracking-wide text-[#f0fbff] shadow-[0_5px_0_#0b344a,0_12px_24px_rgba(4,12,26,0.62)] backdrop-blur-sm transition-transform duration-150 hover:-translate-y-0.5 hover:bg-[#1e78a6] active:translate-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#8eeeff] disabled:cursor-not-allowed disabled:opacity-60"
              >
                Level 4: Aurora Flight
              </button>
            )}

            {hud.level5Unlocked && (
              <button
                type="button"
                disabled={!hud.modelsReady || Boolean(hud.modelError)}
                onClick={(e) => {
                  e.currentTarget.blur();
                  onStartLevel5();
                }}
                className="font-display cursor-pointer whitespace-nowrap shrink-0 rounded-2xl border-2 border-[#ffe285] bg-[#a86a12]/94 px-6 py-3.5 text-base font-bold tracking-wide text-[#fff9e8] shadow-[0_5px_0_#593605,0_12px_24px_rgba(4,12,26,0.62)] backdrop-blur-sm transition-transform duration-150 hover:-translate-y-0.5 hover:bg-[#c27b17] active:translate-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ffe285] disabled:cursor-not-allowed disabled:opacity-60"
              >
                Level 5: Twisty Road
              </button>
            )}

            {hud.level6Unlocked && (
              <button
                type="button"
                disabled={!hud.modelsReady || Boolean(hud.modelError)}
                onClick={(e) => {
                  e.currentTarget.blur();
                  onStartLevel6();
                }}
                className="font-display cursor-pointer whitespace-nowrap shrink-0 rounded-2xl border-2 border-[#b4c6ff] bg-[#2a4585]/94 px-6 py-3.5 text-base font-bold tracking-wide text-[#f4f7ff] shadow-[0_5px_0_#14234a,0_12px_24px_rgba(4,12,26,0.62)] backdrop-blur-sm transition-transform duration-150 hover:-translate-y-0.5 hover:bg-[#3657a6] active:translate-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#b4c6ff] disabled:cursor-not-allowed disabled:opacity-60"
              >
                Level 6: Storm Flight
              </button>
            )}

            {hud.level7Unlocked && (
              <button
                type="button"
                disabled={!hud.modelsReady || Boolean(hud.modelError)}
                onClick={(e) => {
                  e.currentTarget.blur();
                  onStartLevel7();
                }}
                className="font-display cursor-pointer whitespace-nowrap shrink-0 rounded-2xl border-2 border-[#f2c894] bg-[#46367a]/94 px-6 py-3.5 text-base font-bold tracking-wide text-[#fff7eb] shadow-[0_5px_0_#211742,0_12px_24px_rgba(4,12,26,0.62)] backdrop-blur-sm transition-transform duration-150 hover:-translate-y-0.5 hover:bg-[#574494] active:translate-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#f2c894] disabled:cursor-not-allowed disabled:opacity-60"
              >
                Level 7: Twilight Village Loop
              </button>
            )}

            {hud.level8Unlocked && (
              <button
                type="button"
                disabled={!hud.modelsReady || Boolean(hud.modelError)}
                onClick={(e) => {
                  e.currentTarget.blur();
                  onStartLevel8();
                }}
                className="font-display cursor-pointer whitespace-nowrap shrink-0 rounded-2xl border-2 border-[#7de8b2] bg-[#144735]/94 px-6 py-3.5 text-base font-bold tracking-wide text-[#effff6] shadow-[0_5px_0_#09241b,0_12px_24px_rgba(4,12,26,0.62)] backdrop-blur-sm transition-transform duration-150 hover:-translate-y-0.5 hover:bg-[#1a5c45] active:translate-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7de8b2] disabled:cursor-not-allowed disabled:opacity-60"
              >
                Level 8: Deep Pine Descent
              </button>
            )}

            {hud.level9Unlocked && (
              <button
                type="button"
                disabled={!hud.modelsReady || Boolean(hud.modelError)}
                onClick={(e) => {
                  e.currentTarget.blur();
                  onStartLevel9();
                }}
                className="font-display cursor-pointer whitespace-nowrap shrink-0 rounded-2xl border-2 border-[#c2e0ff] bg-[#1e4370]/94 px-6 py-3.5 text-base font-bold tracking-wide text-[#f2f8ff] shadow-[0_5px_0_#0e223d,0_12px_24px_rgba(4,12,26,0.62)] backdrop-blur-sm transition-transform duration-150 hover:-translate-y-0.5 hover:bg-[#27568f] active:translate-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#c2e0ff] disabled:cursor-not-allowed disabled:opacity-60"
              >
                Level 9: Whiteout Village Run
              </button>
            )}

            {hud.level10Unlocked && (
              <button
                type="button"
                disabled={!hud.modelsReady || Boolean(hud.modelError)}
                onClick={(e) => {
                  e.currentTarget.blur();
                  onStartLevel10();
                }}
                className="font-display cursor-pointer whitespace-nowrap shrink-0 rounded-2xl border-2 border-[#7af5d8] bg-[#145e5b]/95 px-6 py-3.5 text-base font-bold tracking-wide text-[#effffc] shadow-[0_5px_0_#092e2c,0_12px_24px_rgba(4,12,26,0.68)] backdrop-blur-sm transition-transform duration-150 hover:-translate-y-0.5 hover:bg-[#1a7874] active:translate-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7af5d8] disabled:cursor-not-allowed disabled:opacity-60"
              >
                Level 10: Final Aurora Delivery
              </button>
            )}

            <button
              type="button"
              onClick={(e) => {
                e.currentTarget.blur();
                toggleBoard();
              }}
              className="cursor-pointer whitespace-nowrap shrink-0 rounded-2xl border-2 border-[#e8b84b]/75 bg-[#0e2240]/92 px-6 py-3.5 text-sm font-bold tracking-wide text-[#f6e8c3] shadow-[0_4px_0_#071326,0_10px_22px_rgba(4,12,26,0.55)] backdrop-blur-sm transition-transform duration-150 hover:-translate-y-0.5 hover:bg-[#17345e] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ffe285]"
            >
              {showBoard ? 'Hide Scores' : 'Leaderboard'}
            </button>
          </div>

          {hud.bestScore > 0 && (
            <div className="text-xs font-bold tracking-[0.14em] text-[#ffe285] drop-shadow-[0_2px_4px_rgba(0,0,0,0.95)] tabular-nums">
              Best Run · {hud.bestScore.toLocaleString()}
            </div>
          )}

          <p className="text-center text-xs font-semibold tracking-wide text-[#eef6ff] drop-shadow-[0_2px_6px_rgba(4,12,26,0.95)] sm:text-sm">
            A / D or Arrows Switch Lanes &middot; Space / Up Jump &middot; S / Down Duck &middot; P Pause
          </p>
        </div>
      </div>
    </div>
  );
};
