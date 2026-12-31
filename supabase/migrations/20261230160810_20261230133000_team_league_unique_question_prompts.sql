-- Ensure team league fixtures receive ten distinct approved prompts, not merely ten distinct row IDs.
BEGIN;
CREATE OR REPLACE FUNCTION public.start_tournament_team_match(p_tournament_match_id UUID, p_user_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_tm public.tournament_matches%ROWTYPE;
  v_t public.tournaments%ROWTYPE;
  v_entry_a public.tournament_teams%ROWTYPE;
  v_entry_b public.tournament_teams%ROWTYPE;
  v_match UUID;
  v_challenges UUID[];
  v_team_size INTEGER;
  v_snapshot_a INTEGER;
  v_snapshot_b INTEGER;
BEGIN
  SELECT * INTO v_tm
  FROM public.tournament_matches
  WHERE id = p_tournament_match_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'FIXTURE_NOT_FOUND'; END IF;

  IF v_tm.match_id IS NOT NULL THEN
    RETURN jsonb_build_object(
      'ok', TRUE,
      'matchId', v_tm.match_id,
      'alreadyStarted', TRUE
    );
  END IF;
  IF v_tm.status <> 'pending' THEN RAISE EXCEPTION 'FIXTURE_NOT_AVAILABLE'; END IF;

  SELECT * INTO v_t
  FROM public.tournaments
  WHERE id = v_tm.tournament_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'TOURNAMENT_NOT_FOUND'; END IF;
  IF v_t.status <> 'active' OR v_t.competition_mode <> 'team_league' THEN
    RAISE EXCEPTION 'TOURNAMENT_NOT_ACTIVE';
  END IF;

  SELECT * INTO v_entry_a
  FROM public.tournament_teams
  WHERE id = v_tm.team_a_id AND tournament_id = v_tm.tournament_id
  FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'TOURNAMENT_TEAM_A_NOT_FOUND'; END IF;

  SELECT * INTO v_entry_b
  FROM public.tournament_teams
  WHERE id = v_tm.team_b_id AND tournament_id = v_tm.tournament_id
  FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'TOURNAMENT_TEAM_B_NOT_FOUND'; END IF;

  v_team_size := v_entry_a.member_count;
  IF v_team_size < 1 OR v_team_size > 5 OR v_entry_b.member_count <> v_team_size THEN
    RAISE EXCEPTION 'TEAM_SIZE_MISMATCH';
  END IF;

  SELECT count(*)::INTEGER INTO v_snapshot_a
  FROM public.tournament_team_members
  WHERE tournament_team_id = v_entry_a.id;
  SELECT count(*)::INTEGER INTO v_snapshot_b
  FROM public.tournament_team_members
  WHERE tournament_team_id = v_entry_b.id;

  IF v_snapshot_a <> v_team_size OR v_snapshot_b <> v_team_size THEN
    RAISE EXCEPTION 'TEAM_ROSTER_SNAPSHOT_INVALID';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.tournament_team_members
    WHERE user_id = p_user_id
      AND tournament_team_id IN (v_entry_a.id, v_entry_b.id)
  ) THEN
    RAISE EXCEPTION 'NOT_A_TEAM_MEMBER';
  END IF;

  SELECT array_agg(candidate.id ORDER BY candidate.order_key)
  INTO v_challenges
  FROM (
    SELECT distinct_prompt.id, random() AS order_key
    FROM (
      SELECT DISTINCT ON (
        lower(regexp_replace(btrim(challenge.prompt), '[[:space:][:punct:]]+', '', 'g'))
      ) challenge.id
      FROM public.challenges AS challenge
      WHERE challenge.active = TRUE
        AND challenge.qa_status = 'approved'
        AND challenge.difficulty = v_t.difficulty
        AND challenge.letter_pool IS NOT NULL
        AND cardinality(challenge.letter_pool) > 0
        AND challenge.max_length IS NOT NULL
        AND challenge.max_length BETWEEN 1 AND cardinality(challenge.letter_pool)
      ORDER BY lower(regexp_replace(btrim(challenge.prompt), '[[:space:][:punct:]]+', '', 'g')), random()
    ) AS distinct_prompt
    ORDER BY order_key
    LIMIT 10
  ) AS candidate;

  IF COALESCE(cardinality(v_challenges), 0) <> 10 THEN
    RAISE EXCEPTION 'NOT_ENOUGH_PLAYABLE_CHALLENGES';
  END IF;

  INSERT INTO public.matches(
    mode, status, difficulty, current_round, total_rounds, sequence,
    started_at, server_now, team_size, team_a_id, team_b_id
  )
  VALUES(
    'team', 'VS', v_t.difficulty, 1, 10, 1,
    now(), now(), v_team_size, v_entry_a.team_id, v_entry_b.team_id
  )
  RETURNING id INTO v_match;

  INSERT INTO public.match_participants(match_id, user_id, side, username, avatar_url)
  SELECT
    v_match,
    snapshot.user_id,
    CASE
      WHEN snapshot.tournament_team_id = v_entry_a.id
        THEN 'team_a'::public.participant_side
      ELSE 'team_b'::public.participant_side
    END,
    snapshot.display_name,
    snapshot.avatar_url
  FROM public.tournament_team_members AS snapshot
  WHERE snapshot.tournament_team_id IN (v_entry_a.id, v_entry_b.id)
  ORDER BY snapshot.tournament_team_id, snapshot.user_id;

  INSERT INTO public.rounds(match_id, round_number, challenge_id, status, sequence)
  SELECT v_match, slots.round_number, v_challenges[slots.round_number], 'pending', 0
  FROM generate_series(1, 10) AS slots(round_number);

  UPDATE public.tournament_matches
  SET match_id = v_match, status = 'active'
  WHERE id = v_tm.id;

  RETURN jsonb_build_object(
    'ok', TRUE,
    'matchId', v_match,
    'alreadyStarted', FALSE,
    'totalRounds', 10,
    'teamSize', v_team_size
  );
END;
$function$;
REVOKE ALL ON FUNCTION public.start_tournament_team_match(UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.start_tournament_team_match(UUID, UUID) TO service_role;
COMMIT;
