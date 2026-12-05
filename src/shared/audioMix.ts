import type { LevelId } from './gameCore';

export const AUDIO_ASSETS = {
  MUSIC_GAMEPLAY: '/assets/aistudio/Christmas_synths_54975344.ogg',
  SFX_PICKUP: '/assets/aistudio/gem-gather-stereo-reverb_2d44fbb7.wav',
  LOOP_WIND: '/assets/aistudio/wind_woosh_loop_0cfdbd3f.ogg',
  SFX_CRASH: '/assets/aistudio/qubodup-crash_e468ee00.ogg',
  SFX_FINISH: '/assets/aistudio/completetask_0_64598fb0.mp3',
} as const;

export const AUDIO_VOLUMES = {
  MUSIC_GAMEPLAY: 0.28,
  LOOP_WIND_MAX: 0.34,
  SFX_PICKUP: 0.56,
  SFX_GOLDEN_PICKUP: 0.66,
  SFX_CRASH: 0.72,
  SFX_FINISH: 0.75,
  WIND_FADE_IN_SEC: 1.1,
  WIND_FADE_OUT_SEC: 0.65,
} as const;

export type AudioScreenState = 'title' | 'playing' | 'paused' | 'gameover';

export const FLIGHT_LEVEL_IDS: readonly LevelId[] = [2, 4, 6, 10] as const;

export function isFlightWindLevel(level: LevelId): boolean {
  return level === 2 || level === 4 || level === 6 || level === 10;
}

/**
 * Determines whether the looping wind ambience should be actively fading in / playing.
 * Only active during unpaused, unmuted gameplay when Santa is on the airborne flight
 * route of Level 2, 4, 6, or 10.
 */
export function shouldPlayFlightWind(params: {
  screen: AudioScreenState;
  level: LevelId;
  isAirborne: boolean;
  muted: boolean;
}): boolean {
  if (params.muted) return false;
  if (params.screen !== 'playing') return false;
  if (!isFlightWindLevel(params.level)) return false;
  return params.isAirborne;
}

/**
 * Smoothly steps the wind loop volume between 0 and AUDIO_VOLUMES.LOOP_WIND_MAX
 * so entering or exiting the flight route fades in/out without abrupt cuts.
 */
export function stepWindVolume(
  currentVolume: number,
  targetActive: boolean,
  dtSec: number,
): number {
  const safeDt = Math.max(0, Math.min(0.25, Number.isFinite(dtSec) ? dtSec : 0));
  const maxVol = AUDIO_VOLUMES.LOOP_WIND_MAX;
  const clampedCurrent = Math.max(0, Math.min(maxVol, currentVolume));

  if (targetActive) {
    const fadeInRate = maxVol / AUDIO_VOLUMES.WIND_FADE_IN_SEC;
    return Math.min(maxVol, clampedCurrent + fadeInRate * safeDt);
  }

  const fadeOutRate = maxVol / AUDIO_VOLUMES.WIND_FADE_OUT_SEC;
  return Math.max(0, clampedCurrent - fadeOutRate * safeDt);
}

/**
 * Per-run one-shot latch preventing duplicate crash or victory sounds during
 * collision animations or repeated authoritative state ticks, while resetting cleanly on restart.
 */
export class RunAudioLatch {
  private crashPlayed = false;
  private finishPlayed = false;

  resetForNewRun(): void {
    this.crashPlayed = false;
    this.finishPlayed = false;
  }

  tryAcquireCrash(): boolean {
    if (this.crashPlayed) return false;
    this.crashPlayed = true;
    return true;
  }

  tryAcquireFinish(): boolean {
    if (this.finishPlayed) return false;
    this.finishPlayed = true;
    return true;
  }

  hasCrashPlayed(): boolean {
    return this.crashPlayed;
  }

  hasFinishPlayed(): boolean {
    return this.finishPlayed;
  }
}
