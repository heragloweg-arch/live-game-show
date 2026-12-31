import { readdirSync } from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
const directory = join(root, 'supabase/migrations');
const files = readdirSync(directory).filter((file) => file.endsWith('.sql')).sort();
const expectedProductionLedgerAliases = [
  ['20260311000027', 'daily_letter_words'],
  ['20261018112207', 'revoke_orphan_server_only_table_grants'],
  ['20261230160756', '20261230120000_direct_match_25_questions_and_tiebreak'],
  ['20261230160801', '20261230121500_matchmaking_25_question_pack'],
  ['20261230160805', '20261230130000_team_league_server_result_scores'],
  ['20261230160810', '20261230133000_team_league_unique_question_prompts'],
  ['20261230160814', '20261230140000_lifeline_retry_idempotency'],
  ['20261230160819', '20261230150000_invite_match_25_question_pack'],
  ['20261230160824', '20261230170000_competitive_formats_xp_and_team_voting'],
  ['20261231030314', 'account_deletion_fk_cleanup'],
  ['20261231030928', 'account_deletion_team_pickup_cleanup'],
  ['20261231131115', 'analytics_outbox_consumer_and_cron'],
];

const errors = [];
const versions = files.map((file) => {
  const match = /^(\d{14})_(.+)\.sql$/.exec(file);
  if (!match) {
    errors.push(`Invalid migration filename: ${file}`);
    return null;
  }
  return { version: match[1], name: match[2], file };
}).filter(Boolean);

for (let index = 1; index < versions.length; index += 1) {
  if (versions[index - 1].version >= versions[index].version) {
    errors.push(`Migration versions are not strictly increasing: ${versions[index - 1].file} -> ${versions[index].file}`);
  }
}
const unique = new Set(versions.map((item) => item.version));
if (unique.size !== versions.length) errors.push('Duplicate migration version detected.');

for (const [version, name] of expectedProductionLedgerAliases) {
  const expected = `${version}_${name}.sql`;
  if (!files.includes(expected)) errors.push(`Production migration ledger alias missing locally: ${expected}`);
}
for (const file of files) {
  if (expectedProductionLedgerAliases.some(([version, name]) => file.startsWith(`${version}_`) && file !== `${version}_${name}.sql`)) {
    errors.push(`Migration ledger alias has drifted: ${file}`);
  }
}

if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}
console.log(`Migration ledger naming passed: ${files.length} ordered migrations; 11 production aliases reconciled.`);
