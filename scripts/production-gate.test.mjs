import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';

const node = process.execPath;
const run = (script, env) => spawnSync(node, [script], {
  cwd: process.cwd(),
  encoding: 'utf8',
  env: { PATH: process.env.PATH || '', HOME: process.env.HOME || '', ...env },
});
const validStrict = {
  LAUNCH_GATE: 'strict',
  VITE_SUPABASE_URL: 'https://qaddaha.supabase.co',
  VITE_SUPABASE_ANON_KEY: 'test-publishable-value-only',
  GOOGLE_PLAY_PACKAGE_NAME: 'com.qaddaha.challenges',
  GOOGLE_PLAY_SERVICE_ACCOUNT_JSON: JSON.stringify({ client_email: 'play@example.iam.gserviceaccount.com', private_key: 'test-key', project_id: 'qaddaha-test' }),
  GOOGLE_PUBSUB_AUDIENCE: 'https://example.com/google-play-rtdn',
  GOOGLE_PUBSUB_SERVICE_ACCOUNT_EMAIL: 'pubsub@example.iam.gserviceaccount.com',
  VITE_ADS_ENABLED: 'false',
  VITE_ADS_SIMULATE: 'false',
  VITE_ADMOB_TEST: 'true',
  VITE_ALLOW_DEV_BILLING: 'false',
  ALLOW_DEV_BILLING: 'false',
  ALLOW_UNVERIFIED_PLAY_PURCHASES: 'false',
  VITE_ENABLE_LOCAL_DEMO: 'false',
};

test('static gate audits repository deployment configuration', () => {
  const result = run('scripts/verify-launch-config.mjs', { LAUNCH_GATE: 'static' });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /Static launch configuration gate passed/);
});

test('strict gate rejects missing production variables', () => {
  const result = run('scripts/verify-launch-config.mjs', { LAUNCH_GATE: 'strict' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Missing strict production variables/);
});

test('strict gate accepts a complete safe configuration', () => {
  const result = run('scripts/verify-launch-config.mjs', validStrict);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /Strict production launch gate passed/);
});

test('production cannot downgrade strict gate to static', () => {
  const result = run('scripts/verify-launch-config.mjs', { ...validStrict, NODE_ENV: 'production', LAUNCH_GATE: 'static' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /cannot downgrade LAUNCH_GATE/);
});

test('strict gate rejects malformed Google Play service account JSON', () => {
  const result = run('scripts/verify-launch-config.mjs', { ...validStrict, GOOGLE_PLAY_SERVICE_ACCOUNT_JSON: '{"project_id":"missing-fields"}' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /missing required fields/);
});

test('strict gate rejects test or simulated ads when production ads are enabled', () => {
  const result = run('scripts/verify-launch-config.mjs', {
    ...validStrict, VITE_ADS_ENABLED: 'true', VITE_ADS_SIMULATE: 'true', VITE_ADMOB_TEST: 'true',
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /VITE_ADMOB_TEST must be explicitly false/);
});

test('runtime gate rejects missing Supabase configuration in production', () => {
  const result = run('scripts/verify-runtime-config.mjs', { NODE_ENV: 'production', VITE_ENVIRONMENT: 'production' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Missing required production variable/);
});

test('runtime gate accepts valid Supabase configuration and safe flags', () => {
  const result = run('scripts/verify-runtime-config.mjs', {
    NODE_ENV: 'production',
    VITE_SUPABASE_URL: 'https://qaddaha.supabase.co',
    VITE_SUPABASE_ANON_KEY: 'test-publishable-value-only',
    VITE_ALLOW_DEV_BILLING: 'false',
    VITE_ENABLE_LOCAL_DEMO: 'false',
    VITE_ADS_ENABLED: 'false',
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
});

test('runtime gate accepts Railway public Supabase aliases', () => {
  const result = run('scripts/verify-runtime-config.mjs', {
    NODE_ENV: 'production',
    SUPABASE_URL: 'https://qaddaha.supabase.co',
    SUPABASE_ANON_KEY: 'test-publishable-value-only',
    VITE_ALLOW_DEV_BILLING: 'false',
    VITE_ENABLE_LOCAL_DEMO: 'false',
    VITE_ADS_ENABLED: 'false',
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
});

test('runtime gate rejects unsafe billing and simulated ads', () => {
  const result = run('scripts/verify-runtime-config.mjs', {
    NODE_ENV: 'production',
    VITE_SUPABASE_URL: 'https://qaddaha.supabase.co',
    VITE_SUPABASE_ANON_KEY: 'test-publishable-value-only',
    VITE_ALLOW_DEV_BILLING: 'true',
    VITE_ENABLE_LOCAL_DEMO: 'false',
    VITE_ADS_ENABLED: 'true',
    VITE_ADS_SIMULATE: 'true',
    VITE_ADMOB_TEST: 'true',
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /VITE_ALLOW_DEV_BILLING must not be true/);
  assert.match(result.stderr, /VITE_ADMOB_APP_ID must contain a valid production AdMob ID/);
});

test('account deletion and server rate limiting are wired server-side', () => {
  const read = (path) => readFileSync(path, 'utf8');
  const account = read('supabase/functions/account/index.ts');
  const rateLimit = read('supabase/functions/_shared/rateLimit.ts');
  const migration = read('supabase/migrations/20261225134706_resumable_account_deletion.sql');
  const rateMigration = read('supabase/migrations/20261019050000_account_deletion_rate_limits.sql');
  assert.match(account, /prepare_account_deletion/);
  assert.match(account, /auth\.admin\.deleteUser/);
  assert.match(rateLimit, /consume_rate_limit_atomic/);
  assert.match(migration, /delete_account_data_atomic/);
  assert.match(migration, /prepare_account_deletion/);
  assert.match(migration, /cleanup_completed_at/);
  assert.match(rateMigration, /consume_rate_limit_atomic/);
});

test('T1b RLS hardening blocks client writes to authoritative state', () => {
  const rls = readFileSync('supabase/migrations/20261023050001_rls_role_hardening.sql', 'utf8');
  assert.match(rls, /profiles_insert_own/);
  assert.match(rls, /GRANT INSERT \(id, username, display_name\)/);
  assert.match(rls, /GRANT UPDATE \(username, display_name, avatar_url\)/);
  assert.match(rls, /REVOKE INSERT, UPDATE, DELETE ON public\.wallet_ledger/);
  assert.match(rls, /REVOKE INSERT, UPDATE, DELETE ON public\.user_subscriptions/);
  assert.match(rls, /REVOKE INSERT, UPDATE, DELETE ON public\.rooms/);
  assert.match(rls, /GRANT ALL ON public\.matches/);
});

test('Solo UI progress is read from the server-owned progress contract', () => {
  const matchScreen = readFileSync('src/screens/match/MatchScreen.tsx', 'utf8');
  const matchHook = readFileSync('src/hooks/useServerMatch.ts', 'utf8');
  const journey = readFileSync('src/services/game/soloJourneyProgress.ts', 'utf8');
  assert.doesNotMatch(matchScreen, /completeSoloLeaf/);
  assert.doesNotMatch(matchHook, /completeSoloLeaf/);
  assert.match(journey, /server-owned/);
  assert.doesNotMatch(journey, /localStorage|sessionStorage/);
});

test('public deployment metadata is explicit and CORS is not wildcard', () => {
  const cors = readFileSync('supabase/functions/_shared/cors.ts', 'utf8');
  const routes = JSON.parse(readFileSync('public/manus-routes.json', 'utf8'));
  assert.doesNotMatch(cors, /Access-Control-Allow-Origin['"]:\s*['"]\*['"]/);
  assert.doesNotMatch(cors, /isTrustedRailwayOrigin|\\.up\\.railway\\.app\$/);
  assert.match(cors, /live-game-show-production\.up\.railway\.app/);
  assert.doesNotMatch(cors, /live-game-show-production-31045377/);
  assert.ok(Array.isArray(routes.routes) && routes.routes.some((route) => route.path === '/host'));
});

test('content release gate passes the reviewed question bank', () => {
  const result = run('scripts/verify-content-release.mjs', {});
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /968 audited rows/);
});

test('Railway build fingerprint accepts the official Git commit variable', () => {
  const buildInfo = readFileSync('scripts/write-build-info.mjs', 'utf8');
  const dockerfile = readFileSync('Dockerfile', 'utf8');
  const railwayGuide = readFileSync('docs/RAILWAY.md', 'utf8');
  assert.match(buildInfo, /RAILWAY_GIT_COMMIT_SHA/);
  assert.match(buildInfo, /RAILWAY_GIT_COMMIT/);
  assert.match(buildInfo, /GITHUB_SHA/);
  assert.match(buildInfo, /VITE_GIT_COMMIT/);
  assert.match(buildInfo, /CI_COMMIT_SHA/);
  assert.match(buildInfo, /RAILWAY_DEPLOYMENT_ID/);
  assert.match(buildInfo, /gitCommit/);
  assert.match(buildInfo, /contentFingerprint/);
  assert.doesNotMatch(buildInfo, /fingerprintSource.*artifact-content/);
  assert.match(buildInfo, /fingerprintSource/);
  assert.match(dockerfile, /ARG RAILWAY_GIT_COMMIT_SHA/);
  assert.match(dockerfile, /ENV RAILWAY_GIT_COMMIT_SHA=\$RAILWAY_GIT_COMMIT_SHA/);
  assert.match(dockerfile, /ARG RAILWAY_GIT_COMMIT/);
  assert.match(railwayGuide, /VITE_SUPABASE_URL/);
  assert.match(railwayGuide, /RAILWAY_GIT_COMMIT_SHA/);
});

test('runtime config is a synchronous script before the app module', () => {
  const html = readFileSync('index.html', 'utf8');
  const runtimeIndex = html.indexOf('src="/env-config.js"');
  const appIndex = html.indexOf('src="/src/main.tsx"');
  assert.ok(runtimeIndex >= 0, 'env-config.js must be loaded');
  assert.ok(appIndex > runtimeIndex, 'runtime config must appear before the app module');
  assert.doesNotMatch(html.slice(runtimeIndex - 30, runtimeIndex + 40), /type="module"/);
});

test('auth cannot remain pending forever and mobile auth is width-safe', () => {
  const authStore = readFileSync('src/store/authStore.ts', 'utf8');
  const styles = readFileSync('src/styles/index.css', 'utf8');
  assert.match(authStore, /AUTH_REQUEST_TIMEOUT_MS\s*=\s*15_000/);
  assert.match(authStore, /Promise\.race/);
  assert.match(authStore, /profile bootstrap deferred/);
  assert.match(styles, /\*\s*,\s*\*::before\s*,\s*\*::after\s*\{ box-sizing: border-box; \}/);
  assert.match(styles, /@tailwind utilities;/);
  assert.match(styles, /html, body \{ max-inline-size: 100%; overflow-x: clip; \}/);
  assert.match(styles, /img, video, canvas \{ max-inline-size: 100%; block-size: auto; \}/);
  assert.match(styles, /\.auth-card \{ position: relative; z-index: 1; width: 100%; min-width: 0; max-width: 480px/);
  assert.match(styles, /\.auth-brand \.brand-mark img \{ display: block; width: 100%; height: 100%; max-width: 100%;/);
  assert.match(styles, /\.auth-input input \{ width: 100%; min-width: 0; min-height: 46px;/);
  assert.match(styles, /\.auth-reveal \{ display: grid; width: 44px; height: 44px;/);
  assert.match(styles, /\.auth-submit, \.auth-google \{ width: 100%; min-height: 50px/);
});

test('flag content is bundled and every production challenge uses the letter contract', () => {
  const match = readFileSync('supabase/functions/match/index.ts', 'utf8');
  const room = readFileSync('supabase/functions/room/index.ts', 'utf8');
  const flagMigration = readFileSync('supabase/migrations/20261019070000_flag_identification_content.sql', 'utf8');
  const choiceApproval = readFileSync('supabase/migrations/20261019070001_choice_content_approval.sql', 'utf8');
  assert.doesNotMatch(match, /Array\.isArray\(c\.letter_pool\).*c\.letter_pool\.length/);
  assert.match(match, /\.not\('letter_pool',\s*'is',\s*null\)/);
  assert.match(room, /\.not\('letter_pool',\s*'is',\s*null\)/);
  assert.match(match, /challenge_choices/);
  assert.match(room, /challenge_choices/);
  assert.match(flagMigration, /asset_path/);
  assert.match(flagMigration, /false,'needs_review'/);
  assert.match(choiceApproval, /challenge_choices/);
  assert.match(choiceApproval, /playable_answer_contract_missing/);
  assert.equal([...flagMigration.matchAll(/\/flags\/[a-z]{2}\.svg/g)].length, 12);
});

test('Qaddaha visual layer is additive and demo screens stay out of production routes', () => {
  const styles = readFileSync('src/styles/index.css', 'utf8');
  const shell = readFileSync('src/components/layout/ScreenShell.tsx', 'utf8');
  const screens = [
    'src/screens/auth/AuthScreen.tsx',
    'src/screens/home/HomeScreen.tsx',
    'src/screens/home/LeaderboardScreen.tsx',
    'src/screens/play/PlayScreen.tsx',
    'src/screens/play/DailyChallengeScreen.tsx',
    'src/screens/match/MatchScreen.tsx',
    'src/screens/room/RoomScreen.tsx',
    'src/screens/couple/CoupleScreen.tsx',
    'src/screens/host/HostScreen.tsx',
  ].map((path) => readFileSync(path, 'utf8')).join('\n');
  assert.match(styles, /\.q-shell\s*\{/);
  assert.match(styles, /\.q-card\s*\{/);
  assert.match(styles, /\.q-btn\s*\{/);
  assert.match(styles, /\.q-field\s*\{/);
  assert.match(styles, /prefers-reduced-motion/);
  assert.match(shell, /q-shell/);
  assert.match(screens, /q-card/);
  assert.match(screens, /q-btn/);
  assert.match(screens, /q-field/);
  assert.doesNotMatch(screens, /qaddaha-ui\/src\/screens|HomeScreen\.demo|LeaderboardScreen\.demo/);
});

test('Qaddaha visual system covers every production screen and interactive component', () => {
  const walk = (directory) => readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = `${directory}/${entry.name}`;
    return entry.isDirectory() ? walk(path) : path.endsWith('.tsx') ? [path] : [];
  });
  const screens = walk('src/screens');
  const components = walk('src/components');
  const all = [...screens, ...components].map((path) => [path, readFileSync(path, 'utf8')]);
  const legacy = /(?<!q-)(?<!q-)\b(?:btn-primary|btn-secondary|btn-ghost|btn-gold|input-field|card-glow|glass)\b/;
  for (const [path, source] of all) {
    assert.doesNotMatch(source, legacy, `${path} still uses a legacy visual token`);
  }
  for (const [path, source] of all.filter(([path]) => path.startsWith('src/screens/'))) {
    assert.match(source, /q-shell|ScreenShell/, `${path} must use the shared shell`);
  }
  for (const [path, source] of all) {
    if (/<button\b/.test(source)) assert.match(source, /\bq-btn\b/, `${path} has a button without q-btn`);
  }
});


test('Edge observability propagates W3C trace context and persists only slow/error summaries', () => {
  const cors = readFileSync('supabase/functions/_shared/cors.ts', 'utf8');
  const observability = readFileSync('supabase/functions/_shared/observability.ts', 'utf8');
  const migration = readFileSync('supabase/migrations/20261227243000_edge_observability_and_alerts.sql', 'utf8');
  const sqlTest = readFileSync('supabase/tests/edge_observability_and_alerts.sql', 'utf8');
  assert.match(cors, /createServerTrace/);
  assert.match(cors, /responseTraceparent/);
  assert.match(cors, /OTEL_EXPORTER_OTLP_ENDPOINT/);
  assert.match(cors, /record_ops_http_event/);
  assert.match(cors, /durationMs < 2500/);
  assert.match(observability, /parseTraceparent/);
  assert.match(observability, /buildOtlpTracePayload/);
  assert.match(observability, /service\.name/);
  assert.match(observability, /http\.response\.status_code/);
  assert.match(migration, /ENABLE ROW LEVEL SECURITY/);
  assert.match(migration, /qaddaha-ops-alert-evaluation/);
  assert.match(migration, /interval ''7 days''/);
  assert.match(sqlTest, /OPS_ALERTS_NOT_OPENED/);
  assert.match(sqlTest, /OPS_ALERTS_NOT_RESOLVED/);
  assert.match(sqlTest, /OPS_TABLE_CLIENT_PRIVILEGES_MUST_REMAIN_REVOKED/);
});


test('direct 1v1 uses three groups of five server-scored questions and one bounded five-question tiebreak', () => {
  const match = readFileSync('supabase/functions/match/index.ts', 'utf8');
  const screen = readFileSync('src/screens/match/MatchScreen.tsx', 'utf8');
  const types = readFileSync('src/types/index.ts', 'utf8');
  const competitiveUpgrade = readFileSync('supabase/migrations/20261230160824_20261230160824_20261230170000_competitive_formats_xp_and_team_voting.sql', 'utf8');
  const matchmakingMigration = readFileSync('supabase/migrations/20261230160801_20261230160801_20261230121500_matchmaking_25_question_pack.sql', 'utf8');
  assert.match(match, /const TOTAL_ROUNDS = 15/);
  assert.match(matchmakingMigration, /DISTINCT ON/);
  assert.match(matchmakingMigration, /regexp_replace\(btrim\(c\.prompt\)/);
  assert.match(competitiveUpgrade, /'LIMIT 25', 'LIMIT 15'/);
  assert.match(competitiveUpgrade, /'generate_series\(1, 25\)', 'generate_series\(1, 15\)'/);
  assert.match(match, /prepare_1v1_tiebreak_atomic/);
  assert.match(match, /groupResults/);
  assert.match(competitiveUpgrade, /v_match\.current_round <> 15/);
  assert.match(competitiveUpgrade, /generate_series\(1, 5\)/);
  assert.match(competitiveUpgrade, /current_round = 16, total_rounds = 20/);
  assert.match(competitiveUpgrade, /TIEBREAK_CREATED/);
  assert.match(competitiveUpgrade, /REVOKE ALL ON FUNCTION public\.prepare_1v1_tiebreak_atomic/);
  assert.match(screen, /٣ مجموعات × ٥ أسئلة/);
  assert.match(screen, /كسر التعادل/);
  assert.match(types, /interface MatchGroupResult/);
});


test('team league standings are settled from persisted team scores, not client winner claims', () => {
  const migration = readFileSync('supabase/migrations/20261230160805_20261230160805_20261230130000_team_league_server_result_scores.sql', 'utf8');
  const match = readFileSync('supabase/functions/match/index.ts', 'utf8');
  const screen = readFileSync('src/screens/match/MatchScreen.tsx', 'utf8');
  const tournamentScreen = readFileSync('src/screens/tournament/TournamentDetailScreen.tsx', 'utf8');
  const competitiveUpgrade = readFileSync('supabase/migrations/20261230160824_20261230160824_20261230170000_competitive_formats_xp_and_team_voting.sql', 'utf8');
  const teamSqlTest = readFileSync('supabase/tests/team_tournament_runtime.sql', 'utf8');
  assert.match(migration, /sum\(score\)/);
  assert.match(migration, /team_a_score = v_score_a/);
  assert.match(migration, /team_b_score = v_score_b/);
  assert.doesNotMatch(migration.slice(migration.indexOf('AS \$function\$')), /IF p_is_draw|p_winner_team_id NOT IN/);
  assert.match(match, /tournamentMatchId: tournamentFixture\?\.id/);
  assert.match(screen, /reportTeamTournamentResult\(fixtureId\)/);
  assert.match(tournamentScreen, /setInterval\(\(\) => \{ void refreshLive\(\); \}, 5000\)/);
  assert.match(tournamentScreen, /team_a_score/);
  assert.match(competitiveUpgrade, /prepare_team_tiebreak_atomic/);
  assert.match(competitiveUpgrade, /PERFORM public\.distribute_team_tournament_prizes/);
  assert.match(teamSqlTest, /TEAM_TIEBREAK_NOT_CREATED_OR_NOT_BOUNDED/);
});


test('network recovery reconciles active matches from server on reconnect and foreground resume', () => {
  const source = readFileSync('src/hooks/useServerMatch.ts', 'utf8');
  assert.match(source, /subscribeOnline\(\(isOnline\) =>/);
  assert.match(source, /if \(isOnline\) void reconnect\(\)/);
  assert.match(source, /document\.addEventListener\('visibilitychange', onVisible\)/);
  assert.match(source, /const state = await getMatch\(current\.matchId\)/);
  assert.match(source, /apiStartRound\(state\.matchId\)/);
});


test('direct-match sudden death also excludes previously used normalized prompts', () => {
  const migration = readFileSync('supabase/migrations/20261230160824_20261230160824_20261230170000_competitive_formats_xp_and_team_voting.sql', 'utf8');
  assert.match(migration, /JOIN public\.challenges prior ON prior\.id = used\.challenge_id/);
  assert.match(migration, /regexp_replace\(btrim\(prior\.prompt\)/);
});


test('direct invitation matches provision 15 distinct approved questions', () => {
  const migration = readFileSync('supabase/migrations/20261230160824_20261230160824_20261230170000_competitive_formats_xp_and_team_voting.sql', 'utf8');
  const invitationBase = readFileSync('supabase/migrations/20261230160819_20261230160819_20261230150000_invite_match_25_question_pack.sql', 'utf8');
  const match = readFileSync('supabase/functions/match/index.ts', 'utf8');
  assert.match(migration, /'1\.\.25 LOOP', '1\.\.15 LOOP'/);
  assert.match(migration, /'generate_series\(1,25\)', 'generate_series\(1,15\)'/);
  assert.match(invitationBase, /JOIN public\.challenges prior ON prior\.id = used\.id/);
  assert.match(match, /const usedPrompts = new Set<string>\(\)/);
  assert.match(match, /usedPrompts\.add\(normalizePrompt\(pick\.prompt\)\)/);
});


test('direct-match E2E covers 15 regular questions plus one five-question tiebreak', () => {
  const e2e = readFileSync('scripts/live-match-e2e.staging.mjs', 'utf8');
  assert.match(e2e, /const maxRounds = Number\(state\.totalRounds \?\? 15\) \+ 5/);
  assert.match(e2e, /const maxRounds = Number\(state\.totalRounds \?\? 15\) \+ 5/);
  assert.match(e2e, /roundCount <= maxRounds/);
  assert.match(e2e, /assert\.equal\(roundCount, 20/);
  assert.match(e2e, /roundCount, 20/);

});


test('Android AdMob release requires a production app ID and UMP consent before ad requests', () => {
  const manifest = readFileSync('android/app/src/main/AndroidManifest.xml', 'utf8');
  const gradle = readFileSync('android/app/build.gradle', 'utf8');
  const ads = readFileSync('src/services/ads/adMob.ts', 'utf8');
  const workflow = readFileSync('.github/workflows/android-release.yml', 'utf8');
  assert.ok(manifest.includes('com.google.android.gms.ads.APPLICATION_ID'));
  assert.ok(manifest.includes('${ADMOB_APP_ID}'));
  assert.ok(gradle.includes('A production ADMOB_APP_ID is required'));
  assert.ok(ads.includes('requestConsentInfo'));
  assert.ok(ads.includes('canRequestAds'));
  assert.ok(!ads.includes('requestTrackingAuthorization: true'));
  assert.ok(workflow.includes('secrets.ADMOB_APP_ID'));
  assert.ok(workflow.includes('VITE_ADMOB_BANNER_ID'));
  assert.ok(workflow.includes('jarsigner -verify'));
});

test('public account deletion resource is linked from the privacy policy', () => {
  const app = readFileSync('src/App.tsx', 'utf8');
  const privacy = readFileSync('src/screens/legal/PrivacyScreen.tsx', 'utf8');
  const deletion = readFileSync('src/screens/legal/AccountDeletionScreen.tsx', 'utf8');
  assert.ok(app.includes('path="/delete-account"'));
  assert.ok(privacy.includes('/delete-account'));
  assert.ok(deletion.includes('deleteAccount()'));
  assert.ok(deletion.includes('تسجيل الدخول'));
});

test('account deletion clears all non-cascading tournament and review references', () => {
  const migration = readFileSync('supabase/migrations/20261231030314_account_deletion_fk_cleanup.sql', 'utf8');
  const runtimeTest = readFileSync('supabase/tests/account_deletion_runtime.sql', 'utf8');
  assert.ok(migration.includes('champion_id = NULL'));
  assert.ok(migration.includes('runner_up_id = NULL'));
  assert.ok(migration.includes('champion_team_id = NULL'));
  assert.ok(migration.includes('challenge_content_approvals'));
  assert.ok(migration.includes('reviewer_id = NULL'));
  assert.ok(runtimeTest.includes('ACCOUNT_DELETION_TOURNAMENT_REFERENCES_NOT_CLEARED'));
});

test('account deletion SECURITY DEFINER routines remain service-role only', () => {
  const migration = readFileSync('supabase/migrations/20261231030314_account_deletion_fk_cleanup.sql', 'utf8');
  assert.ok(migration.includes('REVOKE ALL ON FUNCTION public.delete_account_data_atomic(uuid)'));
  assert.ok(migration.includes('REVOKE ALL ON FUNCTION public.prepare_account_deletion(uuid)'));
  assert.ok(migration.includes('REVOKE ALL ON FUNCTION public.finalize_account_deletion(uuid)'));
  assert.ok(migration.includes('GRANT EXECUTE ON FUNCTION public.prepare_account_deletion(uuid) TO service_role'));
});

test('account deletion removes pickup queue rows referencing owner teams', () => {
  const migration = readFileSync('supabase/migrations/20261231030928_account_deletion_team_pickup_cleanup.sql', 'utf8');
  const runtimeTest = readFileSync('supabase/tests/account_deletion_runtime.sql', 'utf8');
  assert.match(migration, /DELETE FROM public\.team_pickup_queue\s+WHERE team_id IN/i);
  assert.ok(runtimeTest.includes('ACCOUNT_DELETION_TEAM_PICKUP_REFERENCE_NOT_CLEARED'));
});
