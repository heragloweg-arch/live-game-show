import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const codeExtensions = ['.ts', '.tsx', '.js', '.jsx', '.mjs'];
const sourceRoots = ['src', 'supabase/functions'];
const intentionalIsolations = {
  'src/components/solo/QaddahaGardenZone.tsx': 'Legacy solo garden concept; retained as an isolated design prototype pending product routing.',
  'src/services/ads/adPlacements.ts': 'Compatibility re-export surface; no independent runtime behavior.',
  'src/services/analytics/eventContract.ts': 'Contract reference retained for migration; events.ts is the current runtime contract.',
  'src/services/api/featureHealthApi.ts': 'Reserved feature-health client; not yet exposed to a user route.',
  'src/services/game/soloJourneyProgress.ts': 'Legacy progression adapter; server-side progression currently owns writes.',
  'supabase/functions/_shared/webhook.ts': 'Test utility retained for webhook regression tests; production uses webhookGuard.ts.',
};

function walk(directory) {
  const output = [];
  for (const entry of readdirSync(path.join(root, directory), { withFileTypes: true })) {
    const relative = path.posix.join(directory, entry.name);
    if (entry.isDirectory()) output.push(...walk(relative));
    else if (codeExtensions.includes(path.extname(entry.name))) output.push(relative);
  }
  return output;
}
const allFiles = sourceRoots.flatMap(walk).sort();
const runtimeFiles = allFiles.filter((file) =>
  !/\.(test|spec)\.[cm]?[jt]sx?$/.test(file) && !/_test\.[cm]?[jt]sx?$/.test(file)
  && !file.endsWith('.d.ts')
  && !file.includes('/__tests__/'),
);
const sourceSet = new Set(runtimeFiles);
const imports = new Map();
const unresolved = [];

function resolveImport(from, specifier) {
  if (specifier.startsWith('@/')) {
    const base = path.join(root, 'src', specifier.slice(2));
    return resolveCandidate(base);
  }
  if (!specifier.startsWith('.')) return null;
  return resolveCandidate(path.resolve(root, path.dirname(from), specifier));
}
function resolveCandidate(base) {
  const candidates = [base, ...codeExtensions.map((extension) => base + extension),
    ...codeExtensions.map((extension) => path.join(base, 'index' + extension))];
  for (const candidate of candidates) {
    const relative = path.relative(root, candidate).split(path.sep).join('/');
    if (sourceSet.has(relative) && existsSync(candidate)) return relative;
  }
  return null;
}

for (const file of runtimeFiles) {
  const content = readFileSync(path.join(root, file), 'utf8');
  const targets = new Set();
  const expression = /(?:\b(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s*)?|\bimport\s*\(\s*)['"]([^'"]+)['"]/g;
  for (const match of content.matchAll(expression)) {
    const specifier = match[1];
    if (!specifier.startsWith('.') && !specifier.startsWith('@/')) continue;
    const resolved = resolveImport(file, specifier);
    if (!resolved) unresolved.push({ file, specifier });
    else targets.add(resolved);
  }
  imports.set(file, [...targets]);
}

const entrypoints = [
  'src/main.tsx',
  ...runtimeFiles.filter((file) => /^supabase\/functions\/[^/]+\/index\.ts$/.test(file)),
].filter((file) => sourceSet.has(file));
const reachable = new Set();
const queue = [...entrypoints];
while (queue.length) {
  const file = queue.pop();
  if (reachable.has(file)) continue;
  reachable.add(file);
  for (const target of imports.get(file) ?? []) queue.push(target);
}
const unclassified = runtimeFiles.filter((file) => !reachable.has(file) && !intentionalIsolations[file]);
const staleAllowlist = Object.keys(intentionalIsolations).filter((file) => !sourceSet.has(file) || reachable.has(file));

const sourceText = runtimeFiles.map((file) => ({ file, text: readFileSync(path.join(root, file), 'utf8') }));
const clientTableUses = new Map();
for (const { file, text } of sourceText) {
  for (const match of text.matchAll(/\.from\(\s*['"]([a-z][a-z0-9_]*)['"]\s*\)/gi)) {
    const table = match[1];
    if (!clientTableUses.has(table)) clientTableUses.set(table, new Set());
    clientTableUses.get(table).add(file);
  }
}
const migrations = readdirSync(path.join(root, 'supabase/migrations'))
  .filter((file) => file.endsWith('.sql'))
  .map((file) => ({ file, text: readFileSync(path.join(root, 'supabase/migrations', file), 'utf8') }));
const tableDefinitions = new Set();
for (const { text } of migrations) {
  for (const match of text.matchAll(/CREATE\s+TABLE(?:\s+IF\s+NOT\s+EXISTS)?\s+(?:public\.)?([a-z][a-z0-9_]*)/gi)) {
    tableDefinitions.add(match[1]);
  }
}
const sqlTableUses = new Map();
for (const { file, text } of migrations) {
  const runtimeSql = text.replace(/CREATE\s+TABLE\b[\s\S]*?;/gi, '');
  for (const match of runtimeSql.matchAll(/\b(?:FROM|JOIN|INTO|UPDATE|REFERENCES)\s+(?:public\.)?([a-z][a-z0-9_]*)\b/gi)) {
    const table = match[1];
    if (table.toLowerCase() === 'as' || !tableDefinitions.has(table)) continue;
    if (!sqlTableUses.has(table)) sqlTableUses.set(table, new Set());
    sqlTableUses.get(table).add(file);
  }
}
for (const { text } of migrations) {
  for (const match of text.matchAll(/DROP\\s+TABLE(?:\\s+IF\\s+EXISTS)?\\s+(?:public\\.)?([a-z][a-z0-9_]*)/gi)) {
    tableDefinitions.delete(match[1]);
  }
}
const unlinkedTables = [...tableDefinitions].filter((table) =>
  !clientTableUses.has(table) && !sqlTableUses.has(table),
).sort();

const errors = [];
if (!sourceSet.has('src/main.tsx')) errors.push('Missing src/main.tsx runtime entrypoint.');
if (!entrypoints.some((file) => file.startsWith('supabase/functions/'))) errors.push('No Supabase Edge Function entrypoints found.');
if (unresolved.length) errors.push(`${unresolved.length} unresolved relative imports.`);
if (unclassified.length) errors.push(`${unclassified.length} runtime files are unreachable and not classified.`);
if (staleAllowlist.length) errors.push(`${staleAllowlist.length} intentional-isolation allowlist entries are stale.`);
if (unlinkedTables.length) errors.push(`${unlinkedTables.length} public tables have no detected client or SQL runtime reference.`);

const report = {
  entrypoints,
  runtimeFiles: runtimeFiles.length,
  reachableRuntimeFiles: reachable.size,
  intentionalIsolations,
  staleIntentionalIsolationEntries: staleAllowlist,
  unclassifiedUnreachableFiles: unclassified,
  unresolvedRelativeImports: unresolved,
  publicTables: tableDefinitions.size,
  clientTableReferences: clientTableUses.size,
  sqlTableReferences: sqlTableUses.size,
  unlinkedPublicTables: unlinkedTables,
};
console.log(JSON.stringify(report, null, 2));
if (errors.length) {
  console.error('Runtime graph gate failed:\n' + errors.join('\n'));
  process.exit(1);
}
console.log('Runtime graph gate passed: all runtime files are reachable or explicitly classified; all public tables have a detected runtime reference.');
