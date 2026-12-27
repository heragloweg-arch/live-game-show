-- Local clean-room assertion for the production rate-limit cleanup schedule.
DO $$
DECLARE
  v_rate_jobs integer;
  v_history_jobs integer;
BEGIN
  SELECT count(*) INTO v_rate_jobs
  FROM cron.job
  WHERE jobname = 'qaddaha-rate-limit-cleanup'
    AND schedule = '*/30 * * * *'
    AND command = 'SELECT public.cleanup_rate_limit_buckets(172800);'
    AND active;

  IF v_rate_jobs <> 1 THEN
    RAISE EXCEPTION 'Expected one active qaddaha-rate-limit-cleanup job, found %', v_rate_jobs;
  END IF;

  SELECT count(*) INTO v_history_jobs
  FROM cron.job
  WHERE jobname = 'qaddaha-cron-history-cleanup'
    AND schedule = '0 3 * * *'
    AND active;

  IF v_history_jobs <> 1 THEN
    RAISE EXCEPTION 'Expected one active qaddaha-cron-history-cleanup job, found %', v_history_jobs;
  END IF;

  IF has_function_privilege('anon', 'public.cleanup_rate_limit_buckets(integer)', 'EXECUTE') THEN
    RAISE EXCEPTION 'anon must not execute cleanup_rate_limit_buckets';
  END IF;
  IF has_function_privilege('authenticated', 'public.cleanup_rate_limit_buckets(integer)', 'EXECUTE') THEN
    RAISE EXCEPTION 'authenticated must not execute cleanup_rate_limit_buckets';
  END IF;
  IF NOT has_function_privilege('service_role', 'public.cleanup_rate_limit_buckets(integer)', 'EXECUTE') THEN
    RAISE EXCEPTION 'service_role must execute cleanup_rate_limit_buckets';
  END IF;
END;
$$;
