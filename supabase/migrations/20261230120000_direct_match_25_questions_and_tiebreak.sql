-- Direct 1v1: 25 unique approved questions in five groups of five.
-- Tiebreak creation and progression are serialized under the match row lock.
BEGIN;

CREATE OR REPLACE FUNCTION public.prepare_1v1_tiebreak_atomic(
  p_match_id UUID,
  p_expected_round INTEGER
)
RETURNS TABLE(created BOOLEAN, code TEXT, current_round INTEGER, total_rounds INTEGER)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_match public.matches%ROWTYPE;
  v_round public.rounds%ROWTYPE;
  v_a UUID;
  v_b UUID;
  v_humans INTEGER;
  v_submissions INTEGER;
  v_a_points BIGINT;
  v_b_points BIGINT;
  v_a_group_wins INTEGER := 0;
  v_b_group_wins INTEGER := 0;
  v_a_group_points BIGINT;
  v_b_group_points BIGINT;
  v_group INTEGER;
  v_challenge UUID;
  v_now TIMESTAMPTZ := clock_timestamp();
BEGIN
  IF p_match_id IS NULL OR p_expected_round IS NULL THEN
    RETURN QUERY SELECT false, 'INVALID_ARGUMENT', NULL::INTEGER, NULL::INTEGER;
    RETURN;
  END IF;

  SELECT * INTO v_match FROM public.matches WHERE id = p_match_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT false, 'MATCH_NOT_FOUND', NULL::INTEGER, NULL::INTEGER;
    RETURN;
  END IF;
  IF v_match.mode <> '1v1' OR p_expected_round < 25 THEN
    RETURN QUERY SELECT false, 'NOT_APPLICABLE', v_match.current_round, v_match.total_rounds;
    RETURN;
  END IF;
  IF v_match.current_round <> p_expected_round THEN
    RETURN QUERY SELECT false, 'STALE_ROUND', v_match.current_round, v_match.total_rounds;
    RETURN;
  END IF;

  SELECT user_id INTO v_a FROM public.match_participants
    WHERE match_id = p_match_id AND user_id IS NOT NULL ORDER BY user_id LIMIT 1;
  SELECT user_id INTO v_b FROM public.match_participants
    WHERE match_id = p_match_id AND user_id IS NOT NULL AND user_id <> v_a ORDER BY user_id LIMIT 1;
  IF v_a IS NULL OR v_b IS NULL THEN
    RETURN QUERY SELECT false, 'INVALID_PARTICIPANTS', v_match.current_round, v_match.total_rounds;
    RETURN;
  END IF;

  SELECT * INTO v_round FROM public.rounds
    WHERE match_id = p_match_id AND round_number = p_expected_round FOR UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT false, 'ROUND_NOT_FOUND', v_match.current_round, v_match.total_rounds;
    RETURN;
  END IF;

  SELECT count(*)::INTEGER INTO v_humans FROM public.match_participants
    WHERE match_id = p_match_id AND user_id IS NOT NULL AND COALESCE(is_ai, false) = false;
  SELECT count(DISTINCT user_id)::INTEGER INTO v_submissions FROM public.answer_submissions
    WHERE round_id = v_round.id AND user_id IN (v_a, v_b);
  IF (v_round.server_end_at IS NULL OR v_round.server_end_at > v_now) AND v_submissions < v_humans THEN
    RETURN QUERY SELECT false, 'ROUND_NOT_READY', v_match.current_round, v_match.total_rounds;
    RETURN;
  END IF;

  IF p_expected_round = 25 THEN
    -- A group is won by the greater sum of server-validated points in its five questions.
    FOR v_group IN 1..5 LOOP
      SELECT COALESCE(sum(s.points + s.bonus), 0) INTO v_a_group_points
      FROM public.answer_submissions s JOIN public.rounds r ON r.id = s.round_id
      WHERE r.match_id = p_match_id AND r.round_number BETWEEN ((v_group - 1) * 5 + 1) AND (v_group * 5)
        AND s.user_id = v_a;
      SELECT COALESCE(sum(s.points + s.bonus), 0) INTO v_b_group_points
      FROM public.answer_submissions s JOIN public.rounds r ON r.id = s.round_id
      WHERE r.match_id = p_match_id AND r.round_number BETWEEN ((v_group - 1) * 5 + 1) AND (v_group * 5)
        AND s.user_id = v_b;
      IF v_a_group_points > v_b_group_points THEN v_a_group_wins := v_a_group_wins + 1;
      ELSIF v_b_group_points > v_a_group_points THEN v_b_group_wins := v_b_group_wins + 1;
      END IF;
    END LOOP;
    SELECT COALESCE(sum(points + bonus), 0) INTO v_a_points FROM public.answer_submissions
      WHERE match_id = p_match_id AND user_id = v_a;
    SELECT COALESCE(sum(points + bonus), 0) INTO v_b_points FROM public.answer_submissions
      WHERE match_id = p_match_id AND user_id = v_b;
    IF v_a_group_wins <> v_b_group_wins OR v_a_points <> v_b_points THEN
      RETURN QUERY SELECT false, 'NO_TIE', v_match.current_round, v_match.total_rounds;
      RETURN;
    END IF;
  ELSE
    -- Sudden death: repeat one-question rounds until the server records unequal scores.
    SELECT COALESCE(sum(points + bonus), 0) INTO v_a_points
      FROM public.answer_submissions WHERE round_id = v_round.id AND user_id = v_a;
    SELECT COALESCE(sum(points + bonus), 0) INTO v_b_points
      FROM public.answer_submissions WHERE round_id = v_round.id AND user_id = v_b;
    IF v_a_points <> v_b_points THEN
      RETURN QUERY SELECT false, 'NO_TIE', v_match.current_round, v_match.total_rounds;
      RETURN;
    END IF;
  END IF;

  SELECT candidate.id INTO v_challenge
  FROM (
    SELECT DISTINCT ON (
      lower(regexp_replace(btrim(c.prompt), '[[:space:][:punct:]]+', '', 'g'))
    ) c.id
    FROM public.challenges c
    WHERE c.active = true AND c.qa_status = 'approved'
      AND (
        EXISTS (SELECT 1 FROM public.challenge_answers a WHERE a.challenge_id = c.id)
        OR EXISTS (SELECT 1 FROM public.challenge_choices cc WHERE cc.challenge_id = c.id GROUP BY cc.challenge_id HAVING count(*) >= 2 AND bool_or(cc.is_correct))
        OR (c.letter_pool IS NOT NULL AND cardinality(c.letter_pool) > 0 AND c.max_length BETWEEN 1 AND cardinality(c.letter_pool))
      )
      AND NOT EXISTS (
        SELECT 1
        FROM public.rounds used
        JOIN public.challenges prior ON prior.id = used.challenge_id
        WHERE used.match_id = p_match_id
          AND lower(regexp_replace(btrim(prior.prompt), '[[:space:][:punct:]]+', '', 'g')) =
              lower(regexp_replace(btrim(c.prompt), '[[:space:][:punct:]]+', '', 'g'))
      )
    ORDER BY lower(regexp_replace(btrim(c.prompt), '[[:space:][:punct:]]+', '', 'g')), random()
  ) candidate
  ORDER BY random()
  LIMIT 1;
  IF v_challenge IS NULL THEN
    RETURN QUERY SELECT false, 'TIEBREAK_CONTENT_UNAVAILABLE', v_match.current_round, v_match.total_rounds;
    RETURN;
  END IF;

  UPDATE public.rounds SET status = 'finished', sequence = sequence + 1 WHERE id = v_round.id;
  INSERT INTO public.rounds(match_id, round_number, challenge_id, status, sequence)
    VALUES (p_match_id, p_expected_round + 1, v_challenge, 'pending', 0);
  UPDATE public.matches
    SET current_round = p_expected_round + 1,
        total_rounds = p_expected_round + 1,
        status = 'ROUND_STARTING',
        sequence = sequence + 1,
        server_now = v_now
    WHERE id = p_match_id;

  RETURN QUERY SELECT true, 'TIEBREAK_CREATED', p_expected_round + 1, p_expected_round + 1;
END;
$$;

REVOKE ALL ON FUNCTION public.prepare_1v1_tiebreak_atomic(UUID, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prepare_1v1_tiebreak_atomic(UUID, INTEGER) TO service_role;

DO $$
BEGIN
  IF has_function_privilege('anon', 'public.prepare_1v1_tiebreak_atomic(uuid,integer)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.prepare_1v1_tiebreak_atomic(uuid,integer)', 'EXECUTE') THEN
    RAISE EXCEPTION '1v1 tiebreak RPC must remain service-role-only';
  END IF;
END $$;

COMMIT;
