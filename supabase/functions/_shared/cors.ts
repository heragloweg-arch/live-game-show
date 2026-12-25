import { serve } from 'https://deno.land/std@0.208.0/http/server.ts';

const parseOrigins = (value: string | undefined) => (value ?? '')
  .split(',')
  .map((origin) => origin.trim().replace(/\/$/, ''))
  .filter(Boolean);

const allowedOrigins = new Set([
  'https://qaddaha.app',
  'https://www.qaddaha.app',
  'https://live-game-show-production.up.railway.app',
  'capacitor://localhost',
  'https://localhost',
  ...parseOrigins(Deno.env.get('CORS_ALLOWED_ORIGIN')),
  ...parseOrigins(Deno.env.get('CORS_EXTRA_ALLOWED_ORIGINS')),
]);

export function getCorsHeaders(req?: Request): Record<string, string> {
  const requestOrigin = req?.headers.get('Origin')?.trim().replace(/\/$/, '') ?? '';
  const headers: Record<string, string> = {
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-requested-with',
    'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
    'Vary': 'Origin',
  };
  // Requests without Origin are non-browser clients; do not emit an arbitrary ACAO.
  // Unknown browser origins receive no Access-Control-Allow-Origin header.
  if (requestOrigin && allowedOrigins.has(requestOrigin)) {
    headers['Access-Control-Allow-Origin'] = requestOrigin;
  }
  return headers;
}

// Legacy response helpers are wrapped by serveWithCors, which replaces these headers per request.
export const corsHeaders = getCorsHeaders();

export function handleCors(req: Request): Response | null {
  if (req.method !== 'OPTIONS') return null;
  return new Response(null, { status: 204, headers: getCorsHeaders(req) });
}

export function serveWithCors(handler: (req: Request) => Response | Promise<Response>) {
  return serve(async (req) => {
    const response = await handler(req);
    const headers = new Headers(response.headers);
    for (const [key, value] of Object.entries(getCorsHeaders(req))) headers.set(key, value);
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  });
}
