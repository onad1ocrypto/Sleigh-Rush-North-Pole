import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AUDIO_ASSETS,
  AUDIO_VOLUMES,
  RunAudioLatch,
  isFlightWindLevel,
  shouldPlayFlightWind,
  stepWindVolume,
} from './audioMix';
import type { LevelId } from './gameCore';

test('AUDIO_ASSETS maps exact downloaded user audio files', () => {
  assert.equal(AUDIO_ASSETS.MUSIC_GAMEPLAY, '/assets/aistudio/Christmas_synths_54975344.ogg');
  assert.equal(AUDIO_ASSETS.SFX_PICKUP, '/assets/aistudio/gem-gather-stereo-reverb_2d44fbb7.wav');
  assert.equal(AUDIO_ASSETS.LOOP_WIND, '/assets/aistudio/wind_woosh_loop_0cfdbd3f.ogg');
  assert.equal(AUDIO_ASSETS.SFX_CRASH, '/assets/aistudio/qubodup-crash_e468ee00.ogg');
  assert.equal(AUDIO_ASSETS.SFX_FINISH, '/assets/aistudio/completetask_0_64598fb0.mp3');
});

test('AUDIO_VOLUMES keeps SFX clearly audible above gameplay background music', () => {
  assert.ok(AUDIO_VOLUMES.MUSIC_GAMEPLAY > 0 && AUDIO_VOLUMES.MUSIC_GAMEPLAY < 0.4);
  assert.ok(AUDIO_VOLUMES.SFX_PICKUP > AUDIO_VOLUMES.MUSIC_GAMEPLAY);
  assert.ok(AUDIO_VOLUMES.SFX_CRASH > AUDIO_VOLUMES.MUSIC_GAMEPLAY);
  assert.ok(AUDIO_VOLUMES.SFX_FINISH > AUDIO_VOLUMES.MUSIC_GAMEPLAY);
});

test('shouldPlayFlightWind activates strictly on airborne routes of Levels 2, 4, 6, and 10', () => {
  const allLevels: LevelId[] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  for (const level of allLevels) {
    const expectedFlight = level === 2 || level === 4 || level === 6 || level === 10;
    assert.equal(isFlightWindLevel(level), expectedFlight);
    assert.equal(
      shouldPlayFlightWind({ screen: 'playing', level, isAirborne: true, muted: false }),
      expectedFlight,
    );
    // Never active before takeoff on ground ascent/escape
    assert.equal(
      shouldPlayFlightWind({ screen: 'playing', level, isAirborne: false, muted: false }),
      false,
    );
    // Never active when paused, on title, in gameover, or muted
    assert.equal(
      shouldPlayFlightWind({ screen: 'paused', level, isAirborne: true, muted: false }),
      false,
    );
    assert.equal(
      shouldPlayFlightWind({ screen: 'title', level, isAirborne: true, muted: false }),
      false,
    );
    assert.equal(
      shouldPlayFlightWind({ screen: 'gameover', level, isAirborne: true, muted: false }),
      false,
    );
    assert.equal(
      shouldPlayFlightWind({ screen: 'playing', level, isAirborne: true, muted: true }),
      false,
    );
  }
});

test('stepWindVolume fades in smoothly on flight entry and fades out smoothly on exit', () => {
  let vol = 0;
  for (let i = 0; i < 10; i++) {
    const next = stepWindVolume(vol, true, 0.05);
    assert.ok(next > vol);
    vol = next;
  }
  // Reaches max after full fade-in window
  for (let i = 0; i < 30; i++) {
    vol = stepWindVolume(vol, true, 0.05);
  }
  assert.equal(vol, AUDIO_VOLUMES.LOOP_WIND_MAX);

  // Fades out smoothly to 0 when leaving flight route
  const afterFirstFadeOut = stepWindVolume(vol, false, 0.05);
  assert.ok(afterFirstFadeOut < AUDIO_VOLUMES.LOOP_WIND_MAX && afterFirstFadeOut > 0);
  vol = afterFirstFadeOut;
  for (let i = 0; i < 30; i++) {
    vol = stepWindVolume(vol, false, 0.05);
  }
  assert.equal(vol, 0);
});

test('RunAudioLatch enforces single-shot crash and finish triggers per run and resets on restart', () => {
  const latch = new RunAudioLatch();
  assert.equal(latch.tryAcquireCrash(), true);
  assert.equal(latch.tryAcquireCrash(), false);
  assert.equal(latch.tryAcquireCrash(), false);

  assert.equal(latch.tryAcquireFinish(), true);
  assert.equal(latch.tryAcquireFinish(), false);

  latch.resetForNewRun();
  assert.equal(latch.hasCrashPlayed(), false);
  assert.equal(latch.hasFinishPlayed(), false);
  assert.equal(latch.tryAcquireCrash(), true);
  assert.equal(latch.tryAcquireFinish(), true);
});
