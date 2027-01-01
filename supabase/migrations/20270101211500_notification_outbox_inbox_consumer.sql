-- Durable in-app notification inbox and notification-topic Outbox consumer.
BEGIN;

CREATE TABLE IF NOT EXISTS public.user_notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL UNIQUE REFERENCES public.event_outbox(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 160),
  body TEXT NOT NULL CHECK (length(btrim(body)) BETWEEN 1 AND 2000),
  data JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(data) = 'object'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  read_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS user_notifications_user_created_idx
  ON public.user_notifications (user_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS user_notifications_unread_idx
  ON public.user_notifications (user_id, created_at DESC)
  WHERE read_at IS NULL;

ALTER TABLE public.user_notifications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.user_notifications FROM PUBLIC, anon, authenticated;
GRANT SELECT, UPDATE (read_at) ON public.user_notifications TO authenticated;

DROP POLICY IF EXISTS user_notifications_select_own ON public.user_notifications;
CREATE POLICY user_notifications_select_own
  ON public.user_notifications FOR SELECT TO authenticated
  USING ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS user_notifications_mark_own_read ON public.user_notifications;
CREATE POLICY user_notifications_mark_own_read
  ON public.user_notifications FOR UPDATE TO authenticated
  USING ((SELECT auth.uid()) = user_id)
  WITH CHECK ((SELECT auth.uid()) = user_id);

CREATE OR REPLACE FUNCTION public.enqueue_user_notification_atomic(
  p_user_id UUID,
  p_title TEXT,
  p_body TEXT,
  p_dedupe_key TEXT,
  p_data JSONB DEFAULT '{}'::jsonb
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_event_id UUID;
BEGIN
  IF p_user_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_user_id) THEN
    RAISE EXCEPTION 'NOTIFICATION_RECIPIENT_NOT_FOUND';
  END IF;
  IF p_title IS NULL OR length(btrim(p_title)) NOT BETWEEN 1 AND 160 THEN
    RAISE EXCEPTION 'INVALID_NOTIFICATION_TITLE';
  END IF;
  IF p_body IS NULL OR length(btrim(p_body)) NOT BETWEEN 1 AND 2000 THEN
    RAISE EXCEPTION 'INVALID_NOTIFICATION_BODY';
  END IF;
  IF p_dedupe_key IS NULL OR length(p_dedupe_key) NOT BETWEEN 8 AND 220 THEN
    RAISE EXCEPTION 'INVALID_NOTIFICATION_DEDUPE_KEY';
  END IF;
  IF p_data IS NULL OR jsonb_typeof(p_data) <> 'object' THEN
    RAISE EXCEPTION 'INVALID_NOTIFICATION_DATA';
  END IF;

  v_event_id := public.enqueue_outbox_event_atomic(
    'notification.user',
    p_dedupe_key,
    jsonb_build_object(
      'user_id', p_user_id,
      'title', btrim(p_title),
      'body', btrim(p_body),
      'data', p_data
    )
  );
  RETURN v_event_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.process_notification_outbox_batch(p_limit INTEGER DEFAULT 50)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_event public.event_outbox%ROWTYPE;
  v_worker CONSTANT TEXT := 'pg_cron:notification-outbox';
  v_claimed INTEGER := 0;
  v_completed INTEGER := 0;
  v_failed INTEGER := 0;
  v_user_id UUID;
BEGIN
  IF p_limit < 1 OR p_limit > 200 THEN
    RAISE EXCEPTION 'INVALID_NOTIFICATION_OUTBOX_LIMIT';
  END IF;

  FOR v_event IN
    WITH candidates AS (
      SELECT id
      FROM public.event_outbox
      WHERE topic = 'notification'
        AND (
          (status IN ('pending', 'failed') AND next_attempt_at <= now())
          OR (status = 'processing' AND locked_at < now() - interval '10 minutes')
        )
      ORDER BY created_at, id
      FOR UPDATE SKIP LOCKED
      LIMIT p_limit
    )
    UPDATE public.event_outbox AS outbox
    SET status = 'processing',
        locked_at = now(),
        locked_by = v_worker,
        attempts = outbox.attempts + 1,
        updated_at = now()
    FROM candidates
    WHERE outbox.id = candidates.id
    RETURNING outbox.*
  LOOP
    v_claimed := v_claimed + 1;

    IF v_event.event_type <> 'notification.user' THEN
      IF public.fail_outbox_event(
        v_event.id, v_worker,
        'UNSUPPORTED_NOTIFICATION_EVENT_TYPE:' || left(v_event.event_type, 100),
        8
      ) THEN
        v_failed := v_failed + 1;
      END IF;
      CONTINUE;
    END IF;

    IF jsonb_typeof(v_event.payload) <> 'object'
       OR COALESCE(v_event.payload->>'user_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       OR length(btrim(COALESCE(v_event.payload->>'title', ''))) NOT BETWEEN 1 AND 160
       OR length(btrim(COALESCE(v_event.payload->>'body', ''))) NOT BETWEEN 1 AND 2000
       OR (v_event.payload ? 'data' AND jsonb_typeof(v_event.payload->'data') <> 'object')
    THEN
      IF public.fail_outbox_event(
        v_event.id, v_worker, 'INVALID_NOTIFICATION_OUTBOX_PAYLOAD', 8
      ) THEN
        v_failed := v_failed + 1;
      END IF;
      CONTINUE;
    END IF;

    v_user_id := (v_event.payload->>'user_id')::UUID;
    IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = v_user_id) THEN
      IF public.fail_outbox_event(
        v_event.id, v_worker, 'NOTIFICATION_RECIPIENT_PROFILE_MISSING', 8
      ) THEN
        v_failed := v_failed + 1;
      END IF;
      CONTINUE;
    END IF;

    INSERT INTO public.user_notifications (
      event_id, user_id, title, body, data
    )
    VALUES (
      v_event.id,
      v_user_id,
      btrim(v_event.payload->>'title'),
      btrim(v_event.payload->>'body'),
      COALESCE(v_event.payload->'data', '{}'::jsonb)
    )
    ON CONFLICT (event_id) DO NOTHING;

    IF public.complete_outbox_event(v_event.id, v_worker) THEN
      v_completed := v_completed + 1;
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'ok', true,
    'topic', 'notification',
    'claimed', v_claimed,
    'completed', v_completed,
    'failed', v_failed
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.enqueue_user_notification_atomic(UUID, TEXT, TEXT, TEXT, JSONB)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.process_notification_outbox_batch(INTEGER)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_user_notification_atomic(UUID, TEXT, TEXT, TEXT, JSONB)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.process_notification_outbox_batch(INTEGER)
  TO service_role;
GRANT ALL ON public.user_notifications TO service_role;

DO $schedule_notification_outbox$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM cron.job WHERE jobname = 'qaddaha-notification-outbox'
  ) THEN
    PERFORM cron.schedule(
      'qaddaha-notification-outbox',
      '* * * * *',
      'SELECT public.process_notification_outbox_batch(100);'
    );
  END IF;
END;
$schedule_notification_outbox$;

COMMIT;
