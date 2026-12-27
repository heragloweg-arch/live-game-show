import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const migration = await readFile(
  new URL('../supabase/migrations/20261027131351_harden_daily_rpc_contract.sql', import.meta.url),
  'utf8'
);
const openPackMigration = await readFile(
  new URL('../supabase/migrations/20261027131748_harden_open_daily_pack.sql', import.meta.url),
  'utf8'
);
const accountDeleteMigration = await readFile(
  new URL('../supabase/migrations/20261027131959_account_deletion_tournament_refs.sql', import.meta.url),
  'utf8'
);

test('Daily challenge completion validates the exact server-owned date and challenge', () => {
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.complete_daily_atomic/);
  assert.match(migration, /challenge_date\s*=\s*p_day AND challenge_id\s*=\s*p_challenge_id/);
  assert.match(migration, /DAILY_CHALLENGE_MISMATCH/);
  assert.match(migration, /active\s*=\s*true AND qa_status\s*=\s*'approved'/);
  assert.match(migration, /DAILY_CHALLENGE_NOT_PLAYABLE/);
  assert.match(migration, /v_daily\.bonus_coins/);
  assert.match(migration, /v_daily\.bonus_xp/);
  assert.doesNotMatch(migration, /EXCEPTION WHEN OTHERS THEN NULL/);
});

test('Daily pack completion verifies slot-to-pack ownership and serializes rewards', () => {
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.complete_daily_pack_slot_atomic/);
  assert.match(migration, /WHERE id=p_slot_id AND pack_id=p_pack_id/);
  assert.match(migration, /DAILY_PACK_SLOT_MISMATCH/);
  assert.match(migration, /qaddaha:daily-pack:/);
  assert.match(migration, /ON CONFLICT\(user_id,pack_id\) DO NOTHING/);
  assert.match(migration, /INSERT INTO public\.wallet_ledger/);
  assert.match(migration, /REVOKE ALL ON FUNCTION public\.complete_daily_pack_slot_atomic[\s\S]*FROM PUBLIC,\s*anon,\s*authenticated/);
});

test('Daily pack read RPC returns only playable slots and fails closed on incomplete packs', () => {
  assert.match(openPackMigration, /CREATE OR REPLACE FUNCTION public\.open_daily_pack/);
  assert.match(openPackMigration, /c\.active=true AND c\.qa_status='approved'/);
  assert.match(openPackMigration, /DAILY_PACK_NOT_PLAYABLE/);
  assert.match(openPackMigration, /v_slot_count\s*<\s*3/);
  assert.match(openPackMigration, /REVOKE ALL ON FUNCTION public\.open_daily_pack[\s\S]*FROM PUBLIC,anon,authenticated/);
});

test('Account deletion clears NO ACTION tournament-team references before owner team cascade', () => {
  assert.match(accountDeleteMigration, /CREATE OR REPLACE FUNCTION public\.delete_account_data_atomic/);
  assert.match(accountDeleteMigration, /UPDATE public\.tournament_matches tm SET team_a_id=NULL/);
  assert.match(accountDeleteMigration, /UPDATE public\.tournament_matches tm SET team_b_id=NULL/);
  assert.match(accountDeleteMigration, /UPDATE public\.tournament_matches tm SET winning_team_id=NULL/);
  assert.match(accountDeleteMigration, /DELETE FROM public\.profiles WHERE id=p_user_id/);
  assert.match(accountDeleteMigration, /REVOKE ALL ON FUNCTION public\.delete_account_data_atomic[\s\S]*FROM PUBLIC,anon,authenticated/);
});

const releaseAndHintsMigration = await readFile(
  new URL('../supabase/migrations/20261227185708_20261227190000_daily_content_release_and_hints.sql', import.meta.url),
  'utf8'
);
const dailyFunction = await readFile(
  new URL('../supabase/functions/daily/index.ts', import.meta.url),
  'utf8'
);
const dailyScreen = await readFile(
  new URL('../src/screens/play/DailyChallengeScreen.tsx', import.meta.url),
  'utf8'
);

test('Human-reviewed bank release preserves only playable approved answers and five-question sheets', () => {
  assert.match(releaseAndHintsMigration, /v_approved <> 910/);
  assert.match(releaseAndHintsMigration, /approve_challenge_content/);
  assert.match(releaseAndHintsMigration, /UPDATE public\.solo_leaf_challenges[\s\S]*stage_number = 74[\s\S]*round_number = 4/);
  assert.match(releaseAndHintsMigration, /v_rows <> 500 OR v_stages <> 100/);
  assert.match(releaseAndHintsMigration, /v_bad_stages <> 0/);
  assert.match(releaseAndHintsMigration, /v_missing_answers <> 0/);
  assert.match(releaseAndHintsMigration, /v_duplicate_prompts <> 0/);
});

test('Solo runtime loads the immutable five-question paper assigned to each stage', () => {
  assert.match(releaseAndHintsMigration, /CREATE OR REPLACE FUNCTION public\.create_solo_match_atomic/);
  assert.match(releaseAndHintsMigration, /FROM public\.solo_leaf_challenges sl[\s\S]*sl\.stage_number = v_stage[\s\S]*sl\.round_number = v_round/);
  assert.match(releaseAndHintsMigration, /v_plan := array_append\(v_plan, v_actual_difficulty\)/);
  assert.match(dailyFunction, /ensure_daily_pack_atomic/);
});

test('Daily pack is fixed to three unique, reviewed questions with server-only answer keys', () => {
  assert.match(releaseAndHintsMigration, /CREATE OR REPLACE FUNCTION public\.ensure_daily_pack_atomic/);
  assert.match(releaseAndHintsMigration, /LIMIT 3/);
  assert.match(releaseAndHintsMigration, /DAILY_PACK_NOT_PLAYABLE/);
  assert.match(releaseAndHintsMigration, /'maxLength', c\.max_length/);
  assert.doesNotMatch(releaseAndHintsMigration, /'accepted_answer'\s*,\s*a\.accepted_answer/);
  assert.match(dailyFunction, /ensure_daily_pack_atomic/);
  assert.match(dailyFunction, /opened\.slots\.length !== 3/);
});

test('Daily help reveals the ordered first letter free and gates the second behind AdMob SSV', () => {
  assert.match(releaseAndHintsMigration, /CREATE OR REPLACE FUNCTION public\.daily_pack_hint_atomic/);
  assert.match(releaseAndHintsMigration, /'requires_ad'/);
  assert.match(releaseAndHintsMigration, /CREATE OR REPLACE FUNCTION public\.prepare_daily_hint_ad_ssv_atomic/);
  assert.match(releaseAndHintsMigration, /daily_slot_id/);
  assert.match(releaseAndHintsMigration, /DAILY_HINT_SSV_STATE_MISMATCH/);
  assert.match(dailyFunction, /action === 'hint_state' \|\| action === 'reveal_hint'/);
  assert.match(dailyScreen, /showAd\('rewarded_extra_coins'/);
  assert.match(dailyScreen, /إلغاء ومتابعة الإجابة/);
  assert.match(dailyScreen, /showBuiltInHint=\{false\}/);
});
