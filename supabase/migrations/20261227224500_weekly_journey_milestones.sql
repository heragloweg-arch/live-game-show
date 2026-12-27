-- Server-authoritative weekly Daily Journey milestones.
-- A day counts only after all three unique slots in the Daily pack are completed.
BEGIN;

CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS public.weekly_journey_milestone_config (
  milestone_days SMALLINT PRIMARY KEY CHECK (milestone_days IN (3, 5, 7)),
  reward_coins INTEGER NOT NULL CHECK (reward_coins BETWEEN 0 AND 5000),
  reward_xp INTEGER NOT NULL CHECK (reward_xp BETWEEN 0 AND 10000),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO public.weekly_journey_milestone_config
  (milestone_days, reward_coins, reward_xp, active)
VALUES
  (3, 40, 50, TRUE),
  (5, 80, 100, TRUE),
  (7, 150, 200, TRUE)
ON CONFLICT (milestone_days) DO UPDATE
SET reward_coins = EXCLUDED.reward_coins,
    reward_xp = EXCLUDED.reward_xp,
    active = EXCLUDED.active,
    updated_at = now();

CREATE TABLE IF NOT EXISTS public.weekly_journey_claims (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  week_start DATE NOT NULL,
  milestone_days SMALLINT NOT NULL REFERENCES public.weekly_journey_milestone_config(milestone_days),
  completed_days SMALLINT NOT NULL CHECK (completed_days BETWEEN 0 AND 7),
  coins_awarded INTEGER NOT NULL CHECK (coins_awarded BETWEEN 0 AND 5000),
  xp_awarded INTEGER NOT NULL CHECK (xp_awarded BETWEEN 0 AND 10000),
  claimed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT weekly_journey_claims_user_week_milestone_key
    UNIQUE (user_id, week_start, milestone_days)
);

ALTER TABLE public.weekly_journey_milestone_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.weekly_journey_claims ENABLE ROW LEVEL SECURITY;

-- Both tables are server-owned. No client policies or client table privileges.
REVOKE ALL ON TABLE public.weekly_journey_milestone_config FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.weekly_journey_claims FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.weekly_journey_milestone_config TO service_role;
GRANT SELECT, INSERT ON TABLE public.weekly_journey_claims TO service_role;

COMMENT ON TABLE public.weekly_journey_milestone_config IS
  'Server-owned weekly Daily Journey reward schedule; milestones are 3, 5, and 7 fully completed Daily packs.';
COMMENT ON TABLE public.weekly_journey_claims IS
  'Idempotent server-owned claims for weekly Daily Journey milestones, one claim per user/week/milestone.';

-- Completing the third unique slot advances the streak exactly once.
-- Keep the existing per-correct-slot reward behavior unchanged.
CREATE OR REPLACE FUNCTION public.complete_daily_pack_slot_atomic(
  p_user_id UUID,
  p_pack_id UUID,
  p_slot_id UUID,
  p_outcome TEXT,
  p_points INTEGER
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_pack public.daily_packs%ROWTYPE;
  v_slot public.daily_pack_slots%ROWTYPE;
  v_challenge public.challenges%ROWTYPE;
  v_inserted UUID;
  v_count INTEGER;
  v_correct_count INTEGER;
  v_slot_coins INTEGER := 0;
  v_slot_xp INTEGER := 0;
  v_balance INTEGER;
  v_streak INTEGER := 0;
  v_previous_day DATE;
  v_longest_streak INTEGER := 0;
BEGIN
  IF p_user_id IS NULL OR p_pack_id IS NULL OR p_slot_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_DAILY_PACK_ARGUMENT';
  END IF;
  IF p_outcome NOT IN ('correct', 'wrong', 'timeout', 'invalid') THEN
    RAISE EXCEPTION 'INVALID_DAILY_PACK_OUTCOME';
  END IF;
  IF COALESCE(p_points, -1) < 0 OR p_points > 10000 THEN
    RAISE EXCEPTION 'INVALID_DAILY_PACK_POINTS';
  END IF;

  PERFORM pg_advisory_xact_lock(
    hashtextextended('qaddaha:daily-pack:' || p_user_id::TEXT || ':' || p_pack_id::TEXT, 0)
  );

  SELECT * INTO v_pack
  FROM public.daily_packs
  WHERE id = p_pack_id AND active = TRUE
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'DAILY_PACK_NOT_FOUND';
  END IF;

  SELECT * INTO v_slot
  FROM public.daily_pack_slots
  WHERE id = p_slot_id AND pack_id = p_pack_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'DAILY_PACK_SLOT_MISMATCH';
  END IF;

  SELECT * INTO v_challenge
  FROM public.challenges
  WHERE id = v_slot.challenge_id AND active = TRUE AND qa_status = 'approved';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'DAILY_PACK_CHALLENGE_NOT_APPROVED';
  END IF;

  INSERT INTO public.daily_pack_completions(user_id, pack_id, slot_id, outcome, points)
  VALUES(p_user_id, p_pack_id, p_slot_id, p_outcome::public.answer_outcome, p_points)
  ON CONFLICT(user_id, slot_id) DO NOTHING
  RETURNING id INTO v_inserted;

  IF v_inserted IS NULL THEN
    RETURN jsonb_build_object(
      'ok', TRUE,
      'alreadyCompleted', TRUE,
      'coinGain', 0,
      'xpGain', 0
    );
  END IF;

  IF p_outcome = 'correct' THEN
    v_slot_coins := COALESCE(NULLIF(v_slot.bonus_coins, 0), 50);
    v_slot_xp := COALESCE(NULLIF(v_slot.bonus_xp, 0), 20);

    UPDATE public.profiles
    SET coins = COALESCE(coins, 0) + v_slot_coins,
        xp = COALESCE(xp, 0) + v_slot_xp,
        updated_at = now()
    WHERE id = p_user_id
    RETURNING coins INTO v_balance;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'DAILY_PACK_PROFILE_NOT_FOUND';
    END IF;

    INSERT INTO public.wallet_ledger(user_id, amount, type, reference_id, balance_after)
    VALUES(p_user_id, v_slot_coins, 'daily_slot_correct', p_slot_id::TEXT, v_balance);
  END IF;

  SELECT count(*)::INTEGER
  INTO v_count
  FROM public.daily_pack_completions
  WHERE user_id = p_user_id AND pack_id = p_pack_id;

  SELECT count(*)::INTEGER
  INTO v_correct_count
  FROM public.daily_pack_completions
  WHERE user_id = p_user_id
    AND pack_id = p_pack_id
    AND outcome = 'correct';

  IF v_count >= 3 THEN
    -- Serialize streak writes across different pack IDs for the same user.
    PERFORM pg_advisory_xact_lock(
      hashtextextended('qaddaha:daily-streak:' || p_user_id::TEXT, 0)
    );

    SELECT current_streak, last_daily_date, longest_streak
    INTO v_streak, v_previous_day, v_longest_streak
    FROM public.user_streaks
    WHERE user_id = p_user_id
    FOR UPDATE;

    IF NOT FOUND THEN
      INSERT INTO public.user_streaks(
        user_id, current_streak, longest_streak, last_daily_date, updated_at
      )
      VALUES(p_user_id, 1, 1, v_pack.pack_date, now());
      v_streak := 1;
      v_longest_streak := 1;
    ELSIF v_previous_day = v_pack.pack_date THEN
      v_streak := COALESCE(v_streak, 0);
      v_longest_streak := COALESCE(v_longest_streak, v_streak);
    ELSIF v_previous_day IS NULL OR v_previous_day < v_pack.pack_date THEN
      IF v_previous_day = v_pack.pack_date - 1 THEN
        v_streak := COALESCE(v_streak, 0) + 1;
      ELSE
        v_streak := 1;
      END IF;
      v_longest_streak := GREATEST(COALESCE(v_longest_streak, 0), v_streak);

      UPDATE public.user_streaks
      SET current_streak = v_streak,
          longest_streak = v_longest_streak,
          last_daily_date = v_pack.pack_date,
          updated_at = now()
      WHERE user_id = p_user_id;
    ELSE
      -- A late completion for an older pack must never roll the current streak back.
      v_streak := COALESCE(v_streak, 0);
      v_longest_streak := COALESCE(v_longest_streak, v_streak);
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'ok', TRUE,
    'completed', v_count,
    'correctCount', v_correct_count,
    'packComplete', v_count >= 3,
    'coinGain', v_slot_coins,
    'xpGain', v_slot_xp,
    'perfectPack', v_count >= 3 AND v_correct_count >= 3,
    'streak', v_streak
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.complete_daily_pack_slot_atomic(UUID, UUID, UUID, TEXT, INTEGER)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_daily_pack_slot_atomic(UUID, UUID, UUID, TEXT, INTEGER)
  TO service_role;

CREATE OR REPLACE FUNCTION private.weekly_journey_state_for_date(
  p_user_id UUID,
  p_as_of_date DATE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private, pg_temp
AS $function$
DECLARE
  v_week_start DATE;
  v_week_end DATE;
  v_completed_days INTEGER := 0;
  v_current_streak INTEGER := 0;
  v_days JSONB;
  v_milestones JSONB;
BEGIN
  IF p_user_id IS NULL OR p_as_of_date IS NULL THEN
    RAISE EXCEPTION 'WEEKLY_JOURNEY_ARGUMENT_REQUIRED';
  END IF;

  v_week_start := date_trunc('week', p_as_of_date::TIMESTAMP)::DATE;
  v_week_end := v_week_start + 6;
  IF p_as_of_date < v_week_start OR p_as_of_date > v_week_end THEN
    RAISE EXCEPTION 'WEEKLY_JOURNEY_DATE_OUT_OF_RANGE';
  END IF;

  SELECT count(*)::INTEGER
  INTO v_completed_days
  FROM (
    SELECT dp.pack_date
    FROM public.daily_packs AS dp
    JOIN public.daily_pack_completions AS completion
      ON completion.pack_id = dp.id
    WHERE completion.user_id = p_user_id
      AND dp.pack_date BETWEEN v_week_start AND p_as_of_date
    GROUP BY dp.pack_date
    HAVING count(DISTINCT completion.slot_id) >= 3
  ) AS completed_days;

  SELECT COALESCE(us.current_streak, 0)
  INTO v_current_streak
  FROM public.user_streaks AS us
  WHERE us.user_id = p_user_id;
  v_current_streak := COALESCE(v_current_streak, 0);

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'date', day_row.day_date,
        'completedSlots', LEAST(3, (
          SELECT count(DISTINCT completion.slot_id)::INTEGER
          FROM public.daily_packs AS pack
          JOIN public.daily_pack_completions AS completion
            ON completion.pack_id = pack.id
          WHERE pack.pack_date = day_row.day_date
            AND completion.user_id = p_user_id
        )),
        'complete', EXISTS (
          SELECT 1
          FROM public.daily_packs AS pack
          JOIN public.daily_pack_completions AS completion
            ON completion.pack_id = pack.id
          WHERE pack.pack_date = day_row.day_date
            AND completion.user_id = p_user_id
          GROUP BY pack.id
          HAVING count(DISTINCT completion.slot_id) >= 3
        )
      )
      ORDER BY day_row.day_date
    ),
    '[]'::JSONB
  )
  INTO v_days
  FROM (
    SELECT generate_series(v_week_start, v_week_end, INTERVAL '1 day')::DATE AS day_date
  ) AS day_row;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'days', config.milestone_days,
        'completedDays', v_completed_days,
        'rewardCoins', config.reward_coins,
        'rewardXp', config.reward_xp,
        'claimed', claim.id IS NOT NULL,
        'canClaim', v_completed_days >= config.milestone_days AND claim.id IS NULL,
        'remainingDays', GREATEST(config.milestone_days - v_completed_days, 0)
      )
      ORDER BY config.milestone_days
    ),
    '[]'::JSONB
  )
  INTO v_milestones
  FROM public.weekly_journey_milestone_config AS config
  LEFT JOIN public.weekly_journey_claims AS claim
    ON claim.user_id = p_user_id
   AND claim.week_start = v_week_start
   AND claim.milestone_days = config.milestone_days
  WHERE config.active = TRUE;

  RETURN jsonb_build_object(
    'today', p_as_of_date,
    'weekStart', v_week_start,
    'weekEnd', v_week_end,
    'completedDays', v_completed_days,
    'currentStreak', v_current_streak,
    'days', v_days,
    'milestones', v_milestones
  );
END;
$function$;

CREATE OR REPLACE FUNCTION private.claim_weekly_journey_reward_for_date(
  p_user_id UUID,
  p_week_start DATE,
  p_as_of_date DATE,
  p_milestone_days SMALLINT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private, pg_temp
AS $function$
DECLARE
  v_config public.weekly_journey_milestone_config%ROWTYPE;
  v_existing public.weekly_journey_claims%ROWTYPE;
  v_claim_id UUID;
  v_completed_days INTEGER := 0;
  v_balance INTEGER := 0;
  v_reference TEXT;
BEGIN
  IF p_user_id IS NULL OR p_week_start IS NULL OR p_as_of_date IS NULL
     OR p_milestone_days IS NULL OR p_milestone_days NOT IN (3, 5, 7)
     OR p_week_start <> date_trunc('week', p_as_of_date::TIMESTAMP)::DATE
     OR p_as_of_date > p_week_start + 6 THEN
    RAISE EXCEPTION 'WEEKLY_MILESTONE_INVALID';
  END IF;

  PERFORM pg_advisory_xact_lock(
    hashtextextended(
      'qaddaha:weekly-journey:' || p_user_id::TEXT || ':' || p_week_start::TEXT,
      0
    )
  );

  SELECT *
  INTO v_existing
  FROM public.weekly_journey_claims
  WHERE user_id = p_user_id
    AND week_start = p_week_start
    AND milestone_days = p_milestone_days
  FOR UPDATE;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'ok', TRUE,
      'alreadyClaimed', TRUE,
      'milestoneDays', v_existing.milestone_days,
      'completedDays', v_existing.completed_days,
      'coinsAwarded', v_existing.coins_awarded,
      'xpAwarded', v_existing.xp_awarded,
      'weekStart', v_existing.week_start
    );
  END IF;

  SELECT *
  INTO v_config
  FROM public.weekly_journey_milestone_config
  WHERE milestone_days = p_milestone_days
    AND active = TRUE
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'WEEKLY_MILESTONE_NOT_CONFIGURED';
  END IF;

  SELECT count(*)::INTEGER
  INTO v_completed_days
  FROM (
    SELECT dp.pack_date
    FROM public.daily_packs AS dp
    JOIN public.daily_pack_completions AS completion
      ON completion.pack_id = dp.id
    WHERE completion.user_id = p_user_id
      AND dp.pack_date BETWEEN p_week_start AND p_as_of_date
    GROUP BY dp.pack_date
    HAVING count(DISTINCT completion.slot_id) >= 3
  ) AS completed_days;

  IF v_completed_days < p_milestone_days THEN
    RAISE EXCEPTION 'WEEKLY_MILESTONE_NOT_REACHED';
  END IF;

  PERFORM 1
  FROM public.profiles
  WHERE id = p_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'WEEKLY_MILESTONE_PROFILE_NOT_FOUND';
  END IF;

  INSERT INTO public.weekly_journey_claims (
    user_id, week_start, milestone_days, completed_days, coins_awarded, xp_awarded
  )
  VALUES (
    p_user_id, p_week_start, p_milestone_days, v_completed_days,
    v_config.reward_coins, v_config.reward_xp
  )
  ON CONFLICT (user_id, week_start, milestone_days) DO NOTHING
  RETURNING id INTO v_claim_id;

  IF v_claim_id IS NULL THEN
    SELECT *
    INTO v_existing
    FROM public.weekly_journey_claims
    WHERE user_id = p_user_id
      AND week_start = p_week_start
      AND milestone_days = p_milestone_days;

    RETURN jsonb_build_object(
      'ok', TRUE,
      'alreadyClaimed', TRUE,
      'milestoneDays', v_existing.milestone_days,
      'completedDays', v_existing.completed_days,
      'coinsAwarded', v_existing.coins_awarded,
      'xpAwarded', v_existing.xp_awarded,
      'weekStart', v_existing.week_start
    );
  END IF;

  UPDATE public.profiles
  SET coins = COALESCE(coins, 0) + v_config.reward_coins,
      xp = COALESCE(xp, 0) + v_config.reward_xp,
      updated_at = now()
  WHERE id = p_user_id
  RETURNING coins INTO v_balance;

  v_reference := p_week_start::TEXT || ':' || p_milestone_days::TEXT;

  IF v_config.reward_coins > 0 THEN
    INSERT INTO public.wallet_ledger (
      user_id, type, currency, amount, balance_after, reference_id, meta
    )
    VALUES (
      p_user_id,
      'weekly_journey_reward',
      'coins',
      v_config.reward_coins,
      v_balance,
      v_reference,
      jsonb_build_object(
        'week_start', p_week_start,
        'milestone_days', p_milestone_days,
        'completed_days', v_completed_days
      )
    );
  END IF;

  IF v_config.reward_xp > 0 THEN
    INSERT INTO public.xp_events (user_id, source, amount, type, reference_id)
    VALUES (p_user_id, 'weekly_journey', v_config.reward_xp, 'milestone', v_reference);
  END IF;

  RETURN jsonb_build_object(
    'ok', TRUE,
    'alreadyClaimed', FALSE,
    'milestoneDays', p_milestone_days,
    'completedDays', v_completed_days,
    'coinsAwarded', v_config.reward_coins,
    'xpAwarded', v_config.reward_xp,
    'coins', v_balance,
    'weekStart', p_week_start
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_weekly_journey_state(p_user_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private, pg_temp
AS $function$
DECLARE
  v_today DATE := (now() AT TIME ZONE 'Asia/Riyadh')::DATE;
BEGIN
  IF p_user_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.profiles WHERE id = p_user_id
  ) THEN
    RAISE EXCEPTION 'WEEKLY_JOURNEY_PROFILE_NOT_FOUND';
  END IF;

  RETURN private.weekly_journey_state_for_date(p_user_id, v_today);
END;
$function$;

CREATE OR REPLACE FUNCTION public.claim_weekly_journey_reward(
  p_user_id UUID,
  p_milestone_days SMALLINT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private, pg_temp
AS $function$
DECLARE
  v_today DATE := (now() AT TIME ZONE 'Asia/Riyadh')::DATE;
  v_week_start DATE := date_trunc('week', (now() AT TIME ZONE 'Asia/Riyadh'))::DATE;
BEGIN
  IF p_user_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.profiles WHERE id = p_user_id
  ) THEN
    RAISE EXCEPTION 'WEEKLY_JOURNEY_PROFILE_NOT_FOUND';
  END IF;

  RETURN private.claim_weekly_journey_reward_for_date(
    p_user_id, v_week_start, v_today, p_milestone_days
  );
END;
$function$;

REVOKE ALL ON FUNCTION private.weekly_journey_state_for_date(UUID, DATE)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.claim_weekly_journey_reward_for_date(UUID, DATE, DATE, SMALLINT)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.get_weekly_journey_state(UUID)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_weekly_journey_reward(UUID, SMALLINT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_weekly_journey_state(UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_weekly_journey_reward(UUID, SMALLINT) TO service_role;

COMMIT;
