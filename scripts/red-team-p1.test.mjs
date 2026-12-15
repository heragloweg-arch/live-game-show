import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(path, 'utf8');

test('CORS uses explicit production origins and rejects generic Railway matching', () => {
  const cors = read('supabase/functions/_shared/cors.ts');
  assert.match(cors, /live-game-show-production-31045377\.up\.railway\.app/);
  assert.doesNotMatch(cors, /isTrustedRailwayOrigin/);
  assert.doesNotMatch(cors, /up\\\.railway\\\.app\$\/i/);
});

test('Webhook guard enforces bounded body reads and hashed IP rate limiting', () => {
  const guard = read('supabase/functions/_shared/webhookGuard.ts');
  assert.match(guard, /BODY_TOO_LARGE/);
  assert.match(guard, /BODY_READ_TIMEOUT/);
  assert.match(guard, /webhook-ip:/);
  assert.match(guard, /enforceRateLimit/);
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
  const migration = read('supabase/migrations/20261213010000_red_team_outbox_webhook_circuit.sql');
  assert.match(migration, /ALTER TABLE public\.event_outbox ADD COLUMN IF NOT EXISTS next_attempt_at/);
  assert.match(migration, /FOR UPDATE SKIP LOCKED/);
  assert.match(migration, /dead_letter/);
  assert.match(migration, /REVOKE ALL ON TABLE public\.event_outbox/);
  assert.match(migration, /provider_circuit_allow/);
});

test('Analytics outbox is advisory and cannot replace server-owned recording', () => {
  const analytics = read('supabase/functions/analytics/index.ts');
  assert.match(analytics, /record_app_open_atomic/);
  assert.match(analytics, /enqueue_outbox_event_atomic/);
  assert.match(analytics, /if \(outboxError\) console\.error/);
});
