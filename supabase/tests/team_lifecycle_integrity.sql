-- Atomic team lifecycle, roster locking, and competition boundary tests.
BEGIN;

SELECT set_config('request.jwt.claim.role', 'service_role', TRUE);

INSERT INTO auth.users (
  id, aud, role, email, encrypted_password, email_confirmed_at,
  created_at, updated_at, raw_user_meta_data
)
SELECT user_id, 'authenticated', 'authenticated',
       'qaddaha-team-' || right(user_id::TEXT, 3) || '@example.invalid',
       '', now(), now(), now(),
       jsonb_build_object('username', 'team_test_' || right(user_id::TEXT, 3),
                          'display_name', 'Team Test ' || right(user_id::TEXT, 3))
FROM unnest(ARRAY[
  '00000000-0000-4000-8000-000000000101'::UUID,
  '00000000-0000-4000-8000-000000000102'::UUID,
  '00000000-0000-4000-8000-000000000103'::UUID,
  '00000000-0000-4000-8000-000000000104'::UUID,
  '00000000-0000-4000-8000-000000000105'::UUID,
  '00000000-0000-4000-8000-000000000106'::UUID,
  '00000000-0000-4000-8000-000000000107'::UUID,
  '00000000-0000-4000-8000-000000000108'::UUID
]) AS users(user_id)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.profiles (id, username, display_name, coins, xp)
SELECT user_id,
       'team_test_' || right(user_id::TEXT, 3),
       'Team Test ' || right(user_id::TEXT, 3),
       0, 0
FROM unnest(ARRAY[
  '00000000-0000-4000-8000-000000000101'::UUID,
  '00000000-0000-4000-8000-000000000102'::UUID,
  '00000000-0000-4000-8000-000000000103'::UUID,
  '00000000-0000-4000-8000-000000000104'::UUID,
  '00000000-0000-4000-8000-000000000105'::UUID,
  '00000000-0000-4000-8000-000000000106'::UUID,
  '00000000-0000-4000-8000-000000000107'::UUID,
  '00000000-0000-4000-8000-000000000108'::UUID
]) AS users(user_id)
ON CONFLICT (id) DO UPDATE
SET username = EXCLUDED.username, display_name = EXCLUDED.display_name, coins = 0, xp = 0;

DO $team_lifecycle$
DECLARE
  u1 UUID := '00000000-0000-4000-8000-000000000101';
  u2 UUID := '00000000-0000-4000-8000-000000000102';
  u3 UUID := '00000000-0000-4000-8000-000000000103';
  u4 UUID := '00000000-0000-4000-8000-000000000104';
  u5 UUID := '00000000-0000-4000-8000-000000000105';
  u6 UUID := '00000000-0000-4000-8000-000000000106';
  u7 UUID := '00000000-0000-4000-8000-000000000107';
  u8 UUID := '00000000-0000-4000-8000-000000000108';
  a UUID;
  b UUID;
  c UUID;
  d UUID;
  e UUID;
  f UUID;
  g UUID;
  match_id UUID;
  tournament_id UUID;
  tournament_id_2 UUID;
  entry_id UUID;
  payload JSONB;
  invite_a TEXT;
  invite_b TEXT;
  invite_c TEXT;
  invite_f TEXT;
  invite_g TEXT;
  v_owner UUID;
BEGIN
  payload := public.create_team_atomic(u1, 'Atomic Team A', 10);
  a := (payload->'team'->>'id')::UUID;
  invite_a := payload->'team'->>'invite_code';
  IF (SELECT max_members FROM public.teams WHERE id = team_a) <> 10 THEN
    RAISE EXCEPTION 'TEAM_CAPACITY_TEN_NOT_ACCEPTED';
  END IF;

  payload := public.join_team_atomic(u2, invite_a);
  IF payload->>'teamId' IS NULL OR (payload->>'alreadyJoined')::BOOLEAN THEN
    RAISE EXCEPTION 'TEAM_JOIN_ATOMIC_FAILED: %', payload;
  END IF;

  BEGIN
    PERFORM public.set_team_capacity_atomic(u1, 1);
    RAISE EXCEPTION 'TEAM_CAPACITY_SHOULD_NOT_DROP_BELOW_ROSTER';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'TEAM_CAPACITY_BELOW_ROSTER' THEN RAISE; END IF;
  END;

  PERFORM public.set_team_capacity_atomic(u1, 3);
  PERFORM public.leave_team_atomic(u1);

  SELECT owner_id INTO v_owner FROM public.teams WHERE id = a;
  IF v_owner <> u2
     OR EXISTS (SELECT 1 FROM public.team_members WHERE team_id = a AND user_id = u1)
     OR NOT EXISTS (SELECT 1 FROM public.team_members WHERE team_id = a AND user_id = u2 AND role = 'owner') THEN
    RAISE EXCEPTION 'TEAM_OWNER_TRANSFER_FAILED';
  END IF;

  payload := public.create_team_atomic(u3, 'Atomic Team B', 3);
  b := (payload->'team'->>'id')::UUID;
  invite_b := payload->'team'->>'invite_code';

  PERFORM public.join_team_atomic(u4, invite_b);
  UPDATE public.team_members
  SET joined_at = CASE
    WHEN user_id = u4 THEN now() - INTERVAL '2 minutes'
    WHEN user_id = u3 THEN now() - INTERVAL '1 minute'
    ELSE joined_at
  END
  WHERE team_id = b;

  -- The former owner of Team A joins Team B. The owner-only Team A shell is removed atomically.
  PERFORM public.join_team_atomic(u2, invite_b);
  IF EXISTS (SELECT 1 FROM public.teams WHERE id = a)
     OR (SELECT count(*) FROM public.team_members WHERE user_id = u2) <> 1 THEN
    RAISE EXCEPTION 'OWNER_TEAM_CLEANUP_OR_ONE_TEAM_INVARIANT_FAILED';
  END IF;

  PERFORM public.leave_team_atomic(u3);
  SELECT owner_id INTO v_owner FROM public.teams WHERE id = b;
  IF v_owner <> u4
     OR NOT EXISTS (SELECT 1 FROM public.team_members WHERE team_id = b AND user_id = u4 AND role = 'owner') THEN
    RAISE EXCEPTION 'SECOND_OWNER_TRANSFER_FAILED';
  END IF;

  BEGIN
    PERFORM public.set_team_capacity_atomic(u4, 1);
    RAISE EXCEPTION 'TEAM_CAPACITY_SHOULD_NOT_DROP_BELOW_TWO_MEMBERS';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'TEAM_CAPACITY_BELOW_ROSTER' THEN RAISE; END IF;
  END;

  PERFORM public.set_team_capacity_atomic(u4, 2);
  PERFORM public.leave_team_atomic(u2);
  PERFORM public.leave_team_atomic(u4);
  IF EXISTS (SELECT 1 FROM public.teams WHERE id = b) THEN
    RAISE EXCEPTION 'EMPTY_TEAM_WITHOUT_HISTORY_WAS_NOT_DELETED';
  END IF;

  -- Tournament registration freezes the team roster and blocks all alternate queue paths.
  payload := public.create_team_atomic(u1, 'Tournament Locked Team', 2);
  c := (payload->'team'->>'id')::UUID;
  invite_c := payload->'team'->>'invite_code';
  PERFORM public.join_team_atomic(u2, invite_c);

  INSERT INTO public.tournaments(
    slug, title, description, status, max_players, entry_coins,
    prize_pool, rounds_total, difficulty, created_by, format, competition_mode
  )
  VALUES(
    'team-lifecycle-test-' || substr(gen_random_uuid()::TEXT, 1, 8),
    'Team Lifecycle Test', 'rollback-only integration fixture',
    'registration', 8, 0, 1000, 5, 'normal', u1, 'round_robin', 'team_league'
  )
  RETURNING id INTO tournament_id;

  INSERT INTO public.tournament_teams(tournament_id, team_id, name, member_count)
  VALUES(tournament_id, c, 'Tournament Locked Team', 2)
  RETURNING id INTO entry_id;

  INSERT INTO public.tournament_team_members(tournament_team_id, user_id, display_name)
  SELECT entry_id, profile.id, profile.display_name
  FROM public.profiles profile
  WHERE profile.id IN (u1, u2);

  BEGIN
    PERFORM public.leave_team_atomic(u1);
    RAISE EXCEPTION 'ACTIVE_TOURNAMENT_SHOULD_LOCK_OWNER_LEAVE';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'TEAM_TOURNAMENT_LOCKED' THEN RAISE; END IF;
  END;

  BEGIN
    PERFORM public.set_team_capacity_atomic(u1, 3);
    RAISE EXCEPTION 'ACTIVE_TOURNAMENT_SHOULD_LOCK_CAPACITY_CHANGE';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'TEAM_TOURNAMENT_LOCKED' THEN RAISE; END IF;
  END;

  BEGIN
    PERFORM public.join_team_pickup_atomic(u2, 1, 'normal');
    RAISE EXCEPTION 'ACTIVE_TOURNAMENT_SHOULD_LOCK_PICKUP';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'TEAM_TOURNAMENT_LOCKED' THEN RAISE; END IF;
  END;

  BEGIN
    PERFORM public.join_team_atomic(u5, invite_c);
    RAISE EXCEPTION 'ACTIVE_TOURNAMENT_SHOULD_LOCK_ROSTER_JOIN';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'TEAM_TOURNAMENT_LOCKED' THEN RAISE; END IF;
  END;

  BEGIN
    PERFORM public.queue_team_match_atomic(u1, c, 'normal');
    RAISE EXCEPTION 'ACTIVE_TOURNAMENT_SHOULD_LOCK_TEAM_MATCH_QUEUE';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'TEAM_TOURNAMENT_LOCKED' THEN RAISE; END IF;
  END;

  -- Team size is fixed for every entry in one team tournament.
  payload := public.create_team_atomic(u3, 'Two Member Team', 2);
  d := (payload->'team'->>'id')::UUID;
  PERFORM public.join_team_atomic(u4, (payload->'team'->>'invite_code'));

  payload := public.create_team_atomic(u5, 'One Member Team', 1);
  e := (payload->'team'->>'id')::UUID;

  INSERT INTO public.tournaments(
    slug, title, status, max_players, entry_coins, prize_pool,
    rounds_total, difficulty, created_by, format, competition_mode
  )
  VALUES(
    'team-size-test-' || substr(gen_random_uuid()::TEXT, 1, 8),
    'Team Size Test', 'registration', 8, 0, 1000, 5, 'normal', u3, 'round_robin', 'team_league'
  )
  RETURNING id INTO tournament_id_2;

  INSERT INTO public.tournament_teams(tournament_id, team_id, name, member_count)
  VALUES(tournament_id_2, d, 'Two Member Team', 2);

  BEGIN
    INSERT INTO public.tournament_teams(tournament_id, team_id, name, member_count)
    VALUES(tournament_id_2, e, 'One Member Team', 1);
    RAISE EXCEPTION 'TEAM_SIZE_MISMATCH_SHOULD_BE_REJECTED';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'TEAM_SIZE_MISMATCH' THEN RAISE; END IF;
  END;
  PERFORM public.leave_team_atomic(u5);

  -- An active team match cannot be bypassed by leave, join, or pickup.
  payload := public.create_team_atomic(u6, 'Live Match Team A', 2);
  f := (payload->'team'->>'id')::UUID;
  invite_f := payload->'team'->>'invite_code';
  PERFORM public.join_team_atomic(u8, invite_f);

  payload := public.create_team_atomic(u7, 'Live Match Team B', 2);
  g := (payload->'team'->>'id')::UUID;
  invite_g := payload->'team'->>'invite_code';
  PERFORM public.join_team_atomic(u5, invite_g);

  INSERT INTO public.matches(
    mode, status, difficulty, current_round, total_rounds, sequence,
    team_size, team_a_id, team_b_id
  )
  VALUES('team', 'VS', 'normal', 0, 5, 0, 2, f, g)
  RETURNING id INTO match_id;

  INSERT INTO public.team_match_queue(team_id, owner_id, team_size, difficulty, status, match_id)
  VALUES(f, u6, 2, 'normal', 'matched', match_id);

  BEGIN
    PERFORM public.leave_team_atomic(u6);
    RAISE EXCEPTION 'ACTIVE_TEAM_MATCH_SHOULD_LOCK_LEAVE';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'TEAM_MATCH_ACTIVE' THEN RAISE; END IF;
  END;

  BEGIN
    PERFORM public.join_team_atomic(u8, invite_g);
    RAISE EXCEPTION 'ACTIVE_TEAM_MATCH_SHOULD_LOCK_JOIN';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'TEAM_MATCH_ACTIVE' THEN RAISE; END IF;
  END;

  BEGIN
    PERFORM public.join_team_pickup_atomic(u8, 1, 'normal');
    RAISE EXCEPTION 'ACTIVE_TEAM_MATCH_SHOULD_LOCK_PICKUP';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'TEAM_MATCH_ACTIVE' THEN RAISE; END IF;
  END;

  -- Queue rows must match the live roster and owner.
  BEGIN
    INSERT INTO public.team_match_queue(team_id, owner_id, team_size, difficulty, status)
    VALUES(g, u6, 1, 'normal', 'queued');
    RAISE EXCEPTION 'TEAM_QUEUE_ROSTER_MISMATCH_SHOULD_BE_REJECTED';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'TEAM_QUEUE_ROSTER_MISMATCH' THEN RAISE; END IF;
  END;

  IF EXISTS (
    SELECT 1 FROM public.team_members
    GROUP BY user_id HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'ONE_TEAM_PER_USER_INVARIANT_FAILED';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes
    WHERE schemaname = 'public' AND indexname = 'team_members_one_team_per_user_idx'
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_indexes
    WHERE schemaname = 'public' AND indexname = 'teams_one_owned_team_per_user_idx'
  ) THEN
    RAISE EXCEPTION 'TEAM_UNIQUENESS_INDEXES_MISSING';
  END IF;
END;
$team_lifecycle$;

ROLLBACK;
