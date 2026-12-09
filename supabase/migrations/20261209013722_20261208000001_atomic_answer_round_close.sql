BEGIN;

-- Serialize answer acceptance with advance_match_round. Both functions lock
-- matches first and rounds second, so a late request can never score after the
-- authoritative transition has closed or moved past its round.
CREATE OR REPLACE FUNCTION public.submit_answer_atomic(
  p_request_id TEXT,
  p_match_id UUID,
  p_round_id UUID,
  p_user_id UUID,
  p_answer TEXT,
  p_normalized TEXT,
  p_outcome TEXT,
  p_points INTEGER,
  p_bonus INTEGER,
  p_response_time_ms INTEGER DEFAULT NULL,
  p_client_timestamp TIMESTAMPTZ DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_existing public.answer_submissions%ROWTYPE;
  v_match public.matches%ROWTYPE;
  v_round public.rounds%ROWTYPE;
  v_outcome public.answer_outcome;
  v_points INTEGER;
  v_bonus INTEGER;
  v_now TIMESTAMPTZ := clock_timestamp();
  v_id UUID;
BEGIN
  IF p_request_id IS NULL OR btrim(p_request_id) = ''
     OR p_match_id IS NULL OR p_round_id IS NULL OR p_user_id IS NULL
     OR p_answer IS NULL OR p_normalized IS NULL
     OR p_outcome IS NULL
     OR p_outcome NOT IN ('correct', 'wrong', 'timeout', 'invalid') THEN
    RETURN jsonb_build_object('accepted', false, 'code', 'INVALID_ARGUMENT');
  END IF;

  -- Idempotent retries are safe, but request IDs cannot be used to read another
  -- participant's submission or to alias a different match/round.
  SELECT a.* INTO v_existing
  FROM public.answer_submissions AS a
  WHERE a.request_id = p_request_id;
  IF FOUND THEN
    IF v_existing.match_id <> p_match_id OR v_existing.round_id <> p_round_id OR v_existing.user_id <> p_user_id THEN
      RETURN jsonb_build_object('accepted', false, 'code', 'REQUEST_ID_CONFLICT');
    END IF;
    RETURN jsonb_build_object(
      'accepted', true,
      'duplicate', true,
      'requestId', v_existing.request_id,
      'outcome', v_existing.outcome,
      'points', v_existing.points,
      'bonus', v_existing.bonus
    );
  END IF;

  -- Lock ordering matches advance_match_round: match, then round.
  SELECT m.* INTO v_match
  FROM public.matches AS m
  WHERE m.id = p_match_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('accepted', false, 'code', 'MATCH_NOT_FOUND');
  END IF;
  IF v_match.status IN ('MATCH_FINISHED', 'FINAL_RESULT', 'MATCH_TERMINATED') THEN
    RETURN jsonb_build_object('accepted', false, 'code', 'MATCH_FINISHED');
  END IF;

  SELECT r.* INTO v_round
  FROM public.rounds AS r
  WHERE r.id = p_round_id AND r.match_id = p_match_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('accepted', false, 'code', 'ROUND_NOT_FOUND');
  END IF;
  IF v_round.status <> 'active' OR v_match.current_round <> v_round.round_number THEN
    RETURN jsonb_build_object('accepted', false, 'code', 'ROUND_CLOSED');
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.match_participants AS mp
    WHERE mp.match_id = p_match_id AND mp.user_id = p_user_id AND COALESCE(mp.is_ai, false) = false
  ) THEN
    RETURN jsonb_build_object('accepted', false, 'code', 'MATCH_PARTICIPANT_REQUIRED');
  END IF;

  SELECT a.* INTO v_existing
  FROM public.answer_submissions AS a
  WHERE a.round_id = p_round_id AND a.user_id = p_user_id;
  IF FOUND THEN
    RETURN jsonb_build_object(
      'accepted', true,
      'duplicate', true,
      'requestId', v_existing.request_id,
      'outcome', v_existing.outcome,
      'points', v_existing.points,
      'bonus', v_existing.bonus
    );
  END IF;

  -- The edge function checks the deadline before validation; this transaction
  -- checks it again at commit time and downgrades any delayed request to zero.
  v_now := clock_timestamp();
  IF v_round.server_end_at IS NOT NULL AND v_now > v_round.server_end_at THEN
    v_outcome := 'timeout'::public.answer_outcome;
    v_points := 0;
    v_bonus := 0;
  ELSE
    v_outcome := p_outcome::public.answer_outcome;
    v_points := CASE WHEN v_outcome = 'correct' THEN GREATEST(COALESCE(p_points, 0), 0) ELSE 0 END;
    v_bonus := CASE WHEN v_outcome = 'correct' THEN GREATEST(COALESCE(p_bonus, 0), 0) ELSE 0 END;
  END IF;

  INSERT INTO public.answer_submissions (
    request_id, match_id, round_id, user_id, answer, normalized_answer,
    outcome, points, bonus, response_time_ms, client_timestamp, server_validated_at
  ) VALUES (
    p_request_id, p_match_id, p_round_id, p_user_id, p_answer, p_normalized,
    v_outcome, v_points, v_bonus, GREATEST(COALESCE(p_response_time_ms, 0), 0), p_client_timestamp, v_now
  )
  ON CONFLICT DO NOTHING
  RETURNING id INTO v_id;

  IF v_id IS NULL THEN
    -- A conflicting request ID may belong to another user. Do not reveal it.
    SELECT a.* INTO v_existing
    FROM public.answer_submissions AS a
    WHERE a.round_id = p_round_id AND a.user_id = p_user_id;
    IF FOUND THEN
      RETURN jsonb_build_object(
        'accepted', true,
        'duplicate', true,
        'requestId', v_existing.request_id,
        'outcome', v_existing.outcome,
        'points', v_existing.points,
        'bonus', v_existing.bonus
      );
    END IF;
    RETURN jsonb_build_object('accepted', false, 'code', 'REQUEST_ID_CONFLICT');
  END IF;

  UPDATE public.match_participants AS mp
  SET score = COALESCE(mp.score, 0) + v_points + v_bonus
  WHERE mp.match_id = p_match_id AND mp.user_id = p_user_id AND COALESCE(mp.is_ai, false) = false;

  RETURN jsonb_build_object(
    'accepted', true,
    'duplicate', false,
    'requestId', p_request_id,
    'outcome', v_outcome,
    'points', v_points,
    'bonus', v_bonus
  );
END;
$$;

REVOKE ALL ON FUNCTION public.submit_answer_atomic(TEXT, UUID, UUID, UUID, TEXT, TEXT, TEXT, INTEGER, INTEGER, INTEGER, TIMESTAMPTZ)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_answer_atomic(TEXT, UUID, UUID, UUID, TEXT, TEXT, TEXT, INTEGER, INTEGER, INTEGER, TIMESTAMPTZ)
  TO service_role;

COMMIT;
