import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const migration = await readFile(
  new URL('../supabase/migrations/20261227224500_weekly_journey_milestones.sql', import.meta.url),
  'utf8',
);
const sqlTest = await readFile(
  new URL('../supabase/tests/weekly_journey_milestones.sql', import.meta.url),
  'utf8',
);
const economy = await readFile(
  new URL('../supabase/functions/economy/index.ts', import.meta.url),
  'utf8',
);
const api = await readFile(
  new URL('../src/services/daily/weeklyJourneyApi.ts', import.meta.url),
  'utf8',
);
const screen = await readFile(
  new URL('../src/screens/play/DailyChallengeScreen.tsx', import.meta.url),
  'utf8',
);

test('weekly progress counts only fully completed three-slot packs in the MENA Monday-Sunday week', () => {
  assert.match(migration, /date_trunc\('week'/);
  assert.match(migration, /Asia\/Riyadh/);
  assert.match(migration, /HAVING count\(DISTINCT completion\.slot_id\) >= 3/);
  assert.match(migration, /generate_series\(v_week_start, v_week_end/);
  assert.match(migration, /'completedSlots'/);
  assert.match(migration, /'complete'/);
  assert.doesNotMatch(migration, /daily_pack_claims AS claim/);
});

test('3, 5, and 7 day rewards are configurable and server-owned', () => {
  assert.match(migration, /weekly_journey_milestone_config/);
  assert.match(migration, /\(3, 40, 50, TRUE\)/);
  assert.match(migration, /\(5, 80, 100, TRUE\)/);
  assert.match(migration, /\(7, 150, 200, TRUE\)/);
  assert.match(migration, /weekly_journey_claims_user_week_milestone_key/);
  assert.match(migration, /qaddaha:weekly-journey:/);
  assert.match(migration, /INSERT INTO public\.wallet_ledger/);
  assert.match(migration, /INSERT INTO public\.xp_events/);
  assert.match(migration, /ON CONFLICT \(user_id, week_start, milestone_days\) DO NOTHING/);
});

test('Daily streak advances only when the third unique slot is committed and never on duplicate retries', () => {
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.complete_daily_pack_slot_atomic/);
  assert.match(migration, /ON CONFLICT\(user_id, slot_id\) DO NOTHING/);
  assert.match(migration, /IF v_count >= 3 THEN/);
  assert.match(migration, /qaddaha:daily-streak:/);
  assert.match(migration, /v_previous_day = v_pack\.pack_date - 1/);
  assert.match(migration, /older pack must never roll the current streak back/);
  assert.match(sqlTest, /DAILY_STREAK_PERSISTENCE_FAILED/);
  assert.match(sqlTest, /DAILY_SLOT_RETRY_WAS_NOT_IDEMPOTENT/);
});

test('weekly reward RPCs are private to the authenticated Edge service role', () => {
  assert.match(migration, /REVOKE ALL ON FUNCTION public\.get_weekly_journey_state\(UUID\)[\s\S]*FROM PUBLIC, anon, authenticated/);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.get_weekly_journey_state\(UUID\) TO service_role/);
  assert.match(migration, /REVOKE ALL ON FUNCTION public\.claim_weekly_journey_reward\(UUID, SMALLINT\)[\s\S]*FROM PUBLIC, anon, authenticated/);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.claim_weekly_journey_reward\(UUID, SMALLINT\) TO service_role/);
  assert.match(migration, /REVOKE ALL ON FUNCTION private\.claim_weekly_journey_reward_for_date[\s\S]*FROM PUBLIC, anon, authenticated, service_role/);
  assert.match(sqlTest, /WEEKLY_JOURNEY_FUNCTION_PRIVILEGES_INVALID/);
  assert.match(sqlTest, /WEEKLY_JOURNEY_SERVER_TABLES_MUST_NOT_HAVE_CLIENT_POLICIES/);
});

test('economy Edge Function derives the caller from the verified session and exposes claim actions', () => {
  assert.match(economy, /action === 'weekly_journey'/);
  assert.match(economy, /get_weekly_journey_state/);
  assert.match(economy, /action === 'weekly_journey_claim'/);
  assert.match(economy, /claim_weekly_journey_reward/);
  assert.match(economy, /p_user_id: user\.id/);
  assert.match(economy, /\[3, 5, 7\]\.includes\(milestoneDays\)/);
  assert.doesNotMatch(economy, /Date\.now\(\) \+ 3 \* 60 \* 60 \* 1000/);
});

test('weekly journey client validates server response and supports idempotent reward claims', () => {
  assert.match(api, /WeeklyJourneyMilestone/);
  assert.match(api, /getWeeklyJourney/);
  assert.match(api, /claimWeeklyJourneyReward/);
  assert.match(api, /milestones/);
  assert.match(api, /alreadyClaimed/);
});

test('Daily screen renders the 7-day progress and claimable 3/5/7-day milestones', () => {
  assert.match(screen, /getWeeklyJourney/);
  assert.match(screen, /claimWeeklyJourneyReward/);
  assert.match(screen, /رحلة الأسبوع/);
  assert.match(screen, /weekly\.days\.map/);
  assert.match(screen, /weekly\.milestones\.map/);
  assert.match(screen, /استلام/);
});
