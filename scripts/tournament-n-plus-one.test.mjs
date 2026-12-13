import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const tournament = fs.readFileSync(new URL('../supabase/functions/tournament/index.ts', import.meta.url), 'utf8');
const migration = fs.readFileSync(new URL('../supabase/migrations/20261211152646_20261211000004_tournament_n_plus_one_batch_apis.sql', import.meta.url), 'utf8');

test('tournament list uses one embedded count query instead of count-per-row', () => {
  assert.match(tournament, /supabase\.rpc\('list_tournaments_with_entry_counts'/);
  const listBlock = tournament.slice(tournament.indexOf("if (action === 'list')"), tournament.indexOf("if (action === 'get')"));
  assert.doesNotMatch(listBlock, /for \(const t of data/);
  assert.doesNotMatch(listBlock, /from\('tournament_entries'\)/);
});

test('single-elimination bracket seeds and matches are written in batches', () => {
  const bracketBlock = tournament.slice(tournament.indexOf('async function generateBracket'), tournament.indexOf('async function generateRoundRobin'));
  assert.match(bracketBlock, /supabase\.rpc\('update_tournament_entry_seeds_batch'/);
  assert.match(bracketBlock, /chunkTournamentRows\(bracketRows\)/);
  assert.match(bracketBlock, /\.from\('tournament_matches'\)\.insert\(batch\)/);
  assert.doesNotMatch(bracketBlock, /for \(const m of r1\)/);
  assert.doesNotMatch(bracketBlock, /\.insert\(\{[\s\S]*round_number: 1/);
});

test('round-robin generation inserts its complete schedule in one batch', () => {
  const roundRobinBlock = tournament.slice(tournament.indexOf('async function generateRoundRobin'));
  assert.match(roundRobinBlock, /buildRoundRobinRows\(tournamentId, players\)/);
  assert.match(roundRobinBlock, /chunkTournamentRows\(rows\)/);
  assert.match(roundRobinBlock, /\.from\('tournament_matches'\)\.insert\(batch\)/);
  assert.doesNotMatch(roundRobinBlock, /\.insert\(\{[\s\S]*match_index: n/);
});

test('batch migration adds deterministic tournament read indexes', () => {
  assert.match(migration, /idx_tournament_entries_tid_points/);
  assert.match(migration, /idx_tournament_matches_tid_round_index/);
  assert.match(migration, /idx_tournament_matches_tid_status_round/);
});
