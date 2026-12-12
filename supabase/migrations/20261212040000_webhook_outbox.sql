-- Durable outbox for analytics and future notifications. Consumers claim rows with leases.
BEGIN;

CREATE TABLE IF NOT EXISTS public.event_outbox (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  topic TEXT NOT NULL CHECK (topic IN ('analytics', 'notification')),
  event_type TEXT NOT NULL CHECK (length(event_type) BETWEEN 1 AND 120),
  dedupe_key TEXT NOT NULL UNIQUE,
  aggregate_type TEXT,
  aggregate_id UUID,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'completed', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  available_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  locked_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS event_outbox_claim_idx
  ON public.event_outbox (status, available_at, created_at)
  WHERE status IN ('pending', 'processing', 'failed');

ALTER TABLE public.event_outbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.event_outbox FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.event_outbox TO service_role;

CREATE OR REPLACE FUNCTION public.enqueue_outbox_event(
  p_topic TEXT,
  p_event_type TEXT,
  p_dedupe_key TEXT,
  p_payload JSONB DEFAULT '{}'::jsonb,
  p_aggregate_type TEXT DEFAULT NULL,
  p_aggregate_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_row public.event_outbox;
BEGIN
  IF p_topic NOT IN ('analytics', 'notification') THEN RAISE EXCEPTION 'INVALID_OUTBOX_TOPIC'; END IF;
  IF p_dedupe_key IS NULL OR length(p_dedupe_key) NOT BETWEEN 8 AND 240 THEN RAISE EXCEPTION 'INVALID_OUTBOX_DEDUPE_KEY'; END IF;
  IF p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object' THEN RAISE EXCEPTION 'INVALID_OUTBOX_PAYLOAD'; END IF;

  INSERT INTO public.event_outbox(topic, event_type, dedupe_key, aggregate_type, aggregate_id, payload)
  VALUES(p_topic, p_event_type, p_dedupe_key, p_aggregate_type, p_aggregate_id, p_payload)
  ON CONFLICT (dedupe_key) DO NOTHING
  RETURNING * INTO v_row;

  IF v_row.id IS NULL THEN
    SELECT * INTO v_row FROM public.event_outbox WHERE dedupe_key = p_dedupe_key;
    RETURN jsonb_build_object('ok', true, 'created', false, 'duplicate', true, 'id', v_row.id);
  END IF;
  RETURN jsonb_build_object('ok', true, 'created', true, 'duplicate', false, 'id', v_row.id);
END;
$$;
REVOKE ALL ON FUNCTION public.enqueue_outbox_event(TEXT, TEXT, TEXT, JSONB, TEXT, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_outbox_event(TEXT, TEXT, TEXT, JSONB, TEXT, UUID) TO service_role;

CREATE OR REPLACE FUNCTION public.claim_outbox_events(p_topic TEXT DEFAULT NULL, p_limit INTEGER DEFAULT 25, p_lease_seconds INTEGER DEFAULT 120)
RETURNS SETOF public.event_outbox
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF p_limit < 1 OR p_limit > 100 THEN RAISE EXCEPTION 'INVALID_OUTBOX_LIMIT'; END IF;
  IF p_lease_seconds < 10 OR p_lease_seconds > 900 THEN RAISE EXCEPTION 'INVALID_OUTBOX_LEASE'; END IF;

  RETURN QUERY
  WITH candidates AS (
    SELECT id
    FROM public.event_outbox
    WHERE (p_topic IS NULL OR topic = p_topic)
      AND ((status IN ('pending', 'failed') AND available_at <= now())
        OR (status = 'processing' AND locked_at < now() - make_interval(secs => p_lease_seconds)))
    ORDER BY created_at, id
    FOR UPDATE SKIP LOCKED
    LIMIT p_limit
  )
  UPDATE public.event_outbox AS outbox
  SET status = 'processing', locked_at = now(), attempts = outbox.attempts + 1, updated_at = now()
  FROM candidates
  WHERE outbox.id = candidates.id
  RETURNING outbox.*;
END;
$$;
REVOKE ALL ON FUNCTION public.claim_outbox_events(TEXT, INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_outbox_events(TEXT, INTEGER, INTEGER) TO service_role;

CREATE OR REPLACE FUNCTION public.complete_outbox_event(p_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  UPDATE public.event_outbox
  SET status = 'completed', completed_at = now(), locked_at = NULL, updated_at = now()
  WHERE id = p_id AND status = 'processing';
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.complete_outbox_event(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_outbox_event(UUID) TO service_role;

CREATE OR REPLACE FUNCTION public.fail_outbox_event(p_id UUID, p_error TEXT, p_retry_seconds INTEGER DEFAULT 60)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF p_retry_seconds < 10 OR p_retry_seconds > 86400 THEN RAISE EXCEPTION 'INVALID_OUTBOX_RETRY'; END IF;
  UPDATE public.event_outbox
  SET status = CASE WHEN attempts >= 8 THEN 'failed' ELSE 'pending' END,
      available_at = now() + make_interval(secs => p_retry_seconds),
      locked_at = NULL, last_error = left(COALESCE(p_error, 'unknown error'), 1000), updated_at = now()
  WHERE id = p_id AND status = 'processing';
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.fail_outbox_event(UUID, TEXT, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fail_outbox_event(UUID, TEXT, INTEGER) TO service_role;

-- Keep the existing app-open contract and enqueue its analytics event in the same transaction.
CREATE OR REPLACE FUNCTION public.record_app_open_atomic(p_user_id UUID, p_session_id TEXT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $function$
BEGIN
  IF p_user_id IS NULL THEN RAISE EXCEPTION 'USER_ID_REQUIRED'; END IF;
  IF p_session_id IS NULL OR length(p_session_id)<8 OR length(p_session_id)>100 OR p_session_id !~ '^[A-Za-z0-9_-]+$' THEN RAISE EXCEPTION 'INVALID_SESSION_ID'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=p_user_id) THEN RAISE EXCEPTION 'PROFILE_NOT_FOUND'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('qaddaha:app-open:'||p_user_id::text,0));
  IF EXISTS(SELECT 1 FROM public.retention_opens WHERE user_id=p_user_id AND surface='app_open' AND metadata->>'session_id'=p_session_id) THEN
    RETURN jsonb_build_object('ok',true,'recorded',false,'duplicate',true);
  END IF;
  IF EXISTS(SELECT 1 FROM public.retention_opens WHERE user_id=p_user_id AND surface='app_open' AND created_at>now()-interval '90 seconds') THEN
    RETURN jsonb_build_object('ok',true,'recorded',false,'throttled',true);
  END IF;
  INSERT INTO public.retention_opens(user_id,surface,metadata)
  VALUES(p_user_id,'app_open',jsonb_build_object('session_id',p_session_id,'schema_version',1));
  PERFORM public.enqueue_outbox_event(
    'analytics', 'app_open', 'analytics:app_open:'||p_user_id::text||':'||p_session_id,
    jsonb_build_object('user_id', p_user_id, 'session_id', p_session_id), 'user', p_user_id
  );
  RETURN jsonb_build_object('ok',true,'recorded',true);
END;
$function$;
REVOKE ALL ON FUNCTION public.record_app_open_atomic(UUID,TEXT) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.record_app_open_atomic(UUID,TEXT) TO service_role;

COMMIT;
