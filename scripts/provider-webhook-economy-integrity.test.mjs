import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (path) => readFileSync(path, 'utf8');
const economy = read('supabase/functions/economy/index.ts');
const admob = read('supabase/functions/admob-ssv/index.ts');
const rtdn = read('supabase/functions/google-play-rtdn/index.ts');
const play = read('supabase/functions/_shared/googlePlay.ts');
const observability = read('supabase/functions/_shared/observability.ts');
const corsWrapper = read('supabase/functions/_shared/cors.ts');
const opsMigration = read('supabase/migrations/20261227243000_edge_observability_and_alerts.sql');
const androidGradle = read('android/app/build.gradle');

test('wallet and reward mutations remain server-authoritative and atomic', () => {
  assert.match(economy, /supabase\.rpc\('purchase_cosmetic_atomic'/);
  assert.match(economy, /supabase\.rpc\('claim_daily_bonus_atomic'/);
  assert.match(economy, /supabase\.rpc\('claim_match_reward_atomic'/);
  assert.match(economy, /supabase\.rpc\('claim_weekly_journey_reward'/);
  assert.match(economy, /Client-side reward claims are disabled/);
  assert.match(economy, /SSV_REQUIRED/);
  assert.doesNotMatch(economy, /\.from\(['"]profiles['"]\)\.update\(\{\s*coins/);
});

test('AdMob SSV verifies Google signature and binds a fixed reward to a pending user request', () => {
  assert.match(admob, /https:\/\/www\.gstatic\.com\/admob\/reward\/verifier-keys\.json/);
  assert.match(admob, /crypto\.subtle\.verify/);
  assert.match(admob, /params\.get\('transaction_id'\)/);
  assert.match(admob, /params\.get\('custom_data'\)/);
  assert.match(admob, /pending\.user_id !== userId/);
  assert.match(admob, /rewardAmount !== '20' \|\| rewardItem !== 'coins'/);
  assert.match(admob, /complete_ad_reward_ssv_atomic/);
  assert.match(admob, /record_webhook_event_atomic/);
  assert.doesNotMatch(admob, /if \(!verified\)[\s\S]{0,100}complete_ad_reward_ssv_atomic/);
});

test('Google Play RTDN authenticates Pub/Sub OIDC before processing the envelope', () => {
  assert.match(rtdn, /verifyPubSubBearer\(req\)/);
  assert.match(rtdn, /GOOGLE_PUBSUB_AUDIENCE/);
  assert.match(rtdn, /GOOGLE_PUBSUB_SERVICE_ACCOUNT_EMAIL/);
  assert.match(rtdn, /crypto\.subtle\.verify/);
  assert.ok(rtdn.indexOf('verifyPubSubBearer(req)') < rtdn.indexOf('readJsonWithLimit(req'));
});

test('RTDN event identity distinguishes successive renewals with the same notification type', () => {
  assert.match(rtdn, /notification\.eventTimeMillis/);
  assert.match(rtdn, /message\.messageId/);
  assert.match(rtdn, /const eventKey = .*eventTime/);
  assert.match(rtdn, /record_webhook_event_atomic/);
  assert.match(rtdn, /reconcile_google_play_subscription_atomic/);
});

test('Google Play subscription states preserve active, grace, cancelled and expired semantics', () => {
  assert.match(rtdn, /state === 'SUBSCRIPTION_STATE_IN_GRACE_PERIOD'.*status = 'grace'/);
  assert.match(rtdn, /state === 'SUBSCRIPTION_STATE_ACTIVE'.*status = 'active'/);
  assert.match(rtdn, /state === 'SUBSCRIPTION_STATE_CANCELED'.*status = 'cancelled'/);
  assert.match(rtdn, /state === 'SUBSCRIPTION_STATE_EXPIRED'.*status = 'expired'/);
  assert.match(rtdn, /expiryMs <= Date\.now\(\).*status = 'expired'/);
});

test('Google Play subscription and one-time products are verified server-side and acknowledged', () => {
  assert.match(play, /purchases\/subscriptionsv2\/tokens/);
  assert.match(play, /purchases\/products\//);
  assert.match(play, /acknowledgeSubscriptionPurchase/);
  assert.match(play, /acknowledgeProductPurchase/);
  assert.match(play, /Number\(body\.purchaseState\) !== 0/);
});

test('operational telemetry persists only bounded slow/error summaries with retention', () => {
  assert.match(corsWrapper, /record_ops_http_event/);
  assert.match(corsWrapper, /persistOpsEvent/);
  assert.match(observability, /buildOtlpTracePayload/);
  assert.match(opsMigration, /status_code >= 500/);
  assert.match(opsMigration, /duration_ms >= 2500/);
  assert.match(opsMigration, /interval ''7 days''/);
  assert.match(opsMigration, /qaddaha-ops-alert-evaluation/);
  assert.match(opsMigration, /qaddaha-ops-event-retention/);
});

test('Android release builds require external signing credentials', () => {
  assert.match(androidGradle, /Release signing is required/);
  assert.match(androidGradle, /RELEASE_KEYSTORE_PATH/);
  assert.match(androidGradle, /ANDROID_VERSION_CODE/);
  assert.match(androidGradle, /applicationId "com\.qaddaha\.challenges"/);
});


test('subscription status retains cancellation through paid-through expiry and closes expired rows', () => {
  const subscription = readFileSync('supabase/functions/subscription/index.ts', 'utf8');
  assert.match(subscription, /\['active', 'grace', 'cancelled', 'expired'\]/);
  assert.match(subscription, /const usableStatus = !sub \|\| \['active', 'grace', 'cancelled'\]\.includes\(sub\.status\)/);
  assert.match(subscription, /const hasUnexpiredEntitlement = usableStatus/);
  assert.match(subscription, /if \(expiredByTime \|\| explicitlyExpired\)/);
  assert.match(subscription, /\.in\('status', \['active', 'grace'\]\)/);
});
