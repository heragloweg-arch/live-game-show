import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const migration = await readFile(
  new URL('../supabase/migrations/20261018030000_atomic_match_round_advance.sql', import.meta.url),
  'utf8'
);
const handler = await readFile(
  new URL('../supabase/functions/match/index.ts', import.meta.url),
  'utf8'
);
const answerHandler = await readFile(
  new URL('../supabase/functions/answer/index.ts', import.meta.url),
  'utf8'
);
const atomicAnswerMigration = await readFile(
  new URL('../supabase/migrations/20261209013722_20261208000001_atomic_answer_round_close.sql', import.meta.url),
  'utf8'
);

test('atomic round migration owns the match and round transition', () => {
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.advance_match_round/);
  assert.match(migration, /FROM public\.matches[\s\S]*FOR UPDATE/);
  assert.match(migration, /FROM public\.rounds[\s\S]*FOR UPDATE/);
  assert.match(migration, /p_expected_round/);
  assert.match(migration, /ROUND_NOT_READY/);
  assert.match(migration, /STALE_ROUND/);
  assert.match(migration, /ai_score_applied BOOLEAN NOT NULL DEFAULT false/);
  assert.match(migration, /REVOKE ALL ON FUNCTION public\.advance_match_round/);
});

test('match Edge Function delegates next_round to the atomic RPC', () => {
  const nextRoundStart = handler.indexOf('async function nextRound(');
  const nextRoundEnd = handler.indexOf('async function finishMatch(', nextRoundStart);
  assert.ok(nextRoundStart >= 0 && nextRoundEnd > nextRoundStart);
  const nextRound = handler.slice(nextRoundStart, nextRoundEnd);
  assert.match(nextRound, /supabase\.rpc\('advance_match_round'/);
  assert.doesNotMatch(nextRound, /\.from\('rounds'\)\.update/);
  assert.match(nextRound, /ROUND_NOT_READY/);
  assert.match(nextRound, /STALE_ROUND/);
});

test('answer Edge Function leaves score ownership inside submit_answer_atomic', () => {
  assert.match(answerHandler, /persistAnswer\(supabase/);
  assert.doesNotMatch(answerHandler, /from\('match_participants'\)[\s\S]*\.update\(/);
  assert.doesNotMatch(answerHandler, /status:\s*'ANSWER_SUBMITTED'/);
});

test('answer acceptance shares the match and round locks with atomic round closure', () => {
  assert.match(atomicAnswerMigration, /CREATE OR REPLACE FUNCTION public\.submit_answer_atomic/);
  assert.match(atomicAnswerMigration, /SECURITY DEFINER[\s\S]*SET search_path = pg_catalog, public, pg_temp/);
  assert.match(atomicAnswerMigration, /FROM public\.matches[\s\S]*FOR UPDATE/);
  assert.match(atomicAnswerMigration, /FROM public\.rounds[\s\S]*FOR UPDATE/);
  assert.match(atomicAnswerMigration, /v_round\.status <> 'active'[\s\S]*v_match\.current_round <> v_round\.round_number/);
  assert.match(atomicAnswerMigration, /p_outcome IS NULL/);
  assert.match(atomicAnswerMigration, /server_end_at[\s\S]*v_outcome := 'timeout'[\s\S]*v_points := 0/);
  assert.match(atomicAnswerMigration, /REVOKE ALL ON FUNCTION public\.submit_answer_atomic[\s\S]*GRANT EXECUTE ON FUNCTION public\.submit_answer_atomic[\s\S]*TO service_role/);
  assert.match(answerHandler, /data\?\.accepted === false/);
  assert.match(answerHandler, /ROUND_CLOSED/);
  const requestIdPath = answerHandler.slice(answerHandler.indexOf('// Idempotency'), answerHandler.indexOf('// Load round + challenge'));
  assert.match(requestIdPath, /\.eq\('match_id', matchId\)/);
  assert.match(requestIdPath, /\.eq\('round_id', roundId\)/);
  assert.match(requestIdPath, /\.eq\('user_id', user\.id\)/);
});

test('finish action refuses to settle an in-progress match', () => {
  const finishStart = handler.indexOf('async function finishMatch(');
  const finishEnd = handler.indexOf('async function completeSoloJourneyLeafWithRetry(', finishStart);
  assert.ok(finishStart >= 0);
  assert.ok(finishEnd > finishStart);
  const finish = handler.slice(finishStart, finishEnd);
  assert.match(finish, /MATCH_NOT_READY/);
  assert.match(finish, /MATCH_FINISHED/);
  assert.match(finish, /FINAL_RESULT/);
  assert.match(finish, /loadSettlementRewards\(supabase, matchId, String\(state\?\.mode \?\? 'solo'\), settled, state\)/);
  assert.match(handler, /async function loadSettlementRewards/);
  assert.match(handler, /direct_match_answer/);
  assert.match(handler, /match_reward/);
  assert.match(finish, /alreadySettled: !!settled\.already/);
  assert.match(handler, /if \(profileError \|\| !prof\) \{[\s\S]*continue;/);
});

const soloMigration = await readFile(
  new URL('../supabase/migrations/20261023050000_solo_journey_server_progress.sql', import.meta.url),
  'utf8'
);
const soloLeafContract = await readFile(
  new URL('../supabase/migrations/20261128000002_solo_ten_by_ten_five_question_contract.sql', import.meta.url),
  'utf8'
);
const matchApi = await readFile(
  new URL('../src/services/api/matchApi.ts', import.meta.url),
  'utf8'
);
const soloSearchPathMigration = await readFile(
  new URL('../supabase/migrations/20261209013732_20261208000002_harden_solo_progress_search_path.sql', import.meta.url),
  'utf8'
);

test('Solo journey progress is server-authoritative and idempotent', () => {
  assert.match(soloMigration, /CREATE TABLE IF NOT EXISTS public\.solo_journey_progress/);
  assert.match(soloMigration, /PRIMARY KEY \(user_id, branch_number, leaf_number\)/);
  assert.match(soloMigration, /CREATE POLICY solo_journey_progress_select_own/);
  assert.match(soloMigration, /ON CONFLICT \(user_id, branch_number, leaf_number\) DO NOTHING/);
  assert.match(soloMigration, /complete_solo_journey_leaf/);
  assert.match(soloMigration, /REVOKE ALL ON FUNCTION public\.complete_solo_journey_leaf/);
  assert.match(soloSearchPathMigration, /ALTER FUNCTION public\.complete_solo_journey_leaf[\s\S]*SET search_path = 'pg_catalog, public, pg_temp'/);
});

test('Solo match carries the journey stage and records it after settlement', () => {
  assert.match(handler, /case 'solo_progress'/);
  assert.match(handler, /journeyBranch/);
  assert.match(handler, /journeyLeaf/);
  assert.match(handler, /JOURNEY_STAGE_LOCKED/);
  assert.match(handler, /complete_solo_journey_leaf/);
  assert.match(handler, /completeSoloJourneyLeafWithRetry/);
  assert.match(handler, /JOURNEY_PROGRESS_UNAVAILABLE/);
  assert.match(handler, /attempt < 2/);
  assert.match(matchApi, /error\.code !== 'JOURNEY_PROGRESS_UNAVAILABLE'/);
  assert.match(matchApi, /setTimeout\(resolve, 300\)/);
});

test('Solo leaves use five questions and require four correct answers', () => {
  assert.match(soloLeafContract, /FOR v_round IN 1\.\.5 LOOP/);
  assert.match(soloLeafContract, /total_rounds[^\n]*5/);
  assert.match(soloLeafContract, /generate_series\(1, 5\)/);
  assert.match(soloLeafContract, /count\(\*\)[\s\S]*outcome = 'correct'[\s\S]*< 4/);
  assert.match(soloLeafContract, /'requiredCorrect', 4/);
  assert.match(soloLeafContract, /'leafQuestions', 5/);
});
