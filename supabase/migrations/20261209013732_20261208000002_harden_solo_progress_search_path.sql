BEGIN;

-- Keep built-ins ahead of writable schemas in this SECURITY DEFINER function.
ALTER FUNCTION public.complete_solo_journey_leaf(UUID, INTEGER, INTEGER, UUID)
  SET search_path = 'pg_catalog, public, pg_temp';

COMMIT;
