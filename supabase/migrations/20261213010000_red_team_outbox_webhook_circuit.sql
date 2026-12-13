-- Red Team P1: compatible outbox/retry/circuit state. Wallet and match truth never use this path.
-- event_outbox already exists in Production with topic/dedupe_key/available_at.
ALTER TABLE public.event_outbox ADD COLUMN IF NOT EXISTS next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT now();
ALTER TABLE public.event_outbox ADD COLUMN IF NOT EXISTS locked_by TEXT;
UPDATE public.event_outbox SET next_attempt_at = available_at WHERE next_attempt_at IS NULL;
ALTER TABLE public.event_outbox DROP CONSTRAINT IF EXISTS event_outbox_status_check;
ALTER TABLE public.event_outbox ADD CONSTRAINT event_outbox_status_check CHECK (status IN ('pending','processing','completed','failed','dead_letter'));
CREATE INDEX IF NOT EXISTS idx_event_outbox_claim ON public.event_outbox(status, next_attempt_at, created_at);

CREATE TABLE IF NOT EXISTS public.webhook_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), provider TEXT NOT NULL, event_key TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'processing' CHECK (status IN ('processing','completed','failed','dead_letter')),
  attempts INTEGER NOT NULL DEFAULT 1 CHECK (attempts >= 1), last_error TEXT,
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(), last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(), completed_at TIMESTAMPTZ,
  UNIQUE (provider, event_key)
);
CREATE INDEX IF NOT EXISTS idx_webhook_events_retry ON public.webhook_events(status, last_seen_at);

CREATE TABLE IF NOT EXISTS public.provider_circuit_breakers (
  provider TEXT PRIMARY KEY, state TEXT NOT NULL DEFAULT 'closed' CHECK (state IN ('closed','open','half_open')),
  consecutive_failures INTEGER NOT NULL DEFAULT 0, opened_at TIMESTAMPTZ, last_error TEXT, updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.event_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.webhook_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.provider_circuit_breakers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.event_outbox, public.webhook_events, public.provider_circuit_breakers FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.event_outbox, public.webhook_events, public.provider_circuit_breakers TO service_role;

CREATE OR REPLACE FUNCTION public.enqueue_outbox_event_atomic(p_event_type TEXT, p_event_key TEXT, p_payload JSONB)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE v_id UUID; v_topic TEXT;
BEGIN
  v_topic := CASE WHEN p_event_type LIKE 'notification.%' THEN 'notification' ELSE 'analytics' END;
  INSERT INTO public.event_outbox(topic,event_type,dedupe_key,payload,available_at,next_attempt_at)
  VALUES (v_topic,p_event_type,p_event_type || ':' || p_event_key,COALESCE(p_payload,'{}'::jsonb),now(),now())
  ON CONFLICT (dedupe_key) DO UPDATE SET payload=EXCLUDED.payload,available_at=now(),next_attempt_at=now(),updated_at=now()
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION public.claim_outbox_events(p_worker TEXT, p_limit INTEGER DEFAULT 50)
RETURNS SETOF public.event_outbox LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN RETURN QUERY WITH picked AS (
 SELECT id FROM public.event_outbox WHERE status IN ('pending','processing','failed') AND next_attempt_at <= now()
 AND (status <> 'processing' OR locked_at IS NULL OR locked_at < now() - interval '10 minutes')
 ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT GREATEST(1,LEAST(p_limit,200))
) UPDATE public.event_outbox e SET status='processing',attempts=e.attempts+1,locked_at=now(),locked_by=p_worker,updated_at=now()
 FROM picked WHERE e.id=picked.id RETURNING e.*; END $$;

CREATE OR REPLACE FUNCTION public.complete_outbox_event(p_id UUID, p_worker TEXT)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN UPDATE public.event_outbox SET status='completed',completed_at=now(),locked_at=NULL,locked_by=NULL,updated_at=now() WHERE id=p_id AND status='processing' AND locked_by=p_worker; RETURN FOUND; END $$;

CREATE OR REPLACE FUNCTION public.fail_outbox_event(p_id UUID, p_worker TEXT, p_error TEXT, p_max_attempts INTEGER DEFAULT 8)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN UPDATE public.event_outbox SET status=CASE WHEN attempts >= p_max_attempts THEN 'dead_letter' ELSE 'failed' END,next_attempt_at=now()+LEAST((2 ^ LEAST(attempts,8))*interval '1 minute',interval '6 hours'),available_at=now(),last_error=left(COALESCE(p_error,'unknown'),500),locked_at=NULL,locked_by=NULL,updated_at=now() WHERE id=p_id AND status='processing' AND locked_by=p_worker; RETURN FOUND; END $$;

CREATE OR REPLACE FUNCTION public.record_webhook_event_atomic(p_provider TEXT, p_event_key TEXT, p_payload JSONB)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE v_row public.webhook_events;
BEGIN INSERT INTO public.webhook_events(provider,event_key,payload) VALUES (p_provider,p_event_key,COALESCE(p_payload,'{}'::jsonb))
 ON CONFLICT (provider,event_key) DO UPDATE SET attempts=public.webhook_events.attempts+1,last_seen_at=now(),payload=EXCLUDED.payload,status=CASE WHEN public.webhook_events.status='completed' THEN 'completed' ELSE 'processing' END
 RETURNING * INTO v_row; RETURN jsonb_build_object('accepted',v_row.status <> 'completed','status',v_row.status,'attempts',v_row.attempts,'id',v_row.id); END $$;
CREATE OR REPLACE FUNCTION public.complete_webhook_event(p_id UUID) RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$ BEGIN UPDATE public.webhook_events SET status='completed',completed_at=now(),last_error=NULL WHERE id=p_id; RETURN FOUND; END $$;
CREATE OR REPLACE FUNCTION public.fail_webhook_event(p_id UUID,p_error TEXT,p_max_attempts INTEGER DEFAULT 8) RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$ BEGIN UPDATE public.webhook_events SET status=CASE WHEN attempts >= p_max_attempts THEN 'dead_letter' ELSE 'failed' END,last_error=left(COALESCE(p_error,'unknown'),500),last_seen_at=now() WHERE id=p_id; RETURN FOUND; END $$;

CREATE OR REPLACE FUNCTION public.provider_circuit_allow(p_provider TEXT,p_failure_threshold INTEGER DEFAULT 5,p_open_seconds INTEGER DEFAULT 60)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$ DECLARE v public.provider_circuit_breakers; BEGIN
 INSERT INTO public.provider_circuit_breakers(provider) VALUES (p_provider) ON CONFLICT DO NOTHING; SELECT * INTO v FROM public.provider_circuit_breakers WHERE provider=p_provider FOR UPDATE;
 IF v.state='open' AND v.opened_at > now()-make_interval(secs=>p_open_seconds) THEN RETURN FALSE; END IF; IF v.state='open' THEN UPDATE public.provider_circuit_breakers SET state='half_open',updated_at=now() WHERE provider=p_provider; END IF; RETURN TRUE; END $$;
CREATE OR REPLACE FUNCTION public.provider_circuit_success(p_provider TEXT) RETURNS VOID LANGUAGE SQL SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$ UPDATE public.provider_circuit_breakers SET state='closed',consecutive_failures=0,opened_at=NULL,last_error=NULL,updated_at=now() WHERE provider=p_provider $$;
CREATE OR REPLACE FUNCTION public.provider_circuit_failure(p_provider TEXT,p_error TEXT,p_failure_threshold INTEGER DEFAULT 5) RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$ BEGIN INSERT INTO public.provider_circuit_breakers(provider,consecutive_failures,last_error,updated_at) VALUES (p_provider,1,left(p_error,500),now()) ON CONFLICT(provider) DO UPDATE SET consecutive_failures=provider_circuit_breakers.consecutive_failures+1,last_error=left(p_error,500),updated_at=now(),state=CASE WHEN provider_circuit_breakers.consecutive_failures+1>=p_failure_threshold THEN 'open' ELSE provider_circuit_breakers.state END,opened_at=CASE WHEN provider_circuit_breakers.consecutive_failures+1>=p_failure_threshold THEN now() ELSE provider_circuit_breakers.opened_at END; END $$;

REVOKE ALL ON FUNCTION public.enqueue_outbox_event_atomic(TEXT,TEXT,JSONB),public.claim_outbox_events(TEXT,INTEGER),public.complete_outbox_event(UUID,TEXT),public.fail_outbox_event(UUID,TEXT,TEXT,INTEGER),public.record_webhook_event_atomic(TEXT,TEXT,JSONB),public.complete_webhook_event(UUID),public.fail_webhook_event(UUID,TEXT,INTEGER),public.provider_circuit_allow(TEXT,INTEGER,INTEGER),public.provider_circuit_success(TEXT),public.provider_circuit_failure(TEXT,TEXT,INTEGER) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_outbox_event_atomic(TEXT,TEXT,JSONB),public.claim_outbox_events(TEXT,INTEGER),public.complete_outbox_event(UUID,TEXT),public.fail_outbox_event(UUID,TEXT,TEXT,INTEGER),public.record_webhook_event_atomic(TEXT,TEXT,JSONB),public.complete_webhook_event(UUID),public.fail_webhook_event(UUID,TEXT,INTEGER),public.provider_circuit_allow(TEXT,INTEGER,INTEGER),public.provider_circuit_success(TEXT),public.provider_circuit_failure(TEXT,TEXT,INTEGER) TO service_role;
