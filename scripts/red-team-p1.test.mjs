import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(path, 'utf8');

test('CORS uses explicit production origins and rejects generic Railway matching', () => {
  const cors = read('supabase/functions/_shared/cors.ts');
  assert.match(cors, /live-game-show-production\.up\.railway\.app/);
  assert.doesNotMatch(cors, /live-game-show-production-31045377/);
  assert.match(cors, /CORS_EXTRA_ALLOWED_ORIGINS/);
  assert.match(cors, /if \(requestOrigin && allowedOrigins\.has\(requestOrigin\)\)/);
  assert.doesNotMatch(cors, /isTrustedRailwayOrigin/);
  assert.doesNotMatch(cors, /up\\\.railway\\\.app\$\/i/);
});

test('Webhook guard enforces bounded body reads and hashed IP rate limiting', () => {
  const guard = read('supabase/functions/_shared/webhookGuard.ts');
  assert.match(guard, /BODY_TOO_LARGE/);
  assert.match(guard, /BODY_READ_TIMEOUT/);
  assert.match(guard, /webhook-ip:/);
  assert.match(guard, /enforceRateLimit/);
  assert.match(guard, /getClientIp/);
});

test('Payment webhooks keep signature/OIDC verification and add retry ledger', () => {
  const admob = read('supabase/functions/admob-ssv/index.ts');
  const play = read('supabase/functions/google-play-rtdn/index.ts');
  for (const source of [admob, play]) {
    assert.match(source, /allowWebhookRequest/);
    assert.match(source, /record_webhook_event_atomic/);
    assert.match(source, /complete_webhook_event/);
    assert.match(source, /fail_webhook_event/);
  }
  assert.match(admob, /verifyCallback/);
  assert.match(play, /verifyPubSubBearer/);
});

test('Outbox is restricted to service role and has SKIP LOCKED retry lifecycle', () => {
  const migration = read('supabase/migrations/20261213005503_red_team_outbox_webhook_circuit_v2.sql');
  assert.match(migration, /ALTER TABLE public\.event_outbox ADD COLUMN IF NOT EXISTS next_attempt_at/);
  assert.match(migration, /FOR UPDATE SKIP LOCKED/);
  assert.match(migration, /dead_letter/);
  assert.match(migration, /REVOKE ALL ON TABLE public\.event_outbox/);
  assert.match(migration, /provider_circuit_allow/);
});

test('Analytics outbox is advisory and cannot replace server-owned recording', () => {
  const analytics = read('supabase/functions/analytics/index.ts');
  assert.match(analytics, /record_app_open_atomic/);
  assert.match(analytics, /record_app_open_atomic/);
  assert.doesNotMatch(analytics, /enqueue_outbox_event_atomic/);
  assert.doesNotMatch(analytics, /outboxError/);
});


test('Auth recovery completes PASSWORD_RECOVERY and updates the password', () => {
  const store = read('src/store/authStore.ts');
  const screen = read('src/screens/auth/AuthScreen.tsx');
  assert.ok(store.includes("event === 'PASSWORD_RECOVERY'"));
  assert.ok(store.includes('mode=recovery'));
  assert.ok(store.includes('supabase.auth.updateUser({ password })'));
  assert.ok(screen.includes('تأكيد كلمة المرور الجديدة'));
  assert.ok(screen.includes('recoveryComplete'));
});

test('Breached password check uses k-anonymity and never sends the password', () => {
  const check = read('src/services/auth/passwordBreachCheck.ts');
  assert.ok(check.includes("SHA-1"));
  assert.ok(check.includes('hash.slice(0, 5)'));
  assert.ok(check.includes('hash.slice(5)'));
  assert.ok(check.includes('https://api.pwnedpasswords.com/range/'));
  assert.ok(check.includes("headers: { 'Add-Padding': 'true' }"));
  assert.ok(!check.includes('fetch(password'));
});

test('Account deletion is resumable, idempotent, and service-role-only', () => {
  const edge = read('supabase/functions/account/index.ts');
  const migration = read('supabase/migrations/20261225134706_resumable_account_deletion.sql');
  assert.ok(edge.includes('prepare_account_deletion'));
  assert.ok(edge.includes('AUTH_DELETE_RETRYABLE'));
  assert.ok(edge.includes('finalize_account_deletion'));
  assert.ok(migration.includes('ON CONFLICT (user_id) DO NOTHING'));
  assert.ok(migration.includes('cleanup_completed_at'));
  assert.ok(migration.includes('REVOKE ALL ON FUNCTION public.prepare_account_deletion'));
  assert.ok(migration.includes('GRANT EXECUTE ON FUNCTION public.prepare_account_deletion(UUID) TO service_role'));
});

test('Rate limiting ignores client-controlled left-most X-Forwarded-For and X-Real-IP', () => {
  const rate = read('supabase/functions/_shared/rateLimit.ts');
  assert.ok(rate.includes('hops[hops.length - 1]'));
  assert.ok(rate.includes('cf-connecting-ip'));
  assert.ok(!rate.includes('x-real-ip'));
  assert.ok(!rate.includes("split(',')[0]"));
});
