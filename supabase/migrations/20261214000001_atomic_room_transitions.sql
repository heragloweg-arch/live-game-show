BEGIN;

-- P0: serialize every room transition that can otherwise leave a partial round.
-- These RPCs are service-role-only; the Edge Function performs authentication,
-- membership/block checks, and delegates the state transition to Postgres.

CREATE OR REPLACE FUNCTION public.start_room_challenge_atomic(
  p_room_id UUID,
  p_user_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_room public.rooms%ROWTYPE;
  v_round public.room_rounds%ROWTYPE;
  v_challenge public.challenges%ROWTYPE;
  v_previous_subtype public.challenges.subtype%TYPE;
  v_round_number INTEGER;
  v_now TIMESTAMPTZ := clock_timestamp();
  v_end TIMESTAMPTZ;
  v_choices JSONB;
BEGIN
  SELECT r.* INTO v_room
  FROM public.rooms r
  WHERE r.id = p_room_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ROOM_NOT_FOUND');
  END IF;
  IF v_room.host_id <> p_user_id THEN
    RETURN jsonb_build_object('ok', false, 'code', 'HOST_REQUIRED');
  END IF;
  IF v_room.status = 'ended'::public.room_status THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ROOM_ENDED');
  END IF;

  SELECT rr.* INTO v_round
  FROM public.room_rounds rr
  WHERE rr.room_id = p_room_id AND rr.status = 'active'::public.room_round_status
  ORDER BY rr.sequence DESC
  LIMIT 1
  FOR UPDATE;
  IF FOUND THEN
    SELECT COALESCE(jsonb_agg(jsonb_build_object('id', cc.choice_id, 'label', cc.label) ORDER BY cc.choice_id), '[]'::jsonb)
      INTO v_choices
    FROM public.challenge_choices cc
    WHERE cc.challenge_id = v_round.challenge_id;
    SELECT c.* INTO v_challenge FROM public.challenges c WHERE c.id = v_round.challenge_id;
    RETURN jsonb_build_object('ok', true, 'existing', true, 'round', jsonb_build_object(
      'id', v_round.id, 'roomId', v_round.room_id, 'roundNumber', v_round.round_number,
      'status', v_round.status, 'serverStartAt', v_round.server_start_at,
      'serverEndAt', v_round.server_end_at, 'sequence', v_round.sequence,
      'challenge', jsonb_build_object('id', v_challenge.id, 'type', v_challenge.type,
        'subtype', v_challenge.subtype, 'prompt', v_challenge.prompt,
        'difficulty', v_challenge.difficulty, 'timeLimitMs', v_challenge.time_limit_ms,
        'letterPool', v_challenge.letter_pool, 'maxLength', v_challenge.max_length,
        'imageUrl', v_challenge.image_url, 'imageAssetPath', v_challenge.asset_path,
        'choices', v_choices)));
  END IF;

  SELECT COALESCE(MAX(rr.round_number), 0) + 1
    INTO v_round_number
  FROM public.room_rounds rr
  WHERE rr.room_id = p_room_id;
  SELECT c.subtype INTO v_previous_subtype
  FROM public.room_rounds rr
  JOIN public.challenges c ON c.id = rr.challenge_id
  WHERE rr.room_id = p_room_id
  ORDER BY rr.round_number DESC
  LIMIT 1;
  IF v_round_number > v_room.round_limit THEN
    UPDATE public.rooms SET status = 'ended'::public.room_status, ended_at = v_now WHERE id = p_room_id;
    RETURN jsonb_build_object('ok', false, 'code', 'ROOM_COMPLETE', 'totalRounds', v_room.round_limit);
  END IF;

  SELECT c.* INTO v_challenge
  FROM public.challenges c
  WHERE c.active = true
    AND c.qa_status = 'approved'
    AND c.difficulty = v_room.difficulty
    AND c.letter_pool IS NOT NULL
    AND c.max_length IS NOT NULL
    AND c.subtype IS DISTINCT FROM v_previous_subtype
    AND NOT EXISTS (
      SELECT 1 FROM public.room_rounds used
      WHERE used.room_id = p_room_id AND used.challenge_id = c.id
    )
  ORDER BY random()
  LIMIT 1;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'NO_PLAYABLE_CHALLENGE');
  END IF;

  v_end := v_now + make_interval(secs => GREATEST(v_challenge.time_limit_ms, 1)::numeric / 1000.0);
  INSERT INTO public.room_rounds (
    room_id, challenge_id, round_number, status, server_start_at, server_end_at, sequence
  ) VALUES (
    p_room_id, v_challenge.id, v_round_number, 'active'::public.room_round_status,
    v_now, v_end, v_round_number
  ) RETURNING * INTO v_round;

  UPDATE public.room_rounds
  SET status = 'closed'::public.room_round_status
  WHERE room_id = p_room_id AND id <> v_round.id
    AND status IN ('pending'::public.room_round_status, 'revealed'::public.room_round_status);

  UPDATE public.rooms
  SET status = 'live'::public.room_status,
      started_at = COALESCE(started_at, v_now)
  WHERE id = p_room_id;

  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', cc.choice_id, 'label', cc.label) ORDER BY cc.choice_id), '[]'::jsonb)
    INTO v_choices
  FROM public.challenge_choices cc
  WHERE cc.challenge_id = v_challenge.id;
  RETURN jsonb_build_object('ok', true, 'existing', false, 'round', jsonb_build_object(
    'id', v_round.id, 'roomId', v_round.room_id, 'roundNumber', v_round.round_number,
    'status', v_round.status, 'serverStartAt', v_round.server_start_at,
    'serverEndAt', v_round.server_end_at, 'sequence', v_round.sequence,
    'challenge', jsonb_build_object('id', v_challenge.id, 'type', v_challenge.type,
      'subtype', v_challenge.subtype, 'prompt', v_challenge.prompt,
      'difficulty', v_challenge.difficulty, 'timeLimitMs', v_challenge.time_limit_ms,
      'letterPool', v_challenge.letter_pool, 'maxLength', v_challenge.max_length,
      'imageUrl', v_challenge.image_url, 'imageAssetPath', v_challenge.asset_path,
      'choices', v_choices)));
END;
$$;

CREATE OR REPLACE FUNCTION public.expire_room_round_atomic(p_room_id UUID)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE v_id UUID;
BEGIN
  SELECT rr.id INTO v_id FROM public.room_rounds rr
  WHERE rr.room_id = p_room_id AND rr.status = 'active'::public.room_round_status
    AND rr.server_end_at IS NOT NULL AND rr.server_end_at < clock_timestamp()
  ORDER BY rr.sequence DESC LIMIT 1 FOR UPDATE;
  IF v_id IS NOT NULL THEN
    UPDATE public.room_rounds SET status = 'revealed'::public.room_round_status
    WHERE id = v_id AND status = 'active'::public.room_round_status;
  END IF;
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.submit_room_answer_atomic(
  p_request_id TEXT, p_room_id UUID, p_round_id UUID, p_user_id UUID,
  p_answer TEXT, p_normalized TEXT, p_points INTEGER, p_bonus INTEGER,
  p_response_time_ms INTEGER DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_existing public.room_answers%ROWTYPE;
  v_round public.room_rounds%ROWTYPE;
  v_challenge public.challenges%ROWTYPE;
  v_now TIMESTAMPTZ := clock_timestamp();
  v_outcome public.answer_outcome;
  v_points INTEGER := 0;
  v_bonus INTEGER := 0;
  v_correct BOOLEAN := false;
BEGIN
  IF p_request_id IS NULL OR length(p_request_id) < 8 OR p_room_id IS NULL OR p_round_id IS NULL OR p_user_id IS NULL OR p_answer IS NULL OR p_normalized IS NULL THEN
    RETURN jsonb_build_object('accepted', false, 'code', 'INVALID_ARGUMENT');
  END IF;
  SELECT * INTO v_existing FROM public.room_answers WHERE request_id = p_request_id;
  IF FOUND THEN
    IF v_existing.room_id <> p_room_id OR v_existing.room_round_id <> p_round_id OR v_existing.user_id <> p_user_id THEN
      RETURN jsonb_build_object('accepted', false, 'code', 'REQUEST_ID_CONFLICT');
    END IF;
    RETURN jsonb_build_object('accepted', true, 'duplicate', true, 'requestId', v_existing.request_id,
      'outcome', v_existing.outcome, 'points', v_existing.points, 'bonus', v_existing.bonus);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.room_participants rp WHERE rp.room_id = p_room_id AND rp.user_id = p_user_id) THEN
    RETURN jsonb_build_object('accepted', false, 'code', 'ROOM_PARTICIPANT_REQUIRED');
  END IF;
  SELECT rr.* INTO v_round
  FROM public.room_rounds rr
  WHERE rr.id = p_round_id AND rr.room_id = p_room_id
  FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('accepted', false, 'code', 'ROUND_NOT_FOUND'); END IF;
  SELECT c.* INTO v_challenge FROM public.challenges c WHERE c.id = v_round.challenge_id;
  SELECT * INTO v_existing FROM public.room_answers WHERE room_round_id = p_round_id AND user_id = p_user_id;
  IF FOUND THEN
    RETURN jsonb_build_object('accepted', true, 'duplicate', true, 'requestId', v_existing.request_id,
      'outcome', v_existing.outcome, 'points', v_existing.points, 'bonus', v_existing.bonus);
  END IF;
  IF v_round.status <> 'active'::public.room_round_status THEN RETURN jsonb_build_object('accepted', false, 'code', 'ROUND_CLOSED'); END IF;

  IF v_round.server_end_at IS NOT NULL AND v_now > v_round.server_end_at THEN
    v_outcome := 'timeout'::public.answer_outcome;
  ELSE
    SELECT EXISTS (SELECT 1 FROM public.challenge_answers ca WHERE ca.challenge_id = v_challenge.id AND ca.normalized_answer = p_normalized)
      OR EXISTS (SELECT 1 FROM public.challenge_choices cc WHERE cc.challenge_id = v_challenge.id AND cc.is_correct AND (cc.choice_id = p_answer OR cc.label = p_answer))
      INTO v_correct;
    v_outcome := CASE WHEN v_correct THEN 'correct'::public.answer_outcome ELSE 'wrong'::public.answer_outcome END;
    IF v_correct THEN
      v_points := GREATEST(COALESCE(p_points, 0), 0);
      v_bonus := GREATEST(COALESCE(p_bonus, 0), 0);
    END IF;
  END IF;
  INSERT INTO public.room_answers(request_id, room_round_id, room_id, user_id, answer, normalized_answer, outcome, points, bonus, response_time_ms)
  VALUES (p_request_id, p_round_id, p_room_id, p_user_id, p_answer, p_normalized, v_outcome, v_points, v_bonus, GREATEST(COALESCE(p_response_time_ms, 0), 0));
  RETURN jsonb_build_object('accepted', true, 'duplicate', false, 'requestId', p_request_id,
    'outcome', v_outcome, 'points', v_points, 'bonus', v_bonus);
EXCEPTION WHEN unique_violation THEN
  SELECT * INTO v_existing FROM public.room_answers WHERE room_round_id = p_round_id AND user_id = p_user_id;
  IF FOUND THEN RETURN jsonb_build_object('accepted', true, 'duplicate', true, 'requestId', v_existing.request_id,
    'outcome', v_existing.outcome, 'points', v_existing.points, 'bonus', v_existing.bonus); END IF;
  RETURN jsonb_build_object('accepted', false, 'code', 'REQUEST_ID_CONFLICT');
END;
$$;

CREATE OR REPLACE FUNCTION public.reveal_room_round_atomic(p_room_id UUID, p_round_id UUID, p_user_id UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_room public.rooms%ROWTYPE; v_id UUID;
BEGIN
  SELECT * INTO v_room FROM public.rooms WHERE id=p_room_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','ROOM_NOT_FOUND'); END IF;
  IF v_room.host_id <> p_user_id THEN RETURN jsonb_build_object('ok',false,'code','HOST_REQUIRED'); END IF;
  UPDATE public.room_rounds SET status='revealed'::public.room_round_status WHERE id=p_round_id AND room_id=p_room_id AND status='active'::public.room_round_status RETURNING id INTO v_id;
  IF v_id IS NULL THEN RETURN jsonb_build_object('ok',false,'code','ROUND_NOT_ACTIVE'); END IF;
  RETURN jsonb_build_object('ok',true,'status','revealed','id',v_id);
END; $$;

CREATE OR REPLACE FUNCTION public.close_room_round_atomic(p_room_id UUID, p_round_id UUID, p_user_id UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_room public.rooms%ROWTYPE; v_id UUID;
BEGIN
  SELECT * INTO v_room FROM public.rooms WHERE id=p_room_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','ROOM_NOT_FOUND'); END IF;
  IF v_room.host_id <> p_user_id THEN RETURN jsonb_build_object('ok',false,'code','HOST_REQUIRED'); END IF;
  UPDATE public.room_rounds SET status='closed'::public.room_round_status WHERE id=p_round_id AND room_id=p_room_id AND status IN ('active'::public.room_round_status,'revealed'::public.room_round_status) RETURNING id INTO v_id;
  IF v_id IS NULL THEN RETURN jsonb_build_object('ok',false,'code','ROUND_CLOSED'); END IF;
  RETURN jsonb_build_object('ok',true,'status','closed','id',v_id);
END; $$;

REVOKE ALL ON FUNCTION public.start_room_challenge_atomic(UUID,UUID), public.expire_room_round_atomic(UUID), public.submit_room_answer_atomic(TEXT,UUID,UUID,UUID,TEXT,TEXT,INTEGER,INTEGER,INTEGER), public.reveal_room_round_atomic(UUID,UUID,UUID), public.close_room_round_atomic(UUID,UUID,UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.start_room_challenge_atomic(UUID,UUID), public.expire_room_round_atomic(UUID), public.submit_room_answer_atomic(TEXT,UUID,UUID,UUID,TEXT,TEXT,INTEGER,INTEGER,INTEGER), public.reveal_room_round_atomic(UUID,UUID,UUID), public.close_room_round_atomic(UUID,UUID,UUID) TO service_role;

COMMIT;
