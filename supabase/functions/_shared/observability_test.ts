import {
  buildOtlpTracePayload,
  createServerTrace,
  otlpTracesUrl,
  parseOtlpHeaders,
  parseTraceparent,
  responseTraceparent,
} from './observability.ts';

Deno.test('W3C traceparent is parsed and rejects zero or malformed identifiers', () => {
  const valid = parseTraceparent('00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01');
  if (!valid) throw new Error('valid traceparent was rejected');
  if (valid.traceId !== '4bf92f3577b34da6a3ce929d0e0e4736') throw new Error('trace id mismatch');
  if (valid.parentSpanId !== '00f067aa0ba902b7') throw new Error('parent span mismatch');
  if (parseTraceparent('00-00000000000000000000000000000000-00f067aa0ba902b7-01')) {
    throw new Error('zero trace id must be rejected');
  }
  if (parseTraceparent('not-a-traceparent')) throw new Error('malformed traceparent must be rejected');
});

Deno.test('server span keeps trace context, strips query strings and sanitizes request ids', () => {
  const req = new Request(
    'https://project.supabase.co/functions/v1/team?invite=private-token',
    {
      method: 'POST',
      headers: {
        traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
        'x-request-id': 'qaddaha-test-123',
      },
    },
  );
  const trace = createServerTrace(req);
  if (trace.traceId !== '4bf92f3577b34da6a3ce929d0e0e4736') throw new Error('parent trace was not propagated');
  if (trace.parentSpanId !== '00f067aa0ba902b7') throw new Error('parent span was not propagated');
  if (trace.requestId !== 'qaddaha-test-123') throw new Error('request id was not preserved');
  if (trace.route !== '/team') throw new Error('route should not contain query or path identifiers');
  if (trace.method !== 'POST') throw new Error('HTTP method mismatch');
  if (responseTraceparent(trace) !== `00-${trace.traceId}-${trace.spanId}-01`) {
    throw new Error('response traceparent is invalid');
  }

  const unsafe = createServerTrace(new Request('https://project.supabase.co/functions/v1/team', {
    headers: { 'x-request-id': 'bad\r\ninjection' },
  }));
  if (unsafe.requestId !== unsafe.traceId) throw new Error('unsafe request id was not replaced');
});

Deno.test('OTLP JSON payload uses server span semantics and excludes query parameters', () => {
  const trace = createServerTrace(new Request('https://project.supabase.co/functions/v1/daily?user=secret'));
  const payload = buildOtlpTracePayload(trace, 503, 3200, '1766860000000000000', 'UpstreamUnavailable');
  const resourceSpans = payload.resourceSpans as Array<Record<string, unknown>>;
  const scopeSpans = resourceSpans[0].scopeSpans as Array<Record<string, unknown>>;
  const spans = scopeSpans[0].spans as Array<Record<string, unknown>>;
  const span = spans[0];
  if (span.kind !== 2) throw new Error('HTTP span must be SERVER kind');
  if ((span.status as { code: number }).code !== 2) throw new Error('5xx must mark the span as error');
  if (span.traceId !== trace.traceId || span.spanId !== trace.spanId) throw new Error('span ids mismatch');
  if (JSON.stringify(payload).includes('secret')) throw new Error('query string leaked into telemetry');
});

Deno.test('OTLP endpoint and headers are parsed safely', () => {
  if (otlpTracesUrl('https://otel.example.com') !== 'https://otel.example.com/v1/traces') {
    throw new Error('base OTLP endpoint was not expanded');
  }
  if (otlpTracesUrl('http://otel.example.com') !== null) {
    throw new Error('non-TLS OTLP endpoint must be rejected outside localhost');
  }
  if (otlpTracesUrl('http://localhost:4318') !== 'http://localhost:4318/v1/traces') {
    throw new Error('localhost OTLP endpoint should be allowed for development');
  }
  const headers = parseOtlpHeaders('Authorization=Bearer-token, x-tenant-id=demo');
  if (headers.Authorization !== 'Bearer-token' || headers['x-tenant-id'] !== 'demo') {
    throw new Error('OTLP headers were not parsed');
  }
});
