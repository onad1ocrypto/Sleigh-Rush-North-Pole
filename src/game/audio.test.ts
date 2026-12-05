import test from 'node:test';
import assert from 'node:assert/strict';
import { AUDIO_ASSETS, AUDIO_VOLUMES } from '../shared/audioMix';
import { SoundEffects } from './audio';

class MockAudioElement {
  static instances: MockAudioElement[] = [];

  src: string;
  preload = 'none';
  loop = false;
  volume = 1;
  muted = false;
  paused = true;
  currentTime = 0;
  playCalls = 0;
  pauseCalls = 0;
  private errorHandlers: Array<() => void> = [];

  constructor(src = '') {
    this.src = src;
    MockAudioElement.instances.push(this);
  }

  addEventListener(type: string, cb: () => void): void {
    if (type === 'error') this.errorHandlers.push(cb);
  }

  triggerError(): void {
    for (const cb of this.errorHandlers) cb();
  }

  play(): Promise<void> {
    this.paused = false;
    this.playCalls += 1;
    return Promise.resolve();
  }

  pause(): void {
    this.paused = true;
    this.pauseCalls += 1;
  }
}

function withMockBrowserAudio(fn: () => void): void {
  const g = globalThis as unknown as Record<string, unknown>;
  const prevWindow = g.window;
  const prevAudio = g.Audio;
  MockAudioElement.instances = [];
  g.window = {};
  g.Audio = MockAudioElement;
  try {
    fn();
  } finally {
    g.window = prevWindow;
    g.Audio = prevAudio;
  }
}

test('gameplay music starts only on startGameplayMusic, reuses 1 instance on restart, and obeys pause/resume/mute', () => {
  withMockBrowserAudio(() => {
    const sfx = new SoundEffects();
    const musicEls = MockAudioElement.instances.filter(
      (el) => el.src === AUDIO_ASSETS.MUSIC_GAMEPLAY,
    );
    assert.equal(musicEls.length, 1);
    const music = musicEls[0];

    // Not autoplaying before run starts
    assert.equal(music.paused, true);
    assert.equal(music.playCalls, 0);

    // Start run -> plays background music
    sfx.startGameplayMusic();
    assert.equal(music.paused, false);
    assert.equal(music.loop, true);
    assert.equal(music.volume, AUDIO_VOLUMES.MUSIC_GAMEPLAY);
    assert.equal(music.playCalls, 1);

    // Restart run while music is already playing -> keeps the single instance playing seamlessly
    music.currentTime = 14.5;
    sfx.startGameplayMusic();
    const musicElsAfterRestart = MockAudioElement.instances.filter(
      (el) => el.src === AUDIO_ASSETS.MUSIC_GAMEPLAY,
    );
    assert.equal(musicElsAfterRestart.length, 1);
    assert.equal(music.currentTime, 14.5);
    assert.equal(music.paused, false);

    // Pause and resume
    sfx.pauseGameplayAudio();
    assert.equal(music.paused, true);
    sfx.resumeGameplayAudio();
    assert.equal(music.paused, false);

    // Mute and unmute
    sfx.toggleMute();
    assert.equal(music.muted, true);
    assert.equal(music.volume, 0);
    sfx.toggleMute();
    assert.equal(music.muted, false);
    assert.equal(music.volume, AUDIO_VOLUMES.MUSIC_GAMEPLAY);
  });
});

test('gift pickup plays gem-gather-stereo-reverb.wav only when gifts are collected', () => {
  withMockBrowserAudio(() => {
    const sfx = new SoundEffects();
    const pickupEls = MockAudioElement.instances.filter(
      (el) => el.src === AUDIO_ASSETS.SFX_PICKUP,
    );
    assert.ok(pickupEls.length >= 1);
    assert.equal(sfx.getDiagnostics().pickupCount, 0);

    sfx.playGiftPickup(1);
    assert.equal(sfx.getDiagnostics().pickupCount, 1);
    assert.equal(pickupEls[0].playCalls, 1);
    assert.equal(pickupEls[0].volume, AUDIO_VOLUMES.SFX_PICKUP);

    sfx.playGoldenPickup();
    assert.equal(sfx.getDiagnostics().pickupCount, 2);
    assert.equal(pickupEls[1].playCalls, 1);
    assert.equal(pickupEls[1].volume, AUDIO_VOLUMES.SFX_GOLDEN_PICKUP);
  });
});

test('flight wind loop plays and fades in/out strictly on airborne routes of Levels 2, 4, 6, and 10', () => {
  withMockBrowserAudio(() => {
    const sfx = new SoundEffects();
    const windEls = MockAudioElement.instances.filter((el) => el.src === AUDIO_ASSETS.LOOP_WIND);
    assert.equal(windEls.length, 1);
    const wind = windEls[0];

    // Ground level or pre-takeoff ascent -> wind stays silent and paused
    sfx.updateFlightWind({ screen: 'playing', level: 1, isAirborne: false, dtSec: 0.2 });
    sfx.updateFlightWind({ screen: 'playing', level: 2, isAirborne: false, dtSec: 0.2 });
    assert.equal(wind.paused, true);
    assert.equal(sfx.getDiagnostics().windVolume, 0);

    // Enter flight route on Level 2, 4, 6, 10 -> fades in and loops
    for (const flightLevel of [2, 4, 6, 10] as const) {
      sfx.updateFlightWind({
        screen: 'playing',
        level: flightLevel,
        isAirborne: true,
        dtSec: 0.25,
      });
      assert.equal(wind.paused, false);
      assert.ok(sfx.getDiagnostics().windVolume > 0);
    }

    // Reach full wind loop volume
    for (let i = 0; i < 10; i++) {
      sfx.updateFlightWind({ screen: 'playing', level: 10, isAirborne: true, dtSec: 0.2 });
    }
    assert.equal(wind.volume, AUDIO_VOLUMES.LOOP_WIND_MAX);

    // Exit flight route -> smoothly fades out to 0 and pauses
    sfx.updateFlightWind({ screen: 'gameover', level: 10, isAirborne: false, dtSec: 0.2 });
    assert.ok(wind.volume < AUDIO_VOLUMES.LOOP_WIND_MAX && wind.volume > 0);
    for (let i = 0; i < 10; i++) {
      sfx.updateFlightWind({ screen: 'gameover', level: 10, isAirborne: false, dtSec: 0.2 });
    }
    assert.equal(wind.volume, 0);
    assert.equal(wind.paused, true);
  });
});

test('level finish keeps gameplay music playing while crash stops music; both SFX play once per run', () => {
  withMockBrowserAudio(() => {
    const sfx = new SoundEffects();
    const musicEl = MockAudioElement.instances.find(
      (el) => el.src === AUDIO_ASSETS.MUSIC_GAMEPLAY,
    )!;
    const crashEl = MockAudioElement.instances.find((el) => el.src === AUDIO_ASSETS.SFX_CRASH)!;
    const finishEl = MockAudioElement.instances.find((el) => el.src === AUDIO_ASSETS.SFX_FINISH)!;

    sfx.startGameplayMusic();
    assert.equal(musicEl.paused, false);

    // Reaching finish plays completetask_0 once AND keeps gameplay music continuing!
    sfx.playVictory();
    sfx.playVictory();
    assert.equal(finishEl.playCalls, 1);
    assert.equal(sfx.getDiagnostics().finishCount, 1);
    assert.equal(musicEl.paused, false);
    assert.equal(sfx.getDiagnostics().musicPlaying, true);

    // Game-ending crash plays qubodup-crash only once during crash animation
    sfx.playGameEndingCrash();
    sfx.playGameEndingCrash();
    sfx.playGameEndingCrash();
    assert.equal(crashEl.playCalls, 1);
    assert.equal(sfx.getDiagnostics().crashCount, 1);

    // Restarting run resets the single-shot latches and resumes music
    sfx.startGameplayMusic();
    assert.equal(musicEl.paused, false);
    sfx.playVictory();
    assert.equal(finishEl.playCalls, 2);
    assert.equal(musicEl.paused, false);
    sfx.playGameEndingCrash();
    assert.equal(crashEl.playCalls, 2);
  });
});
