-- Outbox regression: app_open is enqueued once, consumed idempotently, and notifications are not claimed.
BEGIN;

INSERT INTO auth.users (
  id, aud, role, email, encrypted_password, email_confirmed_at,
  created_at, updated_at, raw_user_meta_data
)
VALUES (
  '00000000-0000-4000-8000-000000000161',
  'authenticated', 'authenticated',
  'qaddaha-outbox-161@example.invalid',
  '', now(), now(), now(),
  jsonb_build_object('username', 'outbox_fixture_161', 'display_name', 'Outbox Fixture')
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.profiles (id, username, display_name)
VALUES (
  '00000000-0000-4000-8000-000000000161',
  'outbox_fixture_161',
  'Outbox Fixture'
)
ON CONFLICT (id) DO NOTHING;

DO $outbox_runtime$
DECLARE
  v_user_id CONSTANT UUID := '00000000-0000-4000-8000-000000000161';
  v_session_id CONSTANT TEXT := 'outbox-session-161';
  v_dedupe_key TEXT := 'analytics:app_open:00000000-0000-4000-8000-000000000161:outbox-session-161';
  v_payload JSONB;
  v_count INTEGER;
  v_status TEXT;
BEGIN
  PERFORM public.record_app_open_atomic(v_user_id, v_session_id);
  PERFORM public.record_app_open_atomic(v_user_id, v_session_id);

  SELECT count(*) INTO v_count
  FROM public.event_outbox
  WHERE dedupe_key = v_dedupe_key
    AND topic = 'analytics'
    AND event_type = 'app_open';
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'OUTBOX_APP_OPEN_DUPLICATED: %', v_count;
  END IF;

  PERFORM public.enqueue_outbox_event_atomic(
    'notification.test',
    'outbox-fixture-161',
    jsonb_build_object('fixture', TRUE)
  );

  v_payload := public.process_analytics_outbox_batch(25);
  IF COALESCE((v_payload->>'ok')::BOOLEAN, FALSE) IS NOT TRUE
     OR COALESCE((v_payload->>'completed')::INTEGER, 0) <> 1 THEN
    RAISE EXCEPTION 'OUTBOX_ANALYTICS_CONSUMER_FAILED: %', v_payload;
  END IF;

  SELECT status INTO v_status
  FROM public.event_outbox
  WHERE dedupe_key = v_dedupe_key;
  IF v_status <> 'completed' THEN
    RAISE EXCEPTION 'OUTBOX_ANALYTICS_EVENT_NOT_COMPLETED: %', v_status;
  END IF;

  SELECT status INTO v_status
  FROM public.event_outbox
  WHERE dedupe_key = 'notification.test:outbox-fixture-161';
  IF v_status <> 'pending' THEN
    RAISE EXCEPTION 'OUTBOX_NOTIFICATION_EVENT_WAS_CLAIMED: %', v_status;
  END IF;

  IF to_regclass('public.season_scores') IS NOT NULL
     OR to_regclass('public.user_cohorts') IS NOT NULL THEN
    RAISE EXCEPTION 'OUTBOX_SCHEMA_ORPHAN_TABLES_REMAIN';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM cron.job
    WHERE jobname = 'qaddaha-analytics-outbox'
      AND schedule = '* * * * *'
      AND active
  ) THEN
    RAISE EXCEPTION 'OUTBOX_ANALYTICS_CRON_NOT_ACTIVE';
  END IF;
END;
$outbox_runtime$;

ROLLBACK;
