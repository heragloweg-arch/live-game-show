-- Release the owner-confirmed human-reviewed question bank, lock Solo sheets,
-- and add server-authoritative Daily hints backed by verified AdMob SSV.
BEGIN;

-- The owner confirmed on 2026-12-27 that the complete imported bank received
-- human review. Only structurally playable version-41 rows are promoted.
-- Rejected/flagged rows and malformed legacy rows remain excluded.
DO $release$
DECLARE
  r RECORD;
  v_approved INTEGER := 0;
BEGIN
  FOR r IN
    SELECT c.id
    FROM public.challenges c
    WHERE c.version = 41
      AND c.qa_status = 'needs_review'
      AND c.active = false
      AND c.letter_pool IS NOT NULL
      AND c.max_length BETWEEN 1 AND cardinality(c.letter_pool)
      AND EXISTS (
        SELECT 1 FROM public.challenge_answers a
        WHERE a.challenge_id = c.id
          AND char_length(public.normalize_question_answer(a.accepted_answer)) = c.max_length
      )
    ORDER BY c.id
  LOOP
    IF public.approve_challenge_content(
      r.id,
      NULL,
      'production',
      true,
      true,
      true,
      'Owner-confirmed human review of the complete Qaddaha question bank on 2026-12-27; structurally playable answer contract verified.'
    ) THEN
      v_approved := v_approved + 1;
    END IF;
  END LOOP;

  IF v_approved <> 910 THEN
    RAISE EXCEPTION 'QUESTION_BANK_RELEASE_COUNT_MISMATCH: expected 910 newly approved rows, got %', v_approved;
  END IF;
END;
$release$;

-- One existing Solo sheet contained an image-only question with no server answer.
-- Replace only that broken slot with a unique, already human-reviewed question.
UPDATE public.solo_leaf_challenges
SET challenge_id = '00fce3f0-d098-634e-1258-4fd7d4e565b2'::uuid
WHERE stage_number = 74
  AND round_number = 4
  AND challenge_id = '1cc17339-5d06-5354-a1a2-677071c232d0'::uuid;

DO $solo_release$
DECLARE
  v_rows INTEGER;
  v_stages INTEGER;
  v_bad_stages INTEGER;
  v_missing_answers INTEGER;
  v_duplicate_prompts INTEGER;
BEGIN
  SELECT count(*), count(DISTINCT stage_number)
  INTO v_rows, v_stages
  FROM public.solo_leaf_challenges;

  SELECT count(*) INTO v_bad_stages
  FROM (
    SELECT stage_number
    FROM public.solo_leaf_challenges
    GROUP BY stage_number
    HAVING count(*) <> 5
  ) sheets;

  SELECT count(*) INTO v_missing_answers
  FROM public.solo_leaf_challenges sl
  JOIN public.challenges c ON c.id = sl.challenge_id
  WHERE c.active IS DISTINCT FROM true
     OR c.qa_status <> 'approved'
     OR NOT EXISTS (
       SELECT 1 FROM public.challenge_answers a WHERE a.challenge_id = c.id
     );

  SELECT count(*) INTO v_duplicate_prompts
  FROM (
    SELECT public.normalize_question_answer(regexp_replace(c.prompt, '#[0-9]+', '', 'g')) AS prompt_key
    FROM public.solo_leaf_challenges sl
    JOIN public.challenges c ON c.id = sl.challenge_id
    GROUP BY prompt_key
    HAVING count(*) > 1
  ) duplicates;

  IF v_rows <> 500 OR v_stages <> 100 OR v_bad_stages <> 0
     OR v_missing_answers <> 0 OR v_duplicate_prompts <> 0 THEN
    RAISE EXCEPTION 'SOLO_SHEETS_RELEASE_FAILED: rows %, stages %, bad sheets %, missing answers %, duplicate prompts %',
      v_rows, v_stages, v_bad_stages, v_missing_answers, v_duplicate_prompts;
  END IF;
END;
$solo_release$;

-- Solo journey must consume its published five-question sheet, never sample a
-- fresh random set at match creation time.
CREATE OR REPLACE FUNCTION public.create_solo_match_atomic(
  p_user_id UUID,
  p_journey_branch INT,
  p_journey_leaf INT,
  p_format TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_profile public.profiles%ROWTYPE;
  v_match_id UUID;
  v_challenges UUID[] := ARRAY[]::UUID[];
  v_plan TEXT[] := ARRAY[]::TEXT[];
  v_round INT;
  v_stage INT;
  v_challenge UUID;
  v_actual_difficulty TEXT;
  v_format TEXT := lower(coalesce(nullif(trim(p_format), ''), 'mixed'));
BEGIN
  IF p_user_id IS NULL THEN RAISE EXCEPTION 'USER_ID_REQUIRED'; END IF;
  IF v_format NOT IN ('mixed', 'speed', 'letters', 'knowledge', 'words') THEN
    RAISE EXCEPTION 'INVALID_GAME_FORMAT';
  END IF;
  IF p_journey_branch IS NULL OR p_journey_leaf IS NULL
     OR p_journey_branch NOT BETWEEN 1 AND 10
     OR p_journey_leaf NOT BETWEEN 1 AND 10 THEN
    RAISE EXCEPTION 'INVALID_JOURNEY_STAGE';
  END IF;

  -- The published Solo journey is a fixed mixed-format paper.
  v_format := 'mixed';

  SELECT * INTO v_profile
  FROM public.profiles
  WHERE id = p_user_id
  FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PROFILE_NOT_FOUND'; END IF;

  v_stage := ((p_journey_branch - 1) * 10) + p_journey_leaf;
  IF v_stage > 1 AND NOT EXISTS (
    SELECT 1
    FROM public.solo_journey_progress
    WHERE user_id = p_user_id
      AND (((branch_number - 1) * 10) + leaf_number) = v_stage - 1
  ) THEN
    RAISE EXCEPTION 'JOURNEY_STAGE_LOCKED';
  END IF;

  FOR v_round IN 1..5 LOOP
    SELECT c.id, c.difficulty::text
    INTO v_challenge, v_actual_difficulty
    FROM public.solo_leaf_challenges sl
    JOIN public.challenges c ON c.id = sl.challenge_id
    WHERE sl.stage_number = v_stage
      AND sl.round_number = v_round
      AND c.active = true
      AND c.qa_status = 'approved'
      AND c.id <> ALL(v_challenges)
      AND EXISTS (
        SELECT 1
        FROM public.challenge_answers a
        WHERE a.challenge_id = c.id
      )
      AND (
        (
          c.letter_pool IS NOT NULL
          AND cardinality(c.letter_pool) > 0
          AND c.max_length IS NOT NULL
          AND c.max_length BETWEEN 1 AND cardinality(c.letter_pool)
        )
        OR EXISTS (
          SELECT 1
          FROM public.challenge_choices cc
          WHERE cc.challenge_id = c.id
          GROUP BY cc.challenge_id
          HAVING count(*) = 3
             AND count(*) FILTER (WHERE cc.is_correct = true) = 1
        )
      );

    IF v_challenge IS NULL OR v_actual_difficulty NOT IN ('easy', 'normal', 'hard') THEN
      RAISE EXCEPTION 'SOLO_SHEET_NOT_PLAYABLE';
    END IF;

    v_challenges := array_append(v_challenges, v_challenge);
    v_plan := array_append(v_plan, v_actual_difficulty);
  END LOOP;

  INSERT INTO public.matches(
    mode, status, difficulty, current_round, total_rounds, sequence, server_now, config_snapshot
  )
  VALUES (
    'solo', 'VS', 'normal', 1, 5, 1, now(),
    jsonb_build_object(
      'format', v_format,
      'difficultyPlan', to_jsonb(v_plan),
      'journeyBranch', p_journey_branch,
      'journeyLeaf', p_journey_leaf,
      'requiredCorrect', 4,
      'leafQuestions', 5
    )
  )
  RETURNING id INTO v_match_id;

  INSERT INTO public.match_participants(
    match_id, user_id, side, score, is_ai, username, avatar_url, state
  )
  VALUES
    (v_match_id, p_user_id, 'player', 0, false, COALESCE(v_profile.username, 'player'), v_profile.avatar_url, 'active'),
    (v_match_id, NULL, 'ai', 0, true, 'قدها', NULL, 'active');

  UPDATE public.match_participants
  SET ai_difficulty = 'normal'
  WHERE match_id = v_match_id AND is_ai = true;

  INSERT INTO public.rounds(match_id, round_number, challenge_id, status, sequence)
  SELECT v_match_id, n, v_challenges[n], 'pending', 0
  FROM generate_series(1, 5) AS n;

  RETURN jsonb_build_object(
    'matchId', v_match_id,
    'format', v_format,
    'stageNumber', v_stage,
    'questionCount', 5
  );
END;
$function$;

-- Persistent per-user/per-slot hint state. The answer key remains server-only.
CREATE TABLE IF NOT EXISTS public.daily_pack_hint_states (
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  slot_id UUID NOT NULL REFERENCES public.daily_pack_slots(id) ON DELETE CASCADE,
  hint_count SMALLINT NOT NULL DEFAULT 0 CHECK (hint_count BETWEEN 0 AND 2),
  ad_unlocked BOOLEAN NOT NULL DEFAULT false,
  ad_request_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, slot_id)
);

CREATE INDEX IF NOT EXISTS idx_daily_pack_hint_states_slot
  ON public.daily_pack_hint_states(slot_id, updated_at DESC);

ALTER TABLE public.daily_pack_hint_states ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.daily_pack_hint_states FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.daily_pack_hint_states TO service_role;

ALTER TABLE public.ad_reward_pending
  ADD COLUMN IF NOT EXISTS daily_slot_id UUID
  REFERENCES public.daily_pack_slots(id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS idx_ad_reward_pending_daily_hint
  ON public.ad_reward_pending(user_id, daily_slot_id, status)
  WHERE daily_slot_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_ad_reward_pending_daily_hint_active
  ON public.ad_reward_pending(user_id, daily_slot_id)
  WHERE daily_slot_id IS NOT NULL AND status = 'pending';

-- Create exactly three unique, playable questions per MENA game day.
-- The selection is deterministic for the day and avoids the previous seven days.
CREATE OR REPLACE FUNCTION public.ensure_daily_pack_atomic(p_day DATE)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_pack_id UUID;
  v_slot_count INTEGER;
  v_completed_count INTEGER;
  v_hint_state_count INTEGER;
  v_challenge_ids UUID[];
  v_valid_slots INTEGER;
BEGIN
  IF p_day IS NULL OR p_day <> (now() AT TIME ZONE 'Asia/Riyadh')::date THEN
    RAISE EXCEPTION 'INVALID_DAILY_PACK_DATE';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('qaddaha:daily-pack:' || p_day::text, 0));

  SELECT id INTO v_pack_id
  FROM public.daily_packs
  WHERE pack_date = p_day
  FOR UPDATE;

  IF v_pack_id IS NULL THEN
    INSERT INTO public.daily_packs(pack_date, title, theme, bonus_coins, bonus_xp, active)
    VALUES (p_day, 'رحلة اليوم', 'mixed', 80, 100, true)
    ON CONFLICT (pack_date) DO UPDATE SET active = true
    RETURNING id INTO v_pack_id;
  ELSE
    UPDATE public.daily_packs SET active = true WHERE id = v_pack_id;
  END IF;

  SELECT count(*) INTO v_slot_count
  FROM public.daily_pack_slots
  WHERE pack_id = v_pack_id;

  SELECT count(*) INTO v_valid_slots
  FROM public.daily_pack_slots s
  JOIN public.challenges c ON c.id = s.challenge_id
  WHERE s.pack_id = v_pack_id
    AND c.active = true
    AND c.qa_status = 'approved'
    AND c.letter_pool IS NOT NULL
    AND c.max_length BETWEEN 2 AND cardinality(c.letter_pool)
    AND EXISTS (
      SELECT 1 FROM public.challenge_answers a
      WHERE a.challenge_id = c.id
        AND char_length(public.normalize_question_answer(a.accepted_answer)) = c.max_length
    );

  IF v_slot_count = 3 AND v_valid_slots = 3
     AND (SELECT count(DISTINCT public.normalize_question_answer(regexp_replace(c.prompt, '#[0-9]+', '', 'g')))
          FROM public.daily_pack_slots s JOIN public.challenges c ON c.id=s.challenge_id
          WHERE s.pack_id=v_pack_id) = 3 THEN
    RETURN v_pack_id;
  END IF;

  SELECT count(*) INTO v_completed_count
  FROM public.daily_pack_completions
  WHERE pack_id = v_pack_id;

  SELECT count(*) INTO v_hint_state_count
  FROM public.daily_pack_hint_states hs
  JOIN public.daily_pack_slots s ON s.id = hs.slot_id
  WHERE s.pack_id = v_pack_id;

  IF v_completed_count > 0 OR v_hint_state_count > 0 THEN
    RAISE EXCEPTION 'DAILY_PACK_ALREADY_STARTED_AND_INVALID';
  END IF;

  DELETE FROM public.daily_pack_slots WHERE pack_id = v_pack_id;

  WITH eligible AS (
    SELECT c.id,
           public.normalize_question_answer(regexp_replace(c.prompt, '#[0-9]+', '', 'g')) AS prompt_key,
           row_number() OVER (
             PARTITION BY public.normalize_question_answer(regexp_replace(c.prompt, '#[0-9]+', '', 'g'))
             ORDER BY c.version DESC, c.id
           ) AS prompt_rank
    FROM public.challenges c
    WHERE c.active = true
      AND c.qa_status = 'approved'
      AND c.letter_pool IS NOT NULL
      AND c.max_length BETWEEN 2 AND cardinality(c.letter_pool)
      AND EXISTS (
        SELECT 1 FROM public.challenge_answers a
        WHERE a.challenge_id = c.id
          AND char_length(public.normalize_question_answer(a.accepted_answer)) = c.max_length
      )
      AND NOT EXISTS (
        SELECT 1
        FROM public.daily_pack_slots old_slot
        JOIN public.daily_packs old_pack ON old_pack.id = old_slot.pack_id
        WHERE old_slot.challenge_id = c.id
          AND old_pack.pack_date BETWEEN p_day - 7 AND p_day - 1
      )
  ),
  distinct_questions AS (
    SELECT id
    FROM eligible
    WHERE prompt_rank = 1
  )
  SELECT array_agg(id ORDER BY md5(p_day::text || id::text))
  INTO v_challenge_ids
  FROM (
    SELECT id
    FROM distinct_questions
    ORDER BY md5(p_day::text || id::text)
    LIMIT 3
  ) chosen;

  IF COALESCE(cardinality(v_challenge_ids), 0) <> 3 THEN
    RAISE EXCEPTION 'NOT_ENOUGH_REVIEWED_DAILY_QUESTIONS';
  END IF;

  INSERT INTO public.daily_pack_slots(pack_id, slot_number, challenge_id, bonus_coins, bonus_xp)
  SELECT v_pack_id, n, v_challenge_ids[n], 20 + ((n - 1) * 10), 25 + ((n - 1) * 10)
  FROM generate_series(1, 3) AS n;

  RETURN v_pack_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.ensure_daily_pack_atomic(DATE) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ensure_daily_pack_atomic(DATE) TO service_role;

-- Read only the three fixed slots and never expose accepted answers or answer keys.
CREATE OR REPLACE FUNCTION public.open_daily_pack(p_user_id UUID, p_pack_date DATE)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_pack JSONB;
  v_slots JSONB;
  v_slot_count INTEGER;
  v_prompt_count INTEGER;
BEGIN
  IF p_user_id IS NULL OR p_pack_date IS NULL THEN
    RAISE EXCEPTION 'INVALID_DAILY_PACK_ARGUMENT';
  END IF;

  INSERT INTO public.retention_opens(user_id, surface, metadata)
  VALUES (p_user_id, 'daily_pack', jsonb_build_object('pack_date', p_pack_date));

  SELECT to_jsonb(p) INTO v_pack
  FROM public.daily_packs p
  WHERE p.pack_date = p_pack_date AND p.active = true;

  IF v_pack IS NULL THEN
    RETURN jsonb_build_object('pack', NULL, 'slots', '[]'::jsonb, 'error', 'DAILY_PACK_NOT_FOUND');
  END IF;

  SELECT
    COALESCE(jsonb_agg(jsonb_build_object(
      'id', x.id,
      'pack_id', x.pack_id,
      'slot_number', x.slot_number,
      'challenge_id', x.challenge_id,
      'bonus_coins', x.bonus_coins,
      'bonus_xp', x.bonus_xp,
      'challenge', x.challenge
    ) ORDER BY x.slot_number), '[]'::jsonb),
    count(*),
    count(DISTINCT x.prompt_key)
  INTO v_slots, v_slot_count, v_prompt_count
  FROM (
    SELECT
      s.id,
      s.pack_id,
      s.slot_number,
      s.challenge_id,
      s.bonus_coins,
      s.bonus_xp,
      public.normalize_question_answer(regexp_replace(c.prompt, '#[0-9]+', '', 'g')) AS prompt_key,
      jsonb_build_object(
        'id', c.id,
        'type', c.type,
        'subtype', c.subtype,
        'prompt', c.prompt,
        'difficulty', c.difficulty,
        'timeLimitMs', c.time_limit_ms,
        'letterPool', c.letter_pool,
        'maxLength', c.max_length
      ) AS challenge
    FROM public.daily_pack_slots s
    JOIN public.challenges c ON c.id = s.challenge_id
    WHERE s.pack_id = (v_pack->>'id')::uuid
      AND c.active = true
      AND c.qa_status = 'approved'
      AND c.letter_pool IS NOT NULL
      AND c.max_length BETWEEN 2 AND cardinality(c.letter_pool)
      AND EXISTS (
        SELECT 1 FROM public.challenge_answers a
        WHERE a.challenge_id = c.id
          AND char_length(public.normalize_question_answer(a.accepted_answer)) = c.max_length
      )
  ) x;

  IF v_slot_count <> 3 OR v_prompt_count <> 3 THEN
    RETURN jsonb_build_object(
      'pack', NULL,
      'slots', '[]'::jsonb,
      'error', 'DAILY_PACK_NOT_PLAYABLE',
      'playableSlots', v_slot_count
    );
  END IF;

  RETURN jsonb_build_object('pack', v_pack, 'slots', v_slots);
END;
$function$;

REVOKE ALL ON FUNCTION public.open_daily_pack(UUID, DATE) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.open_daily_pack(UUID, DATE) TO service_role;

-- A free first hint, then one additional hint only after a verified rewarded-ad callback.
CREATE OR REPLACE FUNCTION public.daily_pack_hint_atomic(
  p_user_id UUID,
  p_slot_id UUID,
  p_action TEXT DEFAULT 'reveal'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_pack_date DATE;
  v_pack_active BOOLEAN;
  v_challenge_id UUID;
  v_max_length INTEGER;
  v_letter_pool TEXT[];
  v_answer TEXT;
  v_compact_answer TEXT;
  v_state public.daily_pack_hint_states%ROWTYPE;
  v_letter TEXT;
  v_count INTEGER;
BEGIN
  IF p_user_id IS NULL OR p_slot_id IS NULL OR p_action NOT IN ('state', 'reveal') THEN
    RAISE EXCEPTION 'INVALID_DAILY_HINT_ARGUMENT';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(p_user_id::text || ':' || p_slot_id::text, 0));

  SELECT p.pack_date, p.active, c.id, c.max_length, c.letter_pool
  INTO v_pack_date, v_pack_active, v_challenge_id, v_max_length, v_letter_pool
  FROM public.daily_pack_slots s
  JOIN public.daily_packs p ON p.id = s.pack_id
  JOIN public.challenges c ON c.id = s.challenge_id
  WHERE s.id = p_slot_id
    AND p.pack_date = (now() AT TIME ZONE 'Asia/Riyadh')::date
    AND p.active = true
    AND c.active = true
    AND c.qa_status = 'approved'
  FOR UPDATE OF s;

  IF NOT FOUND OR v_pack_active IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'DAILY_SLOT_UNAVAILABLE';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.daily_pack_completions
    WHERE user_id = p_user_id AND slot_id = p_slot_id
  ) THEN
    RETURN jsonb_build_object('status', 'completed', 'hintCount', 0, 'revealed', '');
  END IF;

  SELECT a.accepted_answer INTO v_answer
  FROM public.challenge_answers a
  WHERE a.challenge_id = v_challenge_id
  ORDER BY a.normalized_answer, a.id
  LIMIT 1;

  IF v_answer IS NULL THEN
    RAISE EXCEPTION 'DAILY_ANSWER_KEY_UNAVAILABLE';
  END IF;

  -- Match the same normalization used when max_length and letter_pool were built:
  -- remove whitespace only, preserving every answer glyph in its original order.
  v_compact_answer := regexp_replace(v_answer, '[[:space:]]', '', 'g');

  IF char_length(v_compact_answer) <> v_max_length OR v_max_length < 2 THEN
    RAISE EXCEPTION 'DAILY_ANSWER_HINT_CONTRACT_INVALID';
  END IF;

  INSERT INTO public.daily_pack_hint_states(user_id, slot_id)
  VALUES (p_user_id, p_slot_id)
  ON CONFLICT (user_id, slot_id) DO NOTHING;

  SELECT * INTO v_state
  FROM public.daily_pack_hint_states
  WHERE user_id = p_user_id AND slot_id = p_slot_id
  FOR UPDATE;

  IF p_action = 'state' THEN
    IF v_state.ad_request_id IS NOT NULL AND NOT EXISTS (
      SELECT 1
      FROM public.ad_reward_pending pending
      WHERE pending.request_id = v_state.ad_request_id
        AND pending.user_id = p_user_id
        AND pending.status = 'pending'
        AND pending.expires_at > now()
    ) THEN
      UPDATE public.daily_pack_hint_states
      SET ad_request_id = NULL, updated_at = now()
      WHERE user_id = p_user_id AND slot_id = p_slot_id;
      v_state.ad_request_id := NULL;
    END IF;

    RETURN jsonb_build_object(
      'status', 'state',
      'hintCount', v_state.hint_count,
      'revealed', substr(v_compact_answer, 1, v_state.hint_count),
      'adUnlocked', v_state.ad_unlocked,
      'adPending', v_state.ad_request_id IS NOT NULL
    );
  END IF;

  IF v_state.hint_count = 0 THEN
    v_letter := substr(v_compact_answer, 1, 1);
    IF NOT (v_letter = ANY(v_letter_pool)) THEN
      RAISE EXCEPTION 'DAILY_HINT_LETTER_NOT_IN_POOL';
    END IF;
    UPDATE public.daily_pack_hint_states
    SET hint_count = 1, updated_at = now()
    WHERE user_id = p_user_id AND slot_id = p_slot_id;
    RETURN jsonb_build_object('status', 'hint', 'hintCount', 1, 'position', 1,
      'letter', v_letter, 'revealed', v_letter, 'adUnlocked', false, 'adPending', false);
  END IF;

  IF v_state.hint_count = 1 AND v_state.ad_unlocked = true THEN
    v_letter := substr(v_compact_answer, 2, 1);
    IF NOT (v_letter = ANY(v_letter_pool)) THEN
      RAISE EXCEPTION 'DAILY_HINT_LETTER_NOT_IN_POOL';
    END IF;
    UPDATE public.daily_pack_hint_states
    SET hint_count = 2, ad_unlocked = false, ad_request_id = NULL, updated_at = now()
    WHERE user_id = p_user_id AND slot_id = p_slot_id;
    RETURN jsonb_build_object('status', 'hint', 'hintCount', 2, 'position', 2,
      'letter', v_letter, 'revealed', substr(v_compact_answer, 1, 2),
      'adUnlocked', false, 'adPending', false);
  END IF;

  IF v_state.hint_count = 1 THEN
    RETURN jsonb_build_object('status', 'requires_ad', 'hintCount', 1,
      'revealed', substr(v_compact_answer, 1, 1),
      'adUnlocked', false, 'adPending', v_state.ad_request_id IS NOT NULL);
  END IF;

  RETURN jsonb_build_object('status', 'limit_reached', 'hintCount', v_state.hint_count,
    'revealed', substr(v_compact_answer, 1, 2), 'adUnlocked', false, 'adPending', false);
END;
$function$;

REVOKE ALL ON FUNCTION public.daily_pack_hint_atomic(UUID, UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.daily_pack_hint_atomic(UUID, UUID, TEXT) TO service_role;

-- Bind one AdMob SSV request to one pending second-hint unlock.
CREATE OR REPLACE FUNCTION public.prepare_daily_hint_ad_ssv_atomic(
  p_user_id UUID,
  p_request_id UUID,
  p_daily_slot_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_state public.daily_pack_hint_states%ROWTYPE;
  v_today_start TIMESTAMPTZ := (now() AT TIME ZONE 'Asia/Riyadh')::date AT TIME ZONE 'Asia/Riyadh';
  v_claimed INTEGER;
  v_pending INTEGER;
  v_existing public.ad_reward_pending%ROWTYPE;
BEGIN
  IF p_user_id IS NULL OR p_request_id IS NULL OR p_daily_slot_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_DAILY_HINT_AD_ARGUMENT';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(p_user_id::text || ':' || p_daily_slot_id::text, 0));

  IF NOT EXISTS (
    SELECT 1
    FROM public.daily_pack_slots s
    JOIN public.daily_packs p ON p.id = s.pack_id
    WHERE s.id = p_daily_slot_id
      AND p.active = true
      AND p.pack_date = (now() AT TIME ZONE 'Asia/Riyadh')::date
  ) OR EXISTS (
    SELECT 1 FROM public.daily_pack_completions
    WHERE user_id = p_user_id AND slot_id = p_daily_slot_id
  ) THEN
    RAISE EXCEPTION 'DAILY_HINT_AD_NOT_ELIGIBLE';
  END IF;

  SELECT * INTO v_state
  FROM public.daily_pack_hint_states
  WHERE user_id = p_user_id AND slot_id = p_daily_slot_id
  FOR UPDATE;

  IF NOT FOUND OR v_state.hint_count <> 1 OR v_state.ad_unlocked THEN
    RAISE EXCEPTION 'DAILY_HINT_AD_NOT_ELIGIBLE';
  END IF;

  IF v_state.ad_request_id IS NOT NULL THEN
    SELECT * INTO v_existing
    FROM public.ad_reward_pending
    WHERE request_id = v_state.ad_request_id
    FOR UPDATE;

    IF FOUND AND v_existing.status = 'pending' AND v_existing.expires_at > now() THEN
      RAISE EXCEPTION 'DAILY_HINT_AD_PENDING';
    END IF;

    UPDATE public.ad_reward_pending
    SET status = 'expired'
    WHERE request_id = v_state.ad_request_id AND status = 'pending';
    UPDATE public.daily_pack_hint_states
    SET ad_request_id = NULL, updated_at = now()
    WHERE user_id = p_user_id AND slot_id = p_daily_slot_id;
  END IF;

  UPDATE public.ad_reward_pending
  SET status = 'expired'
  WHERE user_id = p_user_id AND status = 'pending' AND expires_at <= now();

  SELECT count(*) INTO v_claimed
  FROM public.ad_reward_claims
  WHERE user_id = p_user_id AND created_at >= v_today_start;

  SELECT count(*) INTO v_pending
  FROM public.ad_reward_pending
  WHERE user_id = p_user_id AND status = 'pending'
    AND created_at >= v_today_start AND expires_at > now();

  IF v_claimed + v_pending >= 12 THEN
    RAISE EXCEPTION 'Daily ad reward limit';
  END IF;

  INSERT INTO public.ad_reward_pending(
    request_id, user_id, placement, status, expires_at, daily_slot_id
  ) VALUES (
    p_request_id, p_user_id, 'rewarded_extra_coins', 'pending', now() + interval '20 minutes', p_daily_slot_id
  );

  UPDATE public.daily_pack_hint_states
  SET ad_request_id = p_request_id, updated_at = now()
  WHERE user_id = p_user_id AND slot_id = p_daily_slot_id;

  RETURN jsonb_build_object('requestId', p_request_id, 'status', 'pending', 'userId', p_user_id);
END;
$function$;

REVOKE ALL ON FUNCTION public.prepare_daily_hint_ad_ssv_atomic(UUID, UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prepare_daily_hint_ad_ssv_atomic(UUID, UUID, UUID) TO service_role;

-- Extend the existing verified SSV completion path. The normal 20-coin reward
-- is retained; the second hint unlock is committed in the same transaction.
CREATE OR REPLACE FUNCTION public.complete_ad_reward_ssv_atomic(
  p_request_id UUID,
  p_transaction_id TEXT,
  p_coins INT DEFAULT 20
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_pending public.ad_reward_pending%ROWTYPE;
  v_balance INT;
  v_verified INT;
  v_bonus INT := 0;
BEGIN
  IF p_request_id IS NULL OR p_transaction_id IS NULL OR length(p_transaction_id) < 1 OR p_coins <> 20 THEN
    RAISE EXCEPTION 'Invalid verified reward';
  END IF;

  SELECT * INTO v_pending
  FROM public.ad_reward_pending
  WHERE request_id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Reward request not found';
  END IF;

  IF v_pending.status = 'completed' THEN
    SELECT coins INTO v_balance FROM public.profiles WHERE id = v_pending.user_id;
    RETURN jsonb_build_object('ok', true, 'already', true, 'coins', COALESCE(v_balance, 0));
  END IF;

  IF v_pending.status <> 'pending' OR v_pending.expires_at <= now() THEN
    UPDATE public.ad_reward_pending SET status = 'expired' WHERE request_id = p_request_id;
    RETURN jsonb_build_object('ok', false, 'expired', true);
  END IF;

  v_balance := public.credit_coins(v_pending.user_id, p_coins, 'ad_reward', p_transaction_id);

  INSERT INTO public.ad_reward_claims(user_id, placement, request_id, coins_awarded)
  VALUES (v_pending.user_id, v_pending.placement, p_request_id::text, p_coins);

  UPDATE public.ad_reward_pending
  SET status = 'completed', transaction_id = p_transaction_id, completed_at = now()
  WHERE request_id = p_request_id;

  IF v_pending.daily_slot_id IS NOT NULL THEN
    UPDATE public.daily_pack_hint_states
    SET ad_unlocked = true, ad_request_id = NULL, updated_at = now()
    WHERE user_id = v_pending.user_id
      AND slot_id = v_pending.daily_slot_id
      AND hint_count = 1
      AND ad_request_id = p_request_id
      AND ad_unlocked = false;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'DAILY_HINT_SSV_STATE_MISMATCH';
    END IF;
  END IF;

  IF v_pending.boost_group_id IS NOT NULL THEN
    SELECT count(*) INTO v_verified
    FROM public.ad_reward_pending
    WHERE boost_group_id = v_pending.boost_group_id AND status = 'completed';

    UPDATE public.solo_leaf_ad_boosts
    SET ads_verified = LEAST(v_verified, 2)
    WHERE boost_group_id = v_pending.boost_group_id
      AND ads_verified < LEAST(v_verified, 2);

    IF v_verified >= 2 THEN
      UPDATE public.solo_leaf_ad_boosts
      SET bonus_awarded = 50, completed_at = COALESCE(completed_at, now())
      WHERE boost_group_id = v_pending.boost_group_id AND bonus_awarded = 0;

      IF FOUND THEN
        v_balance := public.credit_coins(v_pending.user_id, 50, 'solo_leaf_ad_boost', v_pending.boost_group_id::text);
        v_bonus := 50;
      END IF;
    END IF;
  END IF;

  RETURN jsonb_build_object('ok', true, 'already', false, 'coins', v_balance,
    'awarded', p_coins, 'boostBonus', v_bonus,
    'dailyHintUnlocked', v_pending.daily_slot_id IS NOT NULL);
END;
$$;

REVOKE ALL ON FUNCTION public.complete_ad_reward_ssv_atomic(UUID, TEXT, INT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_ad_reward_ssv_atomic(UUID, TEXT, INT) TO service_role;

COMMIT;
