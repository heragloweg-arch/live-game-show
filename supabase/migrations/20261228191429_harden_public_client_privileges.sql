-- Reconcile current client grants with explicit RLS policies and fail closed
-- for future public objects created by either migration owner.
BEGIN;

-- Supabase's remote migration owner has its own default ACLs. Harden both
-- owners so new tables, sequences and functions are never client-exposed by default.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE ALL ON SEQUENCES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon, authenticated;

ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public
  REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public
  REVOKE ALL ON SEQUENCES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public
  REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon, authenticated;

-- Remove historical blanket ACLs. RLS policies below are the only source
-- from which client table privileges are re-derived.
REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA public
  FROM PUBLIC, anon, authenticated;
REVOKE ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public
  FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public
  FROM PUBLIC, anon, authenticated;

DO $client_grants$
DECLARE
  v_table RECORD;
  v_role TEXT;
  v_select BOOLEAN;
  v_insert BOOLEAN;
  v_update BOOLEAN;
  v_delete BOOLEAN;
BEGIN
  FOR v_table IN
    SELECT c.relname
    FROM pg_class AS c
    JOIN pg_namespace AS n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind IN ('r', 'p')
    ORDER BY c.relname
  LOOP
    FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated']
    LOOP
      v_select := EXISTS (
        SELECT 1
        FROM pg_policies AS p
        WHERE p.schemaname = 'public'
          AND p.tablename = v_table.relname
          AND p.cmd IN ('SELECT', 'ALL')
          AND (v_role::NAME = ANY(p.roles) OR 'public'::NAME = ANY(p.roles))
      );

      v_insert := EXISTS (
        SELECT 1
        FROM pg_policies AS p
        WHERE p.schemaname = 'public'
          AND p.tablename = v_table.relname
          AND p.cmd IN ('INSERT', 'ALL')
          AND (v_role::NAME = ANY(p.roles) OR 'public'::NAME = ANY(p.roles))
      );

      v_update := EXISTS (
        SELECT 1
        FROM pg_policies AS p
        WHERE p.schemaname = 'public'
          AND p.tablename = v_table.relname
          AND p.cmd IN ('UPDATE', 'ALL')
          AND (v_role::NAME = ANY(p.roles) OR 'public'::NAME = ANY(p.roles))
      ) AND v_select;

      v_delete := EXISTS (
        SELECT 1
        FROM pg_policies AS p
        WHERE p.schemaname = 'public'
          AND p.tablename = v_table.relname
          AND p.cmd IN ('DELETE', 'ALL')
          AND (v_role::NAME = ANY(p.roles) OR 'public'::NAME = ANY(p.roles))
      );

      IF v_select THEN
        EXECUTE format('GRANT SELECT ON TABLE public.%I TO %I', v_table.relname, v_role);
      END IF;
      IF v_insert THEN
        EXECUTE format('GRANT INSERT ON TABLE public.%I TO %I', v_table.relname, v_role);
      END IF;
      IF v_update THEN
        EXECUTE format('GRANT UPDATE ON TABLE public.%I TO %I', v_table.relname, v_role);
      END IF;
      IF v_delete THEN
        EXECUTE format('GRANT DELETE ON TABLE public.%I TO %I', v_table.relname, v_role);
      END IF;
    END LOOP;
  END LOOP;
END;
$client_grants$;

-- This invoker view remains constrained by profiles RLS. Public profile
-- discovery is otherwise mediated by the service-role-only Edge Function.
DO $public_profile_view$
DECLARE
  v_options TEXT[];
BEGIN
  SELECT c.reloptions
  INTO v_options
  FROM pg_class AS c
  JOIN pg_namespace AS n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relname = 'public_profiles'
    AND c.relkind = 'v';

  IF NOT FOUND OR NOT (COALESCE(v_options, ARRAY[]::TEXT[]) @> ARRAY['security_invoker=true']) THEN
    RAISE EXCEPTION 'PUBLIC_PROFILES_VIEW_MUST_USE_SECURITY_INVOKER';
  END IF;
END;
$public_profile_view$;

GRANT SELECT ON TABLE public.public_profiles TO authenticated;

-- Preserve only the reviewed, immutable, non-privileged answer normalizer
-- as a direct client-callable database function.
GRANT EXECUTE ON FUNCTION public.normalize_question_answer(TEXT) TO anon, authenticated;

-- Fail closed if any public table lacks RLS, any server-only definer RPC is
-- client-executable, or any client table privilege is not backed by a policy.
DO $security_assertions$
DECLARE
  v_bad_rls INTEGER;
BEGIN
  SELECT count(*) INTO v_bad_rls
  FROM pg_class AS c
  JOIN pg_namespace AS n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relkind IN ('r', 'p')
    AND NOT c.relrowsecurity;

  IF v_bad_rls <> 0 THEN
    RAISE EXCEPTION 'PUBLIC_RLS_DISABLED_TABLES: %', v_bad_rls;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_proc AS p
    JOIN pg_namespace AS n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.prosecdef
      AND (
        has_function_privilege('anon', p.oid, 'EXECUTE')
        OR has_function_privilege('authenticated', p.oid, 'EXECUTE')
      )
  ) THEN
    RAISE EXCEPTION 'CLIENT_EXECUTABLE_SECURITY_DEFINER_FUNCTION_FOUND';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_class AS c
    JOIN pg_namespace AS n ON n.oid = c.relnamespace
    CROSS JOIN (VALUES ('anon'), ('authenticated')) AS roles(role_name)
    CROSS JOIN (VALUES ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE')) AS privileges(privilege_name)
    WHERE n.nspname = 'public'
      AND c.relkind IN ('r', 'p')
      AND has_table_privilege(roles.role_name, c.oid, privileges.privilege_name)
      AND NOT EXISTS (
        SELECT 1
        FROM pg_policies AS policy
        WHERE policy.schemaname = 'public'
          AND policy.tablename = c.relname
          AND (roles.role_name::NAME = ANY(policy.roles) OR 'public'::NAME = ANY(policy.roles))
          AND policy.cmd IN (privileges.privilege_name, 'ALL')
          AND (
            privileges.privilege_name <> 'UPDATE'
            OR EXISTS (
              SELECT 1
              FROM pg_policies AS select_policy
              WHERE select_policy.schemaname = 'public'
                AND select_policy.tablename = c.relname
                AND (roles.role_name::NAME = ANY(select_policy.roles) OR 'public'::NAME = ANY(select_policy.roles))
                AND select_policy.cmd IN ('SELECT', 'ALL')
            )
          )
      )
  ) THEN
    RAISE EXCEPTION 'CLIENT_TABLE_GRANT_WITHOUT_MATCHING_RLS_POLICY';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_default_acl AS d
    CROSS JOIN LATERAL aclexplode(d.defaclacl) AS acl
    WHERE d.defaclnamespace = 'public'::REGNAMESPACE
      AND d.defaclrole IN (
        (SELECT oid FROM pg_roles WHERE rolname = 'postgres'),
        (SELECT oid FROM pg_roles WHERE rolname = 'supabase_admin')
      )
      AND d.defaclobjtype IN ('r', 'S', 'f')
      AND acl.grantee IN (
        0,
        (SELECT oid FROM pg_roles WHERE rolname = 'anon'),
        (SELECT oid FROM pg_roles WHERE rolname = 'authenticated')
      )
  ) THEN
    RAISE EXCEPTION 'PUBLIC_DEFAULT_PRIVILEGES_NOT_FAIL_CLOSED';
  END IF;
END;
$security_assertions$;

COMMIT;
