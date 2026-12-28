-- Sprint 2 production and clean-room database integrity assertions.
-- Run as postgres after all migrations. Any failed assertion raises division-by-zero.
WITH checks AS (
  SELECT 'all_public_tables_have_rls' AS check_name,
    NOT EXISTS (
      SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relkind IN ('r','p') AND NOT c.relrowsecurity
    ) AS ok
  UNION ALL
  SELECT 'no_client_truncate_trigger_references',
    NOT EXISTS (
      SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      CROSS JOIN (VALUES ('anon'),('authenticated')) r(role)
      CROSS JOIN (VALUES ('TRUNCATE'),('TRIGGER'),('REFERENCES')) p(priv)
      WHERE n.nspname='public' AND c.relkind IN ('r','p')
        AND has_table_privilege(r.role,c.oid,p.priv)
    )
  UNION ALL
  SELECT 'rls_auto_enable_event_trigger_is_installed',
    EXISTS (
      SELECT 1 FROM pg_event_trigger e
      JOIN pg_proc p ON p.oid=e.evtfoid
      JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE e.evtname='ensure_rls' AND n.nspname='public' AND p.proname='rls_auto_enable'
        AND e.evtenabled='O'
    )
  UNION ALL
  SELECT 'private_schema_not_client_accessible',
    NOT has_schema_privilege('anon','private','USAGE')
    AND NOT has_schema_privilege('authenticated','private','USAGE')
    AND NOT has_function_privilege('anon','private.is_current_user_room_member(uuid)','EXECUTE')
    AND NOT has_function_privilege('authenticated','private.is_current_user_room_member(uuid)','EXECUTE')
  UNION ALL
  SELECT 'profiles_are_not_publicly_readable',
    NOT has_table_privilege('anon','public.profiles','SELECT')
    AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='profiles' AND policyname='profiles_select_public_basic')
  UNION ALL
  SELECT 'public_profile_rpc_is_explicitly_allowlisted',
    NOT has_function_privilege('anon','public.get_public_profiles(uuid[],integer)','EXECUTE')
    AND NOT has_function_privilege('authenticated','public.get_public_profiles(uuid[],integer)','EXECUTE')
    AND has_function_privilege('service_role','public.get_public_profiles(uuid[],integer)','EXECUTE')
    AND EXISTS (
      SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='public' AND p.proname='get_public_profiles' AND p.prosecdef
        AND EXISTS (SELECT 1 FROM unnest(coalesce(p.proconfig,ARRAY[]::text[])) s(value) WHERE s.value='search_path=pg_catalog, public, pg_temp')
    )
  UNION ALL
  SELECT 'security_definer_functions_have_pinned_search_path',
    NOT EXISTS (
      SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname IN ('public','private') AND p.prosecdef
        AND NOT EXISTS (SELECT 1 FROM unnest(coalesce(p.proconfig,ARRAY[]::text[])) s(value) WHERE s.value LIKE 'search_path=%')
    )
  UNION ALL
  SELECT 'postgres_default_privileges_fail_closed',
    NOT EXISTS (
      SELECT 1 FROM pg_default_acl d CROSS JOIN LATERAL aclexplode(d.defaclacl) a
      WHERE d.defaclnamespace='public'::regnamespace
        AND d.defaclrole=(SELECT oid FROM pg_roles WHERE rolname='postgres')
        AND d.defaclobjtype IN ('r','S','f')
        AND (a.grantee=0 OR a.grantee IN (
          (SELECT oid FROM pg_roles WHERE rolname='anon'),
          (SELECT oid FROM pg_roles WHERE rolname='authenticated')
        ))
    )
  UNION ALL
  SELECT 'no_client_grants_on_rls_tables_without_policies',
    NOT EXISTS (
      SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relkind IN ('r','p') AND c.relrowsecurity
        AND NOT EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname='public' AND p.tablename=c.relname)
        AND (
          has_table_privilege('anon',c.oid,'SELECT') OR has_table_privilege('anon',c.oid,'INSERT')
          OR has_table_privilege('anon',c.oid,'UPDATE') OR has_table_privilege('anon',c.oid,'DELETE')
          OR has_table_privilege('authenticated',c.oid,'SELECT') OR has_table_privilege('authenticated',c.oid,'INSERT')
          OR has_table_privilege('authenticated',c.oid,'UPDATE') OR has_table_privilege('authenticated',c.oid,'DELETE')
        )
    )
  UNION ALL
  SELECT 'daily_pack_ad_claims_is_server_only',
    NOT has_table_privilege('anon','public.daily_pack_ad_claims','SELECT')
    AND NOT has_table_privilege('anon','public.daily_pack_ad_claims','INSERT')
    AND NOT has_table_privilege('authenticated','public.daily_pack_ad_claims','SELECT')
    AND NOT has_table_privilege('authenticated','public.daily_pack_ad_claims','INSERT')
    AND has_table_privilege('service_role','public.daily_pack_ad_claims','INSERT')

  UNION ALL
  SELECT 'supabase_admin_default_privileges_fail_closed',
    NOT EXISTS (
      SELECT 1 FROM pg_default_acl d
      CROSS JOIN LATERAL aclexplode(d.defaclacl) a
      WHERE d.defaclnamespace = 'public'::regnamespace
        AND d.defaclrole = (SELECT oid FROM pg_roles WHERE rolname = 'supabase_admin')
        AND d.defaclobjtype IN ('r','S','f')
        AND a.grantee IN (
          0,
          (SELECT oid FROM pg_roles WHERE rolname = 'anon'),
          (SELECT oid FROM pg_roles WHERE rolname = 'authenticated')
        )
    )
  UNION ALL
  SELECT 'no_client_security_definer_execution',
    NOT EXISTS (
      SELECT 1 FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' AND p.prosecdef
        AND (
          has_function_privilege('anon', p.oid, 'EXECUTE')
          OR has_function_privilege('authenticated', p.oid, 'EXECUTE')
        )
    )
  UNION ALL
  SELECT 'anon_has_no_public_table_privileges',
    NOT EXISTS (
      SELECT 1 FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind IN ('r','p')
        AND (
          has_table_privilege('anon', c.oid, 'SELECT')
          OR has_table_privilege('anon', c.oid, 'INSERT')
          OR has_table_privilege('anon', c.oid, 'UPDATE')
          OR has_table_privilege('anon', c.oid, 'DELETE')
        )
    )
  UNION ALL
  SELECT 'public_profiles_is_invoker_and_read_only',
    EXISTS (
      SELECT 1 FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relname = 'public_profiles'
        AND c.relkind = 'v'
        AND c.reloptions @> ARRAY['security_invoker=true']
        AND has_table_privilege('authenticated', c.oid, 'SELECT')
        AND NOT has_table_privilege('authenticated', c.oid, 'UPDATE')
        AND NOT has_table_privilege('anon', c.oid, 'SELECT')
    )
  UNION ALL
  SELECT 'only_reviewed_normalizer_is_client_callable',
    has_function_privilege('anon', 'public.normalize_question_answer(text)', 'EXECUTE')
    AND has_function_privilege('authenticated', 'public.normalize_question_answer(text)', 'EXECUTE')
    AND NOT EXISTS (
      SELECT 1 FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public'
        AND (has_function_privilege('anon', p.oid, 'EXECUTE')
          OR has_function_privilege('authenticated', p.oid, 'EXECUTE'))
        AND p.oid <> 'public.normalize_question_answer(text)'::regprocedure
    )
  UNION ALL
  SELECT 'profiles_client_writes_are_column_scoped',
    NOT has_table_privilege('authenticated', 'public.profiles', 'INSERT')
    AND NOT has_table_privilege('authenticated', 'public.profiles', 'UPDATE')
    AND has_column_privilege('authenticated', 'public.profiles', 'id', 'INSERT')
    AND has_column_privilege('authenticated', 'public.profiles', 'username', 'INSERT')
    AND has_column_privilege('authenticated', 'public.profiles', 'display_name', 'INSERT')
    AND has_column_privilege('authenticated', 'public.profiles', 'username', 'UPDATE')
    AND has_column_privilege('authenticated', 'public.profiles', 'display_name', 'UPDATE')
    AND has_column_privilege('authenticated', 'public.profiles', 'avatar_url', 'UPDATE')
    AND NOT has_column_privilege('authenticated', 'public.profiles', 'coins', 'UPDATE')
    AND NOT has_column_privilege('authenticated', 'public.profiles', 'xp', 'UPDATE')
    AND NOT has_column_privilege('authenticated', 'public.profiles', 'wins', 'UPDATE')
    AND NOT has_column_privilege('authenticated', 'public.profiles', 'subscription_plan', 'UPDATE')
    AND NOT has_column_privilege('authenticated', 'public.profiles', 'is_owner', 'UPDATE')
    AND NOT has_column_privilege('authenticated', 'public.profiles', 'is_creator', 'UPDATE')
  UNION ALL
  SELECT 'server_owned_tables_are_not_client_accessible',
    NOT EXISTS (
      SELECT 1 FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public'
        AND c.relname IN ('creator_challenges','team_match_queue','team_pickup_queue','matchmaking_queue','retention_opens')
        AND (
          EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname='public' AND p.tablename=c.relname)
          OR has_table_privilege('anon',c.oid,'SELECT')
          OR has_table_privilege('anon',c.oid,'INSERT')
          OR has_table_privilege('anon',c.oid,'UPDATE')
          OR has_table_privilege('anon',c.oid,'DELETE')
          OR has_table_privilege('authenticated',c.oid,'SELECT')
          OR has_table_privilege('authenticated',c.oid,'INSERT')
          OR has_table_privilege('authenticated',c.oid,'UPDATE')
          OR has_table_privilege('authenticated',c.oid,'DELETE')
        )
    )
  UNION ALL
  SELECT 'client_cannot_bypass_server_validated_inserts',
    NOT has_table_privilege('authenticated','public.daily_completions','INSERT')
    AND NOT has_table_privilege('authenticated','public.rooms','INSERT')
    AND NOT has_table_privilege('authenticated','public.tournament_entries','INSERT')
  UNION ALL
  SELECT 'service_role_retains_backend_table_access',
    has_table_privilege('service_role', 'public.profiles', 'SELECT')
    AND has_table_privilege('service_role', 'public.profiles', 'UPDATE')
    AND has_table_privilege('service_role', 'public.wallet_ledger', 'SELECT')
    AND has_table_privilege('service_role', 'public.wallet_ledger', 'INSERT')

  UNION ALL
  SELECT 'production_challenge_seed_ids_are_reproducible',
    (SELECT count(*) FROM public.challenges WHERE id IN (
      'a0000001-0a12-4000-8000-000000000001'::uuid,
      'a0000001-0a12-4000-8000-000000000027'::uuid,
      'a0000001-0a12-4000-8000-000000000031'::uuid,
      'd26d5004-11a9-487c-bc25-4a51e7f47d43'::uuid,
      '3c4ecf86-4e83-ac90-8339-c88d0355719f'::uuid,
      '4f494a1e-9fcc-4807-9ee9-43053e282c05'::uuid
    )) = 6
  UNION ALL
  SELECT 'priority_fk_indexes_exist',
    to_regclass('public.idx_answer_submissions_user_id') IS NOT NULL
    AND to_regclass('public.idx_ad_reward_pending_match_id') IS NOT NULL
    AND to_regclass('public.idx_room_answers_room_id') IS NOT NULL
    AND to_regclass('public.idx_room_answers_user_id') IS NOT NULL
    AND to_regclass('public.idx_room_participants_user_id') IS NOT NULL
    AND to_regclass('public.idx_match_invites_from_user') IS NOT NULL
    AND to_regclass('public.idx_match_invites_to_user') IS NOT NULL
    AND to_regclass('public.idx_lifeline_uses_match_id') IS NOT NULL
    AND to_regclass('public.idx_lifeline_uses_user_id') IS NOT NULL
    AND to_regclass('public.idx_team_members_user_id') IS NOT NULL
    AND to_regclass('public.idx_tournament_entries_user_id') IS NOT NULL
    AND to_regclass('public.idx_purchase_receipts_user_id') IS NOT NULL
    AND to_regclass('public.idx_coin_purchase_receipts_user_id') IS NOT NULL
    AND to_regclass('public.idx_solo_leaf_ad_boosts_user_id') IS NOT NULL
    AND to_regclass('public.idx_season_scores_user_id') IS NOT NULL
)
SELECT 1 / CASE WHEN bool_and(ok) THEN 1 ELSE 0 END AS all_assertions_passed
FROM checks;

SELECT 'public_tables' AS metric, count(*)::text AS value
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public' AND c.relkind IN ('r','p')
UNION ALL
SELECT 'rls_enabled_tables', count(*)::text
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public' AND c.relkind IN ('r','p') AND c.relrowsecurity;
