-- Reconstruct the production RLS event-trigger bootstrap before hardening it.
-- Production already owns this event trigger; clean-room databases must create it here.
CREATE OR REPLACE FUNCTION public.rls_auto_enable()
RETURNS event_trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  cmd record;
BEGIN
  FOR cmd IN
    SELECT *
    FROM pg_event_trigger_ddl_commands()
    WHERE command_tag IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
      AND object_type IN ('table', 'partitioned table')
  LOOP
    IF cmd.schema_name = 'public' THEN
      BEGIN
        EXECUTE format('ALTER TABLE IF EXISTS %s ENABLE ROW LEVEL SECURITY', cmd.object_identity);
        RAISE LOG 'rls_auto_enable: enabled RLS on %', cmd.object_identity;
      EXCEPTION
        WHEN OTHERS THEN
          RAISE LOG 'rls_auto_enable: failed to enable RLS on %', cmd.object_identity;
      END;
    END IF;
  END LOOP;
END;
$function$;

DO $event$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_event_trigger WHERE evtname = 'ensure_rls') THEN
    EXECUTE $ddl$
      CREATE EVENT TRIGGER ensure_rls
      ON ddl_command_end
      WHEN TAG IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
      EXECUTE FUNCTION public.rls_auto_enable()
    $ddl$;
  END IF;
END;
$event$;

-- Harden privileged RPCs before exposing the current production source.
-- Trigger functions remain callable by PostgreSQL triggers; client EXECUTE is unnecessary.
ALTER FUNCTION public.handle_new_user() SET search_path = pg_catalog, public, pg_temp;
REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;

ALTER FUNCTION public.credit_coins(UUID, INT, TEXT, TEXT) SET search_path = pg_catalog, public, pg_temp;
REVOKE ALL ON FUNCTION public.credit_coins(UUID, INT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.credit_coins(UUID, INT, TEXT, TEXT) TO service_role;

ALTER FUNCTION public.protect_profile_columns() SET search_path = pg_catalog, public, pg_temp;
REVOKE ALL ON FUNCTION public.protect_profile_columns() FROM PUBLIC, anon, authenticated;

ALTER FUNCTION public.set_updated_at() SET search_path = pg_catalog, public, pg_temp;
REVOKE ALL ON FUNCTION public.set_updated_at() FROM PUBLIC, anon, authenticated;

ALTER FUNCTION public.rls_auto_enable() SET search_path = pg_catalog, public, pg_temp;
REVOKE ALL ON FUNCTION public.rls_auto_enable() FROM PUBLIC, anon, authenticated;

ALTER FUNCTION public.atomic_start_round(UUID, INTEGER) SET search_path = pg_catalog, public, pg_temp;
REVOKE ALL ON FUNCTION public.atomic_start_round(UUID, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.atomic_start_round(UUID, INTEGER) TO service_role;

ALTER FUNCTION public.complete_daily_atomic(UUID, DATE, UUID, TEXT, INTEGER, INTEGER, INTEGER)
  SET search_path = pg_catalog, public, pg_temp;
REVOKE ALL ON FUNCTION public.complete_daily_atomic(UUID, DATE, UUID, TEXT, INTEGER, INTEGER, INTEGER)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_daily_atomic(UUID, DATE, UUID, TEXT, INTEGER, INTEGER, INTEGER)
  TO service_role;

ALTER FUNCTION public.distribute_tournament_prizes(UUID) SET search_path = pg_catalog, public, pg_temp;
REVOKE ALL ON FUNCTION public.distribute_tournament_prizes(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.distribute_tournament_prizes(UUID) TO service_role;

ALTER FUNCTION public.claim_matchmaking_opponent(UUID, TEXT) SET search_path = pg_catalog, public, pg_temp;
REVOKE ALL ON FUNCTION public.claim_matchmaking_opponent(UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_matchmaking_opponent(UUID, TEXT) TO service_role;

ALTER FUNCTION public.claim_matchmaking_opponent(UUID, TEXT, TEXT) SET search_path = pg_catalog, public, pg_temp;
REVOKE ALL ON FUNCTION public.claim_matchmaking_opponent(UUID, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_matchmaking_opponent(UUID, TEXT, TEXT) TO service_role;

ALTER FUNCTION public.round_submission_count(UUID) SET search_path = pg_catalog, public, pg_temp;
REVOKE ALL ON FUNCTION public.round_submission_count(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.round_submission_count(UUID) TO service_role;

ALTER FUNCTION public.match_human_count(UUID) SET search_path = pg_catalog, public, pg_temp;
REVOKE ALL ON FUNCTION public.match_human_count(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.match_human_count(UUID) TO service_role;
