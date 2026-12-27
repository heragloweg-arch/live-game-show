import { serve } from 'https://deno.land/std@0.208.0/http/server.ts';
import {
  buildOtlpTracePayload,
  createServerTrace,
  otlpTracesUrl,
  parseOtlpHeaders,
  responseTraceparent,
  type ServerTraceContext,
} from './observability.ts';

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
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-requested-with, traceparent, x-request-id',
    'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
    'Access-Control-Expose-Headers': 'x-request-id, traceparent, server-timing',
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

function dispatchBackground(task: Promise<unknown>): void {
  const runtime = globalThis as unknown as {
    EdgeRuntime?: { waitUntil?: (promise: Promise<unknown>) => void };
  };
  if (runtime.EdgeRuntime?.waitUntil) {
    runtime.EdgeRuntime.waitUntil(task);
    return;
  }
  void task.catch((error) => console.error('[observability] background task failed', {
    errorType: error instanceof Error ? error.name : 'UnknownError',
  }));
}

async function exportServerSpan(
  trace: ServerTraceContext,
  statusCode: number,
  durationMs: number,
  errorType?: string,
): Promise<void> {
  const severity = statusCode >= 500 ? 'ERROR' : durationMs >= 2500 ? 'WARN' : 'INFO';
  console.log(JSON.stringify({
    timestamp: new Date().toISOString(),
    severity,
    event: 'http.server.request',
    service: 'qaddaha-supabase-edge',
    trace_id: trace.traceId,
    span_id: trace.spanId,
    parent_span_id: trace.parentSpanId ?? null,
    request_id: trace.requestId,
    function_name: trace.functionName,
    route: trace.route,
    method: trace.method,
    status_code: statusCode,
    duration_ms: Math.round(durationMs * 100) / 100,
    error_type: errorType ?? null,
  }));

  const endpoint = Deno.env.get('OTEL_EXPORTER_OTLP_ENDPOINT');
  const url = endpoint ? otlpTracesUrl(endpoint) : null;
  if (!url || !trace.sampled) return;

  const headers = new Headers({
    'content-type': 'application/json',
    ...parseOtlpHeaders(Deno.env.get('OTEL_EXPORTER_OTLP_HEADERS')),
  });
  const payload = buildOtlpTracePayload(trace, statusCode, durationMs, undefined, errorType);
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(1200),
    });
    if (!response.ok) {
      console.error('[observability] OTLP export rejected', {
        status: response.status,
        traceId: trace.traceId,
      });
    }
  } catch (error) {
    console.error('[observability] OTLP export failed', {
      errorType: error instanceof Error ? error.name : 'UnknownError',
      traceId: trace.traceId,
    });
  }
}

async function persistOpsEvent(
  trace: ServerTraceContext,
  statusCode: number,
  durationMs: number,
  errorType?: string,
): Promise<void> {
  if (statusCode < 500 && durationMs < 2500) return;
  const supabaseUrl = Deno.env.get('SUPABASE_URL')?.replace(/\\/$/, '');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !serviceRoleKey) return;

  try {
    const response = await fetch(`${supabaseUrl}/rest/v1/rpc/record_ops_http_event`, {
      method: 'POST',
      headers: {
        apikey: serviceRoleKey,
        authorization: `Bearer ${serviceRoleKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        p_function_name: trace.functionName,
        p_route: trace.route,
        p_method: trace.method,
        p_status_code: statusCode,
        p_duration_ms: Math.round(durationMs),
        p_trace_id: trace.traceId,
        p_request_id: trace.requestId,
        p_error_type: errorType ?? (statusCode >= 500 ? `HTTP_${statusCode}` : 'SLOW_REQUEST'),
      }),
      signal: AbortSignal.timeout(900),
    });
    if (!response.ok) {
      console.error('[observability] ops event persistence rejected', {
        status: response.status,
        traceId: trace.traceId,
      });
    }
  } catch (error) {
    console.error('[observability] ops event persistence failed', {
      errorType: error instanceof Error ? error.name : 'UnknownError',
      traceId: trace.traceId,
    });
  }
}

export function serveWithCors(handler: (req: Request) => Response | Promise<Response>) {
  return serve(async (req) => {
    const trace = createServerTrace(req);
    const headersForRequest = getCorsHeaders(req);
    let response: Response;
    let errorType: string | undefined;

    try {
      response = await handler(req);
    } catch (error) {
      errorType = error instanceof Error ? error.name : 'UnhandledError';
      console.error('[edge] unhandled request exception', {
        functionName: trace.functionName,
        traceId: trace.traceId,
        requestId: trace.requestId,
        errorType,
      });
      response = new Response(JSON.stringify({
        error: 'INTERNAL_SERVER_ERROR',
        requestId: trace.requestId,
      }), {
        status: 500,
        headers: { 'content-type': 'application/json' },
      });
    }

    const durationMs = Math.max(0, performance.now() - trace.startPerfMs);
    if (response.status >= 500 && !errorType) errorType = `HTTP_${response.status}`;

    const headers = new Headers(response.headers);
    for (const [key, value] of Object.entries(headersForRequest)) headers.set(key, value);
    headers.set('x-request-id', trace.requestId);
    headers.set('traceparent', responseTraceparent(trace));
    headers.set('server-timing', `app;dur=${Math.round(durationMs * 100) / 100}`);

    const result = new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });

    if (req.method !== 'OPTIONS') {
      const background = Promise.all([
        exportServerSpan(trace, response.status, durationMs, errorType),
        persistOpsEvent(trace, response.status, durationMs, errorType),
      ]);
      dispatchBackground(background);
    }
    return result;
  });
}
