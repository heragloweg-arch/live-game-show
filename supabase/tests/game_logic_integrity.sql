-- Database-level regression assertions for matchmaking and game integrity.
DO $$
DECLARE
  v_join TEXT;
  v_fallback TEXT;
  v_cancel TEXT;
  v_settle TEXT;
  v_lifeline TEXT;
BEGIN
  SELECT pg_get_functiondef('public.join_matchmaking_atomic(uuid,text,text)'::regprocedure) INTO v_join;
  SELECT pg_get_functiondef('public.create_matchmaking_ai_fallback_atomic(uuid,text)'::regprocedure) INTO v_fallback;
  SELECT pg_get_functiondef('public.cancel_matchmaking_atomic(uuid)'::regprocedure) INTO v_cancel;
  SELECT pg_get_functiondef('public.settle_match(uuid)'::regprocedure) INTO v_settle;
  SELECT pg_get_functiondef('public.spend_lifeline_fifty(uuid,uuid,uuid,text[])'::regprocedure) INTO v_lifeline;

  IF position('qaddaha:matchmaking:user:' IN v_join) = 0
     OR position('qaddaha:matchmaking:bucket:' IN v_join) = 0
     OR position('qaddaha:matchmaking:join' IN v_join) > 0 THEN
    RAISE EXCEPTION 'Human matchmaking lock scope regression';
  END IF;
  IF position('qaddaha:matchmaking:user:' IN v_fallback) = 0 THEN
    RAISE EXCEPTION 'AI fallback does not share per-player lifecycle lock';
  END IF;
  IF position('qaddaha:matchmaking:user:' IN v_cancel) = 0
     OR position('status = ''queued''' IN v_cancel) = 0 THEN
    RAISE EXCEPTION 'Cancellation is not serialized or does not restrict deletion to queued rows';
  END IF;

  IF has_function_privilege('anon', 'public.cancel_matchmaking_atomic(uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.cancel_matchmaking_atomic(uuid)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.cancel_matchmaking_atomic(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'Cancellation RPC grants are not service-role-only';
  END IF;


  IF position('public.xp_events' IN v_settle) = 0
     OR position('public.wallet_ledger' IN v_settle) = 0
     OR position('EXCEPTION WHEN OTHERS THEN NULL' IN v_settle) > 0
     OR position('v_ledger_exists' IN v_settle) = 0
     OR position('MATCH_NOT_READY' IN v_settle) = 0
     OR position('match_reward:' IN v_settle) = 0
     OR position('UPDATE public.profiles SET' IN v_settle) = 0
     OR position('match_reward:' IN v_settle) > position('UPDATE public.profiles SET' IN v_settle) THEN
    RAISE EXCEPTION 'Match settlement is not retry-safe and ledger-atomic';
  END IF;
  IF has_function_privilege('anon', 'public.settle_match(uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.settle_match(uuid)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.settle_match(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'Match settlement RPC grants are not service-role-only';
  END IF;

  IF position('qaddaha:lifeline:fifty:' IN v_lifeline) = 0
     OR position('alreadyUsed' IN v_lifeline) = 0
     OR position('FOR UPDATE' IN v_lifeline) = 0
     OR has_function_privilege('anon', 'public.spend_lifeline_fifty(uuid,uuid,uuid,text[])', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.spend_lifeline_fifty(uuid,uuid,uuid,text[])', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.spend_lifeline_fifty(uuid,uuid,uuid,text[])', 'EXECUTE') THEN
    RAISE EXCEPTION 'LIFELINE_RETRY_IDEMPOTENCY_OR_PRIVILEGE_REGRESSION';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes
    WHERE schemaname='public' AND indexname='idx_matchmaking_queue_bucket_joined'
      AND indexdef ILIKE '%(region, difficulty, joined_at)%'
      AND indexdef ILIKE '%WHERE (status = ''queued''::text)%'
  ) THEN
    RAISE EXCEPTION 'Queued matchmaking bucket index missing';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname='public' AND indexname='rounds_match_id_round_number_key')
     OR NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname='public' AND indexname='room_answers_room_round_id_user_id_key')
     OR NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname='public' AND indexname='uq_answer_round_user') THEN
    RAISE EXCEPTION 'Game answer/round uniqueness guard missing';
  END IF;
END;
$$;
