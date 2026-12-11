-- Batch APIs used by the tournament Edge Function to avoid N+1 reads/writes.
CREATE OR REPLACE FUNCTION public.list_tournaments_with_entry_counts()
RETURNS TABLE(tournament jsonb, entries_count bigint)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  WITH selected_tournaments AS (
    SELECT t.*
    FROM public.tournaments AS t
    WHERE t.status::text = ANY (ARRAY['registration', 'active', 'completed']::text[])
    ORDER BY t.starts_at DESC NULLS LAST, t.id
    LIMIT 20
  ), entry_counts AS (
    SELECT e.tournament_id, count(*)::BIGINT AS entries_count
    FROM public.tournament_entries AS e
    INNER JOIN selected_tournaments AS t ON t.id = e.tournament_id
    GROUP BY e.tournament_id
  )
  SELECT to_jsonb(t), COALESCE(c.entries_count, 0)::BIGINT
  FROM selected_tournaments AS t
  LEFT JOIN entry_counts AS c ON c.tournament_id = t.id
  ORDER BY t.starts_at DESC NULLS LAST, t.id;
$$;

CREATE OR REPLACE FUNCTION public.update_tournament_entry_seeds_batch(
  p_tournament_id uuid,
  p_seeds jsonb
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_expected INTEGER;
  v_updated INTEGER;
BEGIN
  IF jsonb_typeof(p_seeds) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'INVALID_SEED_PAYLOAD';
  END IF;

  SELECT count(*)::INTEGER INTO v_expected
  FROM jsonb_to_recordset(p_seeds) AS seed_rows(user_id UUID, seed INTEGER);

  IF v_expected = 0 THEN RETURN 0; END IF;

  IF EXISTS (
    SELECT 1 FROM jsonb_to_recordset(p_seeds) AS seed_rows(user_id UUID, seed INTEGER)
    WHERE user_id IS NULL OR seed IS NULL OR seed < 1
  ) THEN
    RAISE EXCEPTION 'INVALID_SEED_PAYLOAD';
  END IF;

  IF (SELECT count(DISTINCT user_id) FROM jsonb_to_recordset(p_seeds) AS seed_rows(user_id UUID, seed INTEGER)) <> v_expected
    OR (SELECT count(DISTINCT seed) FROM jsonb_to_recordset(p_seeds) AS seed_rows(user_id UUID, seed INTEGER)) <> v_expected THEN
    RAISE EXCEPTION 'DUPLICATE_TOURNAMENT_SEED';
  END IF;

  UPDATE public.tournament_entries AS entry
  SET seed = seed_rows.seed
  FROM jsonb_to_recordset(p_seeds) AS seed_rows(user_id UUID, seed INTEGER)
  WHERE entry.tournament_id = p_tournament_id
    AND entry.user_id = seed_rows.user_id;
  GET DIAGNOSTICS v_updated = ROW_COUNT;

  IF v_updated <> v_expected THEN
    RAISE EXCEPTION 'TOURNAMENT_SEED_COUNT_MISMATCH:%:%', v_expected, v_updated;
  END IF;

  RETURN v_updated;
END;
$$;

CREATE INDEX IF NOT EXISTS idx_tournament_entries_tid_points
  ON public.tournament_entries(tournament_id, points DESC, wins DESC);

CREATE INDEX IF NOT EXISTS idx_tournament_matches_tid_round_index
  ON public.tournament_matches(tournament_id, round_number, match_index, created_at);

CREATE INDEX IF NOT EXISTS idx_tournament_matches_tid_status_round
  ON public.tournament_matches(tournament_id, status, round_number);

REVOKE ALL ON FUNCTION public.list_tournaments_with_entry_counts() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.list_tournaments_with_entry_counts() TO service_role;
REVOKE ALL ON FUNCTION public.update_tournament_entry_seeds_batch(uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_tournament_entry_seeds_batch(uuid, jsonb) TO service_role;
