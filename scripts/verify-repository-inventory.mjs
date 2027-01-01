import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' })
  .split('\\0').filter(Boolean).sort();

function classify(file) {
  if (file.startsWith('src/')) return { owner: 'frontend', classification: 'frontend-build-or-runtime', purpose: 'Vite application source; compiled into the production web/mobile bundle', production_path: 'Vite build -> app routes/components/services' };
  if (file.startsWith('supabase/migrations/')) return { owner: 'database', classification: 'database-migration', purpose: 'Versioned database schema, policies, triggers or RPC implementation', production_path: 'Supabase migration history -> PostgreSQL schema/runtime' };
  if (file.startsWith('supabase/functions/')) return { owner: 'backend', classification: 'edge-runtime', purpose: 'Supabase Edge Function or shared Edge Runtime module', production_path: 'Supabase Edge Function deployment/import graph' };
  if (file.startsWith('supabase/tests/')) return { owner: 'quality', classification: 'test-only', purpose: 'Clean-room database regression, integrity or permission assertion', production_path: 'CI database-clean-room job' };
  if (file.startsWith('services/space-lounge-worker/')) return { owner: 'optional-service', classification: 'optional-not-deployed', purpose: 'Independent TikTok LIVE worker; repository code and tests only, not a claimed live service', production_path: null, non_runtime_reason: 'Optional service. Deployment requires a separately created Railway service, secrets, explicit opt-in and live TikTok/health verification; not deployed in the connected Qaddaha Railway project.' };
  if (file.startsWith('services/')) return { owner: 'optional-service', classification: 'optional-service', purpose: 'Independent service package; deployment state must be declared by its service manifest', production_path: 'Service-specific deployment manifest and CI contract' };
  if (file.startsWith('scripts/')) return { owner: /test|verify|audit|gate|smoke/i.test(file) ? 'quality' : 'operations', classification: 'repository-tooling', purpose: 'Build, test, content-release, migration, runtime-graph or operational automation', production_path: 'Named npm script, CI workflow or documented operator invocation' };
  if (file.startsWith('content/')) return { owner: 'content', classification: 'content-pipeline', purpose: 'Curated game content, review artifacts or import source', production_path: 'Content approval/import/release gate -> application content data' };
  if (file.startsWith('public/')) return { owner: 'frontend', classification: 'static-asset', purpose: 'Static image/font/manifest/media asset copied or served by Vite', production_path: 'Vite public asset pipeline -> deployed web application' };
  if (file.startsWith('android/')) return { owner: 'mobile', classification: 'native-build', purpose: 'Capacitor Android native source, resource or Gradle wrapper/build configuration', production_path: 'Capacitor sync -> Android Gradle debug/release workflow' };
  if (file.startsWith('.github/')) return { owner: 'delivery', classification: 'ci-delivery', purpose: 'GitHub Actions workflow or repository automation', production_path: 'GitHub Actions event/workflow execution' };
  if (file.startsWith('docs/')) return { owner: 'documentation', classification: 'non-runtime', purpose: 'Engineering, product, operational, compliance or generated inventory documentation', production_path: null, non_runtime_reason: 'Human-readable or generated documentation; intentionally not shipped as executable runtime.' };
  if (file.startsWith('tests/') || file.startsWith('__tests__/')) return { owner: 'quality', classification: 'test-only', purpose: 'Automated test source or fixture', production_path: 'CI test runner' };
  if (file === 'Dockerfile') return { owner: 'delivery', classification: 'container-build', purpose: 'Root application container build recipe', production_path: 'Railway/Nixpacks or Docker image build configuration' };
  if (file === 'PACKAGE_MANIFEST.json') return { owner: 'delivery', classification: 'build-metadata', purpose: 'Generated package/build manifest consumed by runtime verification and release tooling', production_path: 'Build output manifest -> production artifact verification' };
  if (file === 'gradlew.bat') return { owner: 'mobile', classification: 'native-build', purpose: 'Windows Gradle wrapper entrypoint', production_path: 'Local Windows Android build tooling' };
  if (file === 'nixpacks.toml' || file === 'railway.toml' || file === 'railway.json') return { owner: 'delivery', classification: 'deployment-config', purpose: 'Railway build/deploy configuration', production_path: 'Railway deployment builder and runtime process' };
  if (file === 'supabase/config.toml') return { owner: 'database', classification: 'database-tooling-config', purpose: 'Supabase local stack, migrations and Edge Runtime configuration', production_path: 'Supabase CLI local/CI clean-room environment' };
  if (file === 'vitest.config.ts') return { owner: 'quality', classification: 'test-config', purpose: 'Vitest test discovery and runtime configuration', production_path: 'npm test / GitHub Actions test runner' };
  if (/^package(-lock)?\\.json$/.test(file)) return { owner: 'delivery', classification: 'dependency-manifest', purpose: 'Pinned JavaScript dependency graph and lockfile', production_path: 'npm ci in CI and deployment builds' };
  if (/^capacitor\\.config\\./.test(file)) return { owner: 'mobile', classification: 'native-build', purpose: 'Capacitor application identity and native platform configuration', production_path: 'Capacitor sync and native platform builds' };
  if (/^tsconfig/.test(file) || /^vite\\.config\\./.test(file) || /^eslint\\.config\\./.test(file) || /^postcss\\.config\\./.test(file) || /^tailwind\\.config\\./.test(file) || file === 'index.html') return { owner: 'delivery', classification: 'build-config', purpose: 'Frontend compiler, bundler, lint or CSS build configuration', production_path: 'npm build/typecheck/lint toolchain' };
  if (file === '.env.example' || file.endsWith('/.env.example')) return { owner: 'operations', classification: 'environment-contract', purpose: 'Non-secret environment variable names and local setup contract', production_path: 'Operator/deployment environment configuration; no secret values' };
  if (/^\\./.test(file) || file.includes('/.')) return { owner: 'delivery', classification: 'tooling-config', purpose: 'Repository or tool configuration consumed by the named development/CI tool', production_path: 'Git, package tooling or CI configuration' };
  if (/\\.(md|mdx|txt|pdf)$/i.test(file) || /(^|\\/)(README|LICENSE|NOTICE|CHANGELOG|CONTRIBUTING)/i.test(file)) return { owner: 'documentation', classification: 'non-runtime', purpose: 'Human-readable project documentation or legal/licensing notice', production_path: null, non_runtime_reason: 'Documentation or legal notice; intentionally not executable runtime.' };
  return { owner: 'review-required', classification: 'unclassified', purpose: '', production_path: null, non_runtime_reason: '' };
}

const files = tracked.map((file) => ({ path: file, ...classify(file) }));
const unclassified = files.filter((file) => file.owner === 'review-required' || !file.purpose || (!file.production_path && !file.non_runtime_reason));
const report = {
  schemaVersion: 1,
  generatedBy: 'scripts/verify-repository-inventory.mjs',
  trackedFileCount: files.length,
  classificationCounts: files.reduce((counts, file) => {
    counts[file.owner] = (counts[file.owner] ?? 0) + 1;
    return counts;
  }, {}),
  files,
};
const outputPath = path.join(root, 'docs/REPOSITORY_FILE_INVENTORY.json');
const serialized = `${JSON.stringify(report, null, 2)}\\n`;
if (process.argv.includes('--write')) {
  if (unclassified.length) {
    console.error('Cannot write inventory with unclassified files:', unclassified.map((file) => file.path).join(', '));
    process.exit(1);
  }
  writeFileSync(outputPath, serialized);
} else {
  let committed;
  try { committed = readFileSync(outputPath, 'utf8'); } catch {
    console.error('Repository inventory missing. Generate it with npm run verify:repository-inventory -- --write.');
    process.exit(1);
  }
  if (committed !== serialized) {
    console.error('Repository inventory drift detected. New, removed, moved or reclassified tracked files must be reviewed and the inventory regenerated.');
    console.error('Tracked files:', files.length, 'Unclassified:', unclassified.length);
    process.exit(1);
  }
}
if (unclassified.length) {
  console.error('Repository inventory has unclassified files:', unclassified.map((file) => file.path).join(', '));
  process.exit(1);
}
console.log(`Repository inventory passed: ${files.length} tracked files, ${Object.keys(report.classificationCounts).length} owners/classes; every file has a production path or explicit non-runtime reason.`);
