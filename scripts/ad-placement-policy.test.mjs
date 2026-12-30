import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('match completion never chains two interstitials back-to-back', async () => {
  const source = await readFile(new URL('../src/screens/match/MatchScreen.tsx', import.meta.url), 'utf8');
  assert.match(source, /await showAd\('between_rounds'\);/);
  assert.doesNotMatch(source, /await showAd\('between_rounds'\);\s*await showAd\('between_rounds'\);/);
});

test('interstitial frequency cap remains enabled', async () => {
  const source = await readFile(new URL('../src/services/ads/adMob.ts', import.meta.url), 'utf8');
  assert.match(source, /minMsBetweenInterstitials:\s*90_000/);
  assert.match(source, /maxInterstitialsPerDay:\s*8/);
});


test('ad impressions are recorded only after native SDK display resolves', async () => {
  const source = await readFile(new URL('../src/services/ads/adMob.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /const id = unitId\(placement\);\s*track\('ad_impression'/);
  assert.match(source, /await AdMob\.showInterstitial\(\);\s*track\('ad_impression'/);
  assert.match(source, /await AdMob\.showBanner\([\s\S]*?\);\s*track\('ad_impression'/);
  assert.match(source, /ad_simulated/);
});


test('billing purchase starts are not counted as ad impressions', async () => {
  const source = await readFile(new URL('../src/services/billing/playBilling.ts', import.meta.url), 'utf8');
  assert.match(source, /billing_purchase_start/);
  assert.doesNotMatch(source, /track\('ad_impression',\s*\{\s*placement:\s*'billing_purchase_start'/);
});
