-- Database integrity hardening: close client grants inherited by newly-created public objects.
-- Existing app access must be granted explicitly by the owning migration and protected by RLS.

-- 1) Remove privileges that bypass row-level security or allow schema-level interference.
REVOKE TRUNCATE, TRIGGER, REFERENCES
  ON ALL TABLES IN SCHEMA public
  FROM PUBLIC, anon, authenticated;

-- 2) This table is a server-side idempotency ledger. It intentionally has no client policies.
ALTER TABLE public.daily_pack_ad_claims ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public.daily_pack_ad_claims
  FROM PUBLIC, anon, authenticated;
GRANT ALL PRIVILEGES ON TABLE public.daily_pack_ad_claims TO service_role;

-- 3) Fail closed for future objects created by either migration owner.
-- Client-facing tables/RPCs must opt in with explicit GRANTs in their own migration.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE ALL ON SEQUENCES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon, authenticated;

ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public
  REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public
  REVOKE ALL ON SEQUENCES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public
  REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon, authenticated;

-- 4) Add only high-value FK indexes for live gameplay, user-scoped reads,
-- and account-deletion cascades. All target tables are small in the current
-- production snapshot; regular CREATE INDEX keeps this migration transactional.
CREATE INDEX IF NOT EXISTS idx_answer_submissions_user_id
  ON public.answer_submissions(user_id);
CREATE INDEX IF NOT EXISTS idx_ad_reward_pending_match_id
  ON public.ad_reward_pending(match_id);
CREATE INDEX IF NOT EXISTS idx_room_answers_room_id
  ON public.room_answers(room_id);
CREATE INDEX IF NOT EXISTS idx_room_answers_user_id
  ON public.room_answers(user_id);
CREATE INDEX IF NOT EXISTS idx_room_participants_user_id
  ON public.room_participants(user_id);
CREATE INDEX IF NOT EXISTS idx_match_invites_from_user
  ON public.match_invites(from_user);
CREATE INDEX IF NOT EXISTS idx_match_invites_to_user
  ON public.match_invites(to_user);
CREATE INDEX IF NOT EXISTS idx_lifeline_uses_match_id
  ON public.lifeline_uses(match_id);
CREATE INDEX IF NOT EXISTS idx_lifeline_uses_user_id
  ON public.lifeline_uses(user_id);
CREATE INDEX IF NOT EXISTS idx_team_members_user_id
  ON public.team_members(user_id);
CREATE INDEX IF NOT EXISTS idx_tournament_entries_user_id
  ON public.tournament_entries(user_id);
CREATE INDEX IF NOT EXISTS idx_purchase_receipts_user_id
  ON public.purchase_receipts(user_id);
CREATE INDEX IF NOT EXISTS idx_coin_purchase_receipts_user_id
  ON public.coin_purchase_receipts(user_id);
CREATE INDEX IF NOT EXISTS idx_solo_leaf_ad_boosts_user_id
  ON public.solo_leaf_ad_boosts(user_id);
CREATE INDEX IF NOT EXISTS idx_season_scores_user_id
  ON public.season_scores(user_id);

-- 5) Fail the migration if any public table is left without RLS.
DO $$
DECLARE
  v_unprotected integer;
BEGIN
  SELECT count(*) INTO v_unprotected
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relkind IN ('r', 'p')
    AND NOT c.relrowsecurity;

  IF v_unprotected <> 0 THEN
    RAISE EXCEPTION 'Database integrity gate failed: % public tables have RLS disabled', v_unprotected;
  END IF;
END;
$$;
