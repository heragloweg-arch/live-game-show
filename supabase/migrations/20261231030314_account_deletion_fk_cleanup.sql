-- Ensure account deletion clears every non-cascading FK to profiles/teams.
CREATE OR REPLACE FUNCTION public.delete_account_data_atomic(p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_rooms INT := 0;
  v_answers INT := 0;
  v_tournament_refs INT := 0;
  v_team_champions INT := 0;
  v_approvals INT := 0;
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_USER_ID';
  END IF;

  DELETE FROM public.rooms WHERE host_id = p_user_id;
  GET DIAGNOSTICS v_rooms = ROW_COUNT;

  DELETE FROM public.answer_submissions WHERE user_id = p_user_id;
  GET DIAGNOSTICS v_answers = ROW_COUNT;

  DELETE FROM public.room_answers WHERE user_id = p_user_id;
  DELETE FROM public.room_participants WHERE user_id = p_user_id;
  DELETE FROM public.matchmaking_queue WHERE user_id = p_user_id;
  DELETE FROM public.team_match_queue WHERE owner_id = p_user_id;
  DELETE FROM public.team_pickup_queue WHERE user_id = p_user_id;
  DELETE FROM public.xp_events WHERE user_id = p_user_id;

  UPDATE public.matches SET team_a_id = NULL
  WHERE team_a_id IN (SELECT id FROM public.teams WHERE owner_id = p_user_id);
  UPDATE public.matches SET team_b_id = NULL
  WHERE team_b_id IN (SELECT id FROM public.teams WHERE owner_id = p_user_id);

  UPDATE public.tournament_matches tm SET team_a_id = NULL
  WHERE tm.team_a_id IN (
    SELECT tt.id FROM public.tournament_teams tt
    JOIN public.teams t ON t.id = tt.team_id
    WHERE t.owner_id = p_user_id
  );
  UPDATE public.tournament_matches tm SET team_b_id = NULL
  WHERE tm.team_b_id IN (
    SELECT tt.id FROM public.tournament_teams tt
    JOIN public.teams t ON t.id = tt.team_id
    WHERE t.owner_id = p_user_id
  );
  UPDATE public.tournament_matches tm SET winning_team_id = NULL
  WHERE tm.winning_team_id IN (
    SELECT tt.id FROM public.tournament_teams tt
    JOIN public.teams t ON t.id = tt.team_id
    WHERE t.owner_id = p_user_id
  );

  UPDATE public.match_participants
  SET user_id = NULL, username = 'لاعب محذوف', avatar_url = NULL
  WHERE user_id = p_user_id;

  UPDATE public.matches SET winner_id = NULL WHERE winner_id = p_user_id;

  UPDATE public.tournaments
  SET created_by = NULL, champion_id = NULL, runner_up_id = NULL
  WHERE created_by = p_user_id
     OR champion_id = p_user_id
     OR runner_up_id = p_user_id;
  GET DIAGNOSTICS v_tournament_refs = ROW_COUNT;

  UPDATE public.tournaments
  SET champion_team_id = NULL
  WHERE champion_team_id IN (
    SELECT id FROM public.teams WHERE owner_id = p_user_id
  );
  GET DIAGNOSTICS v_team_champions = ROW_COUNT;

  UPDATE public.tournament_matches SET player_a = NULL WHERE player_a = p_user_id;
  UPDATE public.tournament_matches SET player_b = NULL WHERE player_b = p_user_id;
  UPDATE public.tournament_matches SET winner_id = NULL WHERE winner_id = p_user_id;

  UPDATE public.challenges SET reviewed_by = NULL WHERE reviewed_by = p_user_id;

  UPDATE public.challenge_content_approvals
  SET reviewer_id = NULL
  WHERE reviewer_id = p_user_id;
  GET DIAGNOSTICS v_approvals = ROW_COUNT;

  UPDATE public.security_events SET user_id = NULL WHERE user_id = p_user_id;

  DELETE FROM public.profiles WHERE id = p_user_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'PROFILE_NOT_FOUND';
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'rooms_deleted', v_rooms,
    'answers_deleted', v_answers,
    'tournament_profile_refs_cleared', v_tournament_refs,
    'tournament_team_champion_refs_cleared', v_team_champions,
    'content_reviewer_refs_cleared', v_approvals
  );
END;
$function$;

-- Keep privileged deletion routines callable only by the trusted Edge Function service role.
REVOKE ALL ON FUNCTION public.delete_account_data_atomic(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.prepare_account_deletion(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.finalize_account_deletion(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_account_data_atomic(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.prepare_account_deletion(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.finalize_account_deletion(uuid) TO service_role;
