BEGIN;

-- Public profile reads are now mediated by the authenticated Edge Function.
-- Keeping the RPC service-role-only prevents direct authenticated execution of
-- a SECURITY DEFINER routine through PostgREST.
REVOKE ALL ON FUNCTION public.get_public_profiles(uuid[], integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_public_profiles(uuid[], integer) TO service_role;

CREATE OR REPLACE FUNCTION public.publish_creator_challenge_atomic(p_submission_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_submission public.creator_challenges%ROWTYPE;
  v_challenge public.challenges%ROWTYPE;
  v_answer text;
  v_answers text[];
  v_reward jsonb;
BEGIN
  SELECT * INTO v_submission
  FROM public.creator_challenges
  WHERE id = p_submission_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'CREATOR_SUBMISSION_NOT_FOUND';
  END IF;

  IF v_submission.status <> 'pending' THEN
    RETURN jsonb_build_object(
      'ok', true,
      'alreadyReviewed', true,
      'challengeId', v_submission.published_challenge_id
    );
  END IF;

  SELECT array_agg(btrim(value) ORDER BY ordinality)
  INTO v_answers
  FROM jsonb_array_elements_text(COALESCE(v_submission.accepted_answers, '[]'::jsonb))
    WITH ORDINALITY AS answers(value, ordinality)
  WHERE char_length(btrim(value)) > 0 AND char_length(btrim(value)) <= 120;

  IF COALESCE(array_length(v_answers, 1), 0) = 0 THEN
    RAISE EXCEPTION 'CREATOR_INVALID_ANSWERS';
  END IF;

  INSERT INTO public.challenges (
    type, subtype, prompt, difficulty, time_limit_ms, letter_pool,
    active, qa_status, weight
  ) VALUES (
    v_submission.type, v_submission.subtype, v_submission.prompt,
    v_submission.difficulty, v_submission.time_limit_ms, v_submission.letter_pool,
    true, 'approved', 12
  )
  RETURNING * INTO v_challenge;

  FOREACH v_answer IN ARRAY v_answers LOOP
    INSERT INTO public.challenge_answers (
      challenge_id, accepted_answer, normalized_answer
    ) VALUES (
      v_challenge.id, v_answer, public.normalize_question_answer(v_answer)
    );
  END LOOP;

  UPDATE public.creator_challenges
  SET status = 'approved',
      published_challenge_id = v_challenge.id,
      reviewed_at = now()
  WHERE id = p_submission_id;

  SELECT public.grant_creator_approval_reward(
    v_submission.creator_id, p_submission_id, 100
  ) INTO v_reward;

  RETURN jsonb_build_object(
    'ok', true,
    'challengeId', v_challenge.id,
    'creatorReward', COALESCE((v_reward->>'awarded')::integer, 0),
    'creatorBalance', (v_reward->>'coins')::integer
  );
END;
$$;

REVOKE ALL ON FUNCTION public.publish_creator_challenge_atomic(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.publish_creator_challenge_atomic(uuid) TO service_role;

COMMIT;
