-- End-to-end team league lifecycle: registration, schedule, match, result and bounded payout.
BEGIN;

SELECT set_config('request.jwt.claim.role', 'service_role', TRUE);

INSERT INTO auth.users (
  id, aud, role, email, encrypted_password, email_confirmed_at,
  created_at, updated_at, raw_user_meta_data
)
SELECT user_id, 'authenticated', 'authenticated',
       'qaddaha-team-tournament-' || right(user_id::TEXT, 3) || '@example.invalid',
       '', now(), now(), now(),
       jsonb_build_object('username', 'team_tourney_' || right(user_id::TEXT, 3),
                          'display_name', 'Team Tournament ' || right(user_id::TEXT, 3))
FROM unnest(ARRAY(
  SELECT ('00000000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
  FROM generate_series(121, 140) AS users(n)
)) AS users(user_id)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.profiles (id, username, display_name, coins, xp)
SELECT user_id,
       'team_tourney_' || right(user_id::TEXT, 3),
       'Team Tournament ' || right(user_id::TEXT, 3),
       0, 1000
FROM unnest(ARRAY(
  SELECT ('00000000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
  FROM generate_series(121, 140) AS users(n)
)) AS users(user_id)
ON CONFLICT (id) DO UPDATE
SET username = EXCLUDED.username,
    display_name = EXCLUDED.display_name,
    coins = 0,
    xp = 1000;

DO $team_tournament$
DECLARE
  u1 UUID := '00000000-0000-4000-8000-000000000121';
  u2 UUID := '00000000-0000-4000-8000-000000000122';
  u3 UUID := '00000000-0000-4000-8000-000000000131';
  u4 UUID := '00000000-0000-4000-8000-000000000124';
  team_a UUID;
  team_b UUID;
  invite_a TEXT;
  invite_b TEXT;
  v_tournament_id UUID;
  entry_a UUID;
  entry_b UUID;
  v_winner_entry UUID;
  v_winner_team UUID;
  fixture_id UUID;
  v_match_id UUID;
  v_round_id UUID;
  payload JSONB;
  total_ledger INTEGER;
  i INTEGER;
  member_id UUID;
BEGIN
  payload := public.create_team_atomic(u1, 'League Team A', 10);
  team_a := (payload->'team'->>'id')::UUID;
  invite_a := payload->'team'->>'invite_code';
  IF (SELECT max_members FROM public.teams WHERE id = team_a) <> 10 THEN
    RAISE EXCEPTION 'TEN_MEMBER_TEAM_CAPACITY_NOT_PERSISTED';
  END IF;
  FOR i IN 122..130 LOOP
    member_id := ('00000000-0000-4000-8000-' || lpad(i::TEXT, 12, '0'))::UUID;
    PERFORM public.join_team_atomic(member_id, invite_a);
  END LOOP;

  payload := public.create_team_atomic(u3, 'League Team B', 10);
  team_b := (payload->'team'->>'id')::UUID;
  invite_b := payload->'team'->>'invite_code';
  FOR i IN 132..140 LOOP
    member_id := ('00000000-0000-4000-8000-' || lpad(i::TEXT, 12, '0'))::UUID;
    PERFORM public.join_team_atomic(member_id, invite_b);
  END LOOP;

  INSERT INTO public.tournaments(
    slug, title, description, status, max_players, entry_coins, entry_xp, team_reward_xp,
    prize_pool, rounds_total, difficulty, created_by, format, competition_mode
  )
  VALUES(
    'team-runtime-' || substr(gen_random_uuid()::TEXT, 1, 8),
    'Team Runtime E2E', 'rollback-only end-to-end fixture',
    'registration', 20, 0, 100, 2500, 5000, 25, 'normal', u1, 'round_robin', 'team_league'
  )
  RETURNING id INTO v_tournament_id;

  payload := public.join_tournament_team_atomic(v_tournament_id, team_a, u1);
  entry_a := (payload->>'tournamentTeamId')::UUID;
  payload := public.join_tournament_team_atomic(v_tournament_id, team_b, u3);
  entry_b := (payload->>'tournamentTeamId')::UUID;

  IF (SELECT count(*) FROM public.profiles
      WHERE id BETWEEN '00000000-0000-4000-8000-000000000121'::UUID
                   AND '00000000-0000-4000-8000-000000000140'::UUID
        AND xp = 900) <> 20 THEN
    RAISE EXCEPTION 'TEAM_TOURNAMENT_XP_TICKET_NOT_DEBITED_FOR_ALL_TEN_MEMBERS';
  END IF;

  payload := public.join_tournament_team_atomic(v_tournament_id, team_a, u1);
  IF COALESCE((payload->>'alreadyJoined')::BOOLEAN, FALSE) IS NOT TRUE
     OR (SELECT xp FROM public.profiles WHERE id = u1) <> 900 THEN
    RAISE EXCEPTION 'TEAM_TOURNAMENT_JOIN_RETRY_DUPLICATED_TICKET';
  END IF;

  IF (SELECT count(*) FROM public.tournament_team_members WHERE tournament_team_id = entry_a) <> 10
     OR (SELECT count(*) FROM public.tournament_team_members WHERE tournament_team_id = entry_b) <> 10 THEN
    RAISE EXCEPTION 'TEAM_TOURNAMENT_TEN_MEMBER_ROSTER_SNAPSHOT_FAILED';
  END IF;

  payload := public.generate_team_round_robin(v_tournament_id);
  IF (payload->>'generated')::INTEGER <> 1 THEN
    RAISE EXCEPTION 'TEAM_ROUND_ROBIN_GENERATION_FAILED: %', payload;
  END IF;

  payload := public.generate_team_round_robin(v_tournament_id);
  IF (payload->>'alreadyGenerated')::BOOLEAN IS DISTINCT FROM TRUE
     OR (SELECT count(*) FROM public.tournament_matches AS tm WHERE tm.tournament_id = v_tournament_id) <> 1 THEN
    RAISE EXCEPTION 'TEAM_ROUND_ROBIN_RETRY_NOT_IDEMPOTENT';
  END IF;

  SELECT id, team_a_id, team_b_id
  INTO fixture_id, entry_a, entry_b
  FROM public.tournament_matches AS tm
  WHERE tm.tournament_id = v_tournament_id;

  v_winner_entry := CASE
    WHEN EXISTS (SELECT 1 FROM public.tournament_team_members WHERE tournament_team_id = entry_a AND user_id = u1) THEN entry_a
    ELSE entry_b
  END;
  SELECT team_id INTO v_winner_team
  FROM public.tournament_teams
  WHERE id = v_winner_entry AND tournament_id = v_tournament_id;

  payload := public.start_tournament_team_match(fixture_id, u1);
  v_match_id := (payload->>'matchId')::UUID;
  IF v_match_id IS NULL OR (payload->>'teamSize')::INTEGER <> 10 THEN
    RAISE EXCEPTION 'TEAM_TOURNAMENT_TEN_MEMBER_MATCH_START_FAILED: %', payload;
  END IF;

  payload := public.start_tournament_team_match(fixture_id, u1);
  IF (payload->>'alreadyStarted')::BOOLEAN IS DISTINCT FROM TRUE
     OR (payload->>'matchId')::UUID <> v_match_id THEN
    RAISE EXCEPTION 'TEAM_TOURNAMENT_MATCH_RETRY_NOT_IDEMPOTENT';
  END IF;

  SELECT id INTO v_round_id FROM public.rounds WHERE match_id = v_match_id AND round_number = 1;
  INSERT INTO public.answer_submissions(
    request_id, match_id, round_id, user_id, answer, normalized_answer,
    outcome, points, bonus, response_time_ms, server_validated_at
  )
  WITH participants AS (
    SELECT participant.user_id,
           participant.side::TEXT AS side,
           row_number() OVER (PARTITION BY participant.side ORDER BY participant.user_id) AS member_index
    FROM public.match_participants participant
    WHERE participant.match_id = v_match_id AND participant.user_id IS NOT NULL
  ), voters AS (
    SELECT participants.*,
           CASE
             WHEN side = 'team_a' AND member_index <= 6 THEN 'verified-right'
             WHEN side = 'team_b' AND member_index <= 4 THEN 'verified-right'
             ELSE 'wrong-alpha'
           END AS normalized_answer
    FROM participants
    WHERE side = 'team_a' OR (side = 'team_b' AND member_index <= 8)
  )
  SELECT gen_random_uuid()::TEXT, v_match_id, v_round_id, voter.user_id,
         voter.normalized_answer,
         voter.normalized_answer,
         CASE WHEN voter.normalized_answer = 'verified-right'
              THEN 'correct'::public.answer_outcome ELSE 'wrong'::public.answer_outcome END,
         CASE WHEN voter.normalized_answer = 'verified-right' THEN 1 ELSE 0 END,
         0, 1000 + voter.member_index, now()
  FROM voters voter;
  IF EXISTS (SELECT 1 FROM public.team_round_results WHERE round_id = v_round_id) THEN
    RAISE EXCEPTION 'TEAM_VOTES_LEAKED_BEFORE_ROUND_CLOSE';
  END IF;
  UPDATE public.rounds SET status = 'finished' WHERE id = v_round_id;

  IF NOT EXISTS (
    SELECT 1 FROM public.team_round_results
    WHERE round_id = v_round_id AND side = 'team_a'
      AND is_correct = TRUE AND is_tied = FALSE AND winning_vote_count = 6
  ) OR NOT EXISTS (
    SELECT 1 FROM public.team_round_results
    WHERE round_id = v_round_id AND side = 'team_b'
      AND is_correct = FALSE AND is_tied = TRUE AND winning_vote_count = 4
  ) THEN
    RAISE EXCEPTION 'TEAM_PLURALITY_VOTE_SETTLEMENT_FAILED';
  END IF;
  IF has_table_privilege('authenticated', 'public.team_round_results', 'SELECT') THEN
    RAISE EXCEPTION 'TEAM_VOTE_DETAILS_MUST_NOT_BE_PUBLICLY_READABLE';
  END IF;
  IF (SELECT COALESCE(sum(score), 0) FROM public.match_participants WHERE match_id = v_match_id AND side::TEXT = 'team_a') <> 1
     OR (SELECT COALESCE(sum(score), 0) FROM public.match_participants WHERE match_id = v_match_id AND side::TEXT = 'team_b') <> 0
     OR (SELECT count(*) FROM public.match_participants participant
         WHERE participant.match_id = v_match_id AND participant.side::TEXT = 'team_b'
           AND NOT EXISTS (SELECT 1 FROM public.answer_submissions submission
                           WHERE submission.round_id = v_round_id AND submission.user_id = participant.user_id)) <> 2 THEN
    RAISE EXCEPTION 'TEAM_POINT_MUST_BE_COUNTED_ONCE_PER_QUESTION';
  END IF;

  UPDATE public.rounds SET status = 'active' WHERE id = v_round_id;
  UPDATE public.rounds SET status = 'finished' WHERE id = v_round_id;
  IF (SELECT COALESCE(sum(score), 0) FROM public.match_participants WHERE match_id = v_match_id AND side::TEXT = 'team_a') <> 1 THEN
    RAISE EXCEPTION 'TEAM_ROUND_CLOSE_RETRY_DUPLICATED_POINT';
  END IF;

  IF (SELECT team_size FROM public.matches WHERE id = v_match_id) <> 10
     OR (SELECT count(*) FROM public.match_participants AS participant WHERE participant.match_id = v_match_id) <> 20
     OR (SELECT count(*) FROM public.rounds AS round WHERE round.match_id = v_match_id) <> 25 THEN
    RAISE EXCEPTION 'TEAM_TOURNAMENT_MATCH_ROSTER_OR_ROUNDS_INVALID';
  END IF;
  IF (SELECT count(DISTINCT round.challenge_id)
      FROM public.rounds AS round
      JOIN public.challenges AS challenge ON challenge.id = round.challenge_id
      WHERE round.match_id = v_match_id
        AND challenge.active = TRUE
        AND challenge.qa_status = 'approved') <> 25 THEN
    RAISE EXCEPTION 'TEAM_TOURNAMENT_QUESTION_BANK_NOT_APPROVED_OR_DISTINCT';
  END IF;
  IF (SELECT count(DISTINCT lower(regexp_replace(btrim(challenge.prompt), '[[:space:][:punct:]]+', '', 'g')))
      FROM public.rounds AS round
      JOIN public.challenges AS challenge ON challenge.id = round.challenge_id
      WHERE round.match_id = v_match_id) <> 25 THEN
    RAISE EXCEPTION 'TEAM_TOURNAMENT_DUPLICATE_QUESTION_PROMPT';
  END IF;

  -- Force a tied 25-question score and prove exactly one five-question
  -- tiebreak group is appended before the final result is settled.
  UPDATE public.match_participants SET score = 100 WHERE match_id = v_match_id;
  UPDATE public.rounds
  SET status = 'active', server_end_at = now() - interval '1 second'
  WHERE match_id = v_match_id AND round_number = 25;
  UPDATE public.matches
  SET current_round = 25, total_rounds = 25, status = 'ROUND_STARTING'
  WHERE id = v_match_id;

  SELECT to_jsonb(tie_result) INTO payload
  FROM public.prepare_team_tiebreak_atomic(v_match_id, 25) AS tie_result;
  IF (payload->>'created')::BOOLEAN IS DISTINCT FROM TRUE
     OR (payload->>'current_round')::INTEGER <> 26
     OR (payload->>'total_rounds')::INTEGER <> 30 THEN
    RAISE EXCEPTION 'TEAM_TIEBREAK_NOT_CREATED_OR_NOT_BOUNDED: %', payload;
  END IF;
  IF (SELECT count(*) FROM public.rounds WHERE match_id = v_match_id) <> 30
     OR (SELECT count(DISTINCT lower(regexp_replace(btrim(challenge.prompt), '[[:space:][:punct:]]+', '', 'g')))
         FROM public.rounds round
         JOIN public.challenges challenge ON challenge.id = round.challenge_id
         WHERE round.match_id = v_match_id) <> 30 THEN
    RAISE EXCEPTION 'TEAM_TIEBREAK_QUESTIONS_NOT_DISTINCT_OR_NOT_FIVE';
  END IF;

  UPDATE public.matches
  SET current_round = 30, total_rounds = 30, status = 'ROUND_STARTING'
  WHERE id = v_match_id;
  UPDATE public.rounds
  SET status = 'active', server_end_at = now() - interval '1 second'
  WHERE match_id = v_match_id AND round_number = 30;

  SELECT to_jsonb(advance_result) INTO payload
  FROM public.advance_match_round(v_match_id, 30, 0) AS advance_result;
  IF (payload->>'ok')::BOOLEAN IS DISTINCT FROM TRUE
     OR (payload->>'code') <> 'MATCH_FINISHED'
     OR (SELECT status::TEXT FROM public.matches WHERE id = v_match_id) <> 'MATCH_FINISHED' THEN
    RAISE EXCEPTION 'TEAM_MATCH_MUST_FINISH_ON_QUESTION_THIRTY: %', payload;
  END IF;

  SELECT to_jsonb(tie_result) INTO payload
  FROM public.prepare_team_tiebreak_atomic(v_match_id, 30) AS tie_result;
  IF (payload->>'created')::BOOLEAN IS DISTINCT FROM FALSE
     OR (payload->>'code') <> 'NOT_APPLICABLE'
     OR (SELECT count(*) FROM public.rounds WHERE match_id = v_match_id) <> 30 THEN
    RAISE EXCEPTION 'TEAM_TIEBREAK_MUST_STOP_AT_THIRTY_QUESTIONS: %', payload;
  END IF;

  UPDATE public.match_participants
  SET score = CASE
    WHEN side::TEXT = 'team_a' THEN 55
    ELSE 50
  END
  WHERE match_id = v_match_id;

  -- Deliberately submit a false client-declared draw/winner. The database must ignore
  -- those claims and derive the result from the persisted participant scores above.
  payload := public.report_tournament_team_result(fixture_id, u1, NULL, TRUE);
  IF (payload->>'pending')::INTEGER <> 0
     OR (payload->>'isDraw')::BOOLEAN IS DISTINCT FROM FALSE
     OR (payload->>'winningEntryId')::UUID <> v_winner_entry
     OR (v_winner_entry = entry_a AND (payload->>'teamAScore')::INTEGER <> 550)
     OR (v_winner_entry = entry_b AND (payload->>'teamAScore')::INTEGER <> 500)
     OR (v_winner_entry = entry_b AND (payload->>'teamBScore')::INTEGER <> 550)
     OR (v_winner_entry = entry_a AND (payload->>'teamBScore')::INTEGER <> 500) THEN
    RAISE EXCEPTION 'TEAM_TOURNAMENT_RESULT_NOT_DERIVED_FROM_SERVER_SCORES: %', payload;
  END IF;

  payload := public.report_tournament_team_result(fixture_id, u1, v_winner_entry, FALSE);
  IF (payload->>'already')::BOOLEAN IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'TEAM_TOURNAMENT_RESULT_RETRY_NOT_IDEMPOTENT';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.tournaments
    WHERE id = v_tournament_id
      AND status = 'completed'
      AND champion_team_id = v_winner_team
  ) THEN
    RAISE EXCEPTION 'TEAM_TOURNAMENT_CHAMPION_NOT_RECORDED';
  END IF;

  IF (SELECT count(*) FROM public.profiles
      WHERE id BETWEEN '00000000-0000-4000-8000-000000000121'::UUID
                   AND '00000000-0000-4000-8000-000000000130'::UUID
        AND xp = 3400) <> 10
     OR (SELECT count(*) FROM public.profiles
      WHERE id BETWEEN '00000000-0000-4000-8000-000000000131'::UUID
                   AND '00000000-0000-4000-8000-000000000140'::UUID
        AND xp = 900) <> 10 THEN
    RAISE EXCEPTION 'TEAM_TOURNAMENT_XP_PRIZE_NOT_GRANTED_TO_ALL_TEN_CHAMPIONS';
  END IF;

  SELECT count(*)::INTEGER INTO total_ledger
  FROM public.xp_events
  WHERE source IN ('team_tournament_entry', 'team_tournament_prize')
    AND reference_id LIKE v_tournament_id::TEXT || ':team:%';
  IF total_ledger <> 30 THEN RAISE EXCEPTION 'TEAM_TOURNAMENT_XP_LEDGER_COUNT_INVALID: %', total_ledger; END IF;

  payload := public.distribute_team_tournament_prizes(v_tournament_id);
  IF (payload->>'already')::BOOLEAN IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'TEAM_TOURNAMENT_PRIZE_RETRY_NOT_IDEMPOTENT';
  END IF;

  IF (SELECT count(*) FROM public.profiles
      WHERE id BETWEEN '00000000-0000-4000-8000-000000000121'::UUID
                   AND '00000000-0000-4000-8000-000000000130'::UUID
        AND xp = 3400) <> 10
     OR (SELECT count(*) FROM public.xp_events
         WHERE source = 'team_tournament_prize'
           AND reference_id LIKE v_tournament_id::TEXT || ':team:%') <> 10 THEN
    RAISE EXCEPTION 'TEAM_TOURNAMENT_RETRY_DUPLICATED_REWARD';
  END IF;
END;
$team_tournament$;

ROLLBACK;
