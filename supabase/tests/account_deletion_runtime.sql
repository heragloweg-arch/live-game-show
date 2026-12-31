-- Account deletion must clear all non-cascading foreign keys before deleting a profile.
BEGIN;

SELECT set_config('request.jwt.claim.role', 'service_role', TRUE);

DO $account_deletion_permissions$
BEGIN
  IF has_function_privilege('anon', 'public.delete_account_data_atomic(uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.delete_account_data_atomic(uuid)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.prepare_account_deletion(uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.prepare_account_deletion(uuid)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.finalize_account_deletion(uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.finalize_account_deletion(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_FUNCTIONS_EXPOSED';
  END IF;

  IF NOT has_function_privilege('service_role', 'public.delete_account_data_atomic(uuid)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.prepare_account_deletion(uuid)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.finalize_account_deletion(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_SERVICE_ROLE_GRANTS_MISSING';
  END IF;
END;
$account_deletion_permissions$;

INSERT INTO auth.users (
  id, aud, role, email, encrypted_password, email_confirmed_at,
  created_at, updated_at, raw_user_meta_data
)
VALUES (
  '00000000-0000-4000-8000-000000000151',
  'authenticated', 'authenticated',
  'qaddaha-account-delete-151@example.invalid',
  '', now(), now(), now(),
  jsonb_build_object('username', 'account_delete_151', 'display_name', 'Account Delete Fixture')
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO auth.users (
  id, aud, role, email, encrypted_password, email_confirmed_at,
  created_at, updated_at, raw_user_meta_data
)
VALUES (
  '00000000-0000-4000-8000-000000000152',
  'authenticated', 'authenticated',
  'qaddaha-account-delete-152@example.invalid',
  '', now(), now(), now(),
  jsonb_build_object('username', 'account_delete_152', 'display_name', 'Queue Fixture')
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.profiles (id, username, display_name)
VALUES (
  '00000000-0000-4000-8000-000000000152',
  'account_delete_152',
  'Queue Fixture'
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.profiles (id, username, display_name)
VALUES (
  '00000000-0000-4000-8000-000000000151',
  'account_delete_151',
  'Account Delete Fixture'
)
ON CONFLICT (id) DO UPDATE
SET username = EXCLUDED.username, display_name = EXCLUDED.display_name;

DO $account_deletion$
DECLARE
  v_user_id UUID := '00000000-0000-4000-8000-000000000151';
  v_team_id UUID;
  v_tournament_id UUID;
  v_challenge_id UUID;
  v_challenge_version INTEGER;
  v_payload JSONB;
BEGIN
  v_payload := public.create_team_atomic(v_user_id, 'Account Deletion Fixture Team', 10);
  v_team_id := (v_payload->'team'->>'id')::UUID;

  INSERT INTO public.team_pickup_queue(user_id, team_id)
  VALUES ('00000000-0000-4000-8000-000000000152', v_team_id);

  INSERT INTO public.challenges(type, subtype, prompt, difficulty, reviewed_by)
  VALUES (
    'knowledge', 'general',
    'Account deletion FK fixture ' || substr(gen_random_uuid()::TEXT, 1, 8),
    'normal', v_user_id
  )
  RETURNING id, version INTO v_challenge_id, v_challenge_version;

  INSERT INTO public.challenge_content_approvals(
    challenge_id, source_version, reviewer_id
  )
  VALUES (v_challenge_id, v_challenge_version, v_user_id);

  INSERT INTO public.tournaments(
    slug, title, status, created_by, champion_id, runner_up_id, champion_team_id,
    settled_at, prizes_distributed
  )
  VALUES (
    'account-delete-' || substr(gen_random_uuid()::TEXT, 1, 8),
    'Account deletion FK fixture',
    'completed', v_user_id, v_user_id, v_user_id, v_team_id,
    now(), TRUE
  )
  RETURNING id INTO v_tournament_id;

  v_payload := public.prepare_account_deletion(v_user_id);
  IF COALESCE((v_payload->>'ok')::BOOLEAN, FALSE) IS NOT TRUE THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_PREPARE_FAILED: %', v_payload;
  END IF;

  IF EXISTS (SELECT 1 FROM public.profiles WHERE id = v_user_id) THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_PROFILE_REMAINS';
  END IF;
  IF EXISTS (SELECT 1 FROM public.teams WHERE id = v_team_id) THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_OWNED_TEAM_REMAINS';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.team_pickup_queue
    WHERE team_id = v_team_id
  ) THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_TEAM_PICKUP_REFERENCE_NOT_CLEARED';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.tournaments
    WHERE id = v_tournament_id
      AND (
        created_by = v_user_id
        OR champion_id = v_user_id
        OR runner_up_id = v_user_id
        OR champion_team_id = v_team_id
      )
  ) THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_TOURNAMENT_REFERENCES_NOT_CLEARED';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.challenge_content_approvals
    WHERE challenge_id = v_challenge_id AND reviewer_id = v_user_id
  ) THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_CONTENT_REVIEWER_REFERENCE_NOT_CLEARED';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.challenges
    WHERE id = v_challenge_id AND reviewed_by = v_user_id
  ) THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_CHALLENGE_REVIEWER_REFERENCE_NOT_CLEARED';
  END IF;

  DELETE FROM auth.users WHERE id IN (v_user_id, '00000000-0000-4000-8000-000000000152');
  PERFORM public.finalize_account_deletion(v_user_id);

  IF EXISTS (SELECT 1 FROM public.account_deletion_requests WHERE user_id = v_user_id) THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_REQUEST_NOT_FINALIZED';
  END IF;
END;
$account_deletion$;

ROLLBACK;
