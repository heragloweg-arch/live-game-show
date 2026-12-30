-- Runtime regression tests run only against the isolated clean-room database.
-- All fixture rows are rolled back at the end.
BEGIN;

-- Match the service-role JWT context used by the Edge Function's server client.
SELECT set_config('request.jwt.claim.role', 'service_role', true);

INSERT INTO auth.users (id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_user_meta_data)
VALUES
 ('00000000-0000-4000-8000-000000000031','authenticated','authenticated','qaddaha-runtime-31@example.invalid','','now()','now()','now()','{"username":"runtime_player_31","display_name":"Runtime Player 31"}'::jsonb),
 ('00000000-0000-4000-8000-000000000032','authenticated','authenticated','qaddaha-runtime-32@example.invalid','','now()','now()','now()','{"username":"runtime_player_32","display_name":"Runtime Player 32"}'::jsonb),
 ('00000000-0000-4000-8000-000000000033','authenticated','authenticated','qaddaha-runtime-33@example.invalid','','now()','now()','now()','{"username":"runtime_player_33","display_name":"Runtime Player 33"}'::jsonb),
 ('00000000-0000-4000-8000-000000000034','authenticated','authenticated','qaddaha-runtime-34@example.invalid','','now()','now()','now()','{"username":"runtime_player_34","display_name":"Runtime Player 34"}'::jsonb),
 ('00000000-0000-4000-8000-000000000035','authenticated','authenticated','qaddaha-runtime-35@example.invalid','','now()','now()','now()','{"username":"runtime_player_35","display_name":"Runtime Player 35"}'::jsonb)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.profiles (id, username, display_name)
VALUES
 ('00000000-0000-4000-8000-000000000031','runtime_player_31','Runtime Player 31'),
 ('00000000-0000-4000-8000-000000000032','runtime_player_32','Runtime Player 32'),
 ('00000000-0000-4000-8000-000000000033','runtime_player_33','Runtime Player 33'),
 ('00000000-0000-4000-8000-000000000034','runtime_player_34','Runtime Player 34'),
 ('00000000-0000-4000-8000-000000000035','runtime_player_35','Runtime Player 35')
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
  v_match_id UUID;
  v_room_id UUID := '00000000-0000-4000-8000-000000000201';
  v_round_id UUID;
  v_room_result JSONB;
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

  -- Human matchmaking success, complete match creation, and retry idempotency.
  v_result := public.join_matchmaking_atomic('00000000-0000-4000-8000-000000000033','runtime-ci','normal');
  IF v_result->>'status' <> 'queued' THEN
    RAISE EXCEPTION 'First matchmaking player was not queued: %',v_result;
  END IF;
  v_result := public.join_matchmaking_atomic('00000000-0000-4000-8000-000000000034','runtime-ci','normal');
  IF v_result->>'status' <> 'matched' THEN
    RAISE EXCEPTION 'Second matchmaking player did not create a match: %',v_result;
  END IF;
  v_match_id := (v_result->>'matchId')::uuid;
  SELECT count(*) INTO v_count FROM public.match_participants WHERE match_id=v_match_id;
  IF v_count <> 2
     OR (SELECT count(*) FROM public.rounds WHERE match_id=v_match_id) <> 15
     OR (SELECT count(DISTINCT lower(regexp_replace(btrim(challenge.prompt), '[[:space:][:punct:]]+', '', 'g')))
         FROM public.rounds round JOIN public.challenges challenge ON challenge.id=round.challenge_id
         WHERE round.match_id=v_match_id) <> 15
     OR EXISTS (
       SELECT 1 FROM public.rounds round JOIN public.challenges challenge ON challenge.id=round.challenge_id
       WHERE round.match_id=v_match_id AND (challenge.active IS NOT TRUE OR challenge.qa_status <> 'approved')
     ) THEN
    RAISE EXCEPTION 'Matchmaking did not create 15 distinct approved playable questions: match %, participants %',v_match_id,v_count;
  END IF;
  v_result := public.join_matchmaking_atomic('00000000-0000-4000-8000-000000000033','runtime-ci','normal');
  IF v_result->>'status' <> 'matched' OR COALESCE((v_result->>'alreadyMatched')::boolean,false) IS NOT TRUE
     OR (v_result->>'matchId')::uuid <> v_match_id THEN
    RAISE EXCEPTION 'Matchmaking retry created a duplicate or lost match: %',v_result;
  END IF;

  -- AI fallback is eligible only for an expired queue entry and remains retry-safe.
  INSERT INTO public.matchmaking_queue(user_id,difficulty,region,status,enqueued_at,joined_at)
  VALUES ('00000000-0000-4000-8000-000000000035','normal','runtime-ai','queued',now()-interval '61 seconds',now()-interval '61 seconds');
  v_result := public.create_matchmaking_ai_fallback_atomic('00000000-0000-4000-8000-000000000035','normal');
  IF v_result->>'status' <> 'matched' OR COALESCE((v_result->>'fallbackAi')::boolean,false) IS NOT TRUE THEN
    RAISE EXCEPTION 'AI fallback did not create a match: %',v_result;
  END IF;
  v_match_id := (v_result->>'matchId')::uuid;
  IF (SELECT count(*) FROM public.match_participants WHERE match_id=v_match_id) <> 2
     OR (SELECT count(*) FROM public.rounds WHERE match_id=v_match_id) <> 25
     OR (SELECT count(DISTINCT lower(regexp_replace(btrim(challenge.prompt), '[[:space:][:punct:]]+', '', 'g')))
         FROM public.rounds round JOIN public.challenges challenge ON challenge.id=round.challenge_id
         WHERE round.match_id=v_match_id) <> 25
     OR NOT EXISTS (SELECT 1 FROM public.match_participants WHERE match_id=v_match_id AND is_ai=true) THEN
    RAISE EXCEPTION 'AI fallback did not provision 15 distinct questions and participants: %',v_match_id;
  END IF;
  v_result := public.create_matchmaking_ai_fallback_atomic('00000000-0000-4000-8000-000000000035','normal');
  IF v_result->>'status' <> 'matched' OR COALESCE((v_result->>'alreadyMatched')::boolean,false) IS NOT TRUE
     OR (v_result->>'matchId')::uuid <> v_match_id THEN
    RAISE EXCEPTION 'AI fallback retry created a duplicate match: %',v_result;
  END IF;

  -- Room capacity, idempotent re-entry, challenge start, answer retries and close transitions.
  INSERT INTO public.rooms(id,code,host_id,title,status,max_participants,difficulty,round_limit)
  VALUES (v_room_id,'RUNTIME201','00000000-0000-4000-8000-000000000031','Runtime room','waiting',3,'normal',10);
  PERFORM public.join_room_atomic(v_room_id,'00000000-0000-4000-8000-000000000031');
  PERFORM public.join_room_atomic(v_room_id,'00000000-0000-4000-8000-000000000032');
  PERFORM public.join_room_atomic(v_room_id,'00000000-0000-4000-8000-000000000033');
  BEGIN
    PERFORM public.join_room_atomic(v_room_id,'00000000-0000-4000-8000-000000000034');
    RAISE EXCEPTION 'Expected ROOM_FULL for the fourth participant';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'ROOM_FULL' THEN RAISE; END IF;
  END;
  v_room_result := public.join_room_atomic(v_room_id,'00000000-0000-4000-8000-000000000033');
  IF v_room_result->>'code' <> 'RUNTIME201'
     OR (SELECT count(*) FROM public.room_participants WHERE room_id=v_room_id) <> 3 THEN
    RAISE EXCEPTION 'Room retry duplicated membership or damaged capacity: %',v_room_result;
  END IF;

  v_room_result := public.start_room_challenge_atomic(v_room_id,'00000000-0000-4000-8000-000000000031');
  IF COALESCE((v_room_result->>'ok')::boolean,false) IS NOT TRUE THEN
    RAISE EXCEPTION 'Room challenge did not start: %',v_room_result;
  END IF;
  v_round_id := (v_room_result->'round'->>'id')::uuid;
  v_room_result := public.start_room_challenge_atomic(v_room_id,'00000000-0000-4000-8000-000000000031');
  IF COALESCE((v_room_result->>'existing')::boolean,false) IS NOT TRUE
     OR (v_room_result->'round'->>'id')::uuid <> v_round_id THEN
    RAISE EXCEPTION 'Room challenge retry created a duplicate round: %',v_room_result;
  END IF;

  v_room_result := public.submit_room_answer_atomic('room-runtime-req-0001',v_room_id,v_round_id,'00000000-0000-4000-8000-000000000032','runtime-wrong-answer-xyz-123','runtime-wrong-answer-xyz-123',1000,1000,100);
  IF COALESCE((v_room_result->>'accepted')::boolean,false) IS NOT TRUE
     OR COALESCE((v_room_result->>'duplicate')::boolean,false) IS TRUE
     OR (v_room_result->>'points')::integer <> 0
     OR (v_room_result->>'bonus')::integer <> 0 THEN
    RAISE EXCEPTION 'Room answer validation trusted client scoring or rejected the answer: %',v_room_result;
  END IF;
  v_room_result := public.submit_room_answer_atomic('room-runtime-req-0001',v_room_id,v_round_id,'00000000-0000-4000-8000-000000000032','runtime-wrong-answer-xyz-123','runtime-wrong-answer-xyz-123',1000,1000,100);
  IF COALESCE((v_room_result->>'duplicate')::boolean,false) IS NOT TRUE THEN
    RAISE EXCEPTION 'Room answer retry was not idempotent: %',v_room_result;
  END IF;
  v_room_result := public.submit_room_answer_atomic('room-runtime-req-0001',v_room_id,v_round_id,'00000000-0000-4000-8000-000000000031','runtime-wrong-answer-xyz-123','runtime-wrong-answer-xyz-123',0,0,100);
  IF v_room_result->>'code' <> 'REQUEST_ID_CONFLICT' THEN
    RAISE EXCEPTION 'Room request id collision was not rejected: %',v_room_result;
  END IF;
  v_room_result := public.submit_room_answer_atomic('room-runtime-req-0002',v_room_id,v_round_id,'00000000-0000-4000-8000-000000000034','wrong','wrong',0,0,100);
  IF v_room_result->>'code' <> 'ROOM_PARTICIPANT_REQUIRED' THEN
    RAISE EXCEPTION 'Non-member room answer was accepted: %',v_room_result;
  END IF;

  UPDATE public.room_rounds SET server_end_at=now()-interval '1 second' WHERE id=v_round_id;
  v_room_result := public.submit_room_answer_atomic('room-runtime-timeout-01',v_room_id,v_round_id,'00000000-0000-4000-8000-000000000031','late-answer','late-answer',1000,1000,20000);
  IF v_room_result->>'outcome' <> 'timeout'
     OR (v_room_result->>'points')::integer <> 0
     OR (v_room_result->>'bonus')::integer <> 0 THEN
    RAISE EXCEPTION 'Late room answer was not timed out with zero score: %',v_room_result;
  END IF;
  IF public.expire_room_round_atomic(v_room_id) <> v_round_id THEN
    RAISE EXCEPTION 'Room round expiration did not close the expired round';
  END IF;
  v_room_result := public.close_room_round_atomic(v_room_id,v_round_id,'00000000-0000-4000-8000-000000000031');
  IF COALESCE((v_room_result->>'ok')::boolean,false) IS NOT TRUE THEN
    RAISE EXCEPTION 'Host could not close revealed room round: %',v_room_result;
  END IF;
  v_room_result := public.submit_room_answer_atomic('room-runtime-closed-01',v_room_id,v_round_id,'00000000-0000-4000-8000-000000000033','late-answer','late-answer',0,0,20000);
  IF v_room_result->>'code' <> 'ROUND_CLOSED' THEN
    RAISE EXCEPTION 'Closed room round accepted a new answer: %',v_room_result;
  END IF;

  UPDATE public.rooms SET status='ended',ended_at=now() WHERE id=v_room_id;
  BEGIN
    PERFORM public.join_room_atomic(v_room_id,'00000000-0000-4000-8000-000000000034');
    RAISE EXCEPTION 'Expected ROOM_ENDED after the room was closed';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'ROOM_ENDED' THEN RAISE; END IF;
  END;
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
