-- Repair: qualify profile counters to avoid PL/pgSQL OUT-parameter ambiguity.
-- Also keep direct matchmaking presence limited to public display fields.
BEGIN;

CREATE OR REPLACE FUNCTION public.recompute_profile_level(p_user_id UUID)
RETURNS TABLE(level INT, daily_challenges_completed INT, solo_leaves_completed INT)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_level INT;
  v_daily_completed INT;
  v_solo_completed INT;
BEGIN
  UPDATE public.profiles AS pr
  SET level = 1 + floor((GREATEST(0, pr.daily_challenges_completed) + GREATEST(0, pr.solo_leaves_completed)) / 5.0)::INT,
      xp_to_next = 100,
      updated_at = now()
  WHERE pr.id = p_user_id
  RETURNING pr.level, pr.daily_challenges_completed, pr.solo_leaves_completed
  INTO v_level, v_daily_completed, v_solo_completed;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  level := v_level;
  daily_challenges_completed := v_daily_completed;
  solo_leaves_completed := v_solo_completed;
  RETURN NEXT;
END;
$$;

CREATE OR REPLACE FUNCTION public.record_daily_progress(p_user_id UUID, p_increment INT DEFAULT 1)
RETURNS TABLE(level INT, daily_challenges_completed INT, solo_leaves_completed INT)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  UPDATE public.profiles AS pr
  SET daily_challenges_completed = pr.daily_challenges_completed + GREATEST(0, LEAST(p_increment, 1)),
      updated_at = now()
  WHERE pr.id = p_user_id;

  RETURN QUERY
  SELECT r.level, r.daily_challenges_completed, r.solo_leaves_completed
  FROM public.recompute_profile_level(p_user_id) AS r;
END;
$$;

-- The direct-player screen needs names and avatars only. Scores/levels are not presence data.
DROP FUNCTION IF EXISTS public.list_direct_players(UUID);
CREATE OR REPLACE FUNCTION public.list_direct_players(p_user_id UUID)
RETURNS TABLE(
  id UUID,
  display_name TEXT,
  avatar_url TEXT,
  last_seen_at TIMESTAMPTZ
)
LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT pr.id, pr.display_name, pr.avatar_url, pr.last_seen_at
  FROM public.profiles AS pr
  WHERE pr.id <> p_user_id
    AND pr.last_seen_at IS NOT NULL
    AND pr.last_seen_at >= now() - interval '2 minutes'
  ORDER BY pr.last_seen_at DESC
  LIMIT 50;
$$;

REVOKE ALL ON FUNCTION public.recompute_profile_level(UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.record_daily_progress(UUID, INT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.list_direct_players(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.recompute_profile_level(UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.record_daily_progress(UUID, INT) TO service_role;
GRANT EXECUTE ON FUNCTION public.list_direct_players(UUID) TO service_role;

COMMIT;
