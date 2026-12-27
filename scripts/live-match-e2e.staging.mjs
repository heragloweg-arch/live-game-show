#!/usr/bin/env node
/**
 * Qaddaha live 1v1 E2E runner.
 *
 * SAFETY: This runner mutates data and settles match rewards. It is deliberately
 * restricted to a separately provisioned Supabase Staging project and
 * dedicated disposable test accounts. It refuses the known production ref.
 *
 * Required:
 *   QADDAHA_STAGING_URL
 *   QADDAHA_STAGING_ANON_KEY
 *   QADDAHA_E2E_PLAYER_A_EMAIL / QADDAHA_E2E_PLAYER_A_PASSWORD
 *   QADDAHA_E2E_PLAYER_B_EMAIL / QADDAHA_E2E_PLAYER_B_PASSWORD
 *   QADDAHA_E2E_OUTSIDER_EMAIL / QADDAHA_E2E_OUTSIDER_PASSWORD (optional)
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
  if (process.env.QADDAHA_E2E_ALLOW_MUTATIONS !== 'YES') {
    throw new Error('Refusing to mutate Staging: set QADDAHA_E2E_ALLOW_MUTATIONS=YES explicitly.');
  }
  const url = new URL(env('QADDAHA_STAGING_URL'));
  if (url.protocol !== 'https:' || !url.hostname.endsWith('.supabase.co')) {
    throw new Error('Staging URL must be an HTTPS Supabase project URL.');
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

async function main() {
  const playerA = await login(env('QADDAHA_E2E_PLAYER_A_EMAIL'), env('QADDAHA_E2E_PLAYER_A_PASSWORD'), 'playerA');
  const playerB = await login(env('QADDAHA_E2E_PLAYER_B_EMAIL'), env('QADDAHA_E2E_PLAYER_B_PASSWORD'), 'playerB');
  assert.notEqual(playerA.userId, playerB.userId, 'E2E players must be two distinct real Staging users');

  let matchId;
  let finished = false;
  log('authenticated two distinct Staging players', { playerA: playerA.userId, playerB: playerB.userId });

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
    const participantIds = (state.participants ?? []).map((p) => p.userId).filter(Boolean).sort();
    assert.deepEqual(participantIds, [playerA.userId, playerB.userId].sort(), 'match participants do not match the two authenticated users');

    // An unrelated authenticated account must not read this match.
    if (process.env.QADDAHA_E2E_OUTSIDER_EMAIL && process.env.QADDAHA_E2E_OUTSIDER_PASSWORD) {
      const outsider = await login(process.env.QADDAHA_E2E_OUTSIDER_EMAIL, env('QADDAHA_E2E_OUTSIDER_PASSWORD'), 'outsider');
      const denied = await fn('match', outsider, { action: 'get', matchId });
      assert.equal(denied.status, 403, `non-participant read was not denied: ${denied.status}`);
      log('non-participant authorization denied');
    }

    let roundCount = 0;
    while (roundCount < Number(state.totalRounds ?? 5)) {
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

      // Wrong-but-valid payload avoids dependence on challenge answer leakage.
      const answers = await Promise.all([
        fn('answer', playerA, { matchId, roundId, requestId: requestIdA, answer: `e2e-invalid-${randomUUID()}`, clientTimestamp: new Date().toISOString() }),
        fn('answer', playerB, { matchId, roundId, requestId: requestIdB, answer: `e2e-invalid-${randomUUID()}`, clientTimestamp: new Date().toISOString() }),
      ]);
      for (const result of answers) assert.equal(result.status, 200, `answer submission failed: ${JSON.stringify(result.data)}`);

      const duplicate = await fn('answer', playerA, {
        matchId, roundId, requestId: requestIdA, answer: 'different-retry-payload',
        clientTimestamp: new Date().toISOString(),
      });
      assert.equal(duplicate.status, 200, `answer retry failed: ${JSON.stringify(duplicate.data)}`);
      assert.equal(duplicate.data?.duplicate, true, 'same player/round retry was not reported as duplicate');

      // Simulate a dropped client request, then recover authoritative state.
      const aborted = new AbortController();
      aborted.abort();
      let abortObserved = false;
      try {
        await fetch(`${baseUrl}/functions/v1/match`, {
          method: 'POST', signal: aborted.signal,
          headers: { apikey: anonKey, Authorization: `Bearer ${playerA.token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'get', matchId }),
        });
      } catch (error) {
        abortObserved = error?.name === 'AbortError';
      }
      assert.equal(abortObserved, true, 'network interruption simulation did not abort');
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
    const [settleA, settleB] = await Promise.all([
      fn('match', playerA, { action: 'finish', matchId }),
      fn('match', playerB, { action: 'finish', matchId }),
    ]);
    assert.equal(settleA.status, 200, `first settlement read failed: ${JSON.stringify(settleA.data)}`);
    assert.equal(settleB.status, 200, `second settlement retry failed: ${JSON.stringify(settleB.data)}`);
    assert.equal(settleB.data?.alreadySettled, true, 'concurrent/repeated settlement did not report idempotent completion');
    finished = true;
    log('1v1 E2E completed; repeated settlement stayed idempotent', { matchId, rounds: roundCount });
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
