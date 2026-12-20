import { gzipSync } from 'node:zlib';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

const dist = path.resolve('dist/assets');
const files = await readdir(dist);
const jsFiles = files.filter((file) => file.endsWith('.js'));
if (!jsFiles.length) throw new Error('Bundle budget: dist/assets contains no JavaScript files. Run npm run build first.');

const stats = await Promise.all(jsFiles.map(async (file) => {
  const content = await readFile(path.join(dist, file));
  return { file, raw: content.byteLength, gzip: gzipSync(content, { level: 9 }).byteLength };
}));

const largest = [...stats].sort((a, b) => b.raw - a.raw)[0];
const initial = stats.filter(({ file }) => /^(index|App|vendor)-/.test(file));
const initialGzip = initial.reduce((sum, item) => sum + item.gzip, 0);
const maxLargestRaw = 700 * 1024;
const maxInitialGzip = 260 * 1024;

console.log(`[bundle-budget] largest=${largest.file} raw=${largest.raw} gzip=${largest.gzip}`);
console.log(`[bundle-budget] initial gzip=${initialGzip} across ${initial.length} chunks`);
if (largest.raw > maxLargestRaw) throw new Error(`Bundle budget exceeded: ${largest.file} is ${largest.raw} bytes; limit is ${maxLargestRaw}.`);
if (initialGzip > maxInitialGzip) throw new Error(`Initial bundle budget exceeded: ${initialGzip} gzip bytes; limit is ${maxInitialGzip}.`);
console.log('[bundle-budget] PASS');
