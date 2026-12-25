-- Sprint 2 production permission assertions.
-- Run with a privileged SQL editor after applying the matching migration.
DO $sprint2$
DECLARE
  bad_count integer;
BEGIN
  SELECT count(*) INTO bad_count
  FROM pg_class c
  JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='public' AND c.relkind IN ('r','p')
    AND (
      has_table_privilege('anon', c.oid, 'TRUNCATE')
      OR has_table_privilege('authenticated', c.oid, 'TRUNCATE')
      OR has_table_privilege('anon', c.oid, 'TRIGGER')
      OR has_table_privilege('authenticated', c.oid, 'TRIGGER')
      OR has_table_privilege('anon', c.oid, 'REFERENCES')
      OR has_table_privilege('authenticated', c.oid, 'REFERENCES')
    );
  IF bad_count <> 0 THEN
    RAISE EXCEPTION 'Unsafe client table privileges remain on % public tables', bad_count;
  END IF;

  SELECT count(*) INTO bad_count
  FROM pg_class c
  JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='public' AND c.relkind IN ('r','p') AND NOT c.relrowsecurity;
  IF bad_count <> 0 THEN
    RAISE EXCEPTION 'RLS is disabled on % public tables', bad_count;
  END IF;

  IF has_schema_privilege('anon','private','USAGE')
     OR has_schema_privilege('authenticated','private','USAGE') THEN
    RAISE EXCEPTION 'Client role can use private schema';
  END IF;
  IF has_function_privilege('anon','private.is_current_user_room_member(uuid)','EXECUTE')
     OR has_function_privilege('authenticated','private.is_current_user_room_member(uuid)','EXECUTE') THEN
    RAISE EXCEPTION 'Client role can execute internal room membership helper';
  END IF;

  IF has_table_privilege('anon','public.profiles','SELECT') THEN
    RAISE EXCEPTION 'Anonymous clients can read the base profiles table';
  END IF;
  IF NOT has_function_privilege('anon','public.get_public_profiles(uuid[],integer)','EXECUTE')
     OR NOT has_function_privilege('authenticated','public.get_public_profiles(uuid[],integer)','EXECUTE') THEN
    RAISE EXCEPTION 'Public profile allow-list RPC is not executable by client roles';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='public' AND p.proname='get_public_profiles'
      AND p.prosecdef
      AND EXISTS (SELECT 1 FROM unnest(coalesce(p.proconfig,ARRAY[]::text[])) AS setting(value)
                  WHERE setting.value='search_path=pg_catalog, public, pg_temp')
  ) THEN
    RAISE EXCEPTION 'Public profile RPC is not SECURITY DEFINER with pinned search_path';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname='public' AND tablename='profiles'
      AND policyname='profiles_select_public_basic'
  ) THEN
    RAISE EXCEPTION 'Broad public profile SELECT policy still exists';
  END IF;

  SELECT count(*) INTO bad_count
  FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname IN ('public','private') AND p.prosecdef
    AND NOT EXISTS (SELECT 1 FROM unnest(coalesce(p.proconfig, ARRAY[]::text[])) AS setting(value) WHERE setting.value LIKE 'search_path=%');
  IF bad_count <> 0 THEN
    RAISE EXCEPTION '% SECURITY DEFINER functions lack a pinned search_path', bad_count;
  END IF;

  -- Newly-created objects must not inherit broad client grants.
  IF EXISTS (
    SELECT 1
    FROM pg_default_acl d
    CROSS JOIN LATERAL aclexplode(d.defaclacl) acl
    WHERE d.defaclnamespace = 'public'::regnamespace
      AND d.defaclrole = (SELECT oid FROM pg_roles WHERE rolname = 'postgres')
      AND d.defaclobjtype IN ('r', 'S', 'f')
      AND (
        acl.grantee = 0
        OR acl.grantee IN (
          (SELECT oid FROM pg_roles WHERE rolname = 'anon'),
          (SELECT oid FROM pg_roles WHERE rolname = 'authenticated')
        )
      )
  ) THEN
    RAISE EXCEPTION 'Unsafe public-schema default privileges remain for PUBLIC/anon/authenticated';
  END IF;

  -- No client role may access a table that intentionally has no RLS policy.
  IF EXISTS (
    SELECT 1
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind IN ('r', 'p')
      AND c.relrowsecurity
      AND NOT EXISTS (
        SELECT 1 FROM pg_policies p
        WHERE p.schemaname = 'public' AND p.tablename = c.relname
      )
      AND (
        has_table_privilege('anon', c.oid, 'SELECT')
        OR has_table_privilege('anon', c.oid, 'INSERT')
        OR has_table_privilege('anon', c.oid, 'UPDATE')
        OR has_table_privilege('anon', c.oid, 'DELETE')
        OR has_table_privilege('authenticated', c.oid, 'SELECT')
        OR has_table_privilege('authenticated', c.oid, 'INSERT')
        OR has_table_privilege('authenticated', c.oid, 'UPDATE')
        OR has_table_privilege('authenticated', c.oid, 'DELETE')
      )
  ) THEN
    RAISE EXCEPTION 'Client grants exist on an RLS table with no policies';
  END IF;

  IF has_table_privilege('anon', 'public.daily_pack_ad_claims', 'SELECT')
     OR has_table_privilege('anon', 'public.daily_pack_ad_claims', 'INSERT')
     OR has_table_privilege('authenticated', 'public.daily_pack_ad_claims', 'SELECT')
     OR has_table_privilege('authenticated', 'public.daily_pack_ad_claims', 'INSERT')
     OR NOT has_table_privilege('service_role', 'public.daily_pack_ad_claims', 'INSERT') THEN
    RAISE EXCEPTION 'daily_pack_ad_claims is not server-only';
  END IF;

  -- Priority indexes protecting user-scoped reads, live room/match joins and cascades.
  IF to_regclass('public.idx_answer_submissions_user_id') IS NULL
     OR to_regclass('public.idx_ad_reward_pending_match_id') IS NULL
     OR to_regclass('public.idx_room_answers_room_id') IS NULL
     OR to_regclass('public.idx_room_answers_user_id') IS NULL
     OR to_regclass('public.idx_room_participants_user_id') IS NULL
     OR to_regclass('public.idx_match_invites_from_user') IS NULL
     OR to_regclass('public.idx_match_invites_to_user') IS NULL
     OR to_regclass('public.idx_lifeline_uses_match_id') IS NULL
     OR to_regclass('public.idx_lifeline_uses_user_id') IS NULL
     OR to_regclass('public.idx_team_members_user_id') IS NULL
     OR to_regclass('public.idx_tournament_entries_user_id') IS NULL
     OR to_regclass('public.idx_purchase_receipts_user_id') IS NULL
     OR to_regclass('public.idx_coin_purchase_receipts_user_id') IS NULL
     OR to_regclass('public.idx_solo_leaf_ad_boosts_user_id') IS NULL
     OR to_regclass('public.idx_season_scores_user_id') IS NULL THEN
    RAISE EXCEPTION 'One or more priority foreign-key indexes are missing';
  END IF;

END $;

SELECT
  'public_tables' AS metric,
  count(*)::text AS value
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public' AND c.relkind IN ('r','p')
UNION ALL
SELECT 'rls_enabled_tables', count(*)::text
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public' AND c.relkind IN ('r','p') AND c.relrowsecurity;
