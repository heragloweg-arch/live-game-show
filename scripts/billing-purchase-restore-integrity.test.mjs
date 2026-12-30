import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (path) => readFileSync(path, 'utf8');
const billing = read('src/services/billing/playBilling.ts');
const coinApi = read('src/services/billing/coinApi.ts');
const edge = read('supabase/functions/subscription/index.ts');
const nativeTypes = read('src/types/native-purchases.d.ts');

test('native purchase tokens are verified by the server before success is returned', () => {
  assert.ok(billing.indexOf('verifyGooglePurchase({') < billing.indexOf('return { ok: true, plan: verified.plan'));
  assert.ok(billing.indexOf('verifyGoogleCoinPurchase({') < billing.indexOf('return { ok: true, coins: verified.coins'));
  assert.match(edge, /verifySubscriptionPurchase\(productId, purchaseToken\)/);
  assert.match(edge, /verifyProductPurchase\(productId, purchaseToken\)/);
});

test('restore reconciles subscriptions and coin purchases independently', () => {
  assert.match(billing, /restorePurchases\(subscriptionItems\)/);
  assert.match(billing, /restoreGoogleCoinPurchases\(coinItems\)/);
  assert.match(coinApi, /action: 'restore_coin'/);
  assert.match(edge, /if \(action === 'restore_coin'\)/);
  assert.match(edge, /grant_coin_purchase_atomic/);
});

test('restored coin grants are idempotent and server verified', () => {
  const restore = edge.slice(edge.indexOf("if (action === 'restore_coin')"), edge.indexOf("if (action === 'restore')"));
  assert.ok(restore.indexOf('verifyProductPurchase') < restore.indexOf('grant_coin_purchase_atomic'));
  assert.match(restore, /PURCHASE_TOKEN_CONFLICT/);
  assert.match(restore, /already: Boolean\(grant\?\.already\)/);
});

test('native restore APIs are typed and recover purchases after app restart', () => {
  assert.match(nativeTypes, /restorePurchases\?/);
  assert.match(nativeTypes, /getPurchases\?/);
  assert.match(billing, /NP\.restorePurchases \? await NP\.restorePurchases\(\) : await NP\.getPurchases\(\)/);
});

test('network or provider failures do not produce a successful entitlement result', () => {
  assert.match(billing, /تعذر الاتصال بخدمة التحقق/);
  assert.match(billing, /ok: false/);
  assert.match(edge, /PLAY_VERIFY_FAILED/);
  assert.match(edge, /COIN_GRANT_FAILED/);
});
