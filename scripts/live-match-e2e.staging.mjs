#!/usr/bin/env node
/**
 * Qaddaha live 1v1 E2E runner.
 *
 * SAFETY: This runner mutates data and settles match rewards. It is deliberately
 * restricted to a explicitly selected local stack or separately provisioned Supabase Staging project and
 * dedicated disposable test accounts. It refuses the known production ref.
 *
 * Required:
 *   QADDAHA_STAGING_URL
 *   QADDAHA_STAGING_ANON_KEY
 *   QADDAHA_E2E_PLAYER_A_EMAIL / QADDAHA_E2E_PLAYER_A_PASSWORD
 *   QADDAHA_E2E_PLAYER_B_EMAIL / QADDAHA_E2E_PLAYER_B_PASSWORD
 *   QADDAHA_E2E_OUTSIDER_EMAIL / QADDAHA_E2E_OUTSIDER_PASSWORD
 *   QADDAHA_E2E_ALLOW_MUTATIONS=YES
 *
 * Run: npm run test:e2e:staging
 */

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const PRODUCTION_PROJECT_REF = 'jwhrbadnirwjyinplbmn';
const required = [
  'QADDAHA_STAGING_URL',
  'QADDAHA_STAGING_ANON_KEY',
  'QADDAHA_E2E_PLAYER_A_EMAIL',
  'QADDAHA_E2E_PLAYER_A_PASSWORD',
  'QADDAHA_E2E_PLAYER_B_EMAIL',
  'QADDAHA_E2E_PLAYER_B_PASSWORD',
];

function env(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

function validateTarget() {
  for (const key of required) env(key);
  env('QADDAHA_E2E_SERVICE_ROLE_KEY');
  if (process.env.QADDAHA_E2E_ALLOW_MUTATIONS !== 'YES') {
    throw new Error('Refusing to mutate target: set QADDAHA_E2E_ALLOW_MUTATIONS=YES explicitly.');
  }
  const url = new URL(env('QADDAHA_STAGING_URL'));
  const target = process.env.QADDAHA_E2E_TARGET ?? 'staging';
  if (target === 'local') {
    if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(url.hostname) || url.port !== '54321') {
      throw new Error('Local E2E is restricted to http://127.0.0.1:54321 or http://localhost:54321.');
    }
    return url.origin;
  }
  if (target !== 'staging' || url.protocol !== 'https:' || !url.hostname.endsWith('.supabase.co')) {
    throw new Error('Hosted E2E requires an isolated HTTPS Supabase Staging project.');
  }
  const ref = url.hostname.split('.')[0];
  if (ref === PRODUCTION_PROJECT_REF) {
    throw new Error('SAFETY STOP: configured URL is the known production Supabase project.');
  }
  if (ref.length < 15 || ref.length > 25) throw new Error('Unexpected Supabase project ref; refusing to run.');
  return url.origin;
}

const baseUrl = validateTarget();
const anonKey = env('QADDAHA_STAGING_ANON_KEY');
const serviceRoleKey = env('QADDAHA_E2E_SERVICE_ROLE_KEY');
const timeoutMs = Number(process.env.QADDAHA_E2E_TIMEOUT_MS ?? 90_000);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const log = (message, details = {}) => console.log(JSON.stringify({ at: new Date().toISOString(), message, ...details }));

async function request(path, { token, body, method = 'POST', timeout = 15_000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await fetch(`${baseUrl}${path}`, {
      method,
      signal: controller.signal,
      headers: {
        apikey: anonKey,
        Authorization: `Bearer ${token ?? anonKey}`,
        'Content-Type': 'application/json',
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    let data;
    try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text.slice(0, 500) }; }
    return { status: response.status, data };
  } finally {
    clearTimeout(timer);
  }
}

async function adminRequest(path, { body, method = 'POST', prefer } = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      apikey: anonKey,
      Authorization: `Bearer ${serviceRoleKey}`,
      'Content-Type': 'application/json',
      ...(prefer ? { Prefer: prefer } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  let data;
  try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text.slice(0, 500) }; }
  return { status: response.status, data };
}

async function login(email, password, label) {
  const result = await request('/auth/v1/token?grant_type=password', {
    body: { email, password },
  });
  assert.equal(result.status, 200, `${label} authentication failed: HTTP ${result.status}`);
  assert.ok(result.data?.access_token, `${label} did not receive an access token`);
  assert.ok(result.data?.user?.id, `${label} did not receive a user id`);
  return { label, token: result.data.access_token, userId: result.data.user.id };
}

async function fn(name, actor, body, options = {}) {
  return request(`/functions/v1/${name}`, { token: actor?.token, body, ...options });
}

async function expectStatus(result, expected, label) {
  assert.equal(result.status, expected, `${label}: expected HTTP ${expected}, got ${result.status}: ${JSON.stringify(result.data)}`);
}

async function pollMatch(actor, matchId) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const result = await fn('match', actor, { action: 'get', matchId });
    if (result.status === 200 && result.data?.match) return result.data.match;
    await sleep(500);
  }
  throw new Error(`Timed out waiting for match state for ${actor.label}`);
}

async function pollMatched(actor) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const result = await fn('matchmaking', actor, { action: 'status' });
    if (result.status === 200 && result.data?.status === 'matched' && result.data.matchId) return result.data.matchId;
    await sleep(500);
  }
  throw new Error(`Timed out waiting for matchmaking result for ${actor.label}`);
}

async function runRoomAuthorizationE2E(playerA, playerB, outsider) {
  let roomId;
  let blockCreated = false;
  const roomCode = `E2E${randomUUID().replaceAll('-', '').slice(0, 8).toUpperCase()}`;
  try {
    const created = await adminRequest('/rest/v1/rooms?select=id', {
      body: { code: roomCode, host_id: playerA.userId, title: 'Disposable E2E room', status: 'waiting', max_participants: 4, difficulty: 'normal', round_limit: 10 },
      prefer: 'return=representation',
    });
    assert.ok([200, 201].includes(created.status), `room creation failed: ${JSON.stringify(created.data)}`);
    roomId = created.data?.[0]?.id;
    assert.ok(roomId, 'room creation returned no id');

    for (const actor of [playerA, playerB]) {
      const joined = await adminRequest('/rest/v1/rpc/join_room_atomic', {
        body: { p_room_id: roomId, p_user_id: actor.userId },
      });
      assert.equal(joined.status, 200, `room join failed for ${actor.label}: ${JSON.stringify(joined.data)}`);
    }

    const outsiderRead = await fn('room', outsider, { action: 'get_state', roomId });
    await expectStatus(outsiderRead, 403, 'room outsider read');

    const block = await adminRequest('/rest/v1/user_blocks', {
      body: { blocker_id: playerB.userId, blocked_id: playerA.userId },
      prefer: 'return=minimal',
    });
    assert.ok([201, 204].includes(block.status), `block fixture creation failed: ${JSON.stringify(block.data)}`);
    blockCreated = true;
    const blockedRead = await fn('room', playerB, { action: 'get_state', roomId });
    await expectStatus(blockedRead, 403, 'blocked room participant read');
    const unblocked = await adminRequest(`/rest/v1/user_blocks?blocker_id=eq.${playerB.userId}&blocked_id=eq.${playerA.userId}`, { method: 'DELETE', prefer: 'return=minimal' });
    assert.ok([200, 204].includes(unblocked.status), 'could not remove disposable block fixture');
    blockCreated = false;

    const memberStart = await fn('room', playerB, { action: 'start_challenge', roomId });
    await expectStatus(memberStart, 403, 'non-host start_challenge');

    const started = await fn('room', playerA, { action: 'start_challenge', roomId });
    await expectStatus(started, 200, 'host start_challenge');
    const roomRoundId = started.data?.round?.id;
    assert.ok(roomRoundId, 'host start_challenge returned no round id');

    const memberState = await fn('room', playerB, { action: 'get_state', roomId });
    await expectStatus(memberState, 200, 'member room state after reconnect');

    const requestId = `e2e-room-${randomUUID()}`;
    const answer = await fn('room', playerB, {
      action: 'submit_answer', roomId, roomRoundId, requestId,
      answer: `not-a-real-answer-${randomUUID()}`, clientTimestamp: new Date().toISOString(),
    });
    await expectStatus(answer, 200, 'room answer submit');
    assert.equal(answer.data?.result?.duplicate, false, 'first room answer was marked duplicate');
    const retry = await fn('room', playerB, {
      action: 'submit_answer', roomId, roomRoundId, requestId,
      answer: 'different-retry-payload', clientTimestamp: new Date().toISOString(),
    });
    await expectStatus(retry, 200, 'room answer retry');
    assert.equal(retry.data?.result?.duplicate, true, 'room answer retry was not idempotent');

    const nonHostClose = await fn('room', playerB, { action: 'close_round', roomId, roomRoundId });
    assert.equal(nonHostClose.status, 403, `non-host close was not forbidden: ${JSON.stringify(nonHostClose.data)}`);
    const reveal = await fn('room', playerA, { action: 'reveal', roomId, roomRoundId });
    await expectStatus(reveal, 200, 'host reveal');
    const close = await fn('room', playerA, { action: 'close_round', roomId, roomRoundId });
    await expectStatus(close, 200, 'host close_round');
    const lateAnswer = await fn('room', playerA, {
      action: 'submit_answer', roomId, roomRoundId, requestId: `e2e-room-late-${randomUUID()}`,
      answer: 'late-answer',
    });
    assert.notEqual(lateAnswer.status, 200, 'closed room round accepted a new participant answer');

    // Existing request retries remain idempotent after close; they must not create a new answer.
    const closedRetry = await fn('room', playerB, {
      action: 'submit_answer', roomId, roomRoundId, requestId,
      answer: 'different-payload-after-close',
    });
    await expectStatus(closedRetry, 200, 'closed round idempotent retry');
    assert.equal(closedRetry.data?.result?.duplicate, true, 'closed round retry did not return the existing answer');
    log('room host/member/outsider/blocked authorization, closed-round rejection and idempotency passed', { roomId, roomRoundId });
  } finally {
    if (blockCreated) {
      await adminRequest(`/rest/v1/user_blocks?blocker_id=eq.${playerB.userId}&blocked_id=eq.${playerA.userId}`, { method: 'DELETE', prefer: 'return=minimal' }).catch(() => {});
    }
    if (roomId) await adminRequest(`/rest/v1/rooms?id=eq.${roomId}`, { method: 'DELETE', prefer: 'return=minimal' }).catch(() => {});
  }
}

async function runDailyPackE2E(actor) {
  const opened = await fn('daily', actor, { action: 'get_pack' });
  await expectStatus(opened, 200, 'daily pack open');
  const slots = opened.data?.slots ?? [];
  assert.equal(slots.length, 3, `daily loop must expose exactly three playable slots; got ${slots.length}`);
  assert.ok(slots.every((slot) => slot.id && slot.challenge?.id), 'daily pack contains a malformed slot');

  let lastResult;
  for (const slot of slots) {
    const request = {
      action: 'submit_slot',
      slotId: slot.id,
      answer: `qaddaha-e2e-incorrect-${randomUUID()}`,
      responseTimeMs: 5000,
    };
    const submitted = await fn('daily', actor, request);
    await expectStatus(submitted, 200, `daily slot ${slot.slot_number} completion`);
    assert.equal(submitted.data?.alreadyCompleted, false, 'first daily slot completion was marked duplicate');
    lastResult = submitted;

    const retry = await fn('daily', actor, request);
    await expectStatus(retry, 200, `daily slot ${slot.slot_number} idempotent retry`);
    assert.equal(retry.data?.alreadyCompleted, true, 'daily slot retry was not idempotent');
  }
  assert.equal(lastResult?.data?.packComplete, true, 'three-slot daily loop did not complete the pack');

  const streak = await fn('daily', actor, { action: 'get_streak' });
  await expectStatus(streak, 200, 'daily streak read');

  const sessionId = `qaddaha-e2e-${randomUUID().replaceAll('-', '')}`;
  const appOpen = await adminRequest('/rest/v1/rpc/record_app_open_atomic', {
    body: { p_user_id: actor.userId, p_session_id: sessionId },
  });
  assert.equal(appOpen.status, 200, `server app-open record failed: ${JSON.stringify(appOpen.data)}`);
  assert.equal(appOpen.data?.recorded, true, 'first app-open session was not recorded');
  const duplicateOpen = await adminRequest('/rest/v1/rpc/record_app_open_atomic', {
    body: { p_user_id: actor.userId, p_session_id: sessionId },
  });
  assert.equal(duplicateOpen.status, 200);
  assert.equal(duplicateOpen.data?.duplicate, true, 'same app-open session was not deduplicated');
  const throttledOpen = await adminRequest('/rest/v1/rpc/record_app_open_atomic', {
    body: { p_user_id: actor.userId, p_session_id: `qaddaha-e2e-${randomUUID().replaceAll('-', '')}` },
  });
  assert.equal(throttledOpen.status, 200);
  assert.equal(throttledOpen.data?.throttled, true, 'app-open rate throttle was not enforced');
  log('three-slot daily loop, retry safety, streak read and server app-open retention passed', {
    slots: slots.length,
    streak: streak.data?.streak ?? null,
  });
}

async function runTeamTournamentApiE2E(playerA, playerB, outsider) {
  let teamAId;
  let teamBId;
  let tournamentId;
  let matchId;
  try {
    const unauthenticated = await request('/functions/v1/team', { body: { action: 'my_team' } });
    await expectStatus(unauthenticated, 401, 'team API rejects unauthenticated requests');

    const createdA = await fn('team', playerA, { action: 'create', name: `E2E Team A ${randomUUID().slice(0, 6)}`, maxMembers: 1 });
    await expectStatus(createdA, 200, 'team A create');
    teamAId = createdA.data?.team?.id;
    assert.ok(teamAId, 'team A create returned no id');

    const createdB = await fn('team', playerB, { action: 'create', name: `E2E Team B ${randomUUID().slice(0, 6)}`, maxMembers: 1 });
    await expectStatus(createdB, 200, 'team B create');
    teamBId = createdB.data?.team?.id;
    assert.ok(teamBId, 'team B create returned no id');

    const teamAState = await fn('team', playerA, { action: 'my_team' });
    const teamBState = await fn('team', playerB, { action: 'my_team' });
    await expectStatus(teamAState, 200, 'team A membership read');
    await expectStatus(teamBState, 200, 'team B membership read');
    assert.equal(teamAState.data?.team?.id, teamAId);
    assert.equal(teamBState.data?.team?.id, teamBId);

    const xpSeed = await adminRequest(`/rest/v1/profiles?id=in.(${playerA.userId},${playerB.userId})`, { method: 'PATCH', body: { xp: 1000 }, prefer: 'return=minimal' });
    assert.ok([200, 204].includes(xpSeed.status), `could not seed disposable XP balances: ${JSON.stringify(xpSeed.data)}`);

    const createdTournament = await adminRequest('/rest/v1/tournaments?select=id', {
      body: {
        slug: `qaddaha-team-e2e-${randomUUID().slice(0, 10)}`,
        title: 'Disposable Team Tournament API E2E',
        description: 'Local rollback-safe API integration fixture',
        status: 'registration',
        max_players: 2,
        entry_coins: 0,
        entry_xp: 100,
        team_reward_xp: 2500,
        prize_pool: 1000,
        rounds_total: 25,
        difficulty: 'normal',
        created_by: playerA.userId,
        format: 'round_robin',
        competition_mode: 'team_league',
      },
      prefer: 'return=representation',
    });
    assert.ok([200, 201].includes(createdTournament.status), `team tournament fixture create failed: ${JSON.stringify(createdTournament.data)}`);
    tournamentId = createdTournament.data?.[0]?.id;
    assert.ok(tournamentId, 'team tournament fixture returned no id');

    const joinA = await fn('tournament', playerA, { action: 'team_join', tournamentId, teamId: teamAId });
    await expectStatus(joinA, 200, 'team A tournament registration');
    const joinB = await fn('tournament', playerB, { action: 'team_join', tournamentId, teamId: teamBId });
    await expectStatus(joinB, 200, 'team B tournament registration');
    assert.ok(joinA.data?.tournamentTeamId && joinB.data?.tournamentTeamId, 'team registration omitted snapshot ids');
    const afterEntryXp = await adminRequest(`/rest/v1/profiles?id=in.(${playerA.userId},${playerB.userId})&select=id,xp`, { method: 'GET' });
    assert.equal(afterEntryXp.status, 200, `team ticket XP read failed: ${JSON.stringify(afterEntryXp.data)}`);
    const afterEntryXpRows = Array.isArray(afterEntryXp.data)
      ? afterEntryXp.data
      : afterEntryXp.data && typeof afterEntryXp.data === 'object' && typeof afterEntryXp.data.xp === 'number'
        ? [afterEntryXp.data]
        : [];
    assert.equal(afterEntryXpRows.length, 2, `team ticket XP query returned an unexpected shape: ${JSON.stringify(afterEntryXp.data)}`);
    assert.deepEqual(afterEntryXpRows.map((row) => Number(row.xp)).sort((a, b) => a - b), [900, 900],
      'team ticket did not debit 100 XP from each player');

    const forbiddenSchedule = await fn('tournament', outsider, { action: 'generate_team_schedule', tournamentId });
    await expectStatus(forbiddenSchedule, 403, 'non-team-member cannot generate team schedule');

    const generated = await fn('tournament', playerA, { action: 'generate_team_schedule', tournamentId });
    await expectStatus(generated, 200, 'team schedule generation');
    assert.equal(generated.data?.generated, 1, 'two-team league must create exactly one fixture');

    const tournamentRead = await fn('tournament', playerA, { action: 'get', tournamentId });
    await expectStatus(tournamentRead, 200, 'team tournament detail');
    const fixture = (tournamentRead.data?.matches ?? [])[0];
    assert.ok(fixture?.id, 'generated tournament fixture is missing');

    const started = await fn('tournament', playerA, { action: 'start_team_match', tournamentMatchId: fixture.id });
    await expectStatus(started, 200, 'team tournament match start');
    matchId = started.data?.matchId;
    assert.ok(matchId, 'team tournament match start returned no match id');
    assert.equal(started.data?.totalRounds, 25, 'team tournament must expose 25 questions');
    const startRetry = await fn('tournament', playerA, { action: 'start_team_match', tournamentMatchId: fixture.id });
    await expectStatus(startRetry, 200, 'team tournament match start retry');
    assert.equal(startRetry.data?.matchId, matchId, 'team tournament match retry created a second match');
    assert.equal(startRetry.data?.alreadyStarted, true, 'team tournament match retry was not marked idempotent');
    const fixtureRounds = await adminRequest(`/rest/v1/rounds?match_id=eq.${matchId}&select=id,round_number`, { method: 'GET' });
    assert.equal(fixtureRounds.data?.length, 25, 'team tournament fixture must contain 25 questions');
    assert.deepEqual((fixtureRounds.data ?? []).map((row) => row.round_number), Array.from({ length: 25 }, (_, index) => index + 1));

    const scoreA = await adminRequest(`/rest/v1/match_participants?match_id=eq.${matchId}&side=eq.team_a`, {
      method: 'PATCH',
      body: { score: 100 },
      prefer: 'return=minimal',
    });
    const scoreB = await adminRequest(`/rest/v1/match_participants?match_id=eq.${matchId}&side=eq.team_b`, {
      method: 'PATCH',
      body: { score: 25 },
      prefer: 'return=minimal',
    });
    assert.ok([200, 204].includes(scoreA.status), `could not set team A E2E score: ${JSON.stringify(scoreA.data)}`);
    assert.ok([200, 204].includes(scoreB.status), `could not set team B E2E score: ${JSON.stringify(scoreB.data)}`);

    const finishedMatch = await adminRequest(`/rest/v1/matches?id=eq.${matchId}`, {
      method: 'PATCH',
      body: { status: 'MATCH_FINISHED' },
      prefer: 'return=minimal',
    });
    assert.ok([200, 204].includes(finishedMatch.status), `could not finish disposable tournament match: ${JSON.stringify(finishedMatch.data)}`);

    const result = await fn('tournament', playerA, {
      action: 'report_team_result',
      tournamentMatchId: fixture.id,
      winnerTeamId: joinB.data.tournamentTeamId,
      isDraw: true,
    });
    await expectStatus(result, 200, 'team tournament result report');
    assert.equal(result.data?.pending, 0, 'single fixture league did not complete');
    assert.equal(result.data?.isDraw, false, 'server trusted the client draw claim');
    assert.equal(result.data?.teamAScore, 100, 'server did not derive team A score from persisted participants');
    assert.equal(result.data?.teamBScore, 25, 'server did not derive team B score from persisted participants');
    const resultRetry = await fn('tournament', playerA, {
      action: 'report_team_result',
      tournamentMatchId: fixture.id,
      winnerTeamId: joinA.data.tournamentTeamId,
      isDraw: false,
    });
    await expectStatus(resultRetry, 200, 'team tournament result retry');
    assert.equal(resultRetry.data?.already, true, 'team tournament result retry was not idempotent');

    const winningEntryId = result.data?.winningEntryId;
    assert.ok(
      winningEntryId === joinA.data.tournamentTeamId || winningEntryId === joinB.data.tournamentTeamId,
      'server-derived winner is not one of the registered team entries',
    );
    const losingEntryId = winningEntryId === joinA.data.tournamentTeamId
      ? joinB.data.tournamentTeamId
      : joinA.data.tournamentTeamId;
    const winnerUserId = winningEntryId === joinA.data.tournamentTeamId ? playerA.userId : playerB.userId;
    const loserUserId = winnerUserId === playerA.userId ? playerB.userId : playerA.userId;

    const standings = await fn('tournament', playerA, { action: 'team_standings', tournamentId });
    await expectStatus(standings, 200, 'team tournament standings');
    assert.equal(standings.data?.standings?.find((row) => row.id === winningEntryId)?.points, 3);
    assert.equal(standings.data?.standings?.find((row) => row.id === losingEntryId)?.points, 0);

    const paidXp = await adminRequest(`/rest/v1/profiles?id=in.(${playerA.userId},${playerB.userId})&select=id,xp`, { method: 'GET' });
    assert.equal(paidXp.status, 200, `could not read post-prize XP balances: ${JSON.stringify(paidXp.data)}`);
    const xpByUser = new Map((paidXp.data ?? []).map((row) => [row.id, Number(row.xp)]));
    assert.equal(xpByUser.get(winnerUserId), 3400, 'champion member did not receive the 2500 XP prize');
    assert.equal(xpByUser.get(loserUserId), 900, 'non-champion member received an XP prize');

    const prizeEvents = await adminRequest(`/rest/v1/xp_events?match_id=is.null&source=eq.team_tournament_prize&select=user_id,amount,reference_id`, { method: 'GET' });
    assert.equal(prizeEvents.status, 200, 'could not verify team prize XP ledger');
    const tournamentPrizeEvents = (prizeEvents.data ?? []).filter((row) => String(row.reference_id).startsWith(`${tournamentId}:team:`));
    assert.equal(tournamentPrizeEvents.length, 1, 'team champion prize must be awarded once per member');

    const forbiddenPayout = await fn('tournament', playerA, { action: 'distribute_prizes', tournamentId });
    await expectStatus(forbiddenPayout, 403, 'ordinary participant cannot distribute tournament prizes');

    log('team and team-tournament API E2E passed: auth, membership, registration, schedule, match idempotency, result idempotency, standings and payout authorization', {
      teamAId, teamBId, tournamentId, matchId,
    });
  } finally {
    // Remove the tournament first so its fixture FK no longer blocks disposable match cleanup.
    if (tournamentId) await adminRequest(`/rest/v1/tournaments?id=eq.${tournamentId}`, { method: 'DELETE', prefer: 'return=minimal' }).catch(() => {});
    if (matchId) await adminRequest(`/rest/v1/matches?id=eq.${matchId}`, { method: 'DELETE', prefer: 'return=minimal' }).catch(() => {});
    if (teamAId) await adminRequest(`/rest/v1/teams?id=eq.${teamAId}`, { method: 'DELETE', prefer: 'return=minimal' }).catch(() => {});
    if (teamBId) await adminRequest(`/rest/v1/teams?id=eq.${teamBId}`, { method: 'DELETE', prefer: 'return=minimal' }).catch(() => {});
  }
}

async function main() {
  const playerA = await login(env('QADDAHA_E2E_PLAYER_A_EMAIL'), env('QADDAHA_E2E_PLAYER_A_PASSWORD'), 'playerA');
  const playerB = await login(env('QADDAHA_E2E_PLAYER_B_EMAIL'), env('QADDAHA_E2E_PLAYER_B_PASSWORD'), 'playerB');
  const outsider = await login(env('QADDAHA_E2E_OUTSIDER_EMAIL'), env('QADDAHA_E2E_OUTSIDER_PASSWORD'), 'outsider');
  assert.notEqual(playerA.userId, playerB.userId, 'E2E players must be two distinct users');
  assert.ok(![playerA.userId, playerB.userId].includes(outsider.userId), 'outsider must be a third distinct user');

  let matchId;
  let roomId;
  let finished = false;
  log('authenticated two distinct E2E players', { playerA: playerA.userId, playerB: playerB.userId });

  try {
    // Simultaneous queue entry is the real cross-session race under test.
    const joins = await Promise.all([
      fn('matchmaking', playerA, { action: 'join', difficulty: 'normal', region: 'e2e-staging' }),
      fn('matchmaking', playerB, { action: 'join', difficulty: 'normal', region: 'e2e-staging' }),
    ]);
    for (const [i, result] of joins.entries()) {
      assert.equal(result.status, 200, `player ${i + 1} matchmaking join failed: ${JSON.stringify(result.data)}`);
      assert.ok(['queued', 'matched'].includes(result.data?.status), `unexpected matchmaking state: ${JSON.stringify(result.data)}`);
    }

    const [matchA, matchB] = await Promise.all([pollMatched(playerA), pollMatched(playerB)]);
    assert.equal(matchA, matchB, 'players were not assigned to the same match');
    matchId = matchA;
    log('two-session matchmaking converged on one match', { matchId });

    let state = await pollMatch(playerA, matchId);
    assert.equal(state.mode, '1v1');
    assert.equal(Number(state.totalRounds), 15, 'direct match must start with exactly 15 questions');
    const participantIds = (state.participants ?? []).map((p) => p.userId).filter(Boolean).sort();
    assert.deepEqual(participantIds, [playerA.userId, playerB.userId].sort(), 'match participants do not match the two authenticated users');

    // An unrelated authenticated account must not read this match.
    const denied = await fn('match', outsider, { action: 'get', matchId });
    assert.equal(denied.status, 403, `non-participant read was not denied: ${denied.status}`);
    log('non-participant authorization denied');

    let roundCount = 0;
    // A tied three-group match may add exactly one five-question tiebreak group.
    // Keep the E2E bounded so a broken tiebreak cannot loop indefinitely.
    const maxRounds = Number(state.totalRounds ?? 15) + 5;
    while (roundCount < maxRounds) {
      const starts = await Promise.all([
        fn('match', playerA, { action: 'start_round', matchId }),
        fn('match', playerB, { action: 'start_round', matchId }),
      ]);
      for (const result of starts) assert.equal(result.status, 200, `start_round failed: ${JSON.stringify(result.data)}`);
      state = (await pollMatch(playerA, matchId));
      assert.ok(state.round?.roundId, 'active round has no round id');
      const roundId = state.round.roundId;
      const requestIdA = `e2e-${randomUUID()}`;
      const requestIdB = `e2e-${randomUUID()}`;

      // Keep all 15 base questions and the single five-question tiebreak tied.
      // This explicitly proves that an unresolved tie ends as a draw at question
      // 20 without depending on a particular challenge answer representation.
      const answerA = `e2e-invalid-${randomUUID()}`;
      const answerB = answerA;
      const answers = await Promise.all([
        fn('answer', playerA, { matchId, roundId, requestId: requestIdA, answer: answerA, clientTimestamp: new Date().toISOString() }),
        fn('answer', playerB, { matchId, roundId, requestId: requestIdB, answer: answerB, clientTimestamp: new Date().toISOString() }),
      ]);
      for (const result of answers) assert.equal(result.status, 200, `answer submission failed: ${JSON.stringify(result.data)}`);

      const duplicate = await fn('answer', playerA, {
        matchId, roundId, requestId: requestIdA, answer: 'different-retry-payload',
        clientTimestamp: new Date().toISOString(),
      });
      assert.equal(duplicate.status, 200, `answer retry failed: ${JSON.stringify(duplicate.data)}`);
      assert.equal(duplicate.data?.duplicate, true, 'same player/round retry was not reported as duplicate');

      // Simulate a dropped client request, then recover authoritative state.
      const abortController = new AbortController();
      const interruptedRead = fetch(`${baseUrl}/functions/v1/match`, {
        method: 'POST', signal: abortController.signal,
        headers: { apikey: anonKey, Authorization: `Bearer ${playerA.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'get', matchId }),
      }).catch((error) => ({ aborted: error?.name === 'AbortError' }));
      setTimeout(() => abortController.abort(), 1);
      await interruptedRead;
      const recovered = await pollMatch(playerA, matchId);
      assert.equal(recovered.round?.roundId, roundId, 'reconnect did not recover the authoritative active round');

      roundCount += 1;
      const advanced = await Promise.all([
        fn('match', playerA, { action: 'next_round', matchId }),
        fn('match', playerB, { action: 'next_round', matchId }),
      ]);
      assert.ok(advanced.some((r) => r.status === 200), `no concurrent next_round request succeeded: ${JSON.stringify(advanced.map((r) => r.data))}`);
      const latest = await pollMatch(playerA, matchId);
      if (['MATCH_FINISHED', 'FINAL_RESULT'].includes(latest.status)) {
        state = latest;
        break;
      }
      state = latest;
    }

    state = await pollMatch(playerA, matchId);
    assert.ok(['MATCH_FINISHED', 'FINAL_RESULT'].includes(state.status), `match did not reach final state: ${state.status}`);
    assert.ok(roundCount <= maxRounds, `match exceeded bounded 15+5 round contract: ${roundCount}`);
    assert.equal(roundCount, 20, 'a tied direct match must add exactly one five-question tiebreak group');
    const [settleA, settleB] = await Promise.all([
      fn('match', playerA, { action: 'finish', matchId }),
      fn('match', playerB, { action: 'finish', matchId }),
    ]);
    assert.equal(settleA.status, 200, `first settlement failed: ${JSON.stringify(settleA.data)}`);
    assert.equal(settleB.status, 200, `concurrent settlement failed: ${JSON.stringify(settleB.data)}`);
    const settlementResults = [settleA, settleB].map((result) => result.data?.alreadySettled);
    assert.ok(settlementResults.every((value) => typeof value === 'boolean'),
      `settlement response omitted its idempotency state: ${JSON.stringify(settleA.data)} / ${JSON.stringify(settleB.data)}`);

    const answerXp = await adminRequest(`/rest/v1/xp_events?select=user_id,amount,source,reference_id&match_id=eq.${matchId}&source=eq.direct_match_answer`, { method: 'GET' });
    assert.equal(answerXp.status, 200, `could not verify direct answer XP: ${JSON.stringify(answerXp.data)}`);
    assert.equal((answerXp.data ?? []).filter((row) => row.user_id === playerA.userId || row.user_id === playerB.userId).length, 0, 'a fully tied match with no correct answers must award no answer XP');

    const ledger = await adminRequest(`/rest/v1/wallet_ledger?select=user_id,type,reference_id&reference_id=eq.${matchId}&type=eq.match_reward`, { method: 'GET' });
    assert.equal(ledger.status, 200, `could not verify settlement ledger: ${JSON.stringify(ledger.data)}`);
    const rewardedUsers = (ledger.data ?? []).map((row) => row.user_id).sort();
    assert.deepEqual(rewardedUsers, [playerA.userId, playerB.userId].sort(), 'each human participant must have exactly one match reward ledger row');

    finished = true;
    log('1v1 E2E completed; concurrent settlement produced one ledger award per human', { matchId, rounds: roundCount });
    await runRoomAuthorizationE2E(playerA, playerB, outsider);
    await runDailyPackE2E(playerA);
    await runTeamTournamentApiE2E(playerA, playerB, outsider);
  } finally {
    if (matchId && !finished) {
      // Best-effort cleanup is limited to the two dedicated Staging test users.
      await Promise.allSettled([
        fn('match', playerA, { action: 'abandon', matchId, reason: 'staging_e2e_cleanup' }),
        fn('match', playerB, { action: 'abandon', matchId, reason: 'staging_e2e_cleanup' }),
      ]);
    }
    await Promise.allSettled([
      fn('matchmaking', playerA, { action: 'cancel' }),
      fn('matchmaking', playerB, { action: 'cancel' }),
    ]);
  }
}

main().catch((error) => {
  console.error('[qaddaha-staging-e2e] FAILED:', error?.stack ?? error);
  process.exitCode = 1;
});
