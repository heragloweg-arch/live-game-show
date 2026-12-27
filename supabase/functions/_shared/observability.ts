export type ServerTraceContext = {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  traceFlags: string;
  sampled: boolean;
  requestId: string;
  functionName: string;
  route: string;
  method: string;
  host: string;
  startTimeUnixNano: string;
  startPerfMs: number;
};

const TRACEPARENT = /^00-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/i;
const HEX = /^[0-9a-f]+$/i;

function randomHex(bytes: number): string {
  const data = new Uint8Array(bytes);
  crypto.getRandomValues(data);
  return [...data].map((value) => value.toString(16).padStart(2, '0')).join('');
}

function nonZeroHex(value: string): boolean {
  return HEX.test(value) && !/^0+$/.test(value);
}

export function parseTraceparent(value: string | null): {
  traceId: string;
  parentSpanId: string;
  traceFlags: string;
} | null {
  if (!value) return null;
  const match = TRACEPARENT.exec(value.trim());
  if (!match) return null;
  const [, traceId, parentSpanId, traceFlags] = match;
  if (!nonZeroHex(traceId) || !nonZeroHex(parentSpanId)) return null;
  return {
    traceId: traceId.toLowerCase(),
    parentSpanId: parentSpanId.toLowerCase(),
    traceFlags: traceFlags.toLowerCase(),
  };
}

function safeRequestId(value: string | null, fallback: string): string {
  if (!value) return fallback;
  const normalized = value.trim();
  if (normalized.length < 8 || normalized.length > 128 || !/^[A-Za-z0-9._-]+$/.test(normalized)) {
    return fallback;
  }
  return normalized;
}

export function createServerTrace(req: Request): ServerTraceContext {
  const incoming = parseTraceparent(req.headers.get('traceparent'));
  const traceId = incoming?.traceId ?? randomHex(16);
  const spanId = randomHex(8);
  const url = new URL(req.url);
  const segments = url.pathname.split('/').filter(Boolean);
  const functionName = segments.at(-1) ?? 'unknown';
  const route = `/${functionName.replace(/[^A-Za-z0-9_-]/g, '') || 'unknown'}`;

  return {
    traceId,
    spanId,
    parentSpanId: incoming?.parentSpanId,
    traceFlags: incoming?.traceFlags ?? '01',
    sampled: incoming ? (Number.parseInt(incoming.traceFlags, 16) & 1) === 1 : true,
    requestId: safeRequestId(req.headers.get('x-request-id'), traceId),
    functionName,
    route,
    method: req.method.toUpperCase(),
    host: url.hostname,
    startTimeUnixNano: (BigInt(Date.now()) * 1_000_000n).toString(),
    startPerfMs: performance.now(),
  };
}

export function responseTraceparent(trace: ServerTraceContext): string {
  return `00-${trace.traceId}-${trace.spanId}-${trace.traceFlags}`;
}

export function buildOtlpTracePayload(
  trace: ServerTraceContext,
  statusCode: number,
  durationMs: number,
  endTimeUnixNano = (BigInt(Date.now()) * 1_000_000n).toString(),
  errorType?: string,
): Record<string, unknown> {
  const attributes = [
    { key: 'http.request.method', value: { stringValue: trace.method } },
    { key: 'http.route', value: { stringValue: trace.route } },
    { key: 'url.path', value: { stringValue: trace.route } },
    { key: 'server.address', value: { stringValue: trace.host } },
    { key: 'http.response.status_code', value: { intValue: String(statusCode) } },
    { key: 'qaddaha.function.name', value: { stringValue: trace.functionName } },
    { key: 'qaddaha.request.id', value: { stringValue: trace.requestId } },
    { key: 'http.server.duration_ms', value: { doubleValue: durationMs } },
  ];
  if (errorType) {
    attributes.push({ key: 'exception.type', value: { stringValue: errorType.slice(0, 80) } });
  }

  const span: Record<string, unknown> = {
    traceId: trace.traceId,
    spanId: trace.spanId,
    name: `${trace.method} ${trace.route}`,
    kind: 2,
    startTimeUnixNano: trace.startTimeUnixNano,
    endTimeUnixNano,
    attributes,
    status: { code: statusCode >= 500 ? 2 : 0 },
    droppedAttributesCount: 0,
    events: [],
    links: [],
  };
  if (trace.parentSpanId) span.parentSpanId = trace.parentSpanId;

  return {
    resourceSpans: [{
      resource: {
        attributes: [
          { key: 'service.name', value: { stringValue: 'qaddaha-supabase-edge' } },
          { key: 'service.namespace', value: { stringValue: 'qaddaha' } },
          { key: 'deployment.environment', value: { stringValue: 'production' } },
        ],
      },
      scopeSpans: [{
        scope: { name: 'qaddaha.edge.http', version: '1.0.0' },
        spans: [span],
      }],
    }],
  };
}

export function parseOtlpHeaders(value: string | undefined): Record<string, string> {
  const headers: Record<string, string> = {};
  if (!value) return headers;
  for (const part of value.split(',')) {
    const separator = part.indexOf('=');
    if (separator <= 0) continue;
    const key = part.slice(0, separator).trim();
    const headerValue = part.slice(separator + 1).trim();
    if (!/^[A-Za-z0-9-]+$/.test(key) || !headerValue) continue;
    headers[key] = headerValue;
  }
  return headers;
}

export function otlpTracesUrl(endpoint: string): string | null {
  try {
    const url = new URL(endpoint);
    if (url.protocol !== 'https:' && url.hostname !== 'localhost' && url.hostname !== '127.0.0.1') {
      return null;
    }
    url.pathname = url.pathname.replace(/\/+$/, '');
    if (!url.pathname.endsWith('/v1/traces')) {
      url.pathname = `${url.pathname}/v1/traces`.replace(/^\/\/v1/, '/v1');
    }
    url.search = '';
    url.hash = '';
    return url.toString();
  } catch {
    return null;
  }
}
