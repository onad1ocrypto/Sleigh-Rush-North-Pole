import React, { useState } from 'react';
import type { LeaderboardEntry, LevelId, PlayerAction } from '../shared/gameCore';
import type { FamilyRoomPublicView } from '../shared/familyRoom';
import type { HudSnapshot } from '../game/SleighRushEngine';

interface GameHudProps {
  hud: HudSnapshot;
  showControlHint: boolean;
  leaderboard: LeaderboardEntry[];
  activeRoom: FamilyRoomPublicView | null;
  roomSubmissionStatus: string | null;
  onOpenFamilyRoom: () => void;
  onDismissHint: () => void;
  onDismissFlightHint: () => void;
  onAction: (action: PlayerAction) => void;
  onPause: () => void;
  onResume: () => void;
  onRestart: () => void;
  onStartLevel: (level: LevelId) => void;
  onTitle: () => void;
  onToggleMute: () => void;
  onClaimName: (name: string) => Promise<void>;
}

const HeartSocket: React.FC<{ filled: boolean }> = ({ filled }) => (
  <svg viewBox="0 0 24 24" className="h-4 w-4 sm:h-5 sm:w-5" aria-hidden="true">
    <path
      d="M12 21s-7.4-4.7-9.6-9.1C.7 8.4 2.5 4.4 6.4 4.1c2.2-.2 4.1 1 5.6 2.8 1.5-1.8 3.4-3 5.6-2.8 3.9.3 5.7 4.3 4 7.8C19.4 16.3 12 21 12 21z"
      fill={filled ? '#e62e3d' : '#102138'}
      fillOpacity={filled ? 1 : 0.65}
      stroke="#081426"
      strokeWidth="2.1"
      strokeLinejoin="round"
    />
    {filled && (
      <path
        d="M6.8 7.5c.8-.9 2-1.2 3.1-.8"
        fill="none"
        stroke="#ffadb5"
        strokeWidth="1.7"
        strokeLinecap="round"
      />
    )}
  </svg>
);

const GiftIcon: React.FC<{ golden?: boolean }> = ({ golden }) => (
  <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" aria-hidden="true">
    <rect
      x="3.5"
      y="9"
      width="17"
      height="11.5"
      rx="2"
      fill={golden ? '#f6c343' : '#d62839'}
      stroke="#091527"
      strokeWidth="1.8"
    />
    <rect
      x="2.5"
      y="6.5"
      width="19"
      height="4"
      rx="1.2"
      fill={golden ? '#ffe07d' : '#ef3a4b'}
      stroke="#091527"
      strokeWidth="1.6"
    />
    <rect x="10.4" y="6.5" width="3.2" height="14" fill={golden ? '#d62839' : '#ffd166'} />
    <path
      d="M12 6.5 C9.2 2.8, 6 4.2, 8.2 6.5 M12 6.5 C14.8 2.8, 18 4.2, 15.8 6.5"
      fill="none"
      stroke={golden ? '#d62839' : '#ffd166'}
      strokeWidth="2"
      strokeLinecap="round"
    />
  </svg>
);

export const GameHud: React.FC<GameHudProps> = ({
  hud,
  showControlHint,
  leaderboard,
  activeRoom,
  roomSubmissionStatus,
  onOpenFamilyRoom,
  onDismissHint,
  onDismissFlightHint,
  onAction,
  onPause,
  onResume,
  onRestart,
  onStartLevel,
  onTitle,
  onToggleMute,
  onClaimName,
}) => {
  const [pilotName, setPilotName] = useState('');
  const [nameSaved, setNameSaved] = useState(false);

  const isLevel2Airborne =
    ((hud.level === 2 || hud.level === 4) &&
      (hud.phase === 'takeoff' || hud.phase === 'flight' || hud.phase === 'finish')) ||
    (hud.level === 6 &&
      (hud.phase === 'takeoff' ||
        hud.phase === 'storm' ||
        hud.phase === 'aurora' ||
        hud.phase === 'finish')) ||
    (hud.level === 10 &&
      (hud.phase === 'takeoff' ||
        hud.phase === 'flight' ||
        hud.phase === 'aurora' ||
        hud.phase === 'finish'));
  const windDir = hud.activeGustDirection || hud.gustWarningDirection;

  const progressPct = Math.min(
    100,
    Math.max(0, Math.round((hud.distance / Math.max(1, hud.totalDistance)) * 100)),
  );

  const handleSaveName = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pilotName.trim()) return;
    await onClaimName(pilotName.trim());
    setNameSaved(true);
  };

  return (
    <div className="pointer-events-none fixed inset-0 z-20 flex flex-col justify-between p-2.5 sm:p-4">
      {/* Slim Single-Row Top Perimeter HUD */}
      <div className="flex items-center justify-between gap-2">
        {/* Top-Left: Compact single-line Score, Combo & Gifts strip */}
        <div className="flex items-center gap-2 rounded-xl border border-white/15 bg-[#09182d]/70 px-2.5 py-1.5 shadow-[0_4px_14px_rgba(4,12,26,0.35)] backdrop-blur-md sm:gap-3 sm:px-3.5">
          <div className="flex items-baseline gap-1.5 tabular-nums">
            <span className="hidden text-[10px] font-bold uppercase tracking-wider text-[#9ec4e8] sm:inline">
              Score
            </span>
            <span
              data-testid="hud-score"
              className="font-display hud-num text-lg font-bold leading-none text-[#fff8e8] sm:text-xl"
            >
              {hud.score.toLocaleString()}
            </span>
            {hud.combo >= 2 && (
              <span
                data-testid="hud-combo"
                className="text-xs font-extrabold tracking-wide text-[#ffe07d] tabular-nums"
              >
                {hud.combo}x
              </span>
            )}
          </div>

          <div className="h-4 w-px bg-white/15" aria-hidden="true" />

          <div className="flex items-center gap-2 text-xs font-bold text-[#e5f1fd] tabular-nums">
            <span className="flex items-center gap-1" title="Presents collected">
              <GiftIcon />
              <span data-testid="hud-gifts">{hud.gifts}</span>
            </span>
            <span className="flex items-center gap-1 text-[#ffe07d]" title="Golden presents">
              <GiftIcon golden />
              <span>{hud.goldenGifts}</span>
            </span>
            <span className="hidden text-[11px] font-medium text-[#9ec4e8] lg:inline">
              &middot; Best {hud.bestScore.toLocaleString()}
            </span>
          </div>
        </div>

        {/* Top-Center (Desktop/Tablet): Ultra-slim Distance + Timer bar with bottom micro progress */}
        <div className="relative hidden shrink-0 overflow-hidden rounded-xl border border-white/15 bg-[#09182d]/65 px-3 py-1.5 shadow-[0_4px_14px_rgba(4,12,26,0.32)] backdrop-blur-md sm:block">
          <div className="flex items-center gap-2.5 whitespace-nowrap text-sm font-bold text-[#f8f5ec] tabular-nums">
            {(hud.level === 2 ||
              hud.level === 3 ||
              hud.level === 4 ||
              hud.level === 5 ||
              hud.level === 6 ||
              hud.level === 7 ||
              hud.level === 8 ||
              hud.level === 9 ||
              hud.level === 10) && (
              <>
                <span
                  className={`font-display text-xs tracking-wider ${
                    hud.level === 10
                      ? 'text-[#7af5d8]'
                      : hud.level === 9
                        ? 'text-[#c2e0ff]'
                        : hud.level === 8
                          ? 'text-[#7de8b2]'
                          : hud.level === 7
                            ? 'text-[#f2c894]'
                            : hud.level === 6
                              ? 'text-[#b4c6ff]'
                              : hud.level === 5
                                ? 'text-[#ffd978]'
                                : hud.level === 4
                                  ? 'text-[#8eeeff]'
                                  : hud.level === 3
                                    ? 'text-[#86f2a6]'
                                    : 'text-[#7af5d8]'
                  }`}
                >
                  {hud.level === 10
                    ? 'L10'
                    : hud.level === 9
                      ? 'L9'
                      : hud.level === 8
                        ? 'L8'
                        : hud.level === 7
                          ? 'L7'
                          : hud.level === 6
                            ? 'L6'
                            : hud.level === 5
                              ? 'L5'
                              : hud.level === 4
                                ? 'L4'
                                : hud.level === 3
                                  ? 'L3'
                                  : 'L2'}
                </span>
                <span className="text-white/30" aria-hidden="true">
                  &middot;
                </span>
              </>
            )}
            <span data-testid="hud-distance" className="font-display">
              {hud.distance}m
            </span>
            <span className="text-white/30" aria-hidden="true">
              &middot;
            </span>
            <span
              data-testid="hud-timer"
              className={`font-display ${
                hud.timeRemainingSec <= 10 ? 'text-[#ffe07d]' : 'text-[#dceeff]'
              }`}
            >
              {hud.timeRemainingSec}s
            </span>
            {isLevel2Airborne && (
              <>
                <span className="text-white/30" aria-hidden="true">
                  &middot;
                </span>
                <span
                  data-testid="hud-altitude"
                  className="flex items-center gap-1 text-[11px] font-extrabold uppercase tracking-wider text-[#7af5d8]"
                  title="Flight Altitude"
                >
                  <span className="flex flex-col gap-[2px]" aria-hidden="true">
                    {([2, 1, 0] as const).map((tier) => (
                      <span
                        key={tier}
                        className={`h-[3px] w-2 rounded-full ${
                          hud.altitude === tier ? 'bg-[#7af5d8]' : 'bg-white/25'
                        }`}
                      />
                    ))}
                  </span>
                  <span>{hud.altitude === 2 ? 'HI' : hud.altitude === 1 ? 'MID' : 'LOW'}</span>
                </span>
              </>
            )}
            {(hud.level === 4 || hud.level === 6 || hud.level === 10) && windDir !== 0 && (
              <>
                <span className="text-white/30" aria-hidden="true">
                  &middot;
                </span>
                <span
                  data-testid="hud-wind"
                  className={`text-[11px] font-extrabold uppercase tracking-wider ${
                    hud.activeGustDirection !== 0 ? 'text-[#9ff6ff]' : 'text-[#bfe4ff]'
                  }`}
                >
                  {windDir > 0 ? 'WIND →' : '← WIND'}
                </span>
              </>
            )}
          </div>
          <div className="absolute inset-x-0 bottom-0 h-[3px] bg-white/10">
            <div
              className={`h-full transition-all duration-150 ${
                hud.level === 10
                  ? 'bg-[#49f0c8]'
                  : hud.level === 9
                    ? 'bg-[#b5dbff]'
                    : hud.level === 8
                      ? 'bg-[#62d99d]'
                      : hud.level === 7
                        ? 'bg-[#d8a7ff]'
                        : hud.level === 6
                          ? 'bg-[#84a6ff]'
                          : hud.level === 5
                            ? 'bg-[#f4c451]'
                            : hud.level === 4
                              ? 'bg-[#6ed8ff]'
                              : hud.level === 3
                                ? 'bg-[#6ae892]'
                                : hud.level === 2
                                  ? 'bg-[#56f0c8]'
                                  : 'bg-[#f2c14e]'
              }`}
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>

        {/* Top-Right: Unified Compact Hearts + Icon Controls in one clean strip */}
        <div className="pointer-events-auto flex shrink-0 items-center gap-1.5 rounded-xl border border-white/15 bg-[#09182d]/70 px-2 py-1 shadow-[0_4px_14px_rgba(4,12,26,0.35)] backdrop-blur-md sm:gap-2 sm:px-2.5">
          <div
            aria-label={`Lives: ${hud.lives} of ${hud.maxLives}`}
            data-testid="hud-lives"
            className="flex items-center gap-0.5 sm:gap-1"
          >
            {Array.from({ length: hud.maxLives }).map((_, i) => (
              <HeartSocket key={i} filled={i < hud.lives} />
            ))}
          </div>

          <div className="h-4 w-px bg-white/15" aria-hidden="true" />

          <div className="flex items-center gap-0.5 sm:gap-1">
            <button
              type="button"
              tabIndex={-1}
              aria-label={hud.muted ? 'Unmute audio' : 'Mute audio'}
              onClick={(e) => {
                e.currentTarget.blur();
                onToggleMute();
              }}
              className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg text-[#e8f2ff] transition-colors hover:bg-white/15 sm:h-8 sm:w-8"
            >
              {hud.muted ? (
                <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.2">
                  <path d="M11 5L6 9H3v6h3l5 4V5z" />
                  <path d="M22 9l-6 6M16 9l6 6" strokeLinecap="round" />
                </svg>
              ) : (
                <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.2">
                  <path d="M11 5L6 9H3v6h3l5 4V5z" />
                  <path d="M15.5 8.5a5 5 0 010 7M18.5 6a8.5 8.5 0 010 12" strokeLinecap="round" />
                </svg>
              )}
            </button>

            <button
              type="button"
              tabIndex={-1}
              aria-label="Pause game"
              onClick={(e) => {
                e.currentTarget.blur();
                onPause();
              }}
              className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg text-[#e8f2ff] transition-colors hover:bg-white/15 sm:h-8 sm:w-8"
            >
              <svg viewBox="0 0 24 24" className="h-4 w-4" fill="currentColor">
                <rect x="6" y="5" width="4" height="14" rx="1" />
                <rect x="14" y="5" width="4" height="14" rx="1" />
              </svg>
            </button>

            <button
              type="button"
              tabIndex={-1}
              aria-label="Restart run"
              onClick={(e) => {
                e.currentTarget.blur();
                setNameSaved(false);
                onRestart();
              }}
              className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg text-[#e8f2ff] transition-colors hover:bg-white/15 sm:h-8 sm:w-8"
            >
              <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.2">
                <path d="M3 12a9 9 0 103-6.7L3 8" strokeLinecap="round" strokeLinejoin="round" />
                <path d="M3 3v5h5" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
          </div>
        </div>
      </div>

      {/* Mobile-only compact Distance + Timer tucked cleanly in open upper-right sky (zero horizontal crowding) */}
      <div className="pointer-events-none fixed right-2.5 top-[50px] z-20 sm:hidden">
        <div className="relative overflow-hidden rounded-lg border border-white/15 bg-[#09182d]/65 px-2.5 py-1 shadow-sm backdrop-blur-md">
          <div className="flex items-center gap-1.5 whitespace-nowrap text-xs font-bold text-[#f8f5ec] tabular-nums">
            {(hud.level === 2 ||
              hud.level === 3 ||
              hud.level === 4 ||
              hud.level === 5 ||
              hud.level === 6 ||
              hud.level === 7 ||
              hud.level === 8 ||
              hud.level === 9 ||
              hud.level === 10) && (
              <>
                <span
                  className={`font-display text-[11px] ${
                    hud.level === 10
                      ? 'text-[#7af5d8]'
                      : hud.level === 9
                        ? 'text-[#c2e0ff]'
                        : hud.level === 8
                          ? 'text-[#7de8b2]'
                          : hud.level === 7
                            ? 'text-[#f2c894]'
                            : hud.level === 6
                              ? 'text-[#b4c6ff]'
                              : hud.level === 5
                                ? 'text-[#ffd978]'
                                : hud.level === 4
                                  ? 'text-[#8eeeff]'
                                  : hud.level === 3
                                    ? 'text-[#86f2a6]'
                                    : 'text-[#7af5d8]'
                  }`}
                >
                  {hud.level === 10
                    ? 'L10'
                    : hud.level === 9
                      ? 'L9'
                      : hud.level === 8
                        ? 'L8'
                        : hud.level === 7
                          ? 'L7'
                          : hud.level === 6
                            ? 'L6'
                            : hud.level === 5
                              ? 'L5'
                              : hud.level === 4
                                ? 'L4'
                                : hud.level === 3
                                  ? 'L3'
                                  : 'L2'}
                </span>
                <span className="text-white/30" aria-hidden="true">
                  &middot;
                </span>
              </>
            )}
            <span className="font-display">{hud.distance}m</span>
            <span className="text-white/30" aria-hidden="true">
              &middot;
            </span>
            <span
              className={`font-display ${
                hud.timeRemainingSec <= 10 ? 'text-[#ffe07d]' : 'text-[#dceeff]'
              }`}
            >
              {hud.timeRemainingSec}s
            </span>
            {isLevel2Airborne && (
              <>
                <span className="text-white/30" aria-hidden="true">
                  &middot;
                </span>
                <span className="text-[10px] font-extrabold uppercase text-[#7af5d8]">
                  {hud.altitude === 2 ? 'HI' : hud.altitude === 1 ? 'MID' : 'LOW'}
                </span>
              </>
            )}
            {(hud.level === 4 || hud.level === 6 || hud.level === 10) && windDir !== 0 && (
              <>
                <span className="text-white/30" aria-hidden="true">
                  &middot;
                </span>
                <span className="text-[10px] font-extrabold uppercase text-[#9ff6ff]">
                  {windDir > 0 ? 'W→' : '←W'}
                </span>
              </>
            )}
          </div>
          <div className="absolute inset-x-0 bottom-0 h-[2px] bg-white/10">
            <div
              className={`h-full transition-all duration-150 ${
                hud.level === 10
                  ? 'bg-[#49f0c8]'
                  : hud.level === 9
                    ? 'bg-[#b5dbff]'
                    : hud.level === 8
                      ? 'bg-[#62d99d]'
                      : hud.level === 7
                        ? 'bg-[#d8a7ff]'
                        : hud.level === 6
                          ? 'bg-[#84a6ff]'
                          : hud.level === 5
                            ? 'bg-[#f4c451]'
                            : hud.level === 4
                              ? 'bg-[#6ed8ff]'
                              : hud.level === 3
                                ? 'bg-[#6ae892]'
                                : hud.level === 2
                                  ? 'bg-[#56f0c8]'
                                  : 'bg-[#f2c14e]'
              }`}
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>
      </div>

      {/* Transient Event Toast: tucked cleanly under the top-left Score bar in open sky — NEVER covers the road sightline */}
      {hud.screen === 'playing' && hud.bannerText && (
        <div className="pointer-events-none fixed left-2.5 top-[50px] z-20 sm:left-4 sm:top-[58px]">
          <div
            data-testid="hud-toast"
            className={`font-display rounded-lg border px-2.5 py-1 text-xs font-bold tracking-wide shadow-md backdrop-blur-md sm:px-3 sm:text-sm ${
              hud.bannerTone === 'gold'
                ? 'border-[#ffe285]/75 bg-[#7a4e08]/80 text-[#fff6cf]'
                : hud.bannerTone === 'hit'
                  ? 'border-[#ff9b9b]/75 bg-[#7c151f]/82 text-[#ffeaea]'
                  : 'border-[#9ec4e8]/50 bg-[#0c203a]/78 text-[#eef6ff]'
            }`}
          >
            {hud.bannerText}
          </div>
        </div>
      )}

      {/* Center Modals: Compact Pause or Game Over / Victory */}
      {hud.screen === 'paused' && (
        <div className="pointer-events-auto fixed inset-0 z-30 flex items-center justify-center bg-[#061020]/65 p-4 backdrop-blur-[2px]">
          <div
            role="dialog"
            aria-label="Game Paused"
            className="w-full max-w-xs rounded-2xl border border-[#e8b84b]/70 bg-[#0d1f38]/95 p-5 text-center text-[#f8f5ec] shadow-2xl"
          >
            <h2 className="font-display text-2xl font-bold text-[#ffe285]">Paused</h2>
            <p className="mt-1 text-xs text-[#a8cae9]">
              Your North Pole run timer is frozen on the server.
            </p>
            <div className="mt-4 flex flex-col gap-2">
              <button
                type="button"
                onClick={(e) => {
                  e.currentTarget.blur();
                  onResume();
                }}
                className="font-display cursor-pointer rounded-xl border border-[#ffe285] bg-[#1d7a4c] py-2.5 text-base font-bold text-[#fffdf5] shadow-[0_3px_0_#104b2e] hover:bg-[#238e59]"
              >
                Resume Run
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.currentTarget.blur();
                  setNameSaved(false);
                  onRestart();
                }}
                className="cursor-pointer rounded-xl border border-white/15 bg-[#173359] py-2 text-sm font-bold text-[#f8f5ec] hover:bg-[#204578]"
              >
                Restart Sleigh
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.currentTarget.blur();
                  onTitle();
                }}
                className="cursor-pointer rounded-xl border border-white/10 bg-[#102440] py-2 text-sm font-semibold text-[#b8d4ee] hover:bg-[#173359]"
              >
                Back to Title
              </button>
            </div>
          </div>
        </div>
      )}

      {hud.screen === 'gameover' && (
        <div className="pointer-events-auto fixed inset-0 z-30 flex items-center justify-center bg-[#061020]/72 p-4 backdrop-blur-[2px]">
          <div
            role="dialog"
            aria-label={hud.outcome === 'completed' ? 'Run Complete' : 'Game Over'}
            className={`max-h-[92vh] w-full overflow-y-auto rounded-2xl border border-[#e8b84b]/75 bg-[#0d1f38]/96 p-5 text-center text-[#f8f5ec] shadow-2xl ${
              hud.level === 10 && hud.outcome === 'completed' ? 'max-w-md' : 'max-w-sm'
            }`}
          >
            {hud.level === 10 && hud.outcome === 'completed' && (
              <img
                src="/assets/aistudio/level10-victory-screen__1__787242c6.jpg"
                alt="Level 10 Complete — Christmas Saved! Santa and four reindeer flying through the Netlify Aurora Gate"
                referrerPolicy="no-referrer"
                className="mb-3 w-full rounded-xl border border-[#7af5d8]/55 object-cover shadow-[0_8px_24px_rgba(4,12,26,0.65)]"
              />
            )}
            <div className="text-[11px] font-bold uppercase tracking-widest text-[#ffe285]">
              {hud.level === 10
                ? hud.outcome === 'completed'
                  ? 'Final Aurora Delivered · Verified'
                  : 'Final Aurora Run Ended · Verified'
                : hud.level === 9
                  ? hud.outcome === 'completed'
                    ? 'Whiteout Village Cleared · Verified'
                    : 'Whiteout Run Ended · Verified'
                  : hud.level === 8
                    ? hud.outcome === 'completed'
                      ? 'Deep Pine Descent Cleared · Verified'
                      : 'Deep Pine Descent Ended · Verified'
                    : hud.level === 7
                      ? hud.outcome === 'completed'
                        ? 'Twilight Village Cleared · Verified'
                        : 'Twilight Run Ended · Verified'
                      : hud.level === 6
                        ? hud.outcome === 'completed'
                          ? 'Aurora Gate Reached · Verified'
                          : 'Storm Flight Ended · Verified'
                        : hud.level === 5
                          ? hud.outcome === 'completed'
                            ? 'Twisty Road Cleared · Verified'
                            : 'Twisty Road Ended · Verified'
                          : hud.level === 4
                            ? hud.outcome === 'completed'
                              ? 'Aurora Gate Reached · Verified'
                              : 'Aurora Flight Ended · Verified'
                            : hud.level === 3
                              ? hud.outcome === 'completed'
                                ? 'Pine Forest Cleared · Verified'
                                : 'Forest Trail Ended · Verified'
                              : hud.level === 2
                                ? hud.outcome === 'completed'
                                  ? 'Aurora Arch Reached · Verified'
                                  : 'Aurora Flight Ended · Verified'
                                : hud.outcome === 'completed'
                                  ? 'Toy Depot Reached · Verified'
                                  : 'Sleigh Run Ended · Verified'}
            </div>
            <h2 className="font-display mt-1 text-2xl font-bold text-[#fff8e8] sm:text-3xl">
              {hud.level === 10
                ? hud.outcome === 'completed'
                  ? 'Christmas Saved!'
                  : 'Final Flight Interrupted!'
                : hud.level === 9
                  ? hud.outcome === 'completed'
                    ? 'Whiteout Village Conquered!'
                    : 'Lost in the Whiteout!'
                  : hud.level === 8
                    ? hud.outcome === 'completed'
                      ? 'Deep Pine Descent Mastered!'
                      : 'Stalled in the Deep Pines!'
                    : hud.level === 7
                      ? hud.outcome === 'completed'
                        ? 'Twilight Village Looped!'
                        : 'Dusk Trail Interrupted!'
                      : hud.level === 6
                        ? hud.outcome === 'completed'
                          ? 'Storm Flight Complete!'
                          : 'Swept by the Storm!'
                        : hud.level === 5
                          ? hud.outcome === 'completed'
                            ? 'North Pole Road Mastered!'
                            : 'Spun Out on the Bend!'
                          : hud.level === 4
                            ? hud.outcome === 'completed'
                              ? 'Aurora Flight Complete!'
                              : 'Swept by the Storm!'
                            : hud.level === 3
                              ? hud.outcome === 'completed'
                                ? 'Pine Forest Complete!'
                                : 'Off the Forest Trail!'
                              : hud.level === 2
                                ? hud.outcome === 'completed'
                                  ? 'Aurora Sky Complete!'
                                  : 'Lost in the Storm!'
                                : hud.outcome === 'completed'
                                  ? 'North Pole Delivery!'
                                  : 'Snowed Out!'}
            </h2>

            <div className="mt-3.5 grid grid-cols-3 gap-2 tabular-nums">
              <div className="rounded-xl bg-[#152d4f] px-2 py-2.5">
                <div className="text-[10px] font-bold uppercase tracking-wider text-[#9ec4e8]">
                  Score
                </div>
                <div className="font-display mt-0.5 text-lg font-bold text-[#ffe285]">
                  {hud.score.toLocaleString()}
                </div>
              </div>
              <div className="rounded-xl bg-[#152d4f] px-2 py-2.5">
                <div className="text-[10px] font-bold uppercase tracking-wider text-[#9ec4e8]">
                  Gifts
                </div>
                <div className="font-display mt-0.5 text-lg font-bold text-[#fff8e8]">
                  {hud.gifts + hud.goldenGifts}
                </div>
              </div>
              <div className="rounded-xl bg-[#152d4f] px-2 py-2.5">
                <div className="text-[10px] font-bold uppercase tracking-wider text-[#9ec4e8]">
                  Distance
                </div>
                <div className="font-display mt-0.5 text-lg font-bold text-[#fff8e8]">
                  {hud.distance}m
                </div>
              </div>
            </div>

            <div className="mt-2 flex items-center justify-center gap-3 text-xs font-semibold text-[#b8d4ee] tabular-nums">
              <span>Max Combo: {hud.maxCombo}x</span>
              <span>&middot;</span>
              <span>Golden: {hud.goldenGifts}</span>
              <span>&middot;</span>
              <span className="text-[#ffe285]">Best: {hud.bestScore.toLocaleString()}</span>
            </div>

            {/* Optional name claim bound to server-verified runId + sessionToken */}
            {hud.score > 0 && !nameSaved ? (
              <form onSubmit={handleSaveName} className="mt-3.5 flex gap-2">
                <label htmlFor="pilot-name" className="sr-only">
                  Leaderboard Display Name
                </label>
                <input
                  id="pilot-name"
                  type="text"
                  maxLength={18}
                  value={pilotName}
                  onChange={(e) => setPilotName(e.target.value)}
                  placeholder="Optional name for leaderboard"
                  className="flex-1 rounded-xl border border-white/20 bg-[#081529] px-3 py-2 text-xs text-[#fff8e8] placeholder-[#7da0c4] focus:border-[#ffe285] focus:outline-none sm:text-sm"
                />
                <button
                  type="submit"
                  className="cursor-pointer whitespace-nowrap shrink-0 rounded-xl border border-[#e8b84b]/70 bg-[#1a3e6b] px-3.5 py-2 text-xs font-bold uppercase tracking-wider text-[#ffe285] hover:bg-[#24528c]"
                >
                  Save
                </button>
              </form>
            ) : nameSaved ? (
              <p className="mt-2.5 text-xs font-bold text-[#7ee8b4]">
                Saved to server-verified leaderboard!
              </p>
            ) : null}

            {activeRoom && (
              <div
                data-testid="gameover-family-room-card"
                className="mt-3 rounded-xl border border-[#7af5d8]/45 bg-[#0a2238] px-3 py-2.5 text-left text-xs"
              >
                <div className="mb-1 flex items-center justify-between gap-2">
                  <span className="text-[10px] font-extrabold uppercase tracking-wider text-[#7af5d8]">
                    Family Room &middot; {activeRoom.code}
                  </span>
                  <button
                    type="button"
                    data-testid="gameover-open-family-room-btn"
                    onClick={onOpenFamilyRoom}
                    className="cursor-pointer rounded bg-[#144b48] px-2 py-0.5 text-[10px] font-bold text-[#e6fffb] hover:bg-[#1b635f]"
                  >
                    Open Lobby
                  </button>
                </div>
                {roomSubmissionStatus && (
                  <p
                    data-testid="gameover-room-submission-status"
                    className="mb-1.5 text-[11px] font-bold text-[#ffe285]"
                  >
                    {roomSubmissionStatus}
                  </p>
                )}
                <div className="space-y-1">
                  {activeRoom.leaderboard.slice(0, 3).map((e) => (
                    <div key={e.memberId} className="flex justify-between tabular-nums">
                      <span className="truncate pr-2">
                        <strong className="text-[#f2c14e]">#{e.rank}</strong> {e.nickname}
                        {e.isTied ? ' (TIE)' : ''}
                      </span>
                      <span className="font-bold text-[#ffe285]">
                        {e.runsCount > 0 || e.bestScore > 0 ? e.bestScore.toLocaleString() : '—'}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {leaderboard.length > 0 && (
              <div className="mt-3 rounded-xl bg-[#0a182d] px-3 py-2 text-left text-xs">
                <div className="mb-1 text-[10px] font-bold uppercase tracking-wider text-[#9ec4e8]">
                  Top Verified Runs
                </div>
                <div className="space-y-1">
                  {leaderboard.slice(0, 3).map((e, i) => (
                    <div key={e.id} className="flex justify-between tabular-nums">
                      <span className="truncate pr-2">
                        <strong className="text-[#f2c14e]">#{i + 1}</strong> {e.name}
                      </span>
                      <span className="font-bold text-[#ffe285]">{e.score.toLocaleString()}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="mt-4 flex flex-col gap-2">
              {hud.level === 1 && hud.outcome === 'completed' && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.currentTarget.blur();
                    setNameSaved(false);
                    onStartLevel(2);
                  }}
                  className="font-display w-full cursor-pointer rounded-xl border border-[#7af5d8] bg-[#146e63] py-2.5 text-base font-bold text-[#f2fffb] shadow-[0_3px_0_#0a3e38] hover:bg-[#1a877a]"
                >
                  Play Level 2: Aurora Sky
                </button>
              )}

              {hud.level === 2 && hud.outcome === 'completed' && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.currentTarget.blur();
                    setNameSaved(false);
                    onStartLevel(3);
                  }}
                  className="font-display w-full cursor-pointer rounded-xl border border-[#86f2a6] bg-[#1b693c] py-2.5 text-base font-bold text-[#f2fff6] shadow-[0_3px_0_#0d3b20] hover:bg-[#22824b]"
                >
                  Play Level 3: Pine Forest
                </button>
              )}

              {hud.level === 3 && hud.outcome === 'completed' && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.currentTarget.blur();
                    setNameSaved(false);
                    onStartLevel(4);
                  }}
                  className="font-display w-full cursor-pointer rounded-xl border border-[#8eeeff] bg-[#165e82] py-2.5 text-base font-bold text-[#f0fbff] shadow-[0_3px_0_#0b344a] hover:bg-[#1e78a6]"
                >
                  Play Level 4: Aurora Flight
                </button>
              )}

              {hud.level === 4 && hud.outcome === 'completed' && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.currentTarget.blur();
                    setNameSaved(false);
                    onStartLevel(5);
                  }}
                  className="font-display w-full cursor-pointer rounded-xl border border-[#ffe285] bg-[#a86a12] py-2.5 text-base font-bold text-[#fff9e8] shadow-[0_3px_0_#593605] hover:bg-[#c27b17]"
                >
                  Play Level 5: Twisty North Pole Road
                </button>
              )}

              {hud.level === 5 && hud.outcome === 'completed' && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.currentTarget.blur();
                    setNameSaved(false);
                    onStartLevel(6);
                  }}
                  className="font-display w-full cursor-pointer rounded-xl border border-[#b4c6ff] bg-[#2a4585] py-2.5 text-base font-bold text-[#f4f7ff] shadow-[0_3px_0_#14234a] hover:bg-[#3657a6]"
                >
                  Play Level 6: Storm Flight
                </button>
              )}

              {hud.level === 6 && hud.outcome === 'completed' && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.currentTarget.blur();
                    setNameSaved(false);
                    onStartLevel(7);
                  }}
                  className="font-display w-full cursor-pointer rounded-xl border border-[#f2c894] bg-[#46367a] py-2.5 text-base font-bold text-[#fff7eb] shadow-[0_3px_0_#211742] hover:bg-[#574494]"
                >
                  Play Level 7: Twilight Village Loop
                </button>
              )}

              {hud.level === 7 && hud.outcome === 'completed' && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.currentTarget.blur();
                    setNameSaved(false);
                    onStartLevel(8);
                  }}
                  className="font-display w-full cursor-pointer rounded-xl border border-[#7de8b2] bg-[#144735] py-2.5 text-base font-bold text-[#effff6] shadow-[0_3px_0_#09241b] hover:bg-[#1a5c45]"
                >
                  Play Level 8: Deep Pine Descent
                </button>
              )}

              {hud.level === 8 && hud.outcome === 'completed' && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.currentTarget.blur();
                    setNameSaved(false);
                    onStartLevel(9);
                  }}
                  className="font-display w-full cursor-pointer rounded-xl border border-[#c2e0ff] bg-[#1e4370] py-2.5 text-base font-bold text-[#f2f8ff] shadow-[0_3px_0_#0e223d] hover:bg-[#27568f]"
                >
                  Play Level 9: Whiteout Village Run
                </button>
              )}

              {hud.level === 9 && hud.outcome === 'completed' && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.currentTarget.blur();
                    setNameSaved(false);
                    onStartLevel(10);
                  }}
                  className="font-display w-full cursor-pointer rounded-xl border border-[#7af5d8] bg-[#145e5b] py-2.5 text-base font-bold text-[#effffc] shadow-[0_3px_0_#092e2c] hover:bg-[#1a7874]"
                >
                  Play Level 10: Final Aurora Delivery
                </button>
              )}

              <div className="flex gap-2">
                <button
                  type="button"
                  data-start="true"
                  onClick={(e) => {
                    e.currentTarget.blur();
                    setNameSaved(false);
                    onRestart();
                  }}
                  className="font-display flex-1 cursor-pointer rounded-xl border border-[#ffe285] bg-[#c92532] py-2.5 text-base font-bold text-[#fff9ec] shadow-[0_3px_0_#7a121b] hover:bg-[#de2e3d]"
                >
                  Ride Again
                </button>
                {(hud.level === 2 ||
                  hud.level === 3 ||
                  hud.level === 4 ||
                  hud.level === 5 ||
                  hud.level === 6 ||
                  hud.level === 7 ||
                  hud.level === 8 ||
                  hud.level === 9 ||
                  hud.level === 10) && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.currentTarget.blur();
                      setNameSaved(false);
                      onStartLevel(
                        hud.level === 10
                          ? 9
                          : hud.level === 9
                            ? 8
                            : hud.level === 8
                              ? 7
                              : hud.level === 7
                                ? 6
                                : hud.level === 6
                                  ? 5
                                  : hud.level === 5
                                    ? 4
                                    : hud.level === 4
                                      ? 3
                                      : hud.level === 3
                                        ? 2
                                        : 1,
                      );
                    }}
                    className="cursor-pointer rounded-xl border border-white/15 bg-[#193860] px-3.5 py-2.5 text-sm font-bold text-[#d8ebfd] hover:bg-[#234c82]"
                  >
                    {hud.level === 10
                      ? 'Level 9'
                      : hud.level === 9
                        ? 'Level 8'
                        : hud.level === 8
                          ? 'Level 7'
                          : hud.level === 7
                            ? 'Level 6'
                            : hud.level === 6
                              ? 'Level 5'
                              : hud.level === 5
                                ? 'Level 4'
                                : hud.level === 4
                                  ? 'Level 3'
                                  : hud.level === 3
                                    ? 'Level 2'
                                    : 'Level 1'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={(e) => {
                    e.currentTarget.blur();
                    setNameSaved(false);
                    onTitle();
                  }}
                  className="cursor-pointer rounded-xl border border-white/15 bg-[#152d4f] px-4 py-2.5 text-sm font-bold text-[#d8ebfd] hover:bg-[#1e3e6b]"
                >
                  Title
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Bottom Area: Slim First-Run / Takeoff Flight Hint & Light Frosted Mobile Corner Controls */}
      <div className="flex flex-col gap-1.5">
        {hud.screen === 'playing' &&
        (hud.level === 2 ||
          hud.level === 4 ||
          hud.level === 6 ||
          (hud.level === 10 && isLevel2Airborne)) &&
        hud.showFlightHint ? (
          <div
            data-testid="flight-control-hint"
            className="pointer-events-auto mx-auto flex items-center gap-2.5 rounded-xl border border-[#7af5d8]/45 bg-[#092038]/76 px-3 py-1 text-[11px] font-medium text-[#e9fff9] backdrop-blur-md sm:text-xs"
          >
            <span className="hidden sm:inline">
              <strong className="text-[#7af5d8]">W/S · &uarr;/&darr;</strong> Altitude &middot;{' '}
              <strong className="text-[#ffe285]">A/D · &larr;/&rarr;</strong> Steer
            </span>
            <span className="sm:hidden">Swipe or tap Climb / Dive</span>
            <button
              type="button"
              onClick={(e) => {
                e.currentTarget.blur();
                onDismissFlightHint();
              }}
              className="cursor-pointer whitespace-nowrap shrink-0 rounded-md bg-white/10 px-2 py-0.5 text-[11px] font-bold text-[#7af5d8] hover:bg-white/20"
            >
              Skip
            </button>
          </div>
        ) : (
          hud.screen === 'playing' &&
          hud.level === 1 &&
          showControlHint && (
            <div className="pointer-events-auto mx-auto flex items-center gap-2.5 rounded-xl border border-white/15 bg-[#09182d]/62 px-3 py-1 text-[11px] font-medium text-[#e8f2ff] backdrop-blur-md sm:text-xs">
              <span className="hidden sm:inline">
                <strong className="text-[#ffe285]">A/D</strong> Lane &middot;{' '}
                <strong className="text-[#ffe285]">Space/Up</strong> Jump &middot;{' '}
                <strong className="text-[#ffe285]">S/Down</strong> Duck
              </span>
              <span className="sm:hidden">Swipe or tap controls</span>
              <button
                type="button"
                onClick={(e) => {
                  e.currentTarget.blur();
                  onDismissHint();
                }}
                className="cursor-pointer whitespace-nowrap shrink-0 rounded-md bg-white/10 px-2 py-0.5 text-[11px] font-bold text-[#ffe285] hover:bg-white/20"
              >
                Skip
              </button>
            </div>
          )
        )}

        {/* Mobile Touch Controls: compact semi-transparent corner pads */}
        {hud.screen === 'playing' && (
          <div
            className="flex items-end justify-between px-0.5 pb-0.5 sm:hidden"
            onTouchStart={(e) => e.stopPropagation()}
            onTouchEnd={(e) => e.stopPropagation()}
          >
            <div className="pointer-events-auto flex gap-2">
              <button
                type="button"
                aria-label="Move Left"
                onPointerDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onAction('left');
                }}
                className="flex h-12 w-12 items-center justify-center rounded-xl border border-white/25 bg-[#09182d]/58 text-[#fff8e8] backdrop-blur-sm active:scale-95 active:bg-[#1e4370]/80"
              >
                <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2.6">
                  <path d="M15 6l-6 6 6 6" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>
              <button
                type="button"
                aria-label="Move Right"
                onPointerDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onAction('right');
                }}
                className="flex h-12 w-12 items-center justify-center rounded-xl border border-white/25 bg-[#09182d]/58 text-[#fff8e8] backdrop-blur-sm active:scale-95 active:bg-[#1e4370]/80"
              >
                <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2.6">
                  <path d="M9 6l6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>
            </div>

            <div className="pointer-events-auto flex gap-2">
              <button
                type="button"
                aria-label={isLevel2Airborne ? 'Dive lower' : 'Duck'}
                onPointerDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onAction('duck');
                }}
                className={`flex h-12 w-12 flex-col items-center justify-center rounded-xl border backdrop-blur-sm active:scale-95 ${
                  isLevel2Airborne
                    ? 'border-[#7af5d8]/55 bg-[#0b253e]/68 text-[#b5f8ff] active:bg-[#154566]/85'
                    : 'border-white/25 bg-[#09182d]/58 text-[#cfe8ff] active:bg-[#1e4370]/80'
                }`}
              >
                <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2.6">
                  <path d="M6 9l6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                {isLevel2Airborne && (
                  <span className="text-[9px] font-extrabold uppercase leading-none tracking-wider">
                    Dive
                  </span>
                )}
              </button>
              <button
                type="button"
                aria-label={isLevel2Airborne ? 'Climb higher' : 'Jump'}
                onPointerDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onAction('jump');
                }}
                className={`flex h-12 w-12 flex-col items-center justify-center rounded-xl border backdrop-blur-sm active:scale-95 ${
                  isLevel2Airborne
                    ? 'border-[#7af5d8]/80 bg-[#12685e]/78 text-[#f2fffb] active:bg-[#18877a]/90'
                    : 'border-[#ffe285]/75 bg-[#b8202c]/72 text-[#fff8e8] active:bg-[#d92c3b]/90'
                }`}
              >
                <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2.6">
                  <path d="M6 15l6-6 6 6" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                {isLevel2Airborne && (
                  <span className="text-[9px] font-extrabold uppercase leading-none tracking-wider">
                    Climb
                  </span>
                )}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
