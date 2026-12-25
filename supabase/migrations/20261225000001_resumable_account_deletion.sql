-- P1 Security & Auth: resumable, idempotent account deletion.
-- The request row is service-role only and intentionally has no FK to profiles/auth.users.
BEGIN;

CREATE TABLE IF NOT EXISTS public.account_deletion_requests (
  user_id UUID PRIMARY KEY,
  requested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  cleanup_completed_at TIMESTAMPTZ,
  CONSTRAINT account_deletion_cleanup_order CHECK (
    cleanup_completed_at IS NULL OR cleanup_completed_at >= requested_at
  )
);

ALTER TABLE public.account_deletion_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.account_deletion_requests FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.account_deletion_requests TO service_role;

CREATE OR REPLACE FUNCTION public.prepare_account_deletion(p_user_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_completed_at TIMESTAMPTZ;
  v_cleanup JSONB;
BEGIN
  IF p_user_id IS NULL THEN RAISE EXCEPTION 'INVALID_USER_ID'; END IF;

  INSERT INTO public.account_deletion_requests(user_id)
  VALUES (p_user_id)
  ON CONFLICT (user_id) DO NOTHING;

  SELECT cleanup_completed_at
    INTO v_completed_at
    FROM public.account_deletion_requests
   WHERE user_id = p_user_id
   FOR UPDATE;

  IF v_completed_at IS NOT NULL THEN
    RETURN jsonb_build_object('ok', true, 'already_prepared', true);
  END IF;

  -- Existing deletion routine is transactional. Any FK/cleanup error rolls
  -- back both its data changes and this request-state transition.
  v_cleanup := public.delete_account_data_atomic(p_user_id);

  UPDATE public.account_deletion_requests
     SET cleanup_completed_at = now()
   WHERE user_id = p_user_id;

  RETURN jsonb_build_object('ok', true, 'already_prepared', false, 'cleanup', v_cleanup);
END;
$function$;

CREATE OR REPLACE FUNCTION public.finalize_account_deletion(p_user_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
BEGIN
  IF p_user_id IS NULL THEN RAISE EXCEPTION 'INVALID_USER_ID'; END IF;
  DELETE FROM public.account_deletion_requests WHERE user_id = p_user_id;
  RETURN TRUE;
END;
$function$;

REVOKE ALL ON FUNCTION public.prepare_account_deletion(UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.finalize_account_deletion(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prepare_account_deletion(UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.finalize_account_deletion(UUID) TO service_role;

COMMIT;
