import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { WebSocket } from 'ws';
import {
  FAMILY_ROOM_TTL_MS,
  MIN_FAMILY_ROOM_CODE_LENGTH,
  computeFamilyRoomLeaderboard,
  formatFamilyRoomExpiry,
  generateFamilyRoomCode,
  isFamilyRoomExpired,
  isValidFamilyNickname,
  isValidFamilyRoomCode,
  normalizeFamilyRoomCode,
  sanitizeFamilyNickname,
} from './familyRoom';
import { createFamilyRoomStore } from '../server/familyRoomStore';
import { createGameServer } from '../server/createGameServer';

test('Family Room pure helpers: custom 5+ char code validation, plain-text nickname sanitization, and tie-aware leaderboard', () => {
  const generated = generateFamilyRoomCode();
  assert.ok(generated.length >= MIN_FAMILY_ROOM_CODE_LENGTH);
  assert.equal(isValidFamilyRoomCode(generated), true);

  // Free user-defined room codes must be at least 5 characters (up to 16)
  assert.equal(isValidFamilyRoomCode('NATAL'), true, '5 characters is valid');
  assert.equal(isValidFamilyRoomCode('KELUARGA-2026'), true, 'alphanumeric + hyphen is valid');
  assert.equal(isValidFamilyRoomCode('ABC4'), false, 'fewer than 5 characters must be rejected');
  assert.equal(normalizeFamilyRoomCode('  ruang keluarga 12 '), 'RUANGKELUARGA12');

  // Plain-text nickname sanitization strips HTML tags and limits to 18 chars
  assert.equal(sanitizeFamilyNickname('  <script>Budi</script>  '), 'scriptBudiscript');
  assert.equal(sanitizeFamilyNickname('Kakak_Natal-2026!!'), 'Kakak_Natal-2026');
  assert.equal(isValidFamilyNickname('Ayah'), true);
  assert.equal(isValidFamilyNickname('   '), false);

  // Leaderboard ordering: highest bestScore first; ties marked isTied=true, share rank, ordered by earliest achievedAtMs
  const board = computeFamilyRoomLeaderboard([
    {
      memberId: 'm1',
      nickname: 'Adik',
      isOwner: false,
      joinedAtMs: 1000,
      bestScore: 4200,
      bestGifts: 12,
      bestGoldenGifts: 2,
      bestLevel: 3,
      bestScoreAchievedAtMs: 5000,
      runsCount: 2,
    },
    {
      memberId: 'm2',
      nickname: 'Kakak',
      isOwner: true,
      joinedAtMs: 900,
      bestScore: 4200,
      bestGifts: 11,
      bestGoldenGifts: 3,
      bestLevel: 4,
      bestScoreAchievedAtMs: 3000, // Achieved 4200 earlier than Adik
      runsCount: 1,
    },
    {
      memberId: 'm3',
      nickname: 'Ibu',
      isOwner: false,
      joinedAtMs: 1200,
      bestScore: 5100,
      bestGifts: 15,
      bestGoldenGifts: 4,
      bestLevel: 5,
      bestScoreAchievedAtMs: 6000,
      runsCount: 1,
    },
  ]);

  assert.equal(board[0]?.nickname, 'Ibu');
  assert.equal(board[0]?.rank, 1);
  assert.equal(board[0]?.isTied, false);

  // Kakak and Adik are tied at 4200; Kakak achieved it earlier (3000 < 5000)
  assert.equal(board[1]?.nickname, 'Kakak');
  assert.equal(board[1]?.rank, 2);
  assert.equal(board[1]?.isTied, true);

  assert.equal(board[2]?.nickname, 'Adik');
  assert.equal(board[2]?.rank, 2);
  assert.equal(board[2]?.isTied, true);

  assert.equal(formatFamilyRoomExpiry(1000 + FAMILY_ROOM_TTL_MS, 1000), '7 days left');
});

test('FamilyRoomStore: create room with custom code only (min 5 chars), reject short/duplicate codes, join members, concurrent score submissions, and retain strictly best score', async () => {
  let clock = 1_700_000_000_000;
  const store = createFamilyRoomStore({ now: () => clock });

  // 1. Reject custom room code shorter than 5 characters
  const tooShort = await store.createRoom('NAT4');
  assert.equal(tooShort.ok, false);
  assert.equal(tooShort.reason, 'invalid_code');

  // 2. Create room with ONLY a custom room code (no nickname required)
  const createdNoName = await store.createRoom('NATAL25');
  assert.equal(createdNoName.ok, true);
  assert.equal(createdNoName.room?.code, 'NATAL25');
  assert.equal(createdNoName.room?.ownerNickname, 'Room Host');

  // Reject duplicate active room code
  const duplicateCode = await store.createRoom('NATAL25');
  assert.equal(duplicateCode.ok, false);
  assert.equal(duplicateCode.reason, 'code_already_exists');

  // 3. Create another room with custom code and owner username
  const created = await store.createRoom('KELUARGA1', 'Ayah');
  assert.equal(created.ok, true);
  assert.ok(created.room);
  assert.ok(created.credentials);
  const code = created.room.code;
  assert.equal(code, 'KELUARGA1');
  assert.equal(created.room.members.length, 1);
  assert.equal(created.room.ownerNickname, 'Ayah');
  assert.equal(created.room.expiresAtMs, clock + FAMILY_ROOM_TTL_MS);

  // 4. Reject invalid / non-existent room codes on join
  const badCodeJoin = await store.joinRoom('AB1', 'Ibu');
  assert.equal(badCodeJoin.ok, false);
  assert.equal(badCodeJoin.reason, 'invalid_code');

  const missingCodeJoin = await store.joinRoom('TIDAKADA', 'Ibu');
  assert.equal(missingCodeJoin.ok, false);
  assert.equal(missingCodeJoin.reason, 'room_not_found');

  // 5. Second member joins room
  clock += 5_000;
  const joinedIbu = await store.joinRoom(code, 'Ibu');
  assert.equal(joinedIbu.ok, true);
  assert.ok(joinedIbu.credentials);
  assert.equal(joinedIbu.room?.members.length, 2);

  // 6. Two members submit scores concurrently (Promise.all) -> per-room mutex prevents lost updates
  clock += 60_000;
  const [subAyah1, subIbu1] = await Promise.all([
    store.submitScore({
      code,
      memberId: created.credentials.memberId,
      memberToken: created.credentials.memberToken,
      runId: 'run-ayah-1',
      score: 3450,
      gifts: 10,
      goldenGifts: 1,
      level: 1,
    }),
    store.submitScore({
      code,
      memberId: joinedIbu.credentials.memberId,
      memberToken: joinedIbu.credentials.memberToken,
      runId: 'run-ibu-1',
      score: 4120,
      gifts: 14,
      goldenGifts: 2,
      level: 2,
    }),
  ]);

  assert.equal(subAyah1.ok, true);
  assert.equal(subIbu1.ok, true);

  // Verify both concurrent updates persisted without overwriting each other
  const afterConcurrent = await store.getRoom(code);
  assert.equal(afterConcurrent.ok, true);
  assert.equal(afterConcurrent.room?.leaderboard.length, 2);
  assert.equal(afterConcurrent.room?.leaderboard[0]?.nickname, 'Ibu');
  assert.equal(afterConcurrent.room?.leaderboard[0]?.bestScore, 4120);
  assert.equal(afterConcurrent.room?.leaderboard[1]?.nickname, 'Ayah');
  assert.equal(afterConcurrent.room?.leaderboard[1]?.bestScore, 3450);

  // 7. Lower score does NOT overwrite member's best score; higher score DOES update best score
  clock += 30_000;
  const lowerRun = await store.submitScore({
    code,
    memberId: joinedIbu.credentials.memberId,
    memberToken: joinedIbu.credentials.memberToken,
    runId: 'run-ibu-lower',
    score: 2100,
    gifts: 6,
    goldenGifts: 0,
    level: 1,
  });
  assert.equal(lowerRun.ok, true);
  assert.equal(lowerRun.updatedBest, false);
  const ibuEntryAfterLower = lowerRun.room?.leaderboard.find((e) => e.nickname === 'Ibu');
  assert.equal(ibuEntryAfterLower?.bestScore, 4120, 'Lower run must not overwrite existing best score');
  assert.equal(ibuEntryAfterLower?.runsCount, 2);

  clock += 30_000;
  const higherRun = await store.submitScore({
    code,
    memberId: created.credentials.memberId,
    memberToken: created.credentials.memberToken,
    runId: 'run-ayah-higher',
    score: 5600,
    gifts: 18,
    goldenGifts: 3,
    level: 4,
  });
  assert.equal(higherRun.ok, true);
  assert.equal(higherRun.updatedBest, true);
  assert.equal(higherRun.room?.leaderboard[0]?.nickname, 'Ayah');
  assert.equal(higherRun.room?.leaderboard[0]?.bestScore, 5600);

  // 8. Reject duplicate runId, unregistered member, invalid token, and invalid score
  const dupRun = await store.submitScore({
    code,
    memberId: created.credentials.memberId,
    memberToken: created.credentials.memberToken,
    runId: 'run-ayah-higher',
    score: 9000,
  });
  assert.equal(dupRun.ok, false);
  assert.equal(dupRun.reason, 'duplicate_run');

  const unregistered = await store.submitScore({
    code,
    memberId: 'unknown-member-id',
    memberToken: created.credentials.memberToken,
    runId: 'run-unregistered',
    score: 3000,
  });
  assert.equal(unregistered.ok, false);
  assert.equal(unregistered.reason, 'unregistered_member');

  const badToken = await store.submitScore({
    code,
    memberId: created.credentials.memberId,
    memberToken: 'forged-token',
    runId: 'run-forged',
    score: 3000,
  });
  assert.equal(badToken.ok, false);
  assert.equal(badToken.reason, 'invalid_token');

  const badScore = await store.submitScore({
    code,
    memberId: created.credentials.memberId,
    memberToken: created.credentials.memberToken,
    runId: 'run-bad-score',
    score: -50,
  });
  assert.equal(badScore.ok, false);
  assert.equal(badScore.reason, 'invalid_score');
});

test('FamilyRoomStore: per-username level history unlocks levels sequentially per username and keeps unreached levels locked', async () => {
  let clock = 1_750_000_000_000;
  const store = createFamilyRoomStore({ now: () => clock });

  // New username starts with only Level 1 unlocked
  const budiInit = await store.getOrCreateProfile('SantaBudi');
  assert.equal(budiInit.ok, true);
  assert.equal(budiInit.profile?.username, 'SantaBudi');
  assert.equal(budiInit.profile?.highestUnlockedLevel, 1);
  assert.deepEqual(budiInit.profile?.completedLevels, []);

  // Failing Level 1 does NOT unlock Level 2
  const budiFailL1 = await store.recordProfileProgress('SantaBudi', 1, false, 950);
  assert.equal(budiFailL1.ok, true);
  assert.equal(budiFailL1.profile?.highestUnlockedLevel, 1);
  assert.equal(budiFailL1.profile?.bestScore, 950);

  // Completing Level 1 unlocks Level 2 for SantaBudi
  const budiWinL1 = await store.recordProfileProgress('SantaBudi', 1, true, 3200);
  assert.equal(budiWinL1.ok, true);
  assert.equal(budiWinL1.profile?.highestUnlockedLevel, 2);
  assert.deepEqual(budiWinL1.profile?.completedLevels, [1]);

  // Attempting to skip straight to completing Level 5 when only Level 2 is unlocked does NOT unlock Level 6
  const budiSkipL5 = await store.recordProfileProgress('SantaBudi', 5, true, 4000);
  assert.equal(budiSkipL5.ok, true);
  assert.equal(budiSkipL5.profile?.highestUnlockedLevel, 2);

  // Completing Level 2 unlocks Level 3 for SantaBudi
  const budiWinL2 = await store.recordProfileProgress('SantaBudi', 2, true, 4500);
  assert.equal(budiWinL2.ok, true);
  assert.equal(budiWinL2.profile?.highestUnlockedLevel, 3);
  assert.deepEqual(budiWinL2.profile?.completedLevels, [1, 2]);

  // Another username (SitiSalju) has her own independent history starting at Level 1 (Levels 2–10 locked)
  const sitiInit = await store.getOrCreateProfile('SitiSalju');
  assert.equal(sitiInit.ok, true);
  assert.equal(sitiInit.profile?.highestUnlockedLevel, 1);
  assert.deepEqual(sitiInit.profile?.completedLevels, []);
});

test('FamilyRoomStore: 7-day inactivity expiry and owner close delete room data', async () => {
  let clock = 1_800_000_000_000;
  const store = createFamilyRoomStore({ now: () => clock });

  const created = await store.createRoom('RUANGKAKAK', 'Kakak');
  assert.equal(created.ok, true);
  const code = created.room!.code;
  const ownerToken = created.credentials!.ownerToken!;

  // Advance 6 days -> still active; activity resets the 7-day window
  clock += 6 * 24 * 60 * 60 * 1000;
  assert.equal(isFamilyRoomExpired(created.room!.lastActivityAtMs, clock), false);
  const joinAdik = await store.joinRoom(code, 'Adik');
  assert.equal(joinAdik.ok, true);

  // Advance another 6 days (12 days since creation, 6 days since last activity) -> still active!
  clock += 6 * 24 * 60 * 60 * 1000;
  const stillAlive = await store.getRoom(code);
  assert.equal(stillAlive.ok, true);

  // Advance 1 day + 1 ms without activity (> 7 days since last activity) -> room expires & is deleted
  clock += 1 * 24 * 60 * 60 * 1000 + 1;
  const expiredRes = await store.getRoom(code);
  assert.equal(expiredRes.ok, false);
  assert.equal(expiredRes.reason, 'room_expired');

  // Subsequent lookup confirms the expired room was deleted from storage
  const afterDelete = await store.getRoom(code);
  assert.equal(afterDelete.ok, false);
  assert.equal(afterDelete.reason, 'room_not_found');

  // Create a second room and test owner closing it explicitly
  const created2 = await store.createRoom('RUANGPAMAN', 'Paman');
  const code2 = created2.room!.code;

  // Non-owner cannot close room
  const unauthorizedClose = await store.closeRoom(code2, 'wrong-owner-token');
  assert.equal(unauthorizedClose.ok, false);
  assert.equal(unauthorizedClose.reason, 'unauthorized_owner');

  // Owner closes room -> deletes data immediately
  const validClose = await store.closeRoom(code2, created2.credentials!.ownerToken);
  assert.equal(validClose.ok, true);
  assert.ok(ownerToken);

  const afterOwnerClose = await store.getRoom(code2);
  assert.equal(afterOwnerClose.ok, false);
  assert.equal(afterOwnerClose.reason, 'room_not_found');
});

test('Family Room & Username Profile HTTP + WebSocket live updates, reconnect sync, reopening after page close, and owner room closure', async () => {
  let clock = 1_900_000_000_000;
  const { app, engine, attachWebSocket } = createGameServer({ now: () => clock });
  const server = http.createServer(app);
  const wss = attachWebSocket(server);

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  const wsUrl = `ws://127.0.0.1:${addr.port}/ws`;

  const openWs = async () => {
    const ws = new WebSocket(wsUrl);
    const messages: Array<Record<string, unknown>> = [];
    const waiters: Array<(msg: Record<string, unknown>) => void> = [];

    ws.on('message', (data) => {
      const parsed = JSON.parse(data.toString()) as Record<string, unknown>;
      const waiter = waiters.shift();
      if (waiter) {
        waiter(parsed);
      } else {
        messages.push(parsed);
      }
    });

    const nextMsg = (predicate?: (m: Record<string, unknown>) => boolean): Promise<Record<string, unknown>> => {
      if (!predicate) {
        const queued = messages.shift();
        if (queued) return Promise.resolve(queued);
        return new Promise((resolve) => waiters.push(resolve));
      }
      const idx = messages.findIndex(predicate);
      if (idx !== -1) {
        const [found] = messages.splice(idx, 1);
        return Promise.resolve(found!);
      }
      return new Promise((resolve) => {
        const check = (m: Record<string, unknown>) => {
          if (predicate(m)) {
            resolve(m);
          } else {
            messages.push(m);
            waiters.push(check);
          }
        };
        waiters.push(check);
      });
    };

    const first = await nextMsg((m) => m.type === 'connected');
    assert.equal(first.type, 'connected');
    return { ws, nextMsg };
  };

  const clientA = await openWs();
  let clientB = await openWs();

  try {
    // 0. Username profile HTTP endpoints: new username starts at Level 1 unlocked, completing Level 1 unlocks Level 2
    const profileLoginRes = await fetch(`${baseUrl}/api/profiles/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'AyahRudolph' }),
    });
    assert.equal(profileLoginRes.status, 200);
    const profileLoginData = (await profileLoginRes.json()) as {
      ok: boolean;
      profile: { username: string; highestUnlockedLevel: number };
    };
    assert.equal(profileLoginData.profile.highestUnlockedLevel, 1);

    const profileProgressRes = await fetch(`${baseUrl}/api/profiles/AyahRudolph/progress`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ level: 1, completed: true, score: 3400 }),
    });
    assert.equal(profileProgressRes.status, 200);
    const profileProgressData = (await profileProgressRes.json()) as {
      ok: boolean;
      profile: { highestUnlockedLevel: number; bestScore: number };
    };
    assert.equal(profileProgressData.profile.highestUnlockedLevel, 2);
    assert.equal(profileProgressData.profile.bestScore, 3400);

    // 1. Member A creates room via HTTP API using custom 5+ char code (with optional nickname)
    const createRes = await fetch(`${baseUrl}/api/family-rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: 'NATAL2026', nickname: 'Ayah' }),
    });
    assert.equal(createRes.status, 201);
    const createData = (await createRes.json()) as {
      ok: boolean;
      room: { code: string };
      credentials: { memberId: string; memberToken: string; ownerToken: string };
    };
    assert.equal(createData.ok, true);
    const code = createData.room.code;
    assert.equal(code, 'NATAL2026');

    // 2. Both WebSocket clients subscribe to the room
    clientA.ws.send(JSON.stringify({ type: 'subscribe_room', code }));
    const subA = await clientA.nextMsg((m) => m.type === 'room_updated');
    assert.equal(subA.code, code);

    clientB.ws.send(JSON.stringify({ type: 'subscribe_room', code }));
    const subB = await clientB.nextMsg((m) => m.type === 'room_updated');
    assert.equal(subB.code, code);

    // 3. Member B joins room -> Client A receives live `room_updated` broadcast automatically!
    const joinRes = await fetch(`${baseUrl}/api/family-rooms/${code}/join`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nickname: 'Ibu' }),
    });
    assert.equal(joinRes.status, 200);
    const joinData = (await joinRes.json()) as {
      ok: boolean;
      credentials: { memberId: string; memberToken: string };
    };

    const liveJoinOnA = await clientA.nextMsg(
      (m) =>
        m.type === 'room_updated' &&
        (m.room as { members: unknown[] }).members.length === 2,
    );
    assert.equal((liveJoinOnA.room as { members: unknown[] }).members.length, 2);

    // 4. Simulate Member A playing an authoritative run on the server and submitting the finished run
    const startedRun = engine.startRun(20261225, 1);
    clock += 3000; // Collects opening gifts
    engine.tickRun(startedRun.runId);
    // Finish the run (advance to 60s)
    clock += 60_000;
    const finishedTick = engine.tickRun(startedRun.runId);
    assert.ok(finishedTick.state);
    const authoritativeScore = finishedTick.state.score;
    assert.ok(authoritativeScore > 0);

    // Submitting a tampered score against an engine-verified runId is rejected
    const tamperedRes = await fetch(`${baseUrl}/api/family-rooms/${code}/scores`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        memberId: createData.credentials.memberId,
        memberToken: createData.credentials.memberToken,
        runId: startedRun.runId,
        sessionToken: startedRun.sessionToken,
        score: authoritativeScore + 50000,
      }),
    });
    assert.equal(tamperedRes.status, 400);

    // Valid submission of the finished run broadcasts live leaderboard update to Client B
    const scoreRes = await fetch(`${baseUrl}/api/family-rooms/${code}/scores`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        memberId: createData.credentials.memberId,
        memberToken: createData.credentials.memberToken,
        runId: startedRun.runId,
        sessionToken: startedRun.sessionToken,
        score: authoritativeScore,
      }),
    });
    assert.equal(scoreRes.status, 200);

    const liveScoreOnB = await clientB.nextMsg(
      (m) =>
        m.type === 'room_updated' &&
        (m.room as { leaderboard: Array<{ bestScore: number }> }).leaderboard[0]?.bestScore ===
          authoritativeScore,
    );
    assert.equal(
      (liveScoreOnB.room as { leaderboard: Array<{ nickname: string; bestScore: number }> })
        .leaderboard[0]?.nickname,
      'Ayah',
    );

    // 5. Simulate Client B disconnecting/closing page, while Member B submits a higher score, then Client B reconnects & re-accesses room
    clientB.ws.close();
    const scoreIbuRes = await fetch(`${baseUrl}/api/family-rooms/${code}/scores`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        memberId: joinData.credentials.memberId,
        memberToken: joinData.credentials.memberToken,
        runId: 'run-ibu-offline-1',
        score: authoritativeScore + 1200,
        gifts: 20,
        goldenGifts: 4,
        level: 3,
      }),
    });
    assert.equal(scoreIbuRes.status, 200);

    // Reopen page: HTTP GET returns persisted room with both scores
    const reopenRes = await fetch(`${baseUrl}/api/family-rooms/${code}`);
    assert.equal(reopenRes.status, 200);
    const reopenData = (await reopenRes.json()) as {
      ok: boolean;
      room: { leaderboard: Array<{ nickname: string; bestScore: number }> };
    };
    assert.equal(reopenData.room.leaderboard[0]?.nickname, 'Ibu');
    assert.equal(reopenData.room.leaderboard[0]?.bestScore, authoritativeScore + 1200);
    assert.equal(reopenData.room.leaderboard[1]?.nickname, 'Ayah');
    assert.equal(reopenData.room.leaderboard[1]?.bestScore, authoritativeScore);

    // Reconnect WebSocket and re-subscribe -> receives latest state
    clientB = await openWs();
    clientB.ws.send(JSON.stringify({ type: 'subscribe_room', code }));
    const resyncedB = await clientB.nextMsg((m) => m.type === 'room_updated');
    assert.equal(
      (resyncedB.room as { leaderboard: Array<{ nickname: string }> }).leaderboard[0]?.nickname,
      'Ibu',
    );

    // 6. Owner closes room -> broadcasts `room_closed` to all subscribers and deletes room data
    const closeRes = await fetch(`${baseUrl}/api/family-rooms/${code}`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ownerToken: createData.credentials.ownerToken }),
    });
    assert.equal(closeRes.status, 200);

    const closedMsgB = await clientB.nextMsg((m) => m.type === 'room_closed');
    assert.equal(closedMsgB.code, code);
    assert.equal(closedMsgB.reason, 'closed_by_owner');

    const afterCloseGet = await fetch(`${baseUrl}/api/family-rooms/${code}`);
    assert.equal(afterCloseGet.status, 404);
  } finally {
    clientA.ws.close();
    clientB.ws.close();
    wss.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
