import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (path) => readFileSync(path, 'utf8');
const matchmaking = read('supabase/functions/matchmaking/index.ts');
const match = read('supabase/functions/match/index.ts');
const room = read('supabase/functions/room/index.ts');
const roomScreen = read('src/screens/room/RoomScreen.tsx');
const tournament = read('supabase/functions/tournament/index.ts');
const team = read('supabase/functions/team/index.ts');
const teamJoinAtomic = read('supabase/migrations/20261211145934_20261211000001_atomic_team_join.sql');
const teamLifecycle = read('supabase/migrations/20261227235000_team_lifecycle_integrity.sql');
const teamLifecycleSqlTest = read('supabase/tests/team_lifecycle_integrity.sql');
const teamTournamentRuntime = read('supabase/migrations/20261227242000_team_tournament_runtime_integrity.sql');
const teamTournamentSqlTest = read('supabase/tests/team_tournament_runtime.sql');
const competitiveUpgrade = read('supabase/migrations/20261230160824_20261230160824_20261230170000_competitive_formats_xp_and_team_voting.sql');
const matchScreen = read('src/screens/match/MatchScreen.tsx');
const answerHandler = read('supabase/functions/answer/index.ts');
const tournamentBracketClaim = read('supabase/migrations/20261211145953_20261211000002_atomic_tournament_bracket_claim.sql');
const rateLimitCleanupMigration = read('supabase/migrations/20261211150005_20261211000003_rate_limit_cleanup_and_definer_search_path.sql');
const historicalRateLimitMigration = read('supabase/migrations/20261019050000_account_deletion_rate_limits.sql');
const migration = read('supabase/migrations/20261026000003_team_tournament_league.sql');
const aiFallbackMigration = read('supabase/migrations/20261027131128_atomic_matchmaking_ai_fallback.sql');
const flagReconcile = read('supabase/migrations/20261026000004_reconcile_flag_content_seed.sql');
const server = read('scripts/static-server.mjs');

 test('Quick Match AI fallback is an explicit server participant and never a timeout-only path', () => {
  assert.match(matchmaking, /create_matchmaking_ai_fallback_atomic/);
  assert.match(matchmaking, /fallbackAi:\s*true/);
  assert.match(match, /is_ai/);
  assert.match(match, /AI_ACCURACY/);
  assert.match(match, /p_ai_score_delta/);
  assert.match(aiFallbackMigration, /is_ai, ai_difficulty/);
  assert.match(aiFallbackMigration, /خصم الكمبيوتر/);
});

test('Room reveal and answer security remain server-authoritative', () => {
  assert.match(room, /action === 'reveal'/);
  assert.match(room, /status.*revealed/);
  assert.match(room, /roomChallengeSecurity/);
  assert.match(room, /status.*active/);
});

test('Room polling fallback refreshes room status as well as participants', () => {
  assert.match(roomScreen, /Promise\.allSettled\(\[\s*getRoom\(activeRoomId\),\s*listParticipants\(activeRoomId\)/);
  assert.match(roomScreen, /roomResult\.status === 'fulfilled'\) setRoom/);
  assert.match(roomScreen, /participantResult\.status === 'fulfilled'\) setMembers/);
});

test('Team league supports ten-member rosters, XP tickets, fixtures and idempotent XP prizes', () => {
  assert.match(competitiveUpgrade, /teams_max_members_check CHECK \(max_members BETWEEN 1 AND 10\)/);
  assert.match(competitiveUpgrade, /entry_xp INTEGER NOT NULL DEFAULT 500/);
  assert.match(competitiveUpgrade, /team_reward_xp INTEGER NOT NULL DEFAULT 3000/);
  assert.match(migration, /join_tournament_team_atomic/);
  assert.match(migration, /generate_team_round_robin/);
  assert.match(migration, /start_tournament_team_match/);
  assert.match(migration, /report_tournament_team_result/);
  assert.match(migration, /distribute_team_tournament_prizes/);
  assert.match(migration, /prizes_distributed/);
  assert.match(tournament, /action === 'team_join'/);
  assert.match(tournament, /action === 'start_team_match'/);
  assert.match(team, /Math\.min\(10/);
  assert.match(competitiveUpgrade, /join_tournament_team_atomic/);
  assert.match(competitiveUpgrade, /team_round_results/);
  assert.match(competitiveUpgrade, /capture_team_round_votes/);
});

test('Competitive formats use 15+5 direct and 25+5 team questions, 15-second timers and no aids', () => {
  assert.match(match, /const TOTAL_ROUNDS = 15/);
  assert.match(match, /current_round === 15/);
  assert.match(competitiveUpgrade, /generate_series\(1, 15\)/);
  assert.match(competitiveUpgrade, /generate_series\(1, 25\)/);
  assert.match(competitiveUpgrade, /prepare_team_tiebreak_atomic/);
  assert.match(match, /prepare_team_tiebreak_atomic/);
  assert.match(teamTournamentSqlTest, /TEAM_TIEBREAK_NOT_CREATED_OR_NOT_BOUNDED/);
  assert.match(competitiveUpgrade, /THEN 15000 ELSE COALESCE/);
  assert.match(answerHandler, /LIFELINE_DISABLED_FOR_COMPETITIVE_MATCH/);
  assert.match(matchScreen, /match\.mode !== '1v1' && match\.mode !== 'team'/);
  assert.match(matchScreen, /٣ مجموعات × ٥ أسئلة/);
});

test('Team invite joins lock the account and target team atomically', () => {
  assert.match(teamJoinAtomic, /CREATE OR REPLACE FUNCTION public\.join_team_atomic/);
  assert.match(teamJoinAtomic, /SET search_path = pg_catalog, pg_temp/);
  assert.match(teamJoinAtomic, /FROM public\.profiles WHERE id = p_user_id FOR UPDATE/);
  assert.match(teamJoinAtomic, /FROM public\.teams[\s\S]*FOR UPDATE/);
  assert.match(teamJoinAtomic, /TEAM_FULL/);
  assert.match(teamJoinAtomic, /DELETE FROM public\.team_members WHERE user_id = p_user_id/);
  assert.match(teamJoinAtomic, /WHERE user_id = p_user_id AND team_id <> v_team\.id/);
  assert.match(team, /supabase\.rpc\('join_team_atomic'/);
  assert.doesNotMatch(team, /const \{ count \} = await supabase\.from\('team_members'/);
});

test('Team lifecycle is atomic, single-team, and locked during active competitions', () => {
  assert.match(teamLifecycle, /CREATE UNIQUE INDEX IF NOT EXISTS team_members_one_team_per_user_idx/);
  assert.match(teamLifecycle, /CREATE UNIQUE INDEX IF NOT EXISTS teams_one_owned_team_per_user_idx/);
  assert.match(teamLifecycle, /CREATE OR REPLACE FUNCTION public\.create_team_atomic/);
  assert.match(teamLifecycle, /CREATE OR REPLACE FUNCTION public\.leave_team_atomic/);
  assert.match(teamLifecycle, /CREATE OR REPLACE FUNCTION public\.set_team_capacity_atomic/);
  assert.match(teamLifecycle, /CREATE OR REPLACE FUNCTION private\.team_leave_locked/);
  assert.match(teamLifecycle, /owner_transferred/);
  assert.match(teamLifecycle, /TEAM_CAPACITY_BELOW_ROSTER/);
  assert.match(teamLifecycle, /TEAM_TOURNAMENT_LOCKED/);
  assert.match(teamLifecycle, /TEAM_MATCH_ACTIVE/);
  assert.match(teamLifecycle, /TEAM_SIZE_MISMATCH/);
  assert.match(teamLifecycle, /qaddaha:team-membership/);
  assert.match(teamLifecycle, /CREATE TRIGGER trg_guard_team_match_queue_tournament/);
  assert.match(teamLifecycle, /CREATE TRIGGER trg_guard_tournament_team_registration/);
  assert.match(teamLifecycle, /CREATE OR REPLACE FUNCTION public\.queue_team_match_atomic/);
  assert.match(teamLifecycle, /CREATE OR REPLACE FUNCTION public\.join_tournament_team_atomic/);

  assert.match(team, /supabase\.rpc\('create_team_atomic'/);
  assert.match(team, /supabase\.rpc\('leave_team_atomic'/);
  assert.match(team, /supabase\.rpc\('set_team_capacity_atomic'/);
  assert.match(team, /supabase\.rpc\('join_team_atomic'/);
  assert.match(team, /supabase\.rpc\('join_team_pickup_atomic'/);
  assert.match(team, /queue\.status === 'matched'/);
  assert.match(team, /\.eq\('status', 'queued'\)/);
  assert.doesNotMatch(team, /from\('teams'\)\.insert/);
  assert.doesNotMatch(team, /from\('teams'\)\.update/);
  assert.doesNotMatch(team, /from\('team_members'\)\.delete/);

  assert.match(teamLifecycleSqlTest, /TEAM_OWNER_TRANSFER_FAILED/);
  assert.match(teamLifecycleSqlTest, /TEAM_TOURNAMENT_LOCKED/);
  assert.match(teamLifecycleSqlTest, /TEAM_MATCH_ACTIVE/);
  assert.match(teamLifecycleSqlTest, /TEAM_SIZE_MISMATCH/);
  assert.match(teamLifecycleSqlTest, /ONE_TEAM_PER_USER_INVARIANT_FAILED/);
});

test('Team league schedule, match, result and prize settlement are retry-safe', () => {
  assert.match(teamTournamentRuntime, /alreadyGenerated/);
  assert.match(teamTournamentRuntime, /TOURNAMENT_FIXTURE_INTEGRITY_ERROR/);
  assert.match(teamTournamentRuntime, /v_team_size := v_entry_a\.member_count/);
  assert.match(teamTournamentRuntime, /TEAM_ROSTER_SNAPSHOT_INVALID/);
  assert.match(teamTournamentRuntime, /DRAW_WINNER_CONFLICT/);
  assert.match(teamTournamentRuntime, /WINNER_TEAM_REQUIRED/);
  assert.match(teamTournamentRuntime, /CHAMPION_TEAM_NOT_IN_TOURNAMENT/);
  assert.match(teamTournamentRuntime, /prizes_distributed = TRUE/);
  assert.match(competitiveUpgrade, /team_reward_xp/);
  assert.match(competitiveUpgrade, /PERFORM public\.distribute_team_tournament_prizes/);
  assert.match(competitiveUpgrade, /generate_series\(1, 25\)/);

  assert.match(teamTournamentSqlTest, /TEAM_ROUND_ROBIN_RETRY_NOT_IDEMPOTENT/);
  assert.match(teamTournamentSqlTest, /TEAM_TOURNAMENT_MATCH_RETRY_NOT_IDEMPOTENT/);
  assert.match(teamTournamentSqlTest, /TEAM_TOURNAMENT_RESULT_RETRY_NOT_IDEMPOTENT/);
  assert.match(teamTournamentSqlTest, /TEAM_TOURNAMENT_PRIZE_RETRY_NOT_IDEMPOTENT/);
  assert.match(teamTournamentSqlTest, /TEAM_TOURNAMENT_XP_TICKET_NOT_DEBITED_FOR_ALL_TEN_MEMBERS/);
  assert.match(teamTournamentSqlTest, /TEAM_TOURNAMENT_XP_PRIZE_NOT_GRANTED_TO_ALL_TEN_CHAMPIONS/);
  assert.match(teamTournamentSqlTest, /TEAM_PLURALITY_VOTE_SETTLEMENT_FAILED/);
});

test('Public tournament details never expose private team invite codes', () => {
  const detailBlock = tournament.slice(tournament.indexOf("if (action === 'get')"), tournament.indexOf("if (action === 'team_join')"));
  assert.ok(detailBlock.includes(".select('*, team:teams(id, name)')"));
  assert.doesNotMatch(detailBlock, /invite_code/);
});

test('Tournament bracket generation has a serialized claim', () => {
  assert.match(tournamentBracketClaim, /CREATE OR REPLACE FUNCTION public\.claim_tournament_bracket_generation/);
  assert.match(tournamentBracketClaim, /SET search_path = pg_catalog, pg_temp/);
  assert.match(tournamentBracketClaim, /FROM public\.tournaments WHERE id = p_tournament_id FOR UPDATE/);
  assert.match(tournamentBracketClaim, /v_matches > 0/);
  assert.match(tournamentBracketClaim, /SET status = 'active'/);
  assert.match(tournamentBracketClaim, /CREATE OR REPLACE FUNCTION public\.release_tournament_bracket_generation/);
  assert.match(tournamentBracketClaim, /status NOT IN \('pending', 'completed'\)/);
  assert.match(tournament, /supabase\.rpc\('claim_tournament_bracket_generation'/);
  assert.match(tournament, /supabase\.rpc\('release_tournament_bracket_generation'/);
  assert.match(tournament, /BRACKET_MATCH_COUNT_MISMATCH/);
  assert.match(tournament, /supabase\.rpc\('update_tournament_entry_seeds_batch'/);
  assert.match(tournament, /chunkTournamentRows\(bracketRows\)/);
  assert.match(tournament, /\.from\('tournament_matches'\)\.insert\(batch\)/);
  assert.doesNotMatch(tournament, /tryAdvanceWinner/);
});

test('Rate-limit cleanup and definer search-path hardening use an additive migration', () => {
  assert.doesNotMatch(historicalRateLimitMigration, /cleanup_rate_limit_buckets/);
  assert.match(rateLimitCleanupMigration, /CREATE OR REPLACE FUNCTION public\.cleanup_rate_limit_buckets/);
  assert.match(rateLimitCleanupMigration, /DEFAULT 172800/);
  assert.match(rateLimitCleanupMigration, /ALTER FUNCTION public\.consume_rate_limit_atomic[\s\S]*SET search_path = pg_catalog, pg_temp/);
  assert.match(rateLimitCleanupMigration, /ALTER FUNCTION public\.delete_account_data_atomic[\s\S]*SET search_path = pg_catalog, pg_temp/);
  assert.match(rateLimitCleanupMigration, /GRANT EXECUTE ON FUNCTION public\.cleanup_rate_limit_buckets\(INT\) TO service_role/);
});

test('Readiness exposes the exact qaddaha service and deployed build commit', () => {
  assert.match(server, /service: 'qaddaha-web'/);
  assert.match(server, /readFile\(join\(root, 'build-info\.json'/);
  assert.match(server, /commit: buildInfo\.commit/);
  assert.match(server, /Boolean\(buildInfo\?\.commit\)/);
});

test('Flag content has an idempotent reconciliation seed and stays inactive pending review', () => {
  assert.match(flagReconcile, /Reconcile flag identification seed rows/);
  assert.equal([...flagReconcile.matchAll(/asset_path\) VALUES/g)].length, 12);
  assert.match(flagReconcile, /active=false/);
  assert.match(flagReconcile, /qa_status='needs_review'/);
});
