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
