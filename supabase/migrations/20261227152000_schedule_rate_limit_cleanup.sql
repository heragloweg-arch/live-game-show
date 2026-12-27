-- Keep the fail-closed rate-limit ledger bounded without an external scheduler.
-- Supabase Cron runs inside Postgres; no additional hosted service is provisioned.
BEGIN;

CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;
GRANT USAGE ON SCHEMA cron TO postgres;
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA cron TO postgres;

-- Re-scheduling by the same stable name updates the job instead of duplicating it.
SELECT cron.schedule(
  'qaddaha-rate-limit-cleanup',
  '*/30 * * * *',
  'SELECT public.cleanup_rate_limit_buckets(172800);'
);

-- Keep the scheduler's own history bounded as well.
SELECT cron.schedule(
  'qaddaha-cron-history-cleanup',
  '0 3 * * *',
  'DELETE FROM cron.job_run_details WHERE end_time < now() - interval ''7 days'';'
);

COMMIT;
