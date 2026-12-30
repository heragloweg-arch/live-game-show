-- Derive team league fixture outcomes from persisted match scores; never trust client winner claims.
BEGIN;
ALTER TABLE public.tournament_matches
  ADD COLUMN IF NOT EXISTS team_a_score BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS team_b_score BIGINT NOT NULL DEFAULT 0;
CREATE OR REPLACE FUNCTION public.report_tournament_team_result(
  p_tournament_match_id UUID,
  p_user_id UUID,
  p_winner_team_id UUID DEFAULT NULL,
  p_is_draw BOOLEAN DEFAULT FALSE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_m public.tournament_matches%ROWTYPE;
  v_t public.tournaments%ROWTYPE;
  v_a public.tournament_teams%ROWTYPE;
  v_b public.tournament_teams%ROWTYPE;
  v_pending INTEGER;
  v_champion UUID;
  v_snapshot_a INTEGER;
  v_snapshot_b INTEGER;
  v_match public.matches%ROWTYPE;
  v_score_a BIGINT := 0;
  v_score_b BIGINT := 0;
  v_winner_entry UUID;
  v_draw BOOLEAN := FALSE;
BEGIN
  SELECT * INTO v_m
  FROM public.tournament_matches
  WHERE id = p_tournament_match_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'FIXTURE_NOT_FOUND'; END IF;
  IF v_m.status = 'completed' THEN
    RETURN jsonb_build_object('ok', TRUE, 'already', TRUE);
  END IF;
  IF v_m.status <> 'active' OR v_m.match_id IS NULL THEN
    RAISE EXCEPTION 'MATCH_NOT_SETTLED';
  END IF;

  SELECT * INTO v_t
  FROM public.tournaments
  WHERE id = v_m.tournament_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'TOURNAMENT_NOT_FOUND'; END IF;
  IF v_t.status <> 'active' OR v_t.competition_mode <> 'team_league' THEN
    RAISE EXCEPTION 'TOURNAMENT_NOT_ACTIVE';
  END IF;

  SELECT * INTO v_match
  FROM public.matches
  WHERE id = v_m.match_id AND status::TEXT = 'MATCH_FINISHED'
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'MATCH_NOT_SETTLED'; END IF;

  SELECT COALESCE(sum(score), 0)::BIGINT INTO v_score_a
  FROM public.match_participants
  WHERE match_id = v_m.match_id AND side::TEXT IN ('team_a', 'player');
  SELECT COALESCE(sum(score), 0)::BIGINT INTO v_score_b
  FROM public.match_participants
  WHERE match_id = v_m.match_id AND side::TEXT IN ('team_b', 'opponent');
  v_draw := v_score_a = v_score_b;
  IF NOT v_draw THEN
    v_winner_entry := CASE WHEN v_score_a > v_score_b THEN v_m.team_a_id ELSE v_m.team_b_id END;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.tournament_team_members
    WHERE user_id = p_user_id
      AND tournament_team_id IN (v_m.team_a_id, v_m.team_b_id)
  ) THEN
    RAISE EXCEPTION 'NOT_A_TEAM_MEMBER';
  END IF;

  SELECT * INTO v_a
  FROM public.tournament_teams
  WHERE id = v_m.team_a_id AND tournament_id = v_m.tournament_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'TOURNAMENT_TEAM_A_NOT_FOUND'; END IF;

  SELECT * INTO v_b
  FROM public.tournament_teams
  WHERE id = v_m.team_b_id AND tournament_id = v_m.tournament_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'TOURNAMENT_TEAM_B_NOT_FOUND'; END IF;
  -- The outcome is derived from server-persisted participant scores only.
  -- Client-supplied winner/draw fields are deliberately not trusted.
  IF v_match.team_a_id <> v_a.team_id OR v_match.team_b_id <> v_b.team_id THEN
    RAISE EXCEPTION 'FIXTURE_TEAM_BINDING_MISMATCH';
  END IF;

  SELECT count(*)::INTEGER INTO v_snapshot_a
  FROM public.tournament_team_members
  WHERE tournament_team_id = v_a.id;
  SELECT count(*)::INTEGER INTO v_snapshot_b
  FROM public.tournament_team_members
  WHERE tournament_team_id = v_b.id;
  IF v_snapshot_a <> v_a.member_count
     OR v_snapshot_b <> v_b.member_count
     OR v_a.member_count <> v_b.member_count THEN
    RAISE EXCEPTION 'TEAM_ROSTER_SNAPSHOT_INVALID';
  END IF;

  UPDATE public.tournament_matches
  SET status = 'completed',
      winning_team_id = v_winner_entry,
      is_draw = v_draw,
      team_a_score = v_score_a,
      team_b_score = v_score_b
  WHERE id = v_m.id;

  UPDATE public.tournament_teams
  SET played = played + 1,
      points = points + CASE
        WHEN v_draw THEN 1
        WHEN id = v_winner_entry THEN 3
        ELSE 0
      END,
      wins = wins + CASE
        WHEN NOT v_draw AND id = v_winner_entry THEN 1 ELSE 0
      END,
      draws = draws + CASE WHEN v_draw THEN 1 ELSE 0 END,
      losses = losses + CASE
        WHEN NOT v_draw AND id <> v_winner_entry THEN 1 ELSE 0
      END
  WHERE id IN (v_m.team_a_id, v_m.team_b_id);

  SELECT count(*)::INTEGER INTO v_pending
  FROM public.tournament_matches
  WHERE tournament_id = v_m.tournament_id
    AND status <> 'completed';

  IF v_pending = 0 THEN
    SELECT team_id INTO v_champion
    FROM public.tournament_teams
    WHERE tournament_id = v_m.tournament_id
    ORDER BY
      points DESC,
      wins DESC,
      (played - wins - draws) ASC,
      joined_at ASC,
      id ASC
    LIMIT 1;

    IF v_champion IS NULL THEN RAISE EXCEPTION 'TOURNAMENT_CHAMPION_NOT_FOUND'; END IF;

    UPDATE public.tournaments
    SET status = 'completed',
        champion_team_id = v_champion,
        updated_at = now()
    WHERE id = v_m.tournament_id;
  END IF;

  RETURN jsonb_build_object(
    'ok', TRUE,
    'pending', v_pending,
    'teamAScore', v_score_a,
    'teamBScore', v_score_b,
    'isDraw', v_draw,
    'winningEntryId', v_winner_entry,
    'championTeamId', v_champion
  );
END;
$function$;
REVOKE ALL ON FUNCTION public.report_tournament_team_result(UUID, UUID, UUID, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.report_tournament_team_result(UUID, UUID, UUID, BOOLEAN) TO service_role;
COMMIT;
