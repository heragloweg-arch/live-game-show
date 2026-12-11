-- Serialize the transition from full registration to bracket generation.
-- The actual batch insert remains in the Edge Function, but only one request may claim it.

CREATE OR REPLACE FUNCTION public.claim_tournament_bracket_generation(p_tournament_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_t public.tournaments;
  v_count INT;
  v_matches INT;
BEGIN
  SELECT * INTO v_t FROM public.tournaments WHERE id = p_tournament_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'TOURNAMENT_NOT_FOUND'; END IF;

  SELECT count(*)::INT INTO v_count
  FROM public.tournament_entries
  WHERE tournament_id = p_tournament_id;

  SELECT count(*)::INT INTO v_matches
  FROM public.tournament_matches
  WHERE tournament_id = p_tournament_id;

  IF v_matches > 0 OR v_t.status <> 'registration' OR v_count < v_t.max_players THEN
    RETURN jsonb_build_object('claimed', false, 'entries', v_count, 'matches', v_matches, 'status', v_t.status::text);
  END IF;

  UPDATE public.tournaments
  SET status = 'active', updated_at = now()
  WHERE id = p_tournament_id AND status = 'registration';

  RETURN jsonb_build_object('claimed', true, 'entries', v_count, 'matches', 0, 'status', 'active');
END;
$$;

REVOKE ALL ON FUNCTION public.claim_tournament_bracket_generation(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_tournament_bracket_generation(UUID) TO service_role;

-- Roll back a failed bracket build only when no match has started. This lets a later
-- join retry the claim instead of leaving an active tournament with an empty bracket.
CREATE OR REPLACE FUNCTION public.release_tournament_bracket_generation(p_tournament_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_deleted INT := 0;
BEGIN
  PERFORM 1 FROM public.tournaments WHERE id = p_tournament_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'TOURNAMENT_NOT_FOUND'; END IF;

  PERFORM 1
  FROM public.tournament_matches
  WHERE tournament_id = p_tournament_id
  ORDER BY id
  FOR UPDATE;

  IF EXISTS (
    SELECT 1
    FROM public.tournament_matches
    WHERE tournament_id = p_tournament_id
      AND (match_id IS NOT NULL OR status NOT IN ('pending', 'completed'))
  ) THEN
    RETURN jsonb_build_object('released', false, 'reason', 'MATCH_ALREADY_STARTED');
  END IF;

  DELETE FROM public.tournament_matches WHERE tournament_id = p_tournament_id;
  GET DIAGNOSTICS v_deleted = ROW_COUNT;

  UPDATE public.tournaments
  SET status = 'registration', updated_at = now()
  WHERE id = p_tournament_id AND status = 'active';

  RETURN jsonb_build_object('released', true, 'deleted_matches', v_deleted);
END;
$$;

REVOKE ALL ON FUNCTION public.release_tournament_bracket_generation(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.release_tournament_bracket_generation(UUID) TO service_role;
