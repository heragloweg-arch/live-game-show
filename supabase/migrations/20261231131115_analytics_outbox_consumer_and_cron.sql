-- Reconcile analytics app-open outbox consumption without touching notification events.
-- The retention row and outbox row are created atomically by record_app_open_atomic.
BEGIN;

-- These legacy tables have no live client or server consumer and are empty in Production.
DROP TABLE IF EXISTS public.season_scores;
DROP TABLE IF EXISTS public.user_cohorts;

CREATE INDEX IF NOT EXISTS event_outbox_topic_event_type_claim_idx
  ON public.event_outbox (topic, event_type, status, next_attempt_at, created_at)
  WHERE status IN ('pending', 'processing', 'failed');

CREATE OR REPLACE FUNCTION public.claim_outbox_events_for_topic(
  p_topic TEXT,
  p_event_type TEXT,
  p_worker TEXT,
  p_limit INTEGER DEFAULT 50,
  p_lease_seconds INTEGER DEFAULT 600
)
RETURNS SETOF public.event_outbox
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
BEGIN
  IF p_topic NOT IN ('analytics', 'notification') THEN
    RAISE EXCEPTION 'INVALID_OUTBOX_TOPIC';
  END IF;
  IF p_event_type IS NULL OR length(p_event_type) NOT BETWEEN 1 AND 120 THEN
    RAISE EXCEPTION 'INVALID_OUTBOX_EVENT_TYPE';
  END IF;
  IF p_worker IS NULL OR length(p_worker) NOT BETWEEN 3 AND 120 THEN
    RAISE EXCEPTION 'INVALID_OUTBOX_WORKER';
  END IF;
  IF p_limit < 1 OR p_limit > 200 THEN
    RAISE EXCEPTION 'INVALID_OUTBOX_LIMIT';
  END IF;
  IF p_lease_seconds < 30 OR p_lease_seconds > 3600 THEN
    RAISE EXCEPTION 'INVALID_OUTBOX_LEASE';
  END IF;

  RETURN QUERY
  WITH candidates AS (
    SELECT id
    FROM public.event_outbox
    WHERE topic = p_topic
      AND event_type = p_event_type
      AND (
        (status IN ('pending', 'failed') AND next_attempt_at <= now())
        OR (status = 'processing' AND locked_at < now() - make_interval(secs => p_lease_seconds))
      )
    ORDER BY created_at, id
    FOR UPDATE SKIP LOCKED
    LIMIT p_limit
  )
  UPDATE public.event_outbox AS outbox
  SET status = 'processing',
      locked_at = now(),
      locked_by = p_worker,
      attempts = outbox.attempts + 1,
      updated_at = now()
  FROM candidates
  WHERE outbox.id = candidates.id
  RETURNING outbox.*;
END;
$function$;

CREATE OR REPLACE FUNCTION public.process_analytics_outbox_batch(p_limit INTEGER DEFAULT 50)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_event public.event_outbox%ROWTYPE;
  v_worker CONSTANT TEXT := 'pg_cron:analytics-outbox';
  v_claimed INTEGER := 0;
  v_completed INTEGER := 0;
  v_failed INTEGER := 0;
BEGIN
  IF p_limit < 1 OR p_limit > 200 THEN
    RAISE EXCEPTION 'INVALID_OUTBOX_LIMIT';
  END IF;

  FOR v_event IN
    SELECT *
    FROM public.claim_outbox_events_for_topic(
      'analytics', 'app_open', v_worker, p_limit, 600
    )
  LOOP
    v_claimed := v_claimed + 1;

    IF jsonb_typeof(v_event.payload) = 'object'
       AND COALESCE(v_event.payload->>'user_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       AND COALESCE(v_event.payload->>'session_id', '') ~ '^[A-Za-z0-9_-]{8,100}$'
       AND EXISTS (
         SELECT 1
         FROM public.retention_opens AS opened
         WHERE opened.user_id = (v_event.payload->>'user_id')::UUID
           AND opened.surface = 'app_open'
           AND opened.metadata->>'session_id' = v_event.payload->>'session_id'
       )
    THEN
      IF public.complete_outbox_event(v_event.id, v_worker) THEN
        v_completed := v_completed + 1;
      END IF;
    ELSE
      IF public.fail_outbox_event(
        v_event.id,
        v_worker,
        'APP_OPEN_OUTBOX_PAYLOAD_NOT_BACKED_BY_RETENTION_RECORD',
        8
      ) THEN
        v_failed := v_failed + 1;
      END IF;
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'ok', true,
    'claimed', v_claimed,
    'completed', v_completed,
    'failed', v_failed,
    'topic', 'analytics',
    'eventType', 'app_open'
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.claim_outbox_events_for_topic(TEXT, TEXT, TEXT, INTEGER, INTEGER)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.process_analytics_outbox_batch(INTEGER)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_outbox_events_for_topic(TEXT, TEXT, TEXT, INTEGER, INTEGER)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.process_analytics_outbox_batch(INTEGER)
  TO service_role;

DO $schedule_analytics_outbox$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM cron.job WHERE jobname = 'qaddaha-analytics-outbox'
  ) THEN
    PERFORM cron.schedule(
      'qaddaha-analytics-outbox',
      '* * * * *',
      'SELECT public.process_analytics_outbox_batch(100);'
    );
  END IF;
END;
$schedule_analytics_outbox$;

COMMIT;
