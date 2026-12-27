-- Server-authoritative weekly Daily Journey milestones.
-- A day counts only after the user's three-slot Daily pack has been claimed.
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

  SELECT count(DISTINCT dp.pack_date)::INTEGER
  INTO v_completed_days
  FROM public.daily_pack_claims AS claim
  JOIN public.daily_packs AS dp ON dp.id = claim.pack_id
  WHERE claim.user_id = p_user_id
    AND dp.pack_date BETWEEN v_week_start AND p_as_of_date;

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
          JOIN public.daily_pack_claims AS claim
            ON claim.pack_id = pack.id
          WHERE pack.pack_date = day_row.day_date
            AND claim.user_id = p_user_id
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
     OR p_milestone_days NOT IN (3, 5, 7)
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

  SELECT count(DISTINCT dp.pack_date)::INTEGER
  INTO v_completed_days
  FROM public.daily_pack_claims AS claim
  JOIN public.daily_packs AS dp ON dp.id = claim.pack_id
  WHERE claim.user_id = p_user_id
    AND dp.pack_date BETWEEN p_week_start AND p_as_of_date;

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
