-- Clean-room release assertions for the question bank, five-question Solo sheets,
-- deterministic three-question Daily pack, and verified second-hint unlock.
BEGIN;

-- Match the service-role JWT context used by the server-side economy/SSV functions.
SELECT set_config('request.jwt.claim.role', 'service_role', true);

DO $question_release$
DECLARE
  v_approved INTEGER;
  v_rows INTEGER;
  v_sheets INTEGER;
  v_bad_sheets INTEGER;
  v_missing_answers INTEGER;
  v_duplicate_prompts INTEGER;
BEGIN
  SELECT count(*) INTO v_approved
  FROM public.challenges
  WHERE version = 41 AND active = true AND qa_status = 'approved'
    AND letter_pool IS NOT NULL
    AND max_length BETWEEN 1 AND cardinality(letter_pool)
    AND EXISTS (
      SELECT 1 FROM public.challenge_answers a
      WHERE a.challenge_id = challenges.id
        AND char_length(public.normalize_question_answer(a.accepted_answer)) = challenges.max_length
    );

  IF v_approved < 910 THEN
    RAISE EXCEPTION 'Expected at least 910 released version-41 questions, got %', v_approved;
  END IF;

  SELECT count(*), count(DISTINCT stage_number)
  INTO v_rows, v_sheets
  FROM public.solo_leaf_challenges;

  SELECT count(*) INTO v_bad_sheets
  FROM (SELECT stage_number FROM public.solo_leaf_challenges GROUP BY stage_number HAVING count(*) <> 5) x;

  SELECT count(*) INTO v_missing_answers
  FROM public.solo_leaf_challenges sl
  JOIN public.challenges c ON c.id = sl.challenge_id
  WHERE c.active IS DISTINCT FROM true
     OR c.qa_status <> 'approved'
     OR NOT EXISTS (SELECT 1 FROM public.challenge_answers a WHERE a.challenge_id = c.id);

  SELECT count(*) INTO v_duplicate_prompts
  FROM (
    SELECT public.normalize_question_answer(regexp_replace(c.prompt, '#[0-9]+', '', 'g')) prompt_key
    FROM public.solo_leaf_challenges sl
    JOIN public.challenges c ON c.id = sl.challenge_id
    GROUP BY prompt_key
    HAVING count(*) > 1
  ) d;

  IF v_rows <> 500 OR v_sheets <> 100 OR v_bad_sheets <> 0
     OR v_missing_answers <> 0 OR v_duplicate_prompts <> 0 THEN
    RAISE EXCEPTION 'Solo sheet contract failed: rows %, sheets %, bad %, missing answers %, duplicate prompts %',
      v_rows, v_sheets, v_bad_sheets, v_missing_answers, v_duplicate_prompts;
  END IF;
END;
$question_release$;

INSERT INTO auth.users (
  id, aud, role, email, encrypted_password, email_confirmed_at,
  created_at, updated_at, raw_user_meta_data
) VALUES (
  '00000000-0000-4000-8000-000000000061',
  'authenticated', 'authenticated', 'qaddaha-daily-hints@example.invalid', '',
  now(), now(), now(), '{"username":"daily_hint_runtime","display_name":"Daily Hint Runtime"}'::jsonb
) ON CONFLICT (id) DO NOTHING;

INSERT INTO public.profiles (id, username, display_name)
VALUES ('00000000-0000-4000-8000-000000000061', 'daily_hint_runtime', 'Daily Hint Runtime')
ON CONFLICT (id) DO UPDATE SET username = EXCLUDED.username, display_name = EXCLUDED.display_name;

DO $daily_hint_test$
DECLARE
  v_day DATE := (now() AT TIME ZONE 'Asia/Riyadh')::date;
  v_pack_id UUID;
  v_retry_pack_id UUID;
  v_slot_id UUID;
  v_user UUID := '00000000-0000-4000-8000-000000000061';
  v_answer TEXT;
  v_first JSONB;
  v_requires_ad JSONB;
  v_ad JSONB;
  v_second JSONB;
  v_third JSONB;
  v_request UUID := '00000000-0000-4000-8000-000000000062';
  v_coins INTEGER;
  v_slots INTEGER;
  v_solo_result JSONB;
  v_solo_match UUID;
  v_sheet_matches INTEGER;
BEGIN
  v_solo_result := public.create_solo_match_atomic(v_user, 1, 1, 'mixed');
  v_solo_match := (v_solo_result->>'matchId')::uuid;
  SELECT count(*) INTO v_sheet_matches
  FROM public.rounds r
  JOIN public.solo_leaf_challenges sl
    ON sl.stage_number = 1
   AND sl.round_number = r.round_number
   AND sl.challenge_id = r.challenge_id
  WHERE r.match_id = v_solo_match;

  IF v_sheet_matches <> 5 OR (v_solo_result->>'questionCount')::integer <> 5 THEN
    RAISE EXCEPTION 'Solo runtime did not load the fixed five-question sheet: %, matched rounds %',
      v_solo_result, v_sheet_matches;
  END IF;

  v_pack_id := public.ensure_daily_pack_atomic(v_day);
  v_retry_pack_id := public.ensure_daily_pack_atomic(v_day);

  IF v_pack_id IS DISTINCT FROM v_retry_pack_id THEN
    RAISE EXCEPTION 'Daily pack ensure is not idempotent';
  END IF;

  SELECT count(*) INTO v_slots
  FROM public.daily_pack_slots
  WHERE pack_id = v_pack_id;

  IF v_slots <> 3 THEN
    RAISE EXCEPTION 'Daily pack must contain exactly three slots, got %', v_slots;
  END IF;

  SELECT s.id, regexp_replace(a.accepted_answer, '[[:space:]]', '', 'g')
  INTO v_slot_id, v_answer
  FROM public.daily_pack_slots s
  JOIN public.challenges c ON c.id = s.challenge_id
  JOIN LATERAL (
    SELECT accepted_answer
    FROM public.challenge_answers
    WHERE challenge_id = c.id
    ORDER BY normalized_answer, id
    LIMIT 1
  ) a ON true
  WHERE s.pack_id = v_pack_id
  ORDER BY s.slot_number
  LIMIT 1;

  v_first := public.daily_pack_hint_atomic(v_user, v_slot_id, 'reveal');
  IF v_first->>'status' <> 'hint'
     OR (v_first->>'position')::integer <> 1
     OR v_first->>'letter' <> substr(v_answer, 1, 1) THEN
    RAISE EXCEPTION 'First free hint did not reveal the first correct answer letter: %', v_first;
  END IF;

  v_requires_ad := public.daily_pack_hint_atomic(v_user, v_slot_id, 'reveal');
  IF v_requires_ad->>'status' <> 'requires_ad'
     OR v_requires_ad->>'revealed' <> substr(v_answer, 1, 1) THEN
    RAISE EXCEPTION 'Second hint request must require a verified ad: %', v_requires_ad;
  END IF;

  v_ad := public.prepare_daily_hint_ad_ssv_atomic(v_user, v_request, v_slot_id);
  IF v_ad->>'requestId' <> v_request::text OR v_ad->>'status' <> 'pending' THEN
    RAISE EXCEPTION 'Daily hint AdMob request was not prepared: %', v_ad;
  END IF;

  v_ad := public.complete_ad_reward_ssv_atomic(v_request, 'qaddaha-daily-hint-runtime-ssv', 20);
  IF COALESCE((v_ad->>'dailyHintUnlocked')::boolean, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'Verified AdMob callback did not unlock the second hint: %', v_ad;
  END IF;

  v_second := public.daily_pack_hint_atomic(v_user, v_slot_id, 'reveal');
  IF v_second->>'status' <> 'hint'
     OR (v_second->>'position')::integer <> 2
     OR v_second->>'letter' <> substr(v_answer, 2, 1)
     OR v_second->>'revealed' <> substr(v_answer, 1, 2) THEN
    RAISE EXCEPTION 'Second hint did not reveal the second correct answer letter: %', v_second;
  END IF;

  v_third := public.daily_pack_hint_atomic(v_user, v_slot_id, 'reveal');
  IF v_third->>'status' <> 'limit_reached' THEN
    RAISE EXCEPTION 'Daily hint limit was not enforced: %', v_third;
  END IF;

  SELECT coins INTO v_coins FROM public.profiles WHERE id = v_user;
  IF v_coins <> 20 THEN
    RAISE EXCEPTION 'Verified rewarded ad must credit exactly one 20-coin reward, got %', v_coins;
  END IF;

  v_ad := public.complete_ad_reward_ssv_atomic(v_request, 'qaddaha-daily-hint-runtime-ssv', 20);
  SELECT coins INTO v_coins FROM public.profiles WHERE id = v_user;
  IF v_coins <> 20 OR COALESCE((v_ad->>'already')::boolean, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'Duplicate SSV callback duplicated the reward: result %, coins %', v_ad, v_coins;
  END IF;
END;
$daily_hint_test$;

DO $privileges$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes
    WHERE schemaname = 'public'
      AND indexname = 'idx_ad_reward_pending_daily_slot_fk'
  ) THEN
    RAISE EXCEPTION 'Daily hint foreign key index is missing';
  END IF;

  IF has_function_privilege('anon', 'public.daily_pack_hint_atomic(uuid,uuid,text)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.daily_pack_hint_atomic(uuid,uuid,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'Daily hint RPC must not be callable by client roles';
  END IF;
  IF has_function_privilege('anon', 'public.prepare_daily_hint_ad_ssv_atomic(uuid,uuid,uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.prepare_daily_hint_ad_ssv_atomic(uuid,uuid,uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'Daily hint ad preparation must not be callable by client roles';
  END IF;
END;
$privileges$;

ROLLBACK;
