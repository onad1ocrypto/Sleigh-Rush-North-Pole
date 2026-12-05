import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { WebSocket } from 'ws';
import {
  COURSE_FINISH_DISTANCE,
  GAME_CONFIG,
  type HazardKind,
  type LaneIndex,
  calculateGiftPoints,
  comboMultiplier,
  distanceAtSeconds,
  generateCourse,
  getHazardHalfDepth,
  isFullWidthHazard,
  isHazardKind,
  isSlipHazard,
  speedAtSeconds,
} from '../src/shared/gameCore';
import { AuthoritativeRunEngine } from '../src/server/runEngine';
import { createGameServer } from '../src/server/createGameServer';
import {
  LEVEL2_CONFIG,
  LEVEL2_FINISH_DISTANCE,
  LEVEL2_RAMP_LIP_DISTANCE,
  isLevel2HazardKind,
} from '../src/shared/level2Core';
import { LEVEL3_CONFIG, LEVEL3_FINISH_DISTANCE } from '../src/shared/level3Core';
import {
  LEVEL4_CONFIG,
  LEVEL4_FINISH_DISTANCE,
  LEVEL4_RAMP_LIP_DISTANCE,
  isLevel4HazardKind,
} from '../src/shared/level4Core';
import { LEVEL5_CONFIG, LEVEL5_FINISH_DISTANCE } from '../src/shared/level5Core';

test('deterministic course generator spawns strictly the 5 obstacle types with fair spacing and reaction clearance', () => {
  const courseA = generateCourse(20261204);
  const courseB = generateCourse(20261204);
  assert.deepEqual(courseA, courseB);
  assert.ok(courseA.length > 40, 'Course should contain plenty of items across 60s');

  const allowedHazards = new Set<string>([
    'snowman',
    'pine_branch',
    'snowdrift',
    'ice_patch',
    'fallen_pine',
  ]);
  const hazards = courseA.filter((item) => isHazardKind(item.kind));
  const foundKinds = new Set<string>(hazards.map((h) => h.kind));

  for (const kind of allowedHazards) {
    assert.ok(foundKinds.has(kind), `Expected obstacle type "${kind}" to appear in course`);
  }
  for (const kind of foundKinds) {
    assert.ok(allowedHazards.has(kind), `Unexpected obstacle type "${kind}"`);
  }

  // Non-fallen-pine rows must never block all 3 lanes simultaneously; pine_branch must stay on outer lanes
  const singleLaneHazards = hazards.filter((h) => !isFullWidthHazard(h.kind));
  for (const h of singleLaneHazards) {
    if (h.kind === 'pine_branch') {
      assert.ok(h.lane === -1 || h.lane === 1, `pine_branch should sit on an outer lane, got lane=${h.lane}`);
    }
    const nearbyLanes = new Set(
      singleLaneHazards.filter((other) => Math.abs(other.z - h.z) < 4.0).map((other) => other.lane),
    );
    assert.ok(
      nearbyLanes.size < 3,
      `Found impossible 3-lane wall near z=${h.z} across lanes ${Array.from(nearbyLanes).join(',')}`,
    );
  }

  // Full-road fallen_pine must be solo with generous pre-approach & post-landing reaction clearance
  const fallenPines = hazards.filter((h) => h.kind === 'fallen_pine');
  assert.ok(fallenPines.length >= 4, 'Course should include multiple jumpable fallen_pine obstacles');
  for (const pine of fallenPines) {
    for (const other of hazards) {
      if (other.id === pine.id) continue;
      const gap = Math.abs(other.z - pine.z);
      assert.ok(
        gap >= 24,
        `fallen_pine at z=${pine.z} is too close to ${other.kind} at z=${other.z} (gap=${gap.toFixed(1)}m)`,
      );
    }
  }

  // Hitboxes must remain fair and tight relative to visual silhouettes
  assert.equal(getHazardHalfDepth('fallen_pine'), GAME_CONFIG.COLLISION_HALF_DEPTH_FALLEN_PINE);
  assert.ok(getHazardHalfDepth('fallen_pine') <= 0.7);
  assert.ok(getHazardHalfDepth('pine_branch') <= 0.8);
  assert.ok(getHazardHalfDepth('snowman') <= 0.85);
  assert.ok(getHazardHalfDepth('snowdrift') <= 0.95);
  assert.ok(getHazardHalfDepth('ice_patch') <= 1.1);
});

test('server-side score calculation awards gifts, combo multiplier, and distance authoritatively', () => {
  let clock = 1_000_000;
  const engine = new AuthoritativeRunEngine({ now: () => clock });
  const started = engine.startRun(424242);

  // Opening 3 welcome gifts are in lane 0 at z = 34, 43, 52
  assert.equal(started.state.lane, 0);
  assert.equal(started.state.score, 0);
  assert.equal(started.state.lives, 3);

  // Advance 3 seconds (~62m), sweeping all 3 welcome gifts in lane 0
  clock += 3000;
  const ticked = engine.tickRun(started.runId);
  assert.ok(ticked.state);
  assert.equal(ticked.state.gifts, 3);
  assert.equal(ticked.state.combo, 3);
  assert.equal(ticked.state.maxCombo, 3);

  const expectedGiftPts =
    calculateGiftPoints('gift', 1) +
    calculateGiftPoints('gift', 2) +
    calculateGiftPoints('gift', 3);
  const expectedDistPts = Math.floor(
    distanceAtSeconds(3) * GAME_CONFIG.DISTANCE_POINTS_PER_METER,
  );
  assert.equal(ticked.state.score, expectedGiftPts + expectedDistPts);
  assert.equal(comboMultiplier(3), 1.5);
  assert.ok(speedAtSeconds(60) > speedAtSeconds(0));
});

test('server rejects forged, malformed, unauthorized, and rate-limited inputs', () => {
  let clock = 2_000_000;
  const engine = new AuthoritativeRunEngine({ now: () => clock });
  const started = engine.startRun(777);

  // Unknown run
  const unknown = engine.processInput({
    runId: 'forged-run-id',
    sessionToken: started.sessionToken,
    seq: 1,
    action: 'left',
  });
  assert.equal(unknown.accepted, false);
  assert.equal(unknown.reason, 'unknown_run');

  // Invalid session token
  const badToken = engine.processInput({
    runId: started.runId,
    sessionToken: 'wrong-token-value',
    seq: 1,
    action: 'left',
  });
  assert.equal(badToken.accepted, false);
  assert.equal(badToken.reason, 'invalid_token');

  // Invalid action injection
  const badAction = engine.processInput({
    runId: started.runId,
    sessionToken: started.sessionToken,
    seq: 1,
    action: 'teleport_score_999999' as unknown as 'left',
  });
  assert.equal(badAction.accepted, false);
  assert.equal(badAction.reason, 'invalid_action');

  // Valid input followed immediately (10ms later) by burst spam -> rate limited
  clock += 100;
  const valid = engine.processInput({
    runId: started.runId,
    sessionToken: started.sessionToken,
    seq: 1,
    action: 'left',
    clientTimeMs: 100,
  });
  assert.equal(valid.accepted, true);
  assert.equal(valid.state?.lane, -1);

  clock += 10;
  const spam = engine.processInput({
    runId: started.runId,
    sessionToken: started.sessionToken,
    seq: 2,
    action: 'right',
    clientTimeMs: 110,
  });
  assert.equal(spam.accepted, false);
  assert.equal(spam.reason, 'rate_limited');
  assert.equal(spam.state?.lane, -1);

  // Realistic rapid human chord (30ms after last accepted input) -> accepted
  clock += 20;
  const chordJump = engine.processInput({
    runId: started.runId,
    sessionToken: started.sessionToken,
    seq: 2,
    action: 'jump',
    clientTimeMs: 130,
  });
  assert.equal(chordJump.accepted, true);
  assert.ok((chordJump.state?.jumpRemainingMs ?? 0) > 0);
});

test('server rejects replayed sequence numbers and stale/future timestamps', () => {
  let clock = 3_000_000;
  const engine = new AuthoritativeRunEngine({ now: () => clock });
  const started = engine.startRun(999);

  clock += 200;
  const first = engine.processInput({
    runId: started.runId,
    sessionToken: started.sessionToken,
    seq: 5,
    action: 'right',
    clientTimeMs: 200,
  });
  assert.equal(first.accepted, true);
  assert.equal(first.state?.lane, 1);

  // Exact replay of seq 5
  clock += 200;
  const replay = engine.processInput({
    runId: started.runId,
    sessionToken: started.sessionToken,
    seq: 5,
    action: 'left',
    clientTimeMs: 400,
  });
  assert.equal(replay.accepted, false);
  assert.equal(replay.reason, 'stale_or_replayed');

  // Out-of-order lower seq 4
  const lowerSeq = engine.processInput({
    runId: started.runId,
    sessionToken: started.sessionToken,
    seq: 4,
    action: 'left',
    clientTimeMs: 400,
  });
  assert.equal(lowerSeq.accepted, false);
  assert.equal(lowerSeq.reason, 'stale_or_replayed');

  // Forged future client timestamp (way ahead of server elapsedMs 400ms)
  const future = engine.processInput({
    runId: started.runId,
    sessionToken: started.sessionToken,
    seq: 6,
    action: 'left',
    clientTimeMs: 50_000,
  });
  assert.equal(future.accepted, false);
  assert.equal(future.reason, 'future_timestamp');

  // Stale client timestamp (>1500ms behind)
  clock += 5000;
  const stale = engine.processInput({
    runId: started.runId,
    sessionToken: started.sessionToken,
    seq: 7,
    action: 'left',
    clientTimeMs: 500,
  });
  assert.equal(stale.accepted, false);
  assert.equal(stale.reason, 'stale_timestamp');
});

test('obstacle behaviors: lane dodge snowman/snowdrift, duck pine_branch, slip ice_patch without crash, jump full-road fallen_pine', () => {
  const findFirstHazard = (course: ReturnType<typeof generateCourse>, kind: HazardKind) => {
    const found = course.find((item) => item.kind === kind);
    assert.ok(found, `Expected ${kind} in course`);
    return found;
  };

  const advanceToBeforeZ = (
    engine: AuthoritativeRunEngine,
    runId: string,
    targetZ: number,
    advanceClock: (ms: number) => void,
    steerLane: (lane: LaneIndex) => void,
    course: ReturnType<typeof generateCourse>,
    triggerAction?: (action: 'jump' | 'duck') => void,
  ) => {
    while (true) {
      const st = engine.getRunState(runId)!;
      if (st.distance >= targetZ) return st;
      // Dodge any earlier hazards along the way so we reach targetZ cleanly at full 3 lives
      const near = course.filter(
        (item) => isHazardKind(item.kind) && item.z > st.distance && item.z < st.distance + 10 && item.z < targetZ - 1,
      );
      if (near.some((h) => isFullWidthHazard(h.kind))) {
        triggerAction?.('jump');
      } else if (near.length > 0) {
        const blocked = new Set(near.map((h) => h.lane));
        if (blocked.has(st.lane)) {
          const safe = ([-1, 0, 1] as const).find((l) => !blocked.has(l));
          if (safe !== undefined) steerLane(safe);
        }
      }
      advanceClock(80);
    }
  };

  // Helper to run an isolated scenario targeting a specific obstacle kind
  const runScenario = (
    kind: HazardKind,
    mode: 'dodge_lane' | 'duck' | 'jump' | 'collide',
    overrideLane?: LaneIndex,
  ) => {
    let clock = 5_000_000;
    let seq = 1;
    const engine = new AuthoritativeRunEngine({ now: () => clock });
    const started = engine.startRun(20261204);
    const target = findFirstHazard(started.course, kind);

    const send = (action: 'left' | 'right' | 'jump' | 'duck') => {
      const st = engine.getRunState(started.runId)!;
      engine.processInput({
        runId: started.runId,
        sessionToken: started.sessionToken,
        seq: seq++,
        action,
        clientTimeMs: st.elapsedMs,
      });
    };
    const steerLane = (desired: LaneIndex) => {
      let cur = engine.getRunState(started.runId)!.lane;
      while (cur !== desired) {
        send(desired < cur ? 'left' : 'right');
        clock += 25;
        cur = engine.getRunState(started.runId)!.lane;
      }
    };

    advanceToBeforeZ(
      engine,
      started.runId,
      target.z - 5,
      (ms) => {
        clock += ms;
      },
      steerLane,
      started.course,
      (act) => send(act),
    );

    const approachLane: LaneIndex =
      overrideLane ??
      (mode === 'dodge_lane'
        ? (([-1, 0, 1] as const).find((l) => l !== target.lane) ?? 0)
        : target.lane);
    steerLane(approachLane);

    // Advance close to the obstacle then execute the test action (if any)
    while (engine.getRunState(started.runId)!.distance < target.z - 2.6) {
      clock += 30;
    }
    if (mode === 'duck') send('duck');
    if (mode === 'jump') send('jump');

    const collectedEvents: Array<ReturnType<AuthoritativeRunEngine['tickRun']>['events'][number]> = [];
    while (engine.getRunState(started.runId)!.distance < target.z + 2.6) {
      clock += 40;
      collectedEvents.push(...engine.tickRun(started.runId).events);
    }

    return { state: engine.getRunState(started.runId)!, events: collectedEvents, target };
  };

  // 1. Snowman: lane switch avoids it; staying in lane causes a hit
  const snowmanDodged = runScenario('snowman', 'dodge_lane');
  assert.equal(snowmanDodged.state.lives, 3);
  const snowmanHit = runScenario('snowman', 'collide');
  assert.equal(snowmanHit.state.lives, 2);
  assert.ok(snowmanHit.events.some((e) => e.kind === 'hit' && e.hazardKind === 'snowman'));

  // 2. Snowdrift: lane switch avoids it; staying in lane causes a hit
  const driftDodged = runScenario('snowdrift', 'dodge_lane');
  assert.equal(driftDodged.state.lives, 3);
  const driftHit = runScenario('snowdrift', 'collide');
  assert.equal(driftHit.state.lives, 2);
  assert.ok(driftHit.events.some((e) => e.kind === 'hit' && e.hazardKind === 'snowdrift'));

  // 3. Pine branch: ducking clears it cleanly; standing upright causes a hit
  const branchDucked = runScenario('pine_branch', 'duck');
  assert.equal(branchDucked.state.lives, 3);
  assert.equal(branchDucked.events.some((e) => e.kind === 'hit'), false);
  const branchHit = runScenario('pine_branch', 'collide');
  assert.equal(branchHit.state.lives, 2);
  assert.ok(branchHit.events.some((e) => e.kind === 'hit' && e.hazardKind === 'pine_branch'));

  // 4. Ice patch: lane switch avoids it; hitting it triggers controllable slip — NO crash, NO life lost!
  const iceDodged = runScenario('ice_patch', 'dodge_lane');
  assert.equal(iceDodged.state.lives, 3);
  assert.equal(iceDodged.state.slipRemainingMs, 0);
  const iceSlipped = runScenario('ice_patch', 'collide');
  assert.equal(isSlipHazard('ice_patch'), true);
  assert.equal(iceSlipped.state.lives, 3, 'Ice patch slip must NOT deduct lives or crash');
  assert.equal(iceSlipped.state.status, 'active');
  assert.ok(iceSlipped.state.slipRemainingMs > 0, 'Ice patch should activate brief controllable slip timer');
  assert.ok(iceSlipped.events.some((e) => e.kind === 'slip' && e.hazardKind === 'ice_patch'));
  assert.equal(iceSlipped.events.some((e) => e.kind === 'hit'), false);

  // 5. Fallen pine (full width): jumping clears it in any lane; grounded hits it in any lane
  for (const lane of [-1, 0, 1] as const) {
    const pineJumped = runScenario('fallen_pine', 'jump', lane);
    assert.equal(pineJumped.state.lives, 3, `Jumping over fallen_pine in lane ${lane} should succeed`);
    const pineHit = runScenario('fallen_pine', 'collide', lane);
    assert.equal(pineHit.state.lives, 2, `Grounded collision with fallen_pine in lane ${lane} should hit`);
    assert.ok(pineHit.events.some((e) => e.kind === 'hit' && e.hazardKind === 'fallen_pine'));
  }
});

test('server resolves jump/duck/lane obstacle clearance and completed 60s run bonus', () => {
  let clock = 4_000_000;
  let finishedState: ReturnType<AuthoritativeRunEngine['getRunState']> = null;
  const engine = new AuthoritativeRunEngine({
    now: () => clock,
    onRunFinished: (state) => {
      finishedState = state;
    },
  });
  const started = engine.startRun(12345);
  let seq = 1;

  // Pilot intelligently across the full 60s run: jump fallen_pine, duck pine_branch, switch lanes around single-lane obstacles
  for (let ms = 0; ms < GAME_CONFIG.RUN_DURATION_MS; ms += 120) {
    const state = engine.getRunState(started.runId)!;
    if (state.status !== 'active') break;

    const upcomingPine = started.course.find(
      (item) => item.kind === 'fallen_pine' && item.z > state.distance && item.z < state.distance + 8.5,
    );
    if (upcomingPine && state.jumpRemainingMs <= 120) {
      engine.processInput({
        runId: started.runId,
        sessionToken: started.sessionToken,
        seq: seq++,
        action: 'jump',
        clientTimeMs: state.elapsedMs,
      });
    } else {
      const upcoming = started.course.filter(
        (item) =>
          isHazardKind(item.kind) &&
          !isFullWidthHazard(item.kind) &&
          item.z > state.distance &&
          item.z < state.distance + 12,
      );
      const inCurrentLane = upcoming.find((h) => h.lane === state.lane);
      if (inCurrentLane) {
        if (inCurrentLane.kind === 'pine_branch' && inCurrentLane.z - state.distance < 8.0) {
          engine.processInput({
            runId: started.runId,
            sessionToken: started.sessionToken,
            seq: seq++,
            action: 'duck',
            clientTimeMs: state.elapsedMs,
          });
        } else {
          const blockedLanes = new Set(upcoming.map((h) => h.lane));
          const safeLane = ([-1, 0, 1] as const).find((l) => !blockedLanes.has(l));
          if (safeLane !== undefined && safeLane !== state.lane) {
            engine.processInput({
              runId: started.runId,
              sessionToken: started.sessionToken,
              seq: seq++,
              action: safeLane < state.lane ? 'left' : 'right',
              clientTimeMs: state.elapsedMs,
            });
          }
        }
      }
    }
    clock += 120;
  }

  const finalTick = engine.tickRun(started.runId);
  assert.ok(finalTick.state);
  assert.equal(finalTick.state.status, 'completed');
  assert.equal(finalTick.state.elapsedMs, GAME_CONFIG.RUN_DURATION_MS);
  assert.ok(Math.abs(finalTick.state.distance - COURSE_FINISH_DISTANCE) < 1);
  assert.ok(finalTick.state.score >= GAME_CONFIG.COMPLETION_BONUS_POINTS);
  assert.ok(finishedState !== null);
});

test('WebSocket protocol enforces authoritative run lifecycle and rejects tampered messages', async () => {
  const { app, attachWebSocket } = createGameServer();
  const server = http.createServer(app);
  const wss = attachWebSocket(server);

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const wsUrl = `ws://127.0.0.1:${addr.port}/ws`;

  const ws = new WebSocket(wsUrl);
  const nextMessage = () =>
    new Promise<Record<string, unknown>>((resolve, reject) => {
      ws.once('message', (data) => resolve(JSON.parse(data.toString())));
      ws.once('error', reject);
    });

  try {
    const connected = await nextMessage();
    assert.equal(connected.type, 'connected');

    // Start run
    ws.send(JSON.stringify({ type: 'start_run' }));
    const started = await nextMessage();
    assert.equal(started.type, 'run_started');
    assert.ok(typeof started.runId === 'string');
    assert.ok(typeof started.sessionToken === 'string');
    assert.ok(Array.isArray(started.course));

    // Send unknown/forged score message -> rejected as unknown_message_type
    ws.send(JSON.stringify({ type: 'submit_score', score: 999999 }));
    const forgedResp = await nextMessage();
    assert.equal(forgedResp.type, 'error');
    assert.equal(forgedResp.reason, 'unknown_message_type');

    // Send valid lane move
    ws.send(
      JSON.stringify({
        type: 'input',
        runId: started.runId,
        sessionToken: started.sessionToken,
        seq: 1,
        action: 'left',
        clientTimeMs: 50,
      }),
    );
    let moveResp = await nextMessage();
    while (moveResp.type === 'state' && (moveResp.state as { lastSeq: number }).lastSeq < 1) {
      moveResp = await nextMessage();
    }
    assert.equal(moveResp.type, 'state');
    assert.equal((moveResp.state as { lane: number }).lane, -1);

    // Replay seq 1 -> rejected
    ws.send(
      JSON.stringify({
        type: 'input',
        runId: started.runId,
        sessionToken: started.sessionToken,
        seq: 1,
        action: 'right',
        clientTimeMs: 80,
      }),
    );
    let replayResp = await nextMessage();
    while (replayResp.type === 'state') {
      replayResp = await nextMessage();
    }
    assert.equal(replayResp.type, 'rejected');
    assert.equal(replayResp.reason, 'stale_or_replayed');
  } finally {
    ws.close();
    wss.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('Level 5 authoritative run handles sky landing, strictly 5 Level 1 obstacle kinds, gifts, and 70s Twisty Road completion', () => {
  let clock = 22_000_000;
  let finishedState: ReturnType<AuthoritativeRunEngine['getRunState']> = null;
  const engine = new AuthoritativeRunEngine({
    now: () => clock,
    onRunFinished: (state) => {
      finishedState = state;
    },
  });

  const started = engine.startRun(5052026, 5);
  assert.equal(started.level, 5);
  assert.equal(started.state.level, 5);
  assert.equal(started.state.phase, 'landing');
  assert.equal(started.state.durationMs, LEVEL5_CONFIG.RUN_DURATION_MS);

  const allowedKinds = new Set([
    'gift',
    'golden_gift',
    'snowman',
    'pine_branch',
    'snowdrift',
    'ice_patch',
    'fallen_pine',
  ]);
  for (const item of started.course) {
    assert.ok(allowedKinds.has(item.kind), `Unexpected Level 5 item kind: ${item.kind}`);
  }

  let seq = 1;
  let sawRoadPhase = false;
  let sawFinishPhase = false;

  for (let ms = 0; ms < LEVEL5_CONFIG.RUN_DURATION_MS; ms += 120) {
    const state = engine.getRunState(started.runId)!;
    if (state.status !== 'active') break;
    if (state.phase === 'road') sawRoadPhase = true;
    if (state.phase === 'finish') sawFinishPhase = true;

    const upcomingPine = started.course.find(
      (item) => item.kind === 'fallen_pine' && item.z > state.distance && item.z < state.distance + 8.5,
    );
    if (upcomingPine && state.jumpRemainingMs <= 120) {
      engine.processInput({
        runId: started.runId,
        sessionToken: started.sessionToken,
        seq: seq++,
        action: 'jump',
        clientTimeMs: state.elapsedMs,
      });
    } else {
      const upcoming = started.course.filter(
        (item) =>
          isHazardKind(item.kind) &&
          !isFullWidthHazard(item.kind) &&
          item.z > state.distance &&
          item.z < state.distance + 12,
      );
      const inCurrentLane = upcoming.find((h) => h.lane === state.lane);
      if (inCurrentLane) {
        if (inCurrentLane.kind === 'pine_branch' && inCurrentLane.z - state.distance < 8.0) {
          engine.processInput({
            runId: started.runId,
            sessionToken: started.sessionToken,
            seq: seq++,
            action: 'duck',
            clientTimeMs: state.elapsedMs,
          });
        } else {
          const blockedLanes = new Set(upcoming.map((h) => h.lane));
          const safeLane = ([-1, 0, 1] as const).find((l) => !blockedLanes.has(l));
          if (safeLane !== undefined && safeLane !== state.lane) {
            engine.processInput({
              runId: started.runId,
              sessionToken: started.sessionToken,
              seq: seq++,
              action: safeLane < state.lane ? 'left' : 'right',
              clientTimeMs: state.elapsedMs,
            });
          }
        }
      }
    }
    clock += 120;
  }

  const finalTick = engine.tickRun(started.runId);
  assert.ok(finalTick.state);
  assert.equal(sawRoadPhase, true, 'Level 5 must transition from landing into road phase');
  assert.equal(sawFinishPhase, true, 'Level 5 must enter finish phase near the Finish Arch');
  assert.equal(finalTick.state.status, 'completed');
  assert.equal(finalTick.state.level, 5);
  assert.equal(finalTick.state.elapsedMs, LEVEL5_CONFIG.RUN_DURATION_MS);
  assert.ok(Math.abs(finalTick.state.distance - LEVEL5_FINISH_DISTANCE) < 1);
  assert.ok(finalTick.state.gifts + finalTick.state.goldenGifts >= 4, 'should collect gifts along S-bends');
  assert.ok(finalTick.state.score >= GAME_CONFIG.COMPLETION_BONUS_POINTS);
  assert.ok(finishedState !== null);
});

test('WebSocket protocol starts Level 5 Twisty North Pole Road authoritatively', async () => {
  const { app, attachWebSocket } = createGameServer();
  const server = http.createServer(app);
  const wss = attachWebSocket(server);

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const ws = new WebSocket(`ws://127.0.0.1:${addr.port}/ws`);
  const nextMessage = () =>
    new Promise<Record<string, unknown>>((resolve, reject) => {
      ws.once('message', (data) => resolve(JSON.parse(data.toString())));
      ws.once('error', reject);
    });

  try {
    const connected = await nextMessage();
    assert.equal(connected.type, 'connected');

    ws.send(JSON.stringify({ type: 'start_run', level: 5 }));
    const started = await nextMessage();
    assert.equal(started.type, 'run_started');
    assert.equal(started.level, 5);
    const st = started.state as { level: number; phase: string; durationMs: number };
    assert.equal(st.level, 5);
    assert.equal(st.phase, 'landing');
    assert.equal(st.durationMs, LEVEL5_CONFIG.RUN_DURATION_MS);
  } finally {
    ws.close();
    wss.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});


test('Level 2 authoritative run handles ascent, takeoff event, flight altitude shifts, fair collisions, presents, and Aurora Arch completion', () => {
  let clock = 8_000_000;
  let finishedState: ReturnType<AuthoritativeRunEngine['getRunState']> = null;
  const engine = new AuthoritativeRunEngine({
    now: () => clock,
    onRunFinished: (state) => {
      finishedState = state;
    },
  });

  const started = engine.startRun(20262026, 2);
  assert.equal(started.state.level, 2);
  assert.equal(started.state.phase, 'ascent');
  assert.equal(started.state.altitude, 1);

  let seq = 1;
  let sawTakeoff = false;
  let sawAltitudeClimb = false;
  let sawAltitudeDive = false;

  const send = (action: 'left' | 'right' | 'jump' | 'duck') => {
    const cur = engine.getRunState(started.runId)!;
    const res = engine.processInput({
      runId: started.runId,
      sessionToken: started.sessionToken,
      seq: seq++,
      action,
      clientTimeMs: cur.elapsedMs,
    });
    return res;
  };

  // Pilot cleanly through the entire 48s Level 2 course
  for (let ms = 0; ms < LEVEL2_CONFIG.RUN_DURATION_MS; ms += 100) {
    const tick = engine.tickRun(started.runId);
    for (const ev of tick.events) {
      if (ev.kind === 'takeoff') sawTakeoff = true;
    }
    const state = tick.state!;
    if (state.status !== 'active') break;

    if (state.distance >= LEVEL2_RAMP_LIP_DISTANCE) {
      // Test explicit climb & dive once right after takeoff in clear airspace
      if (!sawAltitudeClimb && state.distance > LEVEL2_RAMP_LIP_DISTANCE + 8) {
        const upRes = send('jump');
        assert.equal(upRes.accepted, true);
        assert.equal(upRes.state?.altitude, 2);
        sawAltitudeClimb = true;
        clock += 100;
        continue;
      }
      if (sawAltitudeClimb && !sawAltitudeDive && state.distance > LEVEL2_RAMP_LIP_DISTANCE + 16) {
        const downRes = send('duck');
        assert.equal(downRes.accepted, true);
        assert.equal(downRes.state?.altitude, 1);
        sawAltitudeDive = true;
        clock += 100;
        continue;
      }

      // Dodge upcoming cloud_bank or hanging_icicles by steering or changing altitude
      const upcoming = started.course.filter(
        (item) =>
          isLevel2HazardKind(item.kind) &&
          item.z > state.distance &&
          item.z < state.distance + 18,
      );
      const blockedHere = upcoming.some(
        (h) => h.lane === state.lane && (h.altitude ?? 1) === state.altitude,
      );
      if (blockedHere) {
        // Find a safe adjacent lane or altitude cell
        const isCellBlocked = (l: LaneIndex, a: 0 | 1 | 2) =>
          upcoming.some((h) => h.lane === l && (h.altitude ?? 1) === a);
        if (state.altitude > 0 && !isCellBlocked(state.lane, (state.altitude - 1) as 0 | 1 | 2)) {
          send('duck');
        } else if (
          state.altitude < 2 &&
          !isCellBlocked(state.lane, (state.altitude + 1) as 0 | 1 | 2)
        ) {
          send('jump');
        } else if (state.lane > -1 && !isCellBlocked((state.lane - 1) as LaneIndex, state.altitude)) {
          send('left');
        } else if (state.lane < 1 && !isCellBlocked((state.lane + 1) as LaneIndex, state.altitude)) {
          send('right');
        }
      }
    }
    clock += 100;
  }

  const finalTick = engine.tickRun(started.runId);
  assert.ok(finalTick.state);
  assert.equal(sawTakeoff, true, 'crossing launch ramp lip must emit authoritative takeoff event');
  assert.equal(sawAltitudeClimb, true);
  assert.equal(sawAltitudeDive, true);
  assert.equal(finalTick.state.status, 'completed');
  assert.equal(finalTick.state.level, 2);
  assert.equal(finalTick.state.lives, 3, 'smart 3D flight dodge should clear every cloud & icicle safely');
  assert.ok(Math.abs(finalTick.state.distance - LEVEL2_FINISH_DISTANCE) < 1);
  assert.ok(finalTick.state.gifts + finalTick.state.goldenGifts >= 2, 'should collect ascent/apex presents');
  assert.ok(finalTick.state.score >= GAME_CONFIG.COMPLETION_BONUS_POINTS);
  assert.ok(finishedState !== null);
});

test('WebSocket start_run supports level 2 authoritatively with level 2 course items', async () => {
  const { app, attachWebSocket } = createGameServer();
  const server = http.createServer(app);
  const wss = attachWebSocket(server);

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const ws = new WebSocket(`ws://127.0.0.1:${addr.port}/ws`);
  const nextMessage = () =>
    new Promise<Record<string, unknown>>((resolve, reject) => {
      ws.once('message', (data) => resolve(JSON.parse(data.toString())));
      ws.once('error', reject);
    });

  try {
    const connected = await nextMessage();
    assert.equal(connected.type, 'connected');

    ws.send(JSON.stringify({ type: 'start_run', level: 2 }));
    const started = await nextMessage();
    assert.equal(started.type, 'run_started');
    const st = started.state as { level: number; phase: string; altitude: number };
    assert.equal(st.level, 2);
    assert.equal(st.phase, 'ascent');
    assert.equal(st.altitude, 1);
    const course = started.course as Array<{ kind: string }>;
    assert.ok(course.some((c) => c.kind === 'cloud_bank'));
    assert.ok(course.some((c) => c.kind === 'hanging_icicles'));
    assert.equal(course.some((c) => c.kind === 'snowman'), false);
  } finally {
    ws.close();
    wss.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('Level 2 accepts simultaneous orthogonal lane+altitude chords and preserves ramp-crest climb across takeoff', () => {
  let clock = 9_500_000;
  const engine = new AuthoritativeRunEngine({ now: () => clock });
  const started = engine.startRun(2026999, 2);
  let seq = 1;

  // Advance just before ramp lip (within the 8m takeoff crest window)
  while (engine.getRunState(started.runId)!.distance < LEVEL2_RAMP_LIP_DISTANCE - 4) {
    clock += 50;
  }

  // Pressing climb right at the ramp crest should set altitude=2 and survive the takeoff lip!
  const crestUp = engine.processInput({
    runId: started.runId,
    sessionToken: started.sessionToken,
    seq: seq++,
    action: 'jump',
    clientTimeMs: engine.getRunState(started.runId)!.elapsedMs,
  });
  assert.equal(crestUp.accepted, true);
  assert.equal(crestUp.state?.altitude, 2);

  // Advance past takeoff lip -> altitude must NOT snap back to 1
  clock += 400;
  const afterLip = engine.tickRun(started.runId);
  assert.ok(afterLip.events.some((e) => e.kind === 'takeoff'));
  assert.equal(afterLip.state?.altitude, 2, 'ramp-crest altitude choice must persist across takeoff');

  // Simultaneous orthogonal flight chord (left + duck only 4ms apart) -> BOTH accepted cleanly!
  clock += 100;
  const moveLeft = engine.processInput({
    runId: started.runId,
    sessionToken: started.sessionToken,
    seq: seq++,
    action: 'left',
    clientTimeMs: engine.getRunState(started.runId)!.elapsedMs,
  });
  assert.equal(moveLeft.accepted, true);
  assert.equal(moveLeft.state?.lane, -1);

  clock += 4;
  const diveChord = engine.processInput({
    runId: started.runId,
    sessionToken: started.sessionToken,
    seq: seq++,
    action: 'duck',
    clientTimeMs: engine.getRunState(started.runId)!.elapsedMs,
  });
  assert.equal(diveChord.accepted, true, 'orthogonal lane+altitude chord in Level 2 must not be rate-limited');
  assert.equal(diveChord.state?.lane, -1);
  assert.equal(diveChord.state?.altitude, 1);

  // Same-axis spam (duck again 4ms later) is still rate-limited
  clock += 4;
  const sameAxisSpam = engine.processInput({
    runId: started.runId,
    sessionToken: started.sessionToken,
    seq: seq++,
    action: 'duck',
    clientTimeMs: engine.getRunState(started.runId)!.elapsedMs,
  });
  assert.equal(sameAxisSpam.accepted, false);
  assert.equal(sameAxisSpam.reason, 'rate_limited');
});

test('Level 3 authoritative run handles sky landing, 5 Level 1 obstacle mechanics, and 65s Pine Forest completion', () => {
  let clock = 12_000_000;
  let finishedState: ReturnType<AuthoritativeRunEngine['getRunState']> = null;
  const engine = new AuthoritativeRunEngine({
    now: () => clock,
    onRunFinished: (state) => {
      finishedState = state;
    },
  });

  const started = engine.startRun(303030, 3);
  assert.equal(started.level, 3);
  assert.equal(started.state.level, 3);
  assert.equal(started.state.phase, 'landing');
  assert.equal(started.state.durationMs, LEVEL3_CONFIG.RUN_DURATION_MS);

  // Verify course contains strictly the 5 Level 1 obstacle kinds + gifts
  const allowedKinds = new Set([
    'gift',
    'golden_gift',
    'snowman',
    'pine_branch',
    'snowdrift',
    'ice_patch',
    'fallen_pine',
  ]);
  for (const item of started.course) {
    assert.ok(allowedKinds.has(item.kind), `Unexpected Level 3 item kind: ${item.kind}`);
  }

  let seq = 1;
  let sawForestPhase = false;
  let sawFinishPhase = false;

  // Pilot intelligently across the full 65s Pine Forest Run
  for (let ms = 0; ms < LEVEL3_CONFIG.RUN_DURATION_MS; ms += 120) {
    const state = engine.getRunState(started.runId)!;
    if (state.status !== 'active') break;
    if (state.phase === 'forest') sawForestPhase = true;
    if (state.phase === 'finish') sawFinishPhase = true;

    const upcomingPine = started.course.find(
      (item) => item.kind === 'fallen_pine' && item.z > state.distance && item.z < state.distance + 8.5,
    );
    if (upcomingPine && state.jumpRemainingMs <= 120) {
      engine.processInput({
        runId: started.runId,
        sessionToken: started.sessionToken,
        seq: seq++,
        action: 'jump',
        clientTimeMs: state.elapsedMs,
      });
    } else {
      const upcoming = started.course.filter(
        (item) =>
          isHazardKind(item.kind) &&
          !isFullWidthHazard(item.kind) &&
          item.z > state.distance &&
          item.z < state.distance + 12,
      );
      const inCurrentLane = upcoming.find((h) => h.lane === state.lane);
      if (inCurrentLane) {
        if (inCurrentLane.kind === 'pine_branch' && inCurrentLane.z - state.distance < 8.0) {
          engine.processInput({
            runId: started.runId,
            sessionToken: started.sessionToken,
            seq: seq++,
            action: 'duck',
            clientTimeMs: state.elapsedMs,
          });
        } else {
          const blockedLanes = new Set(upcoming.map((h) => h.lane));
          const safeLane = ([-1, 0, 1] as const).find((l) => !blockedLanes.has(l));
          if (safeLane !== undefined && safeLane !== state.lane) {
            engine.processInput({
              runId: started.runId,
              sessionToken: started.sessionToken,
              seq: seq++,
              action: safeLane < state.lane ? 'left' : 'right',
              clientTimeMs: state.elapsedMs,
            });
          }
        }
      }
    }
    clock += 120;
  }

  const finalTick = engine.tickRun(started.runId);
  assert.ok(finalTick.state);
  assert.equal(sawForestPhase, true, 'Level 3 must transition from landing into forest phase');
  assert.equal(sawFinishPhase, true, 'Level 3 must enter finish phase near the Pine Forest Arch');
  assert.equal(finalTick.state.status, 'completed');
  assert.equal(finalTick.state.elapsedMs, LEVEL3_CONFIG.RUN_DURATION_MS);
  assert.ok(Math.abs(finalTick.state.distance - LEVEL3_FINISH_DISTANCE) < 1);
  assert.ok(finalTick.state.score >= GAME_CONFIG.COMPLETION_BONUS_POINTS);
  assert.ok(finishedState !== null);
});

test('WebSocket protocol starts Level 3 Pine Forest Run authoritatively', async () => {
  const { app, attachWebSocket } = createGameServer();
  const server = http.createServer(app);
  const wss = attachWebSocket(server);

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const wsUrl = `ws://127.0.0.1:${addr.port}/ws`;

  const ws = new WebSocket(wsUrl);
  const nextMessage = () =>
    new Promise<Record<string, unknown>>((resolve, reject) => {
      ws.once('message', (data) => resolve(JSON.parse(data.toString())));
      ws.once('error', reject);
    });

  try {
    const connected = await nextMessage();
    assert.equal(connected.type, 'connected');

    ws.send(JSON.stringify({ type: 'start_run', level: 3 }));
    const started = await nextMessage();
    assert.equal(started.type, 'run_started');
    assert.equal(started.level, 3);
    assert.equal((started.state as { level: number; phase: string }).level, 3);
    assert.equal((started.state as { level: number; phase: string }).phase, 'landing');
  } finally {
    ws.close();
    wss.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('Level 4 authoritative run handles takeoff, deterministic crosswind gusts with counter-steer, 3D dodges, and 70s completion', () => {
  let clock = 16_000_000;
  let finishedState: ReturnType<AuthoritativeRunEngine['getRunState']> = null;
  const engine = new AuthoritativeRunEngine({
    now: () => clock,
    onRunFinished: (state) => {
      finishedState = state;
    },
  });

  const started = engine.startRun(4042026, 4);
  assert.equal(started.level, 4);
  assert.equal(started.state.level, 4);
  assert.equal(started.state.phase, 'ascent');
  assert.equal(started.state.altitude, 1);
  assert.equal(started.state.durationMs, LEVEL4_CONFIG.RUN_DURATION_MS);

  let seq = 1;
  let sawTakeoff = false;
  let gustCount = 0;
  let sawCounterSteer = false;

  const send = (action: 'left' | 'right' | 'jump' | 'duck') => {
    const st = engine.getRunState(started.runId)!;
    return engine.processInput({
      runId: started.runId,
      sessionToken: started.sessionToken,
      seq: seq++,
      action,
      clientTimeMs: st.elapsedMs,
    });
  };

  for (let ms = 0; ms < LEVEL4_CONFIG.RUN_DURATION_MS; ms += 100) {
    const tick = engine.tickRun(started.runId);
    const state = tick.state;
    if (!state || state.status !== 'active') break;

    for (const ev of tick.events) {
      if (ev.kind === 'takeoff') sawTakeoff = true;
      if (ev.kind === 'gust' && ev.gustDirection) {
        gustCount += 1;
        // Verify player can immediately counter-steer against crosswind gust cleanly!
        if (!sawCounterSteer) {
          const counterAction = ev.gustDirection > 0 ? 'left' : 'right';
          const res = send(counterAction);
          assert.equal(res.accepted, true, 'immediate counter-steer after crosswind gust must be accepted');
          sawCounterSteer = true;
        }
      }
    }

    if (state.distance >= LEVEL4_RAMP_LIP_DISTANCE) {
      const upcoming = started.course.filter(
        (item) =>
          isLevel4HazardKind(item.kind) &&
          item.z > state.distance &&
          item.z < state.distance + 18,
      );
      const blockedHere = upcoming.some(
        (h) => h.lane === state.lane && (h.altitude ?? 1) === state.altitude,
      );
      if (blockedHere) {
        const isCellBlocked = (l: LaneIndex, a: 0 | 1 | 2) =>
          upcoming.some((h) => h.lane === l && (h.altitude ?? 1) === a);
        if (state.altitude > 0 && !isCellBlocked(state.lane, (state.altitude - 1) as 0 | 1 | 2)) {
          send('duck');
        } else if (
          state.altitude < 2 &&
          !isCellBlocked(state.lane, (state.altitude + 1) as 0 | 1 | 2)
        ) {
          send('jump');
        } else if (state.lane > -1 && !isCellBlocked((state.lane - 1) as LaneIndex, state.altitude)) {
          send('left');
        } else if (state.lane < 1 && !isCellBlocked((state.lane + 1) as LaneIndex, state.altitude)) {
          send('right');
        }
      }
    }
    clock += 100;
  }

  const finalTick = engine.tickRun(started.runId);
  assert.ok(finalTick.state);
  assert.equal(sawTakeoff, true, 'Level 4 launch ramp must emit authoritative takeoff event');
  assert.ok(gustCount >= 6, `expected >= 6 crosswind gusts across 70s Level 4 flight, got ${gustCount}`);
  assert.equal(sawCounterSteer, true, 'player must be able to counter-steer a crosswind gust');
  assert.equal(finalTick.state.status, 'completed');
  assert.equal(finalTick.state.level, 4);
  assert.equal(finalTick.state.lives, 3, 'smart 3D flight + gust counter-steer should clear Level 4 with all 3 lives');
  assert.ok(Math.abs(finalTick.state.distance - LEVEL4_FINISH_DISTANCE) < 1);
  assert.ok(finalTick.state.gifts + finalTick.state.goldenGifts >= 4);
  assert.ok(finalTick.state.score >= GAME_CONFIG.COMPLETION_BONUS_POINTS);
  assert.ok(finishedState !== null);
});

test('Level 4 accepts simultaneous orthogonal lane+altitude chords and preserves ramp-crest climb across takeoff', () => {
  let clock = 18_000_000;
  const engine = new AuthoritativeRunEngine({ now: () => clock });
  const started = engine.startRun(404999, 4);
  let seq = 1;

  while (engine.getRunState(started.runId)!.distance < LEVEL4_RAMP_LIP_DISTANCE - 4) {
    clock += 50;
  }

  const crestUp = engine.processInput({
    runId: started.runId,
    sessionToken: started.sessionToken,
    seq: seq++,
    action: 'jump',
    clientTimeMs: engine.getRunState(started.runId)!.elapsedMs,
  });
  assert.equal(crestUp.accepted, true);
  assert.equal(crestUp.state?.altitude, 2);

  clock += 400;
  const afterLip = engine.tickRun(started.runId);
  assert.ok(afterLip.events.some((e) => e.kind === 'takeoff'));
  assert.equal(afterLip.state?.altitude, 2, 'Level 4 ramp-crest altitude choice must persist across takeoff');

  clock += 100;
  const moveRight = engine.processInput({
    runId: started.runId,
    sessionToken: started.sessionToken,
    seq: seq++,
    action: 'right',
    clientTimeMs: engine.getRunState(started.runId)!.elapsedMs,
  });
  assert.equal(moveRight.accepted, true);
  assert.equal(moveRight.state?.lane, 1);

  clock += 4;
  const diveChord = engine.processInput({
    runId: started.runId,
    sessionToken: started.sessionToken,
    seq: seq++,
    action: 'duck',
    clientTimeMs: engine.getRunState(started.runId)!.elapsedMs,
  });
  assert.equal(diveChord.accepted, true, 'orthogonal lane+altitude chord in Level 4 must not be rate-limited');
  assert.equal(diveChord.state?.lane, 1);
  assert.equal(diveChord.state?.altitude, 1);
});

test('WebSocket protocol starts Level 4 Aurora Flight authoritatively', async () => {
  const { app, attachWebSocket } = createGameServer();
  const server = http.createServer(app);
  const wss = attachWebSocket(server);

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const ws = new WebSocket(`ws://127.0.0.1:${addr.port}/ws`);
  const nextMessage = () =>
    new Promise<Record<string, unknown>>((resolve, reject) => {
      ws.once('message', (data) => resolve(JSON.parse(data.toString())));
      ws.once('error', reject);
    });

  try {
    const connected = await nextMessage();
    assert.equal(connected.type, 'connected');

    ws.send(JSON.stringify({ type: 'start_run', level: 4 }));
    const started = await nextMessage();
    assert.equal(started.type, 'run_started');
    assert.equal(started.level, 4);
    const st = started.state as { level: number; phase: string; altitude: number; durationMs: number };
    assert.equal(st.level, 4);
    assert.equal(st.phase, 'ascent');
    assert.equal(st.altitude, 1);
    assert.equal(st.durationMs, LEVEL4_CONFIG.RUN_DURATION_MS);
    const course = started.course as Array<{ kind: string }>;
    assert.ok(course.some((c) => c.kind === 'cloud_bank'));
    assert.ok(course.some((c) => c.kind === 'hanging_icicles'));
  } finally {
    ws.close();
    wss.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});



