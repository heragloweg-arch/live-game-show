-- Owner-reviewed content release and deterministic Solo allocation.
-- The release request explicitly confirms review of the DOCX and religion queues.
-- This migration activates only version 42 rows created by 20261204000002.
BEGIN;

UPDATE public.challenges
SET active = true,
    qa_status = 'approved',
    reviewed_at = now(),
    updated_at = now(),
    disabled_reason = NULL
WHERE version = 42
  AND qa_status = 'needs_review'
  AND active = false;

INSERT INTO public.challenge_content_approvals (
  challenge_id, source_version, cohort, factual_reviewed, wording_reviewed,
  religious_reviewed, reviewer_id, reviewer_note, approved_at, updated_at
)
SELECT c.id, c.version, 'production', true, true, true, NULL,
       'Owner-confirmed review in release request on 2026-12-04; version 42 queue approved for production.',
       now(), now()
FROM public.challenges c
WHERE c.version = 42 AND c.active = true AND c.qa_status = 'approved'
ON CONFLICT (challenge_id) DO UPDATE SET
  source_version = EXCLUDED.source_version,
  cohort = EXCLUDED.cohort,
  factual_reviewed = true,
  wording_reviewed = true,
  religious_reviewed = true,
  reviewer_note = EXCLUDED.reviewer_note,
  approved_at = now(),
  updated_at = now();

CREATE TABLE IF NOT EXISTS public.solo_leaf_challenges (
  stage_number INTEGER NOT NULL CHECK (stage_number BETWEEN 1 AND 100),
  round_number INTEGER NOT NULL CHECK (round_number BETWEEN 1 AND 5),
  challenge_id UUID NOT NULL REFERENCES public.challenges(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (stage_number, round_number),
  UNIQUE (challenge_id)
);
ALTER TABLE public.solo_leaf_challenges ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.solo_leaf_challenges FROM PUBLIC, anon, authenticated;
TRUNCATE public.solo_leaf_challenges;

WITH playable AS (
  SELECT c.id, row_number() OVER (ORDER BY c.version, c.id) AS rn
  FROM public.challenges c
  WHERE c.active = true
    AND c.qa_status = 'approved'
    AND (
      (c.letter_pool IS NOT NULL AND c.max_length IS NOT NULL AND cardinality(c.letter_pool) > 0)
      OR EXISTS (
        SELECT 1 FROM public.challenge_choices cc
        WHERE cc.challenge_id = c.id
        GROUP BY cc.challenge_id
        HAVING count(*) = 3 AND count(*) FILTER (WHERE cc.is_correct) = 1
      )
    )
)
INSERT INTO public.solo_leaf_challenges(stage_number, round_number, challenge_id)
SELECT ((rn - 1) / 5) + 1, ((rn - 1) % 5) + 1, id
FROM playable
WHERE rn <= 500;

DO $$
DECLARE v_count INTEGER;
BEGIN
  SELECT count(*) INTO v_count FROM public.solo_leaf_challenges;
  IF v_count <> 500 THEN
    RAISE EXCEPTION 'SOLO_ALLOCATION_REQUIRES_500_UNIQUE_PLAYABLE_QUESTIONS: %', v_count;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.create_solo_match_atomic(
  p_user_id UUID,
  p_journey_branch INT,
  p_journey_leaf INT,
  p_format TEXT
) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_profile public.profiles%ROWTYPE;
  v_match_id UUID;
  v_challenges UUID[];
  v_plan TEXT[];
  v_stage INT;
  v_format TEXT := 'mixed';
BEGIN
  IF p_user_id IS NULL OR p_journey_branch NOT BETWEEN 1 AND 10 OR p_journey_leaf NOT BETWEEN 1 AND 10 THEN
    RAISE EXCEPTION 'INVALID_JOURNEY_STAGE';
  END IF;
  SELECT * INTO v_profile FROM public.profiles WHERE id = p_user_id FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PROFILE_NOT_FOUND'; END IF;
  v_stage := ((p_journey_branch - 1) * 10) + p_journey_leaf;
  IF v_stage > 1 AND NOT EXISTS (
    SELECT 1 FROM public.solo_journey_progress
    WHERE user_id = p_user_id
      AND (((branch_number - 1) * 10) + leaf_number) = v_stage - 1
  ) THEN RAISE EXCEPTION 'JOURNEY_STAGE_LOCKED'; END IF;

  SELECT array_agg(s.challenge_id ORDER BY s.round_number),
         array_agg((SELECT c.difficulty::text FROM public.challenges c WHERE c.id = s.challenge_id) ORDER BY s.round_number)
  INTO v_challenges, v_plan
  FROM public.solo_leaf_challenges s
  WHERE s.stage_number = v_stage;
  IF cardinality(v_challenges) <> 5 THEN RAISE EXCEPTION 'SOLO_STAGE_ALLOCATION_MISSING'; END IF;

  INSERT INTO public.matches(mode, status, difficulty, current_round, total_rounds, sequence, server_now, config_snapshot)
  VALUES ('solo', 'VS', 'normal', 1, 5, 1, now(), jsonb_build_object(
    'format', v_format, 'difficultyPlan', to_jsonb(v_plan),
    'journeyBranch', p_journey_branch, 'journeyLeaf', p_journey_leaf,
    'requiredCorrect', 4, 'leafQuestions', 5
  )) RETURNING id INTO v_match_id;

  INSERT INTO public.match_participants(match_id, user_id, side, score, is_ai, username, avatar_url, state)
  VALUES
    (v_match_id, p_user_id, 'player', 0, false, COALESCE(v_profile.username, 'player'), v_profile.avatar_url, 'active'),
    (v_match_id, NULL, 'ai', 0, true, 'قدها', NULL, 'active');
  UPDATE public.match_participants SET ai_difficulty = 'normal' WHERE match_id = v_match_id AND is_ai = true;
  INSERT INTO public.rounds(match_id, round_number, challenge_id, status, sequence)
  SELECT v_match_id, s.round_number, s.challenge_id, 'pending', 0
  FROM public.solo_leaf_challenges s WHERE s.stage_number = v_stage ORDER BY s.round_number;
  RETURN jsonb_build_object('matchId', v_match_id, 'format', v_format);
END;
$function$;

REVOKE ALL ON FUNCTION public.create_solo_match_atomic(UUID, INT, INT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_solo_match_atomic(UUID, INT, INT, TEXT) TO service_role;
COMMIT;
