import {
  AUDIO_ASSETS,
  AUDIO_VOLUMES,
  type AudioScreenState,
  RunAudioLatch,
  shouldPlayFlightWind,
  stepWindVolume,
} from '../shared/audioMix';
import type { LevelId } from '../shared/gameCore';

const PICKUP_POOL_SIZE = 4;

export interface AudioDiagnostics {
  muted: boolean;
  musicWanted: boolean;
  musicPlaying: boolean;
  windVolume: number;
  windPlaying: boolean;
  pickupCount: number;
  crashCount: number;
  finishCount: number;
}

/**
 * Audio manager for Sleigh Rush: North Pole combining the user's downloaded
 * music/SFX assets with zero-dependency procedural Web Audio fallbacks.
 */
export class SoundEffects {
  private ctx: AudioContext | null = null;
  private muted = false;

  private musicEl: HTMLAudioElement | null = null;
  private musicFailed = false;
  private musicWanted = false;
  private musicPausedByGame = false;

  private windEl: HTMLAudioElement | null = null;
  private windFailed = false;
  private windVolume = 0;

  private pickupPool: HTMLAudioElement[] = [];
  private pickupFailed = false;
  private pickupCursor = 0;

  private crashEl: HTMLAudioElement | null = null;
  private crashFailed = false;

  private finishEl: HTMLAudioElement | null = null;
  private finishFailed = false;

  private readonly runLatch = new RunAudioLatch();
  private pickupCount = 0;
  private crashCount = 0;
  private finishCount = 0;

  constructor() {
    this.preloadAudioElements();
  }

  private createAudioElement(
    src: string,
    loop: boolean,
    volume: number,
    onError: () => void,
  ): HTMLAudioElement | null {
    if (typeof window === 'undefined' || typeof Audio === 'undefined') return null;
    try {
      const el = new Audio(src);
      el.preload = 'auto';
      el.loop = loop;
      el.volume = volume;
      el.addEventListener('error', onError);
      return el;
    } catch {
      onError();
      return null;
    }
  }

  private preloadAudioElements(): void {
    if (typeof window === 'undefined' || typeof Audio === 'undefined') return;

    this.musicEl = this.createAudioElement(
      AUDIO_ASSETS.MUSIC_GAMEPLAY,
      true,
      AUDIO_VOLUMES.MUSIC_GAMEPLAY,
      () => {
        this.musicFailed = true;
      },
    );

    this.windEl = this.createAudioElement(AUDIO_ASSETS.LOOP_WIND, true, 0, () => {
      this.windFailed = true;
    });

    for (let i = 0; i < PICKUP_POOL_SIZE; i++) {
      const el = this.createAudioElement(
        AUDIO_ASSETS.SFX_PICKUP,
        false,
        AUDIO_VOLUMES.SFX_PICKUP,
        () => {
          this.pickupFailed = true;
        },
      );
      if (el) this.pickupPool.push(el);
    }

    this.crashEl = this.createAudioElement(
      AUDIO_ASSETS.SFX_CRASH,
      false,
      AUDIO_VOLUMES.SFX_CRASH,
      () => {
        this.crashFailed = true;
      },
    );

    this.finishEl = this.createAudioElement(
      AUDIO_ASSETS.SFX_FINISH,
      false,
      AUDIO_VOLUMES.SFX_FINISH,
      () => {
        this.finishFailed = true;
      },
    );
  }

  private ensureContext(): AudioContext | null {
    if (this.muted) return null;
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private syncBodyAudioAttributes(): void {
    if (typeof document === 'undefined' || !document.body) return;
    const musicActive = Boolean(
      this.musicEl && !this.musicEl.paused && !this.muted && this.musicWanted,
    );
    document.body.dataset.audioMusic = musicActive
      ? 'playing'
      : this.musicPausedByGame
        ? 'paused'
        : 'stopped';
    document.body.dataset.audioWindVol = this.windVolume.toFixed(2);
    document.body.dataset.audioPickups = String(this.pickupCount);
    document.body.dataset.audioCrashes = String(this.crashCount);
    document.body.dataset.audioFinishes = String(this.finishCount);
  }

  getDiagnostics(): AudioDiagnostics {
    return {
      muted: this.muted,
      musicWanted: this.musicWanted,
      musicPlaying: Boolean(this.musicEl && !this.musicEl.paused && !this.muted),
      windVolume: this.windVolume,
      windPlaying: Boolean(this.windEl && !this.windEl.paused && this.windVolume > 0.002),
      pickupCount: this.pickupCount,
      crashCount: this.crashCount,
      finishCount: this.finishCount,
    };
  }

  isMuted(): boolean {
    return this.muted;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    this.applyMuteState();
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    this.applyMuteState();
    return this.muted;
  }

  private applyMuteState(): void {
    if (this.musicEl) {
      this.musicEl.muted = this.muted;
      this.musicEl.volume = this.muted ? 0 : AUDIO_VOLUMES.MUSIC_GAMEPLAY;
      if (!this.muted && this.musicWanted && !this.musicPausedByGame && this.musicEl.paused) {
        void this.musicEl.play().catch(() => {});
      }
    }
    if (this.windEl) {
      this.windEl.muted = this.muted;
      this.windEl.volume = this.muted ? 0 : this.windVolume;
    }
    for (const el of this.pickupPool) {
      el.muted = this.muted;
    }
    if (this.crashEl) this.crashEl.muted = this.muted;
    if (this.finishEl) this.finishEl.muted = this.muted;
    this.syncBodyAudioAttributes();
  }

  /**
   * Starts or restarts background gameplay music after the player initiates a run,
   * reusing the single music element so copies never stack on restart.
   */
  startGameplayMusic(): void {
    this.runLatch.resetForNewRun();
    this.musicWanted = true;
    this.musicPausedByGame = false;

    if (this.crashEl && !this.crashEl.paused) {
      try {
        this.crashEl.pause();
        this.crashEl.currentTime = 0;
      } catch {
        // Ignore media reset error
      }
    }
    if (this.finishEl && !this.finishEl.paused) {
      try {
        this.finishEl.pause();
        this.finishEl.currentTime = 0;
      } catch {
        // Ignore media reset error
      }
    }

    if (!this.musicEl && !this.musicFailed) {
      this.preloadAudioElements();
    }

    if (this.musicEl && !this.musicFailed) {
      try {
        this.musicEl.muted = this.muted;
        this.musicEl.volume = this.muted ? 0 : AUDIO_VOLUMES.MUSIC_GAMEPLAY;
        if (this.musicEl.paused) {
          this.musicEl.currentTime = 0;
          if (!this.muted) {
            void this.musicEl.play().catch(() => {});
          }
        }
      } catch {
        // Ignore autoplay or media error so gameplay continues uninterrupted
      }
    }
    this.syncBodyAudioAttributes();
  }

  pauseGameplayAudio(): void {
    this.musicPausedByGame = true;
    if (this.musicEl && !this.musicEl.paused) {
      try {
        this.musicEl.pause();
      } catch {
        // Ignore pause error
      }
    }
    if (this.windEl && !this.windEl.paused) {
      try {
        this.windEl.pause();
      } catch {
        // Ignore pause error
      }
    }
    this.syncBodyAudioAttributes();
  }

  resumeGameplayAudio(): void {
    this.musicPausedByGame = false;
    if (this.musicEl && !this.musicFailed && this.musicWanted && !this.muted) {
      try {
        this.musicEl.muted = false;
        this.musicEl.volume = AUDIO_VOLUMES.MUSIC_GAMEPLAY;
        if (this.musicEl.paused) {
          void this.musicEl.play().catch(() => {});
        }
      } catch {
        // Ignore resume error
      }
    }
    if (this.windEl && !this.windFailed && this.windVolume > 0.002 && !this.muted) {
      try {
        this.windEl.muted = false;
        this.windEl.volume = this.windVolume;
        if (this.windEl.paused) {
          void this.windEl.play().catch(() => {});
        }
      } catch {
        // Ignore resume error
      }
    }
    this.syncBodyAudioAttributes();
  }

  stopGameplayMusic(): void {
    this.musicWanted = false;
    this.musicPausedByGame = false;
    if (this.musicEl && !this.musicEl.paused) {
      try {
        this.musicEl.pause();
      } catch {
        // Ignore pause error
      }
    }
    this.syncBodyAudioAttributes();
  }

  stopAllAudio(): void {
    this.musicWanted = false;
    this.musicPausedByGame = false;
    this.windVolume = 0;
    if (this.musicEl) {
      try {
        this.musicEl.pause();
        this.musicEl.currentTime = 0;
      } catch {
        // Ignore stop error
      }
    }
    if (this.windEl) {
      try {
        this.windEl.volume = 0;
        this.windEl.pause();
        this.windEl.currentTime = 0;
      } catch {
        // Ignore stop error
      }
    }
    this.syncBodyAudioAttributes();
  }

  /**
   * Updates the looping wind ambience every frame, fading in smoothly when Santa
   * enters the airborne flight route of Level 2, 4, 6, or 10 and fading out when leaving.
   */
  updateFlightWind(params: {
    screen: AudioScreenState;
    level: LevelId;
    isAirborne: boolean;
    dtSec: number;
  }): void {
    if (params.screen === 'paused') {
      if (this.windEl && !this.windEl.paused) {
        try {
          this.windEl.pause();
        } catch {
          // Ignore pause error
        }
      }
      return;
    }

    const targetActive = shouldPlayFlightWind({
      screen: params.screen,
      level: params.level,
      isAirborne: params.isAirborne,
      muted: this.muted,
    });

    const prevVol = this.windVolume;
    this.windVolume = stepWindVolume(this.windVolume, targetActive, params.dtSec);

    if (this.windEl && !this.windFailed) {
      try {
        if (this.windVolume > 0.002 && !this.muted) {
          this.windEl.muted = false;
          this.windEl.volume = this.windVolume;
          if (this.windEl.paused) {
            void this.windEl.play().catch(() => {});
          }
        } else {
          this.windEl.volume = 0;
          if (!this.windEl.paused) {
            this.windEl.pause();
          }
        }
      } catch {
        // Ignore media error
      }
    }

    if (Math.abs(this.windVolume - prevVol) > 0.0005) {
      this.syncBodyAudioAttributes();
    }
  }

  playLaneSwitch(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    const jitter = 0.94 + Math.random() * 0.12;
    osc.frequency.setValueAtTime(240 * jitter, now);
    osc.frequency.exponentialRampToValueAtTime(360 * jitter, now + 0.08);
    gain.gain.setValueAtTime(0.08, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
    osc.connect(gain).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.095);
  }

  playJump(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(280, now);
    osc.frequency.exponentialRampToValueAtTime(640, now + 0.18);
    gain.gain.setValueAtTime(0.11, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
    osc.connect(gain).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.21);
  }

  playDuck(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(320, now);
    osc.frequency.exponentialRampToValueAtTime(145, now + 0.14);
    gain.gain.setValueAtTime(0.09, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    osc.connect(gain).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.17);
  }

  private playPickupSample(volume: number): boolean {
    if (this.pickupFailed || this.pickupPool.length === 0) return false;
    const el = this.pickupPool[this.pickupCursor];
    this.pickupCursor = (this.pickupCursor + 1) % this.pickupPool.length;
    try {
      el.muted = this.muted;
      el.volume = this.muted ? 0 : volume;
      el.currentTime = 0;
      if (!this.muted) {
        void el.play().catch(() => {});
      }
      return true;
    } catch {
      return false;
    }
  }

  playGiftPickup(combo: number): void {
    this.pickupCount += 1;
    this.syncBodyAudioAttributes();
    if (this.muted) return;
    if (this.playPickupSample(AUDIO_VOLUMES.SFX_PICKUP)) return;

    // Graceful procedural fallback if audio asset failed to load
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const semitoneShift = Math.min(12, combo);
    const baseFreq = 660 * Math.pow(2, semitoneShift / 12);

    [1, 1.5].forEach((mult, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = idx === 0 ? 'sine' : 'triangle';
      osc.frequency.setValueAtTime(baseFreq * mult, now + idx * 0.03);
      gain.gain.setValueAtTime(idx === 0 ? 0.12 : 0.06, now + idx * 0.03);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22 + idx * 0.04);
      osc.connect(gain).connect(ctx.destination);
      osc.start(now + idx * 0.03);
      osc.stop(now + 0.28);
    });
  }

  playGoldenPickup(): void {
    this.pickupCount += 1;
    this.syncBodyAudioAttributes();
    if (this.muted) return;
    if (this.playPickupSample(AUDIO_VOLUMES.SFX_GOLDEN_PICKUP)) return;

    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const notes = [783.99, 987.77, 1174.66, 1567.98];
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      const t0 = now + i * 0.045;
      osc.frequency.setValueAtTime(freq, t0);
      gain.gain.setValueAtTime(0.11, t0);
      gain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.34);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + 0.36);
    });
  }

  /**
   * Non-fatal bump sound when the sleigh loses a life but remains in the run (lives > 0).
   */
  playHit(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(155, now);
    osc.frequency.exponentialRampToValueAtTime(48, now + 0.24);
    gain.gain.setValueAtTime(0.18, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
    osc.connect(gain).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.28);
  }

  /**
   * Plays qubodup-crash.ogg strictly ONCE when a game-ending crash occurs.
   * Latched per run so collision animations or duplicate state ticks never retrigger it.
   */
  playGameEndingCrash(): void {
    if (!this.runLatch.tryAcquireCrash()) return;
    this.crashCount += 1;
    this.stopGameplayMusic();
    this.syncBodyAudioAttributes();

    if (this.muted) return;

    if (this.crashEl && !this.crashFailed) {
      try {
        this.crashEl.muted = false;
        this.crashEl.volume = AUDIO_VOLUMES.SFX_CRASH;
        this.crashEl.currentTime = 0;
        void this.crashEl.play().catch(() => {});
        return;
      } catch {
        // Fall through to procedural backup
      }
    }

    this.playHit();
  }

  playIceSlip(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    [880, 1320].forEach((startFreq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = idx === 0 ? 'sine' : 'triangle';
      osc.frequency.setValueAtTime(startFreq, now);
      osc.frequency.exponentialRampToValueAtTime(startFreq * 0.52, now + 0.28);
      osc.frequency.exponentialRampToValueAtTime(startFreq * 0.72, now + 0.42);
      gain.gain.setValueAtTime(idx === 0 ? 0.08 : 0.045, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.44);
      osc.connect(gain).connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.46);
    });
  }

  playTakeoff(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const chord = [440, 554.37, 659.25, 880, 1108.73];
    chord.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = i % 2 === 0 ? 'triangle' : 'sine';
      const t0 = now + i * 0.055;
      osc.frequency.setValueAtTime(freq * 0.92, t0);
      osc.frequency.exponentialRampToValueAtTime(freq * 1.06, t0 + 0.36);
      gain.gain.setValueAtTime(0.095, t0);
      gain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.42);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + 0.44);
    });
  }

  playAltitudeShift(up: boolean): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(up ? 310 : 440, now);
    osc.frequency.exponentialRampToValueAtTime(up ? 580 : 210, now + 0.14);
    gain.gain.setValueAtTime(0.085, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    osc.connect(gain).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.17);
  }

  playCrosswindGust(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const duration = 0.55;
    const bufferSize = Math.floor(ctx.sampleRate * duration);
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = (Math.random() * 2 - 1) * 0.65;
    }

    const noise = ctx.createBufferSource();
    noise.buffer = buffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.setValueAtTime(2.6, now);
    filter.frequency.setValueAtTime(340, now);
    filter.frequency.exponentialRampToValueAtTime(980, now + 0.22);
    filter.frequency.exponentialRampToValueAtTime(280, now + duration);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(0.11, now + 0.14);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    noise.connect(filter).connect(gain).connect(ctx.destination);
    noise.start(now);
    noise.stop(now + duration + 0.02);
  }

  /**
   * Plays completetask_0.mp3 strictly ONCE when a level completes successfully
   * while keeping the gameplay background music playing continuously.
   * Latched per run so checkpoints or repeated state packets never trigger it.
   */
  playVictory(): void {
    if (!this.runLatch.tryAcquireFinish()) return;
    this.finishCount += 1;
    this.syncBodyAudioAttributes();

    if (this.muted) return;

    if (this.finishEl && !this.finishFailed) {
      try {
        this.finishEl.muted = false;
        this.finishEl.volume = AUDIO_VOLUMES.SFX_FINISH;
        this.finishEl.currentTime = 0;
        void this.finishEl.play().catch(() => {});
        return;
      } catch {
        // Fall through to procedural fanfare backup
      }
    }

    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const fanfare = [523.25, 659.25, 783.99, 1046.5];
    fanfare.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      const t0 = now + i * 0.09;
      osc.frequency.setValueAtTime(freq, t0);
      gain.gain.setValueAtTime(0.12, t0);
      gain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.45);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + 0.47);
    });
  }
}
