-- Privacy hardening: direct profile reads are owner-only.
-- Public leaderboard/overlay identity must use public_profiles or the allowlist RPC.
BEGIN;

DROP POLICY IF EXISTS profiles_select ON public.profiles;
DROP POLICY IF EXISTS profiles_select_public_basic ON public.profiles;
DROP POLICY IF EXISTS profiles_select_own ON public.profiles;

CREATE POLICY profiles_select_own
  ON public.profiles
  FOR SELECT
  TO authenticated
  USING ((select auth.uid()) = id);

REVOKE SELECT ON TABLE public.profiles FROM PUBLIC, anon, authenticated;

-- The client profile store needs only the signed-in user's own presentation/progress fields.
-- Service-role Edge Functions retain server-side access through service_role ownership/bypass.
GRANT SELECT (
  id,
  username,
  display_name,
  avatar_url,
  level,
  xp,
  xp_to_next,
  wins,
  losses,
  total_matches,
  coins,
  onboarding_done,
  is_owner,
  is_creator,
  creator_bio,
  created_at,
  updated_at
) ON TABLE public.profiles TO authenticated;

DO $view$
BEGIN
  IF to_regclass('public.public_profiles') IS NULL THEN
    EXECUTE $sql$
      CREATE VIEW public.public_profiles
      WITH (security_barrier = true)
      AS
      SELECT id, username, display_name, avatar_url, level, xp, xp_to_next,
             wins, losses, total_matches, created_at, is_creator, creator_bio
      FROM public.profiles
    $sql$;
  END IF;
END;
$view$;

-- Keep the intentionally limited public projection available for leaderboard/identity surfaces.
GRANT SELECT ON TABLE public.public_profiles TO anon, authenticated;

COMMIT;
