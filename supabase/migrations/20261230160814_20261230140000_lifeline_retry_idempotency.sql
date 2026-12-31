-- Serialize lifeline retries per player/round so a lost response cannot charge twice.
BEGIN;

CREATE OR REPLACE FUNCTION public.spend_lifeline_fifty(
  p_user_id UUID,
  p_match_id UUID,
  p_round_id UUID,
  p_removed_choice_ids TEXT[]
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_challenge_id UUID;
  v_balance INTEGER;
  v_existing TEXT[];
  v_existing_found BOOLEAN := FALSE;
  v_removed_count INTEGER;
BEGIN
  IF p_user_id IS NULL OR p_match_id IS NULL OR p_round_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_ARGUMENT';
  END IF;

  -- The same lock covers retries and concurrent double taps for this exact use.
  PERFORM pg_advisory_xact_lock(hashtextextended(
    'qaddaha:lifeline:fifty:' || p_user_id::TEXT || ':' || p_round_id::TEXT, 0
  ));

  IF NOT EXISTS (
    SELECT 1 FROM public.match_participants
    WHERE match_id = p_match_id AND user_id = p_user_id
  ) THEN
    RAISE EXCEPTION 'MATCH_PARTICIPANT_REQUIRED';
  END IF;

  SELECT challenge_id INTO v_challenge_id
  FROM public.rounds
  WHERE id = p_round_id AND match_id = p_match_id AND status = 'active'
  FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ROUND_NOT_ACTIVE'; END IF;

  SELECT removed_choice_ids INTO v_existing
  FROM public.lifeline_fifty_choices
  WHERE user_id = p_user_id AND round_id = p_round_id;
  v_existing_found := FOUND;
  IF v_existing_found THEN
    SELECT balance INTO v_balance
    FROM public.user_lifelines
    WHERE user_id = p_user_id AND lifeline_type = 'fifty_fifty';
    RETURN jsonb_build_object(
      'ok', TRUE,
      'alreadyUsed', TRUE,
      'remaining', COALESCE(v_balance, 0),
      'removedChoiceIds', to_jsonb(v_existing)
    );
  END IF;

  IF p_removed_choice_ids IS NULL
     OR cardinality(p_removed_choice_ids) < 1
     OR cardinality(p_removed_choice_ids) > 2 THEN
    RAISE EXCEPTION 'INVALID_LIFELINE_CHOICES';
  END IF;

  SELECT count(DISTINCT choice_id)::INTEGER INTO v_removed_count
  FROM unnest(p_removed_choice_ids) AS requested(choice_id);
  IF v_removed_count <> cardinality(p_removed_choice_ids) THEN
    RAISE EXCEPTION 'DUPLICATE_LIFELINE_CHOICES';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM unnest(p_removed_choice_ids) AS requested(choice_id)
    LEFT JOIN public.challenge_choices choice
      ON choice.challenge_id = v_challenge_id
     AND choice.choice_id = requested.choice_id
    WHERE choice.choice_id IS NULL OR choice.is_correct = TRUE
  ) THEN
    RAISE EXCEPTION 'INVALID_LIFELINE_CHOICES';
  END IF;

  SELECT balance INTO v_balance
  FROM public.user_lifelines
  WHERE user_id = p_user_id AND lifeline_type = 'fifty_fifty'
  FOR UPDATE;
  IF COALESCE(v_balance, 0) < 1 THEN RAISE EXCEPTION 'LIFELINE_UNAVAILABLE'; END IF;

  UPDATE public.user_lifelines
  SET balance = balance - 1, updated_at = now()
  WHERE user_id = p_user_id AND lifeline_type = 'fifty_fifty';

  INSERT INTO public.lifeline_uses(user_id, lifeline_type, match_id, round_id)
  VALUES(p_user_id, 'fifty_fifty', p_match_id, p_round_id);

  INSERT INTO public.lifeline_fifty_choices(user_id, match_id, round_id, removed_choice_ids)
  VALUES(p_user_id, p_match_id, p_round_id, p_removed_choice_ids);

  RETURN jsonb_build_object(
    'ok', TRUE,
    'alreadyUsed', FALSE,
    'remaining', v_balance - 1,
    'removedChoiceIds', to_jsonb(p_removed_choice_ids)
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.spend_lifeline_fifty(UUID, UUID, UUID, TEXT[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.spend_lifeline_fifty(UUID, UUID, UUID, TEXT[]) TO service_role;

COMMIT;
