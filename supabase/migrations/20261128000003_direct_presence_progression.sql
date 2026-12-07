-- Direct presence, server-authoritative progression counters, and invite responses.
-- No private profile fields are exposed by the player-list RPC.
BEGIN;

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS daily_challenges_completed INT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS solo_leaves_completed INT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ;

ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_daily_challenges_completed_check,
  DROP CONSTRAINT IF EXISTS profiles_solo_leaves_completed_check;
ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_daily_challenges_completed_check CHECK (daily_challenges_completed >= 0),
  ADD CONSTRAINT profiles_solo_leaves_completed_check CHECK (solo_leaves_completed >= 0);
UPDATE public.profiles
SET level = 1 + floor((GREATEST(0, daily_challenges_completed) + GREATEST(0, solo_leaves_completed)) / 5.0)::INT,
    xp_to_next = 100,
    updated_at = now();
CREATE INDEX IF NOT EXISTS idx_profiles_last_seen_at ON public.profiles(last_seen_at DESC) WHERE last_seen_at IS NOT NULL;

DO $realtime$
BEGIN
  BEGIN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.match_invites;
  EXCEPTION WHEN duplicate_object THEN NULL;
  END;
END;
$realtime$;

-- Evolve the invite state without exposing a client-side write path.
ALTER TABLE public.match_invites DROP CONSTRAINT IF EXISTS match_invites_status_check;
ALTER TABLE public.match_invites
  ADD CONSTRAINT match_invites_status_check CHECK (status IN ('pending', 'accepted', 'rejected', 'expired', 'cancelled'));

CREATE OR REPLACE FUNCTION public.recompute_profile_level(p_user_id UUID)
RETURNS TABLE(level INT, daily_challenges_completed INT, solo_leaves_completed INT)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE v_level INT;
BEGIN
  UPDATE public.profiles
  SET level = 1 + floor((GREATEST(0, daily_challenges_completed) + GREATEST(0, solo_leaves_completed)) / 5.0)::INT,
      xp_to_next = 100,
      updated_at = now()
  WHERE id = p_user_id
  RETURNING profiles.level, profiles.daily_challenges_completed, profiles.solo_leaves_completed
  INTO v_level, daily_challenges_completed, solo_leaves_completed;
  IF NOT FOUND THEN RETURN; END IF;
  level := v_level;
  RETURN NEXT;
END;
$$;

CREATE OR REPLACE FUNCTION public.touch_player_presence(p_user_id UUID)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  UPDATE public.profiles SET last_seen_at = now(), updated_at = now() WHERE id = p_user_id;
END;
$$;

-- PostgreSQL cannot change a RETURNS TABLE row type with CREATE OR REPLACE.
-- Remove the legacy projection before installing the server-authoritative one.
DROP FUNCTION IF EXISTS public.list_direct_players(UUID);
CREATE OR REPLACE FUNCTION public.list_direct_players(p_user_id UUID)
RETURNS TABLE(
  id UUID,
  display_name TEXT,
  avatar_url TEXT,
  level INT,
  score INT,
  last_seen_at TIMESTAMPTZ
)
LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT p.id, p.display_name, p.avatar_url, p.level,
         (GREATEST(0, p.wins) * 100 + GREATEST(0, p.xp))::INT AS score,
         p.last_seen_at
  FROM public.profiles p
  WHERE p.id <> p_user_id
    AND p.last_seen_at IS NOT NULL
    AND p.last_seen_at >= now() - interval '2 minutes'
  ORDER BY score DESC, p.last_seen_at DESC
  LIMIT 50;
$$;

CREATE OR REPLACE FUNCTION public.record_daily_progress(p_user_id UUID, p_increment INT DEFAULT 1)
RETURNS TABLE(level INT, daily_challenges_completed INT, solo_leaves_completed INT)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  UPDATE public.profiles
  SET daily_challenges_completed = daily_challenges_completed + GREATEST(0, LEAST(p_increment, 1)),
      updated_at = now()
  WHERE id = p_user_id;
  RETURN QUERY SELECT * FROM public.recompute_profile_level(p_user_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.on_solo_leaf_completed()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  UPDATE public.profiles
  SET solo_leaves_completed = solo_leaves_completed + 1,
      updated_at = now()
  WHERE id = NEW.user_id;
  PERFORM public.recompute_profile_level(NEW.user_id);
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.on_daily_challenge_completed()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  UPDATE public.profiles
  SET daily_challenges_completed = daily_challenges_completed + 1,
      updated_at = now()
  WHERE id = NEW.user_id;
  PERFORM public.recompute_profile_level(NEW.user_id);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_solo_leaf_progression ON public.solo_journey_progress;
CREATE TRIGGER trg_solo_leaf_progression
AFTER INSERT ON public.solo_journey_progress
FOR EACH ROW EXECUTE FUNCTION public.on_solo_leaf_completed();

DROP TRIGGER IF EXISTS trg_daily_progression ON public.daily_completions;
CREATE TRIGGER trg_daily_progression
AFTER INSERT ON public.daily_completions
FOR EACH ROW EXECUTE FUNCTION public.on_daily_challenge_completed();

DROP TRIGGER IF EXISTS trg_daily_pack_progression ON public.daily_pack_completions;
CREATE TRIGGER trg_daily_pack_progression
AFTER INSERT ON public.daily_pack_completions
FOR EACH ROW EXECUTE FUNCTION public.on_daily_challenge_completed();

REVOKE ALL ON FUNCTION public.recompute_profile_level(UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.touch_player_presence(UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.list_direct_players(UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.record_daily_progress(UUID, INT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.on_solo_leaf_completed() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.on_daily_challenge_completed() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.recompute_profile_level(UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.touch_player_presence(UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.list_direct_players(UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.record_daily_progress(UUID, INT) TO service_role;

COMMIT;
