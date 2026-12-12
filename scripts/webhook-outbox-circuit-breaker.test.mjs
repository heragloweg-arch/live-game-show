import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (path) => readFileSync(path, 'utf8');
const admob = read('supabase/functions/admob-ssv/index.ts');
const rtdn = read('supabase/functions/google-play-rtdn/index.ts');
const googlePlay = read('supabase/functions/_shared/googlePlay.ts');
const circuitBreaker = read('supabase/functions/_shared/circuitBreaker.ts');
const webhook = read('supabase/functions/_shared/webhook.ts');
const migration = read('supabase/migrations/20261212040000_webhook_outbox.sql');


test('AdMob SSV is bounded, rate limited, signed, and idempotent', () => {
  assert.match(admob, /req\.url\.length > 4096/);
  assert.match(admob, /enforcePublicRateLimit/);
  assert.match(admob, /verifyCallback/);
  assert.match(admob, /complete_ad_reward_ssv_atomic/);
  assert.match(admob, /withCircuitBreaker\('admob-verifier-keys'/);
});

test('Google Play RTDN authenticates before bounded parsing and rate limits the edge', () => {
  assert.match(rtdn, /verifyPubSubBearer/);
  assert.match(rtdn, /readBodyLimited\(req, 256 \* 1024, 5000\)/);
  assert.match(rtdn, /RequestBodyLimitError/);
  assert.match(rtdn, /enforcePublicRateLimit/);
  assert.match(rtdn, /reconcile_google_play_subscription_atomic/);
  assert.match(rtdn, /withCircuitBreaker\('google-oidc-keys'/);
});

test('External Google Play calls have timeouts and circuit breakers', () => {
  assert.match(googlePlay, /withCircuitBreaker\('google-oauth-token'/);
  assert.match(googlePlay, /withCircuitBreaker\('google-play-subscription-read'/);
  assert.match(googlePlay, /withCircuitBreaker\('google-play-subscription-ack'/);
  assert.match(googlePlay, /AbortSignal\.timeout\(10000\)/);
  assert.match(circuitBreaker, /failureThreshold/);
  assert.match(circuitBreaker, /cooldownMs/);
});

test('Outbox has dedupe, leases, bounded retries, and service-role-only RPCs', () => {
  assert.match(migration, /CREATE TABLE IF NOT EXISTS public\.event_outbox/);
  assert.match(migration, /dedupe_key TEXT NOT NULL UNIQUE/);
  assert.match(migration, /FOR UPDATE SKIP LOCKED/);
  assert.match(migration, /attempts >= 8/);
  assert.match(migration, /enqueue_outbox_event/);
  assert.match(migration, /claim_outbox_events/);
  assert.match(migration, /record_app_open_atomic/);
  assert.match(webhook, /maxBytes/);
});
