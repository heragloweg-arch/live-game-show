-- Qaddaha production hardening: close anonymous table access, optimize auth RLS,
-- keep server-only tables closed, and remove only duplicate non-constraint indexes.

DO $$
DECLARE
  policy_row record;
  using_expr text;
  check_expr text;
  alter_sql text;
BEGIN
  FOR policy_row IN
    SELECT schemaname, tablename, policyname, qual, with_check
    FROM pg_policies
    WHERE schemaname = 'public'
      AND roles = '{public}'
  LOOP
    using_expr := replace(policy_row.qual, 'auth.uid()', '(select auth.uid())');
    check_expr := replace(policy_row.with_check, 'auth.uid()', '(select auth.uid())');

    alter_sql := format(
      'ALTER POLICY %I ON %I.%I TO authenticated',
      policy_row.policyname,
      policy_row.schemaname,
      policy_row.tablename
    );

    IF policy_row.qual IS NOT NULL THEN
      alter_sql := alter_sql || format(' USING (%s)', using_expr);
    END IF;
    IF policy_row.with_check IS NOT NULL THEN
      alter_sql := alter_sql || format(' WITH CHECK (%s)', check_expr);
    END IF;

    EXECUTE alter_sql;
  END LOOP;
END $$;

-- This RPC exposes only an audited public-profile allowlist and is consumed by
-- authenticated app screens. Anonymous execution is not needed.
REVOKE EXECUTE ON FUNCTION public.get_public_profiles(uuid[], integer) FROM anon;
GRANT EXECUTE ON FUNCTION public.get_public_profiles(uuid[], integer) TO authenticated;

-- Keep the constraint-backed unique indexes; remove only redundant standalone
-- copies. These drops do not remove uniqueness constraints.
DROP INDEX IF EXISTS public.uq_coin_purchase_provider_token;
DROP INDEX IF EXISTS public.uq_host_room_charge_session_period;
