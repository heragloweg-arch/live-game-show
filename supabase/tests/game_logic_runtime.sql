-- Runtime regression tests run only against the isolated clean-room database.
-- All fixture rows are rolled back at the end.
BEGIN;

-- Match the service-role JWT context used by the Edge Function's server client.
SELECT set_config('request.jwt.claim.role', 'service_role', true);

INSERT INTO auth.users (id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_user_meta_data)
VALUES
 ('00000000-0000-4000-8000-000000000031','authenticated','authenticated','qaddaha-runtime-31@example.invalid','','now()','now()','now()','{"username":"runtime_player_31","display_name":"Runtime Player 31"}'::jsonb),
 ('00000000-0000-4000-8000-000000000032','authenticated','authenticated','qaddaha-runtime-32@example.invalid','','now()','now()','now()','{"username":"runtime_player_32","display_name":"Runtime Player 32"}'::jsonb),
 ('00000000-0000-4000-8000-000000000033','authenticated','authenticated','qaddaha-runtime-33@example.invalid','','now()','now()','now()','{"username":"runtime_player_33","display_name":"Runtime Player 33"}'::jsonb)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.profiles (id, username, display_name)
VALUES
 ('00000000-0000-4000-8000-000000000031','runtime_player_31','Runtime Player 31'),
 ('00000000-0000-4000-8000-000000000032','runtime_player_32','Runtime Player 32'),
 ('00000000-0000-4000-8000-000000000033','runtime_player_33','Runtime Player 33')
ON CONFLICT (id) DO UPDATE SET username=EXCLUDED.username, display_name=EXCLUDED.display_name;

INSERT INTO public.matches (id, mode, status, current_round, total_rounds, ended_at)
VALUES
 ('00000000-0000-4000-8000-000000000131','solo','MATCH_FINISHED',5,5,now()),
 ('00000000-0000-4000-8000-000000000132','solo','MATCH_FINISHED',5,5,now()),
 ('00000000-0000-4000-8000-000000000133','1v1','ROUND_ACTIVE',1,5,NULL);

INSERT INTO public.match_participants (match_id,user_id,side,score,is_ai,username)
VALUES
 ('00000000-0000-4000-8000-000000000131','00000000-0000-4000-8000-000000000031','player',100,false,'Runtime Player 31'),
 ('00000000-0000-4000-8000-000000000131',NULL,'ai',50,true,'Runtime AI'),
 ('00000000-0000-4000-8000-000000000132','00000000-0000-4000-8000-000000000032','player',50,false,'Runtime Player 32'),
 ('00000000-0000-4000-8000-000000000132',NULL,'ai',100,true,'Runtime AI'),
 ('00000000-0000-4000-8000-000000000133','00000000-0000-4000-8000-000000000031','player',0,false,'Runtime Player 31');

DO $$
DECLARE
  v_result JSONB;
  v_claim JSONB;
  v_coins INTEGER;
  v_xp INTEGER;
  v_count INTEGER;
  v_participants INTEGER;
  v_xp_events INTEGER;
  v_profile JSONB;
BEGIN
  -- Finished match: first settlement awards once.
  v_result := public.settle_match('00000000-0000-4000-8000-000000000131');
  IF COALESCE((v_result->>'ok')::boolean,false) IS NOT TRUE
     OR COALESCE((v_result->>'already')::boolean,false) IS TRUE THEN
    RAISE EXCEPTION 'First settlement failed: %', v_result;
  END IF;

  SELECT coins,xp INTO v_coins,v_xp FROM public.profiles WHERE id='00000000-0000-4000-8000-000000000031';
  IF v_coins <> 50 OR v_xp <> 50 THEN
    SELECT count(*) INTO v_participants FROM public.match_participants WHERE match_id='00000000-0000-4000-8000-000000000131';
    SELECT count(*) INTO v_xp_events FROM public.xp_events WHERE user_id='00000000-0000-4000-8000-000000000031';
    SELECT to_jsonb(pr) INTO v_profile FROM public.profiles pr WHERE id='00000000-0000-4000-8000-000000000031';
    RAISE EXCEPTION 'Winner reward mismatch: result %, coins %, xp %, profile %, participants %, xp_events %',v_result,v_coins,v_xp,v_profile,v_participants,v_xp_events;
  END IF;

  -- Explicit reward claim after settlement must observe the same ledger key.
  v_claim := public.claim_match_reward_atomic('00000000-0000-4000-8000-000000000031','00000000-0000-4000-8000-000000000131',50);
  IF COALESCE((v_claim->>'already')::boolean,false) IS NOT TRUE THEN
    RAISE EXCEPTION 'Duplicate reward claim was not idempotent: %',v_claim;
  END IF;

  -- Retrying settlement must not award XP or coins a second time.
  v_result := public.settle_match('00000000-0000-4000-8000-000000000131');
  SELECT coins,xp INTO v_coins,v_xp FROM public.profiles WHERE id='00000000-0000-4000-8000-000000000031';
  SELECT count(*) INTO v_count FROM public.wallet_ledger WHERE user_id='00000000-0000-4000-8000-000000000031' AND type='match_reward' AND reference_id='00000000-0000-4000-8000-000000000131';
  IF COALESCE((v_result->>'already')::boolean,false) IS NOT TRUE OR v_coins <> 50 OR v_xp <> 50 OR v_count <> 1 THEN
    RAISE EXCEPTION 'Settlement retry duplicated rewards: result %, coins %, xp %, ledger rows %',v_result,v_coins,v_xp,v_count;
  END IF;

  -- Claim-first then settlement must not double-credit coins, but must add XP.
  v_claim := public.claim_match_reward_atomic('00000000-0000-4000-8000-000000000032','00000000-0000-4000-8000-000000000132',15);
  IF COALESCE((v_claim->>'already')::boolean,false) IS TRUE THEN
    RAISE EXCEPTION 'Initial claim unexpectedly reported duplicate: %',v_claim;
  END IF;
  v_result := public.settle_match('00000000-0000-4000-8000-000000000132');
  SELECT coins,xp INTO v_coins,v_xp FROM public.profiles WHERE id='00000000-0000-4000-8000-000000000032';
  SELECT count(*) INTO v_count FROM public.wallet_ledger WHERE user_id='00000000-0000-4000-8000-000000000032' AND type='match_reward' AND reference_id='00000000-0000-4000-8000-000000000132';
  IF COALESCE((v_result->>'ok')::boolean,false) IS NOT TRUE OR v_coins <> 15 OR v_xp <> 20 OR v_count <> 1 THEN
    RAISE EXCEPTION 'Claim-first settlement mismatch: result %, coins %, xp %, ledger rows %',v_result,v_coins,v_xp,v_count;
  END IF;

  -- Settlement cannot run before the final match state.
  v_result := public.settle_match('00000000-0000-4000-8000-000000000133');
  IF COALESCE((v_result->>'error')::text,'') <> 'MATCH_NOT_READY' THEN
    RAISE EXCEPTION 'Non-final match settlement was not rejected: %',v_result;
  END IF;

  -- Cancellation racing an existing active match returns matched and keeps the row.
  INSERT INTO public.matchmaking_queue(user_id,difficulty,region,status)
  VALUES ('00000000-0000-4000-8000-000000000031','normal','mena','queued');
  v_result := public.cancel_matchmaking_atomic('00000000-0000-4000-8000-000000000031');
  IF v_result->>'status' <> 'matched' OR NOT EXISTS(
    SELECT 1 FROM public.matchmaking_queue WHERE user_id='00000000-0000-4000-8000-000000000031'
  ) THEN
    RAISE EXCEPTION 'Cancel incorrectly removed a player already matched: %',v_result;
  END IF;

  -- Ordinary cancel and repeated cancel are both safe.
  INSERT INTO public.matchmaking_queue(user_id,difficulty,region,status)
  VALUES ('00000000-0000-4000-8000-000000000032','normal','mena','queued');
  v_result := public.cancel_matchmaking_atomic('00000000-0000-4000-8000-000000000032');
  IF v_result->>'status' <> 'cancelled' THEN
    RAISE EXCEPTION 'Queued cancellation failed: %',v_result;
  END IF;
  v_result := public.cancel_matchmaking_atomic('00000000-0000-4000-8000-000000000032');
  IF v_result->>'status' <> 'idle' THEN
    RAISE EXCEPTION 'Repeated cancellation was not idempotent: %',v_result;
  END IF;
END;
$$;

ROLLBACK;
