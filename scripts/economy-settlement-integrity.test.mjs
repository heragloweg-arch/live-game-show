import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (path) => readFileSync(path, 'utf8');
const settlement = read('supabase/migrations/20261225195156_atomic_match_settlement_ledger_integrity.sql');
const lockOrderMigration = read('supabase/migrations/20261227110315_settlement_reward_lock_order.sql');
const match = read('supabase/functions/match/index.ts');
const economy = read('supabase/functions/economy/index.ts');

test('Match settlement is not short-circuited merely because the final round closed', () => {
  assert.match(settlement, /NOT EXISTS \([\s\S]*public\.xp_events/);
  assert.match(settlement, /public\.wallet_ledger/);
  assert.match(settlement, /v_ledger_exists/);
  assert.match(settlement, /match_reward:/);
  assert.match(settlement, /MATCH_NOT_READY/);
});

test('XP and wallet rewards have independent durable idempotency markers', () => {
  assert.match(settlement, /INSERT INTO public\.xp_events/);
  assert.match(settlement, /SELECT EXISTS \([\s\S]*wallet_ledger[\s\S]*\) INTO v_ledger_exists/);
  assert.match(settlement, /IF NOT COALESCE\(v_ledger_exists, false\) THEN/);
  assert.doesNotMatch(settlement, /EXCEPTION WHEN OTHERS THEN NULL/);
});

test('Match settlement and reward claim stay server-authoritative', () => {
  assert.match(match, /supabase\.rpc\('settle_match'/);
  assert.match(economy, /supabase\.rpc\('claim_match_reward_atomic'/);
  assert.match(settlement, /REVOKE ALL ON FUNCTION public\.settle_match\(UUID\) FROM PUBLIC, anon, authenticated/);
  assert.match(settlement, /GRANT EXECUTE ON FUNCTION public\.settle_match\(UUID\) TO service_role/);
});

test('Settlement acquires the shared reward lock before its first profile mutation', () => {
  assert.match(lockOrderMigration, /pg_advisory_xact_lock\([\s\S]*match_reward:/);
  assert.match(lockOrderMigration, /v_definition := replace\(v_definition, v_loop_marker, v_loop_marker \|\| v_lock_statement\)/);
  assert.match(lockOrderMigration, /Reward lock must precede every profile mutation/);
  assert.doesNotMatch(lockOrderMigration, /UPDATE public\.profiles SET[\s\S]*match_reward:/);
});
