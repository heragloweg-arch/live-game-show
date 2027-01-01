-- Notification Outbox: atomic enqueue, idempotent delivery to the in-app inbox, RLS and cron.
BEGIN;

INSERT INTO auth.users (
  id, aud, role, email, encrypted_password, email_confirmed_at,
  created_at, updated_at, raw_user_meta_data
)
VALUES (
  '00000000-0000-4000-8000-000000000162',
  'authenticated', 'authenticated',
  'qaddaha-notification-162@example.invalid',
  '', now(), now(), now(),
  jsonb_build_object('username', 'notification_fixture_162', 'display_name', 'Notification Fixture')
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.profiles (id, username, display_name)
VALUES (
  '00000000-0000-4000-8000-000000000162',
  'notification_fixture_162',
  'Notification Fixture'
)
ON CONFLICT (id) DO NOTHING;

DO $notification_outbox_runtime$
DECLARE
  v_user_id CONSTANT UUID := '00000000-0000-4000-8000-000000000162';
  v_event_id UUID;
  v_duplicate_id UUID;
  v_result JSONB;
  v_count INTEGER;
  v_status TEXT;
BEGIN
  v_event_id := public.enqueue_user_notification_atomic(
    v_user_id,
    'اختبار إشعار قدها',
    'هذا إشعار تجريبي داخل صندوق إشعارات الحساب.',
    'ci-notification-fixture-162',
    jsonb_build_object('kind', 'ci_test', 'screen', '/notifications')
  );
  v_duplicate_id := public.enqueue_user_notification_atomic(
    v_user_id,
    'اختبار إشعار قدها',
    'هذا إشعار تجريبي داخل صندوق إشعارات الحساب.',
    'ci-notification-fixture-162',
    jsonb_build_object('kind', 'ci_test', 'screen', '/notifications')
  );

  IF v_event_id IS DISTINCT FROM v_duplicate_id THEN
    RAISE EXCEPTION 'NOTIFICATION_OUTBOX_DEDUPE_ID_MISMATCH';
  END IF;

  SELECT count(*) INTO v_count
  FROM public.event_outbox
  WHERE id = v_event_id AND topic = 'notification' AND event_type = 'notification.user';
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'NOTIFICATION_OUTBOX_EVENT_NOT_CREATED_ONCE: %', v_count;
  END IF;

  v_result := public.process_notification_outbox_batch(25);
  IF COALESCE((v_result->>'ok')::BOOLEAN, FALSE) IS NOT TRUE
     OR COALESCE((v_result->>'completed')::INTEGER, 0) <> 1 THEN
    RAISE EXCEPTION 'NOTIFICATION_OUTBOX_CONSUMER_FAILED: %', v_result;
  END IF;

  SELECT count(*) INTO v_count
  FROM public.user_notifications
  WHERE event_id = v_event_id AND user_id = v_user_id
    AND title = 'اختبار إشعار قدها';
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'NOTIFICATION_INBOX_DELIVERY_NOT_EXACTLY_ONCE: %', v_count;
  END IF;

  SELECT status INTO v_status FROM public.event_outbox WHERE id = v_event_id;
  IF v_status <> 'completed' THEN
    RAISE EXCEPTION 'NOTIFICATION_OUTBOX_NOT_COMPLETED: %', v_status;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_class
    WHERE oid = 'public.user_notifications'::regclass AND relrowsecurity
  ) THEN
    RAISE EXCEPTION 'NOTIFICATION_INBOX_RLS_DISABLED';
  END IF;

  IF has_function_privilege('anon', 'public.process_notification_outbox_batch(integer)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.process_notification_outbox_batch(integer)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.process_notification_outbox_batch(integer)', 'EXECUTE') THEN
    RAISE EXCEPTION 'NOTIFICATION_CONSUMER_EXECUTE_GRANTS_INVALID';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM cron.job
    WHERE jobname = 'qaddaha-notification-outbox'
      AND schedule = '* * * * *'
      AND active
  ) THEN
    RAISE EXCEPTION 'NOTIFICATION_OUTBOX_CRON_NOT_ACTIVE';
  END IF;
END;
$notification_outbox_runtime$;

ROLLBACK;
