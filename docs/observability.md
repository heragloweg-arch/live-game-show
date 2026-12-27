# Qaddaha Edge Observability

## What is active in code

Every Supabase Edge Function using `serveWithCors` now:

- Accepts and propagates W3C `traceparent`.
- Returns `traceparent`, `x-request-id`, and `server-timing` headers.
- Emits structured request-span logs with route, method, status, duration, trace ID and span ID.
- Builds OTLP/HTTP JSON server spans.
- Persists only 5xx responses and requests taking at least 2,500 ms to the server-only `ops_http_events` table.
- Never stores request bodies, authorization headers, user IDs, or client IP addresses in the ops event table.

## External OTLP collector (optional)

No external monitoring account or paid service is required for the built-in logs and database alerts.

To export spans to an OTLP/HTTP JSON collector, configure these Supabase Edge Function secrets:

- `OTEL_EXPORTER_OTLP_ENDPOINT`: HTTPS collector base URL, or a URL ending in `/v1/traces`.
- `OTEL_EXPORTER_OTLP_HEADERS`: optional comma-separated headers such as `Authorization=Bearer <token>`.

Do not commit collector tokens or paste them into source files. Non-TLS endpoints are rejected except localhost development endpoints. Incoming unsampled W3C traces remain unsampled.

## Built-in alert rules

The PostgreSQL evaluator runs every five minutes using the existing `pg_cron` extension:

- Critical: at least 3 HTTP 5xx events in the previous five minutes.
- Warning: at least 10 slow requests (2,500 ms or longer) in the previous five minutes.

Alerts are stored in `public.ops_alerts`, with open/resolved state and event-window details. The event table is retained for seven days. These tables are RLS-enabled and intentionally have no client policies or client grants.

## Remaining external setup

- Configure an OTLP collector only if an external trace UI is required.
- Enable Supabase Auth leaked-password protection in the Supabase Dashboard before public release; this is a project Auth setting and is not changed by these migrations.
- Connect an outbound notification destination only if push/email/Telegram alert delivery is required. The built-in database alert state does not claim to send external notifications.
