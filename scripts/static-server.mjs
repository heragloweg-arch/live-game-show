import { createReadStream } from 'node:fs';
import { access, readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createBrotliCompress, createGzip } from 'node:zlib';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../dist/', import.meta.url)).replace(/[\\/]+$/, '');
const port = Number(process.env.PORT || 4173);
const host = '0.0.0.0';
const contentTypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2',
};

function safePath(urlPath) {
  const pathname = decodeURIComponent((urlPath || '/').split('?')[0]);
  const candidate = normalize(join(root, pathname === '/' ? 'index.html' : pathname));
  return candidate === root || candidate.startsWith(root + sep) ? candidate : null;
}

function headers(type, cacheControl) {
  return {
    'Content-Type': type,
    'Cache-Control': cacheControl,
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), microphone=(self), geolocation=()',
    'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
  };
}

function acceptsEncoding(req, encoding) {
  return String(req.headers['accept-encoding'] || '')
    .split(',')
    .some((part) => part.trim().split(';')[0] === encoding);
}

async function fileExists(path) {
  try { await access(path); return true; } catch { return false; }
}

function jsonResponse(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    ...headers('application/json; charset=utf-8', 'no-store'),
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

const server = createServer(async (req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' });
    res.end('Method Not Allowed');
    return;
  }

  const pathname = (req.url || '/').split('?')[0];
  if (pathname === '/health' || pathname === '/healthz') {
    jsonResponse(res, 200, { status: 'ok', service: 'qaddaha-web' });
    return;
  }
  if (pathname === '/ready') {
    const [indexReady, buildInfoReady, runtimeConfigReady] = await Promise.all([
      fileExists(join(root, 'index.html')),
      fileExists(join(root, 'build-info.json')),
      fileExists(join(root, 'env-config.js')),
    ]);
    let buildInfo = null;
    if (buildInfoReady) {
      try {
        buildInfo = JSON.parse(await readFile(join(root, 'build-info.json'), 'utf8'));
      } catch {
        buildInfo = null;
      }
    }
    const ready = indexReady && buildInfoReady && runtimeConfigReady && Boolean(buildInfo?.commit);
    jsonResponse(res, ready ? 200 : 503, {
      status: ready ? 'ready' : 'not_ready',
      service: 'qaddaha-web',
      checks: { index: indexReady, buildInfo: buildInfoReady, runtimeConfig: runtimeConfigReady },
      build: buildInfo ? {
        commit: buildInfo.commit,
        version: buildInfo.version,
        fingerprintSource: buildInfo.fingerprintSource,
      } : null,
    });
    return;
  }

  let filePath;
  try { filePath = safePath(req.url); } catch {
    res.writeHead(400, headers('text/plain; charset=utf-8', 'no-store'));
    res.end('Bad Request');
    return;
  }
  if (!filePath) {
    res.writeHead(400, headers('text/plain; charset=utf-8', 'no-store'));
    res.end('Bad Request');
    return;
  }

  // SPA fallback only for extensionless application routes.
  if (!(await fileExists(filePath)) && !extname(filePath)) filePath = join(root, 'index.html');
  if (!(await fileExists(filePath))) {
    res.writeHead(404, headers('text/plain; charset=utf-8', 'no-store'));
    res.end('Not Found');
    return;
  }

  const type = contentTypes[extname(filePath)] || 'application/octet-stream';
  const isHtml = extname(filePath) === '.html';
  const isRuntimeConfig = filePath.endsWith('env-config.js');
  const cache = isHtml || isRuntimeConfig
    ? 'no-store'
    : 'public, max-age=31536000, immutable, stale-while-revalidate=86400';
  const info = await stat(filePath);
  const etag = `"${info.size.toString(16)}-${Math.floor(info.mtimeMs).toString(16)}"`;
  if (req.headers['if-none-match'] === etag) {
    res.writeHead(304, { ...headers(type, cache), ETag: etag });
    res.end();
    return;
  }

  const canCompress = !isHtml && !isRuntimeConfig && info.size > 1024;
  const useBrotli = canCompress && acceptsEncoding(req, 'br');
  const useGzip = canCompress && !useBrotli && acceptsEncoding(req, 'gzip');
  const encoding = useBrotli ? 'br' : useGzip ? 'gzip' : null;
  const responseHeaders = {
    ...headers(type, cache),
    ETag: etag,
    'X-Request-Cache': isHtml || isRuntimeConfig ? 'dynamic' : 'immutable-asset',
    Vary: 'Accept-Encoding',
  };
  if (encoding) {
    responseHeaders['Content-Encoding'] = encoding;
    res.writeHead(200, responseHeaders);
    if (req.method === 'HEAD') res.end();
    else {
      const compressor = useBrotli ? createBrotliCompress() : createGzip();
      createReadStream(filePath).pipe(compressor).pipe(res);
    }
    return;
  }

  res.writeHead(200, { ...responseHeaders, 'Content-Length': info.size });
  if (req.method === 'HEAD') res.end();
  else createReadStream(filePath).pipe(res);
});

server.listen(port, host, () => console.log(`[qaddaha] static server listening on http://${host}:${port}`));
