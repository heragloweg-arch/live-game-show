-- Low-cost observability: W3C/OTLP spans are emitted by the shared Edge wrapper;
-- only slow/error summaries are persisted for alert evaluation and 7-day retention.
BEGIN;

CREATE TABLE IF NOT EXISTS public.ops_http_events (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  function_name TEXT NOT NULL,
  route TEXT NOT NULL,
  method TEXT NOT NULL,
  status_code INTEGER NOT NULL,
  duration_ms INTEGER NOT NULL,
  trace_id TEXT NOT NULL,
  request_id TEXT NOT NULL,
  error_type TEXT
);

CREATE INDEX IF NOT EXISTS ops_http_events_occurred_at_idx
  ON public.ops_http_events(occurred_at DESC);
CREATE INDEX IF NOT EXISTS ops_http_events_status_time_idx
  ON public.ops_http_events(status_code, occurred_at DESC);
CREATE INDEX IF NOT EXISTS ops_http_events_slow_time_idx
  ON public.ops_http_events(duration_ms DESC, occurred_at DESC);

CREATE TABLE IF NOT EXISTS public.ops_alerts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  alert_key TEXT NOT NULL UNIQUE,
  severity TEXT NOT NULL CHECK (severity IN ('warning', 'critical')),
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
  opened_at TIMESTAMPTZ,
  last_seen_at TIMESTAMPTZ,
  resolved_at TIMESTAMPTZ,
  occurrences INTEGER NOT NULL DEFAULT 0 CHECK (occurrences >= 0),
  details JSONB NOT NULL DEFAULT '{}'::JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.ops_http_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ops_alerts ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.ops_http_events, public.ops_alerts FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.ops_alerts TO service_role;

CREATE OR REPLACE FUNCTION public.record_ops_http_event(
  p_function_name TEXT,
  p_route TEXT,
  p_method TEXT,
  p_status_code INTEGER,
  p_duration_ms INTEGER,
  p_trace_id TEXT,
  p_request_id TEXT,
  p_error_type TEXT DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_error_type TEXT;
BEGIN
  IF p_function_name IS NULL OR p_function_name !~ '^[A-Za-z0-9_-]{1,80}$' THEN
    RAISE EXCEPTION 'INVALID_OPS_FUNCTION_NAME';
  END IF;
  IF p_route IS NULL OR p_route !~ '^/[A-Za-z0-9/_-]{1,200}$' THEN
    RAISE EXCEPTION 'INVALID_OPS_ROUTE';
  END IF;
  IF p_method IS NULL OR p_method NOT IN ('GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS') THEN
    RAISE EXCEPTION 'INVALID_OPS_METHOD';
  END IF;
  IF p_status_code IS NULL OR p_status_code < 100 OR p_status_code > 599 THEN
    RAISE EXCEPTION 'INVALID_OPS_STATUS';
  END IF;
  IF p_duration_ms IS NULL OR p_duration_ms < 0 OR p_duration_ms > 300000 THEN
    RAISE EXCEPTION 'INVALID_OPS_DURATION';
  END IF;
  IF p_trace_id IS NULL OR p_trace_id !~ '^[0-9a-fA-F]{32}$' THEN
    RAISE EXCEPTION 'INVALID_OPS_TRACE_ID';
  END IF;
  IF p_request_id IS NULL OR p_request_id !~ '^[A-Za-z0-9._-]{8,128}$' THEN
    RAISE EXCEPTION 'INVALID_OPS_REQUEST_ID';
  END IF;

  -- Keep the event store bounded: only server errors and slow requests are persisted.
  IF p_status_code < 500 AND p_duration_ms < 2500 THEN
    RETURN;
  END IF;

  v_error_type := NULLIF(left(regexp_replace(COALESCE(p_error_type, ''), '[^A-Za-z0-9_.-]', '', 'g'), 80), '');

  INSERT INTO public.ops_http_events(
    function_name, route, method, status_code, duration_ms,
    trace_id, request_id, error_type
  )
  VALUES(
    p_function_name, p_route, p_method, p_status_code, p_duration_ms,
    lower(p_trace_id), p_request_id, v_error_type
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.evaluate_ops_alerts()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_server_errors INTEGER := 0;
  v_slow_requests INTEGER := 0;
  v_window_start TIMESTAMPTZ := now() - INTERVAL '5 minutes';
BEGIN
  SELECT
    count(*) FILTER (WHERE status_code >= 500)::INTEGER,
    count(*) FILTER (WHERE duration_ms >= 2500)::INTEGER
  INTO v_server_errors, v_slow_requests
  FROM public.ops_http_events
  WHERE occurred_at >= v_window_start;

  IF v_server_errors >= 3 THEN
    INSERT INTO public.ops_alerts(
      alert_key, severity, title, status,
      opened_at, last_seen_at, resolved_at, occurrences, details, updated_at
    )
    VALUES(
      'edge_5xx_burst', 'critical', 'تزايد أخطاء الخادم 5xx', 'open',
      now(), now(), NULL, 1,
      jsonb_build_object('eventsIn5m', v_server_errors, 'windowStart', v_window_start),
      now()
    )
    ON CONFLICT (alert_key) DO UPDATE
    SET severity = EXCLUDED.severity,
        title = EXCLUDED.title,
        status = 'open',
        opened_at = CASE
          WHEN public.ops_alerts.status = 'resolved' THEN now()
          ELSE public.ops_alerts.opened_at
        END,
        last_seen_at = now(),
        resolved_at = NULL,
        occurrences = public.ops_alerts.occurrences + 1,
        details = EXCLUDED.details,
        updated_at = now();
  ELSE
    UPDATE public.ops_alerts
    SET status = 'resolved', resolved_at = now(), updated_at = now()
    WHERE alert_key = 'edge_5xx_burst' AND status = 'open';
  END IF;

  IF v_slow_requests >= 10 THEN
    INSERT INTO public.ops_alerts(
      alert_key, severity, title, status,
      opened_at, last_seen_at, resolved_at, occurrences, details, updated_at
    )
    VALUES(
      'edge_slow_requests', 'warning', 'ارتفاع الطلبات البطيئة', 'open',
      now(), now(), NULL, 1,
      jsonb_build_object('slowRequestsIn5m', v_slow_requests, 'thresholdMs', 2500, 'windowStart', v_window_start),
      now()
    )
    ON CONFLICT (alert_key) DO UPDATE
    SET severity = EXCLUDED.severity,
        title = EXCLUDED.title,
        status = 'open',
        opened_at = CASE
          WHEN public.ops_alerts.status = 'resolved' THEN now()
          ELSE public.ops_alerts.opened_at
        END,
        last_seen_at = now(),
        resolved_at = NULL,
        occurrences = public.ops_alerts.occurrences + 1,
        details = EXCLUDED.details,
        updated_at = now();
  ELSE
    UPDATE public.ops_alerts
    SET status = 'resolved', resolved_at = now(), updated_at = now()
    WHERE alert_key = 'edge_slow_requests' AND status = 'open';
  END IF;

  RETURN jsonb_build_object(
    'windowSeconds', 300,
    'serverErrors', v_server_errors,
    'slowRequests', v_slow_requests
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.record_ops_http_event(TEXT, TEXT, TEXT, INTEGER, INTEGER, TEXT, TEXT, TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_ops_http_event(TEXT, TEXT, TEXT, INTEGER, INTEGER, TEXT, TEXT, TEXT)
  TO service_role;

REVOKE ALL ON FUNCTION public.evaluate_ops_alerts() FROM PUBLIC, anon, authenticated, service_role;

COMMENT ON TABLE public.ops_http_events IS
  'Server-only, bounded telemetry for 5xx and slow Supabase Edge requests. No user identifiers or request payloads.';
COMMENT ON TABLE public.ops_alerts IS
  'Server-only operational alert state generated by the pg_cron evaluator.';

SELECT cron.schedule(
  'qaddaha-ops-alert-evaluation',
  '*/5 * * * *',
  'SELECT public.evaluate_ops_alerts();'
);

SELECT cron.schedule(
  'qaddaha-ops-event-retention',
  '0 4 * * *',
  'DELETE FROM public.ops_http_events WHERE occurred_at < now() - interval ''7 days'';'
);

COMMIT;
