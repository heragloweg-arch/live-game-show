-- Verify bounded server telemetry, alert transitions, RLS isolation and cron schedules.
BEGIN;

SELECT set_config('request.jwt.claim.role', 'service_role', TRUE);

DO $ops$
DECLARE
  v_metrics JSONB;
  v_open_alerts INTEGER;
  v_resolved_alerts INTEGER;
BEGIN
  FOR i IN 1..3 LOOP
    PERFORM public.record_ops_http_event(
      'ops-test', '/team', 'POST', 503, 120,
      '0123456789abcdef0123456789abcdef',
      'ops-test-500-' || i::TEXT,
      'TestFailure'
    );
  END LOOP;

  FOR i IN 1..10 LOOP
    PERFORM public.record_ops_http_event(
      'ops-test', '/daily', 'POST', 200, 3000,
      '0123456789abcdef0123456789abcdef',
      'ops-test-slow-' || i::TEXT,
      'SlowRequest'
    );
  END LOOP;

  v_metrics := public.evaluate_ops_alerts();
  IF (v_metrics->>'serverErrors')::INTEGER <> 3
     OR (v_metrics->>'slowRequests')::INTEGER <> 10 THEN
    RAISE EXCEPTION 'OPS_METRIC_AGGREGATION_FAILED: %', v_metrics;
  END IF;

  SELECT count(*)::INTEGER INTO v_open_alerts
  FROM public.ops_alerts
  WHERE alert_key IN ('edge_5xx_burst', 'edge_slow_requests')
    AND status = 'open';
  IF v_open_alerts <> 2 THEN
    RAISE EXCEPTION 'OPS_ALERTS_NOT_OPENED';
  END IF;

  UPDATE public.ops_http_events
  SET occurred_at = now() - INTERVAL '6 minutes'
  WHERE request_id LIKE 'ops-test-%';

  PERFORM public.evaluate_ops_alerts();

  SELECT count(*)::INTEGER INTO v_resolved_alerts
  FROM public.ops_alerts
  WHERE alert_key IN ('edge_5xx_burst', 'edge_slow_requests')
    AND status = 'resolved';
  IF v_resolved_alerts <> 2 THEN
    RAISE EXCEPTION 'OPS_ALERTS_NOT_RESOLVED';
  END IF;

  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.ops_http_events'::regclass)
     OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.ops_alerts'::regclass) THEN
    RAISE EXCEPTION 'OPS_TABLE_RLS_NOT_ENABLED';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename IN ('ops_http_events', 'ops_alerts')
  ) THEN
    RAISE EXCEPTION 'OPS_SERVER_TABLES_MUST_NOT_HAVE_CLIENT_POLICIES';
  END IF;

  IF has_table_privilege('anon', 'public.ops_http_events', 'SELECT')
     OR has_table_privilege('authenticated', 'public.ops_http_events', 'SELECT')
     OR has_table_privilege('anon', 'public.ops_alerts', 'SELECT')
     OR has_table_privilege('authenticated', 'public.ops_alerts', 'SELECT') THEN
    RAISE EXCEPTION 'OPS_TABLE_CLIENT_PRIVILEGES_MUST_REMAIN_REVOKED';
  END IF;

  IF NOT has_function_privilege(
       'service_role',
       'public.record_ops_http_event(text,text,text,integer,integer,text,text,text)',
       'EXECUTE'
     ) THEN
    RAISE EXCEPTION 'OPS_EVENT_RPC_SERVICE_ROLE_GRANT_MISSING';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM cron.job
    WHERE jobname = 'qaddaha-ops-alert-evaluation'
      AND schedule = '*/5 * * * *'
      AND active
  ) OR NOT EXISTS (
    SELECT 1 FROM cron.job
    WHERE jobname = 'qaddaha-ops-event-retention'
      AND schedule = '0 4 * * *'
      AND active
  ) THEN
    RAISE EXCEPTION 'OPS_CRON_SCHEDULES_MISSING';
  END IF;
END;
$ops$;

ROLLBACK;
