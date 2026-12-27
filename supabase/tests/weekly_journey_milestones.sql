-- Deterministic weekly journey and Daily streak integration tests.
-- Synthetic historical dates keep the suite stable on every weekday.
BEGIN;

-- Match the verified Edge service-role JWT context used by production RPC calls.
SELECT set_config('request.jwt.claim.role', 'service_role', TRUE);

INSERT INTO auth.users (
  id, aud, role, email, encrypted_password, email_confirmed_at,
  created_at, updated_at, raw_user_meta_data
) VALUES
  ('00000000-0000-4000-8000-000000000071',
   'authenticated', 'authenticated', 'qaddaha-weekly-journey@example.invalid', '',
   now(), now(), now(), '{"username":"weekly_journey_test","display_name":"Weekly Journey Test"}'::jsonb),
  ('00000000-0000-4000-8000-000000000072',
   'authenticated', 'authenticated', 'qaddaha-daily-streak@example.invalid', '',
   now(), now(), now(), '{"username":"daily_streak_test","display_name":"Daily Streak Test"}'::jsonb)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.profiles (id, username, display_name, coins, xp)
VALUES
  ('00000000-0000-4000-8000-000000000071', 'weekly_journey_test', 'Weekly Journey Test', 0, 0),
  ('00000000-0000-4000-8000-000000000072', 'daily_streak_test', 'Daily Streak Test', 0, 0)
ON CONFLICT (id) DO UPDATE
SET username = EXCLUDED.username, display_name = EXCLUDED.display_name, coins = 0, xp = 0;

DO $weekly_journey$
DECLARE
  v_user UUID := '00000000-0000-4000-8000-000000000071';
  v_week DATE := DATE '2000-01-03';
  v_state JSONB;
  v_claim JSONB;
  v_balance INTEGER;
  v_xp INTEGER;
  v_ledger_count INTEGER;
  v_xp_count INTEGER;
BEGIN
  INSERT INTO public.daily_packs (pack_date, title, theme, bonus_coins, bonus_xp, active)
  SELECT v_week + day_offset, 'Weekly Journey Test', 'test', 0, 0, TRUE
  FROM generate_series(0, 6) AS offsets(day_offset)
  ON CONFLICT (pack_date) DO NOTHING;

  WITH numbered_challenges AS (
    SELECT id, row_number() OVER (ORDER BY id)::INTEGER AS rn
    FROM public.challenges
    WHERE active = TRUE AND qa_status = 'approved'
    ORDER BY id
    LIMIT 21
  )
  INSERT INTO public.daily_pack_slots (pack_id, slot_number, challenge_id)
  SELECT pack.id,
         slots.slot_number,
         challenge.id
  FROM public.daily_packs AS pack
  CROSS JOIN generate_series(1, 3) AS slots(slot_number)
  JOIN numbered_challenges AS challenge
    ON challenge.rn = ((pack.pack_date - v_week) * 3 + slots.slot_number)
  WHERE pack.pack_date BETWEEN v_week AND v_week + 6;

  INSERT INTO public.daily_pack_completions (user_id, pack_id, slot_id, outcome, points)
  SELECT v_user, slot.pack_id, slot.id, 'correct'::public.answer_outcome, 100
  FROM public.daily_pack_slots AS slot
  JOIN public.daily_packs AS pack ON pack.id = slot.pack_id
  WHERE pack.pack_date BETWEEN v_week AND v_week + 6;

  v_state := private.weekly_journey_state_for_date(v_user, v_week + 6);

  IF (v_state->>'completedDays')::INTEGER <> 7
     OR jsonb_array_length(v_state->'days') <> 7
     OR jsonb_array_length(v_state->'milestones') <> 3
     OR EXISTS (
       SELECT 1
       FROM jsonb_array_elements(v_state->'days') AS day_row(day)
       WHERE COALESCE((day_row.day->>'complete')::BOOLEAN, FALSE) IS NOT TRUE
     ) THEN
    RAISE EXCEPTION 'WEEKLY_JOURNEY_STATE_CONTRACT_FAILED: %', v_state;
  END IF;

  v_claim := private.claim_weekly_journey_reward_for_date(v_user, v_week, v_week + 6, 3::SMALLINT);
  IF (v_claim->>'coinsAwarded')::INTEGER <> 40
     OR (v_claim->>'xpAwarded')::INTEGER <> 50
     OR COALESCE((v_claim->>'alreadyClaimed')::BOOLEAN, TRUE) THEN
    RAISE EXCEPTION 'WEEKLY_3_DAY_REWARD_FAILED: %', v_claim;
  END IF;

  v_claim := private.claim_weekly_journey_reward_for_date(v_user, v_week, v_week + 6, 3::SMALLINT);
  IF COALESCE((v_claim->>'alreadyClaimed')::BOOLEAN, FALSE) IS NOT TRUE THEN
    RAISE EXCEPTION 'WEEKLY_3_DAY_DUPLICATE_CLAIM_NOT_IDEMPOTENT: %', v_claim;
  END IF;

  v_claim := private.claim_weekly_journey_reward_for_date(v_user, v_week, v_week + 6, 5::SMALLINT);
  IF (v_claim->>'coinsAwarded')::INTEGER <> 80
     OR (v_claim->>'xpAwarded')::INTEGER <> 100 THEN
    RAISE EXCEPTION 'WEEKLY_5_DAY_REWARD_FAILED: %', v_claim;
  END IF;

  v_claim := private.claim_weekly_journey_reward_for_date(v_user, v_week, v_week + 6, 7::SMALLINT);
  IF (v_claim->>'coinsAwarded')::INTEGER <> 150
     OR (v_claim->>'xpAwarded')::INTEGER <> 200 THEN
    RAISE EXCEPTION 'WEEKLY_7_DAY_REWARD_FAILED: %', v_claim;
  END IF;

  SELECT coins, xp INTO v_balance, v_xp
  FROM public.profiles
  WHERE id = v_user;

  SELECT count(*) INTO v_ledger_count
  FROM public.wallet_ledger
  WHERE user_id = v_user AND type = 'weekly_journey_reward';

  SELECT count(*) INTO v_xp_count
  FROM public.xp_events
  WHERE user_id = v_user AND source = 'weekly_journey';

  IF v_balance <> 270 OR v_xp <> 350
     OR v_ledger_count <> 3 OR v_xp_count <> 3 THEN
    RAISE EXCEPTION 'WEEKLY_JOURNEY_ECONOMY_MISMATCH: coins %, xp %, ledger %, xp_events %',
      v_balance, v_xp, v_ledger_count, v_xp_count;
  END IF;

  BEGIN
    PERFORM private.claim_weekly_journey_reward_for_date(v_user, v_week - 7, v_week - 1, 3::SMALLINT);
    RAISE EXCEPTION 'WEEKLY_MILESTONE_SHOULD_NOT_BE_CLAIMABLE_WITHOUT_THREE_DAYS';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'WEEKLY_MILESTONE_NOT_REACHED' THEN
      RAISE;
    END IF;
  END;
END;
$weekly_journey$;

DO $daily_streak$
DECLARE
  v_user UUID := '00000000-0000-4000-8000-000000000072';
  v_first_day DATE := DATE '2000-02-07';
  v_pack_id UUID;
  v_slot_id UUID;
  v_slot RECORD;
  v_result JSONB;
  v_current INTEGER;
  v_longest INTEGER;
BEGIN
  INSERT INTO public.daily_packs (pack_date, title, theme, bonus_coins, bonus_xp, active)
  VALUES
    (v_first_day, 'Streak Test Day 1', 'test', 0, 0, TRUE),
    (v_first_day + 1, 'Streak Test Day 2', 'test', 0, 0, TRUE)
  ON CONFLICT (pack_date) DO NOTHING;

  WITH numbered_challenges AS (
    SELECT id, row_number() OVER (ORDER BY id)::INTEGER AS rn
    FROM public.challenges
    WHERE active = TRUE AND qa_status = 'approved'
    ORDER BY id
    LIMIT 6
  )
  INSERT INTO public.daily_pack_slots (pack_id, slot_number, challenge_id)
  SELECT pack.id,
         slots.slot_number,
         challenge.id
  FROM public.daily_packs AS pack
  CROSS JOIN generate_series(1, 3) AS slots(slot_number)
  JOIN numbered_challenges AS challenge
    ON challenge.rn = ((pack.pack_date - v_first_day) * 3 + slots.slot_number)
  WHERE pack.pack_date BETWEEN v_first_day AND v_first_day + 1;

  FOR v_slot IN
    SELECT slot.id, slot.pack_id, slot.slot_number, pack.pack_date
    FROM public.daily_pack_slots AS slot
    JOIN public.daily_packs AS pack ON pack.id = slot.pack_id
    WHERE pack.pack_date BETWEEN v_first_day AND v_first_day + 1
    ORDER BY pack.pack_date, slot.slot_number
  LOOP
    v_result := public.complete_daily_pack_slot_atomic(
      v_user, v_slot.pack_id, v_slot.id, 'wrong', 0
    );

    IF v_slot.slot_number = 3 AND v_slot.pack_date = v_first_day
       AND (v_result->>'streak')::INTEGER <> 1 THEN
      RAISE EXCEPTION 'FIRST_DAILY_PACK_DID_NOT_START_STREAK: %', v_result;
    END IF;

    IF v_slot.slot_number = 3 AND v_slot.pack_date = v_first_day + 1
       AND (v_result->>'streak')::INTEGER <> 2 THEN
      RAISE EXCEPTION 'SECOND_CONSECUTIVE_DAILY_PACK_DID_NOT_ADVANCE_STREAK: %', v_result;
    END IF;
  END LOOP;

  SELECT current_streak, longest_streak
  INTO v_current, v_longest
  FROM public.user_streaks
  WHERE user_id = v_user;

  IF v_current <> 2 OR v_longest <> 2 THEN
    RAISE EXCEPTION 'DAILY_STREAK_PERSISTENCE_FAILED: current %, longest %', v_current, v_longest;
  END IF;

  SELECT id INTO v_pack_id
  FROM public.daily_packs
  WHERE pack_date = v_first_day + 1;

  SELECT id INTO v_slot_id
  FROM public.daily_pack_slots
  WHERE pack_id = v_pack_id AND slot_number = 3;

  v_result := public.complete_daily_pack_slot_atomic(
    v_user, v_pack_id, v_slot_id, 'wrong', 0
  );

  IF COALESCE((v_result->>'alreadyCompleted')::BOOLEAN, FALSE) IS NOT TRUE THEN
    RAISE EXCEPTION 'DAILY_SLOT_RETRY_WAS_NOT_IDEMPOTENT: %', v_result;
  END IF;

  SELECT current_streak, longest_streak
  INTO v_current, v_longest
  FROM public.user_streaks
  WHERE user_id = v_user;

  IF v_current <> 2 OR v_longest <> 2 THEN
    RAISE EXCEPTION 'DUPLICATE_SLOT_RETRY_CHANGED_STREAK';
  END IF;
END;
$daily_streak$;

DO $weekly_journey_permissions$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relname = 'weekly_journey_claims'
      AND c.relrowsecurity = TRUE
  ) THEN
    RAISE EXCEPTION 'WEEKLY_JOURNEY_CLAIMS_RLS_NOT_ENABLED';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename IN ('weekly_journey_claims', 'weekly_journey_milestone_config')
  ) THEN
    RAISE EXCEPTION 'WEEKLY_JOURNEY_SERVER_TABLES_MUST_NOT_HAVE_CLIENT_POLICIES';
  END IF;

  IF has_table_privilege('anon', 'public.weekly_journey_claims', 'SELECT')
     OR has_table_privilege('authenticated', 'public.weekly_journey_claims', 'SELECT')
     OR has_table_privilege('service_role', 'public.weekly_journey_claims', 'INSERT')
     OR has_table_privilege('service_role', 'public.weekly_journey_milestone_config', 'SELECT') THEN
    RAISE EXCEPTION 'WEEKLY_JOURNEY_TABLE_PRIVILEGES_INVALID';
  END IF;

  IF has_function_privilege('anon', 'public.get_weekly_journey_state(uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.get_weekly_journey_state(uuid)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.claim_weekly_journey_reward(uuid,smallint)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.claim_weekly_journey_reward(uuid,smallint)', 'EXECUTE')
     OR has_function_privilege('service_role', 'private.claim_weekly_journey_reward_for_date(uuid,date,date,smallint)', 'EXECUTE') THEN
    RAISE EXCEPTION 'WEEKLY_JOURNEY_FUNCTION_PRIVILEGES_INVALID';
  END IF;
END;
$weekly_journey_permissions$;

ROLLBACK;
