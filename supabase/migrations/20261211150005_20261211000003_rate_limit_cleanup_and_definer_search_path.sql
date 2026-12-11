-- The historical 20261019050000 migration is already recorded in production.
-- Install the cleanup function in a new migration and harden existing definer RPCs.

CREATE OR REPLACE FUNCTION public.cleanup_rate_limit_buckets(p_retention_seconds INT DEFAULT 172800)
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_deleted INT;
BEGIN
  IF p_retention_seconds < 3600 THEN
    RAISE EXCEPTION 'INVALID_RATE_LIMIT_RETENTION';
  END IF;

  DELETE FROM public.rate_limit_buckets
  WHERE window_started_at < now() - make_interval(secs => p_retention_seconds);
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted;
END;
$$;

REVOKE ALL ON FUNCTION public.cleanup_rate_limit_buckets(INT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cleanup_rate_limit_buckets(INT) TO service_role;

-- Every relation used by these SECURITY DEFINER functions is schema-qualified.
ALTER FUNCTION public.consume_rate_limit_atomic(TEXT, TEXT, INT, INT)
  SET search_path = pg_catalog, pg_temp;
ALTER FUNCTION public.delete_account_data_atomic(UUID)
  SET search_path = pg_catalog, pg_temp;
