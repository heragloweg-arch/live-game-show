-- Competitive formats upgrade: bounded 1v1 tiebreak, 25-question team fixtures,
-- private vote reveal, 1..10 rosters, and XP-denominated tournament economy.
BEGIN;

-- A team can contain 1..10 players. All teams in one league remain equal-sized
-- so that the plurality vote has equal voting power on both sides.
ALTER TABLE public.teams DROP CONSTRAINT IF EXISTS teams_max_members_check;
ALTER TABLE public.teams ADD CONSTRAINT teams_max_members_check CHECK (max_members BETWEEN 1 AND 10);
ALTER TABLE public.team_match_queue DROP CONSTRAINT IF EXISTS team_match_queue_team_size_check;
ALTER TABLE public.team_match_queue ADD CONSTRAINT team_match_queue_team_size_check CHECK (team_size BETWEEN 1 AND 10);
ALTER TABLE public.team_pickup_queue DROP CONSTRAINT IF EXISTS team_pickup_queue_desired_size_check;
ALTER TABLE public.team_pickup_queue ADD CONSTRAINT team_pickup_queue_desired_size_check CHECK (desired_size BETWEEN 1 AND 10);
ALTER TABLE public.tournament_teams DROP CONSTRAINT IF EXISTS tournament_teams_member_count_check;
ALTER TABLE public.tournament_teams ADD CONSTRAINT tournament_teams_member_count_check CHECK (member_count BETWEEN 1 AND 10);

ALTER TABLE public.tournaments
  ADD COLUMN IF NOT EXISTS entry_xp INTEGER NOT NULL DEFAULT 500 CHECK (entry_xp >= 0),
  ADD COLUMN IF NOT EXISTS team_reward_xp INTEGER NOT NULL DEFAULT 3000 CHECK (team_reward_xp BETWEEN 0 AND 3000);

UPDATE public.tournaments
SET entry_xp = GREATEST(COALESCE(entry_coins, 500), 0),
    team_reward_xp = 3000,
    rounds_total = 25,
    updated_at = now()
WHERE competition_mode = 'team_league';

-- One row per side and closed question. The detailed breakdown is not exposed
-- to clients until the server closes the round.
CREATE TABLE IF NOT EXISTS public.team_round_results (
  round_id UUID NOT NULL REFERENCES public.rounds(id) ON DELETE CASCADE,
  match_id UUID NOT NULL REFERENCES public.matches(id) ON DELETE CASCADE,
  side TEXT NOT NULL CHECK (side IN ('team_a', 'team_b')),
  winning_answer TEXT,
  winning_vote_count INTEGER NOT NULL DEFAULT 0 CHECK (winning_vote_count >= 0),
  is_tied BOOLEAN NOT NULL DEFAULT FALSE,
  is_correct BOOLEAN NOT NULL DEFAULT FALSE,
  vote_breakdown JSONB NOT NULL DEFAULT '[]'::JSONB,
  settled_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (round_id, side)
);
CREATE INDEX IF NOT EXISTS idx_team_round_results_match
  ON public.team_round_results(match_id, round_id);
ALTER TABLE public.team_round_results ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.team_round_results FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.team_round_results TO service_role;

-- The idempotency boundary for XP entries, tournament prizes and per-answer XP.
CREATE UNIQUE INDEX IF NOT EXISTS uq_xp_competitive_reference
  ON public.xp_events(user_id, source, reference_id)
  WHERE source IN ('team_tournament_entry', 'team_tournament_prize', 'direct_match_answer');

-- Expand all existing lifecycle RPC guards without replacing their transaction
-- semantics, lock ordering, authorization or roster snapshots.
DO $upgrade_team_limits$
DECLARE
  v_def TEXT;
  v_new TEXT;
  v_sig REGPROCEDURE;
BEGIN
  FOREACH v_sig IN ARRAY ARRAY[
    'public.create_team_atomic(uuid,text,integer)'::REGPROCEDURE,
    'public.set_team_capacity_atomic(uuid,integer)'::REGPROCEDURE
  ] LOOP
    v_def := pg_get_functiondef(v_sig);
    v_new := replace(v_def, 'p_max_members > 5', 'p_max_members > 10');
    IF v_new = v_def THEN RAISE EXCEPTION 'TEAM_CAPACITY_PATCH_NOT_APPLIED: %', v_sig; END IF;
    EXECUTE v_new;
  END LOOP;

  v_sig := 'public.join_team_pickup_atomic(uuid,integer,text)'::REGPROCEDURE;
  v_def := pg_get_functiondef(v_sig);
  v_new := replace(v_def, 'p_desired_size > 5', 'p_desired_size > 10');
  IF v_new = v_def THEN RAISE EXCEPTION 'TEAM_PICKUP_CAPACITY_PATCH_NOT_APPLIED'; END IF;
  EXECUTE v_new;

  v_sig := 'public.queue_team_match_atomic(uuid,uuid,text)'::REGPROCEDURE;
  v_def := pg_get_functiondef(v_sig);
  v_new := replace(v_def, 'v_size > 5', 'v_size > 10');
  v_new := replace(v_new, 'v_opponent_size > 5', 'v_opponent_size > 10');
  IF v_new = v_def THEN RAISE EXCEPTION 'TEAM_MATCH_CAPACITY_PATCH_NOT_APPLIED'; END IF;
  EXECUTE v_new;

  v_sig := 'public.generate_team_round_robin(uuid)'::REGPROCEDURE;
  v_def := pg_get_functiondef(v_sig);
  v_new := replace(v_def, 'entry.member_count > 5', 'entry.member_count > 10');
  IF v_new = v_def THEN RAISE EXCEPTION 'TEAM_LEAGUE_CAPACITY_PATCH_NOT_APPLIED'; END IF;
  EXECUTE v_new;
END;
$upgrade_team_limits$;

-- Tournament registration now debits XP from every roster member atomically.
-- The roster is snapshotted once; retries never debit a second time.
CREATE OR REPLACE FUNCTION public.join_tournament_team_atomic(
  p_tournament_id UUID,
  p_team_id UUID,
  p_user_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_tournament public.tournaments%ROWTYPE;
  v_team public.teams%ROWTYPE;
  v_entry public.tournament_teams%ROWTYPE;
  v_count INTEGER;
  v_members INTEGER;
  v_member RECORD;
  v_profile public.profiles%ROWTYPE;
  v_new_xp INTEGER;
  v_entry_xp INTEGER;
BEGIN
  IF p_tournament_id IS NULL OR p_team_id IS NULL OR p_user_id IS NULL THEN
    RAISE EXCEPTION 'TEAM_TOURNAMENT_ARGUMENT_REQUIRED';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('qaddaha:team-membership', 0));

  SELECT * INTO v_tournament FROM public.tournaments
  WHERE id = p_tournament_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'TOURNAMENT_NOT_FOUND'; END IF;
  IF v_tournament.competition_mode <> 'team_league' THEN RAISE EXCEPTION 'NOT_TEAM_TOURNAMENT'; END IF;
  IF v_tournament.status <> 'registration' THEN RAISE EXCEPTION 'REGISTRATION_CLOSED'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.team_members
    WHERE team_id = p_team_id AND user_id = p_user_id AND role = 'owner'
  ) THEN RAISE EXCEPTION 'TEAM_OWNER_REQUIRED'; END IF;

  SELECT * INTO v_team FROM public.teams WHERE id = p_team_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'TEAM_NOT_FOUND'; END IF;
  SELECT count(*)::INTEGER INTO v_members FROM public.team_members WHERE team_id = p_team_id;
  IF v_members < 1 OR v_members > 10 OR v_members > v_team.max_members THEN
    RAISE EXCEPTION 'TEAM_SIZE_INVALID';
  END IF;

  SELECT * INTO v_entry FROM public.tournament_teams
  WHERE tournament_id = p_tournament_id AND team_id = p_team_id;
  IF FOUND THEN
    RETURN jsonb_build_object('ok', TRUE, 'alreadyJoined', TRUE,
      'tournamentTeamId', v_entry.id, 'memberCount', v_entry.member_count);
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.tournament_teams
    WHERE tournament_id = p_tournament_id AND member_count <> v_members
  ) THEN RAISE EXCEPTION 'TEAM_SIZE_MISMATCH'; END IF;

  SELECT count(*)::INTEGER INTO v_count
  FROM public.tournament_teams WHERE tournament_id = p_tournament_id;
  IF v_count >= v_tournament.max_players THEN RAISE EXCEPTION 'TOURNAMENT_FULL'; END IF;

  v_entry_xp := GREATEST(COALESCE(v_tournament.entry_xp, 500), 0);

  -- Lock and validate every member in stable order before writing any debit.
  FOR v_member IN
    SELECT member.user_id
    FROM public.team_members member
    WHERE member.team_id = p_team_id
    ORDER BY member.user_id
  LOOP
    SELECT * INTO v_profile FROM public.profiles
    WHERE id = v_member.user_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'TEAM_MEMBER_PROFILE_NOT_FOUND'; END IF;
    IF COALESCE(v_profile.xp, 0) < v_entry_xp THEN
      RAISE EXCEPTION 'INSUFFICIENT_XP';
    END IF;
  END LOOP;

  INSERT INTO public.tournament_teams(tournament_id, team_id, name, member_count)
  VALUES (p_tournament_id, p_team_id, v_team.name, v_members)
  RETURNING * INTO v_entry;

  FOR v_member IN
    SELECT member.user_id, profile.display_name, profile.avatar_url
    FROM public.team_members member
    JOIN public.profiles profile ON profile.id = member.user_id
    WHERE member.team_id = p_team_id
    ORDER BY member.user_id
  LOOP
    UPDATE public.profiles
    SET xp = xp - v_entry_xp, updated_at = now()
    WHERE id = v_member.user_id
    RETURNING xp INTO v_new_xp;

    INSERT INTO public.tournament_team_members(
      tournament_team_id, user_id, display_name, avatar_url
    ) VALUES (
      v_entry.id, v_member.user_id,
      COALESCE(v_member.display_name, 'لاعب'), v_member.avatar_url
    );

    IF v_entry_xp > 0 THEN
      INSERT INTO public.xp_events(user_id, source, amount, type, reference_id)
      VALUES (
        v_member.user_id, 'team_tournament_entry', -v_entry_xp,
        'team_tournament_entry',
        p_tournament_id::TEXT || ':team:' || p_team_id::TEXT || ':member:' || v_member.user_id::TEXT
      );
    END IF;
  END LOOP;

  RETURN jsonb_build_object('ok', TRUE, 'alreadyJoined', FALSE,
    'tournamentTeamId', v_entry.id, 'memberCount', v_members,
    'entryXp', v_entry_xp);
END;
$function$;

-- Award the configured XP to each champion snapshot member, exactly once.
CREATE OR REPLACE FUNCTION public.distribute_team_tournament_prizes(p_tournament_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_t public.tournaments%ROWTYPE;
  v_entry public.tournament_teams%ROWTYPE;
  v_members INTEGER;
  v_reward INTEGER;
  v_total_paid INTEGER := 0;
  v_new_xp INTEGER;
  v_event_id UUID;
  m RECORD;
  paid JSONB := '[]'::JSONB;
BEGIN
  SELECT * INTO v_t FROM public.tournaments
  WHERE id = p_tournament_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'TOURNAMENT_NOT_FOUND'; END IF;
  IF v_t.competition_mode <> 'team_league' THEN RAISE EXCEPTION 'NOT_TEAM_TOURNAMENT'; END IF;
  IF v_t.prizes_distributed THEN
    RETURN jsonb_build_object('ok', TRUE, 'already', TRUE, 'rewardPerMemberXp', v_t.team_reward_xp);
  END IF;
  IF v_t.status <> 'completed' OR v_t.champion_team_id IS NULL THEN
    RAISE EXCEPTION 'TOURNAMENT_NOT_COMPLETED';
  END IF;

  SELECT * INTO v_entry FROM public.tournament_teams
  WHERE team_id = v_t.champion_team_id AND tournament_id = p_tournament_id
  FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'CHAMPION_TEAM_NOT_IN_TOURNAMENT'; END IF;

  SELECT count(*)::INTEGER INTO v_members
  FROM public.tournament_team_members
  WHERE tournament_team_id = v_entry.id;
  IF v_members < 1 OR v_members <> v_entry.member_count THEN
    RAISE EXCEPTION 'CHAMPION_TEAM_ROSTER_INVALID';
  END IF;

  v_reward := GREATEST(COALESCE(v_t.team_reward_xp, 3000), 0);
  FOR m IN
    SELECT user_id FROM public.tournament_team_members
    WHERE tournament_team_id = v_entry.id ORDER BY user_id
  LOOP
    INSERT INTO public.xp_events(user_id, source, amount, type, reference_id)
    VALUES (
      m.user_id, 'team_tournament_prize', v_reward, 'team_tournament_prize',
      p_tournament_id::TEXT || ':team:' || v_entry.id::TEXT || ':member:' || m.user_id::TEXT
    )
    ON CONFLICT DO NOTHING
    RETURNING id INTO v_event_id;

    IF v_event_id IS NOT NULL THEN
      UPDATE public.profiles
      SET xp = COALESCE(xp, 0) + v_reward, updated_at = now()
      WHERE id = m.user_id
      RETURNING xp INTO v_new_xp;
      IF NOT FOUND THEN RAISE EXCEPTION 'CHAMPION_MEMBER_PROFILE_NOT_FOUND'; END IF;
      v_total_paid := v_total_paid + v_reward;
      paid := paid || jsonb_build_object(
        'userId', m.user_id, 'amountXp', v_reward, 'balanceXp', v_new_xp, 'team', TRUE
      );
    END IF;
    v_event_id := NULL;
  END LOOP;

  UPDATE public.tournaments
  SET prizes_distributed = TRUE, settled_at = now(), updated_at = now()
  WHERE id = p_tournament_id;

  RETURN jsonb_build_object(
    'ok', TRUE, 'paid', paid, 'rewardPerMemberXp', v_reward,
    'members', v_members, 'totalPaidXp', v_total_paid
  );
END;
$function$;

-- Close-time plurality aggregation. Each side earns one question point only if
-- one answer has the highest vote count and that answer is server-validated correct.
CREATE OR REPLACE FUNCTION private.capture_team_round_votes()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private, pg_temp
AS $function$
DECLARE
  v_mode TEXT;
  v_side TEXT;
  v_breakdown JSONB;
  v_top_count INTEGER;
  v_top_answers INTEGER;
  v_winning_answer TEXT;
  v_is_correct BOOLEAN;
  v_result_id UUID;
BEGIN
  IF OLD.status = 'finished' OR NEW.status <> 'finished' THEN RETURN NEW; END IF;

  SELECT mode::TEXT INTO v_mode FROM public.matches WHERE id = NEW.match_id;
  IF v_mode <> 'team' THEN RETURN NEW; END IF;

  FOREACH v_side IN ARRAY ARRAY['team_a', 'team_b'] LOOP
    SELECT COALESCE(max(votes), 0), count(*) FILTER (WHERE votes = max_votes)
    INTO v_top_count, v_top_answers
    FROM (
      SELECT count(*)::INTEGER AS votes,
             max(count(*)::INTEGER) OVER () AS max_votes
      FROM public.answer_submissions submission
      JOIN public.match_participants participant
        ON participant.match_id = submission.match_id
       AND participant.user_id = submission.user_id
      WHERE submission.round_id = NEW.id
        AND participant.side::TEXT = v_side
        AND submission.outcome::TEXT IN ('correct', 'wrong')
      GROUP BY submission.normalized_answer
    ) counts;

    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'answer', grouped.answer,
          'normalizedAnswer', grouped.normalized_answer,
          'votes', grouped.votes,
          'correct', grouped.is_correct,
          'members', grouped.members
        ) ORDER BY grouped.votes DESC, grouped.normalized_answer
      ), '[]'::JSONB
    )
    INTO v_breakdown
    FROM (
      SELECT
        min(submission.answer) AS answer,
        submission.normalized_answer,
        count(*)::INTEGER AS votes,
        bool_or(submission.outcome::TEXT = 'correct') AS is_correct,
        jsonb_agg(
          jsonb_build_object(
            'userId', participant.user_id,
            'name', participant.username,
            'answer', submission.answer
          ) ORDER BY participant.username, participant.user_id
        ) AS members
      FROM public.answer_submissions submission
      JOIN public.match_participants participant
        ON participant.match_id = submission.match_id
       AND participant.user_id = submission.user_id
      WHERE submission.round_id = NEW.id
        AND participant.side::TEXT = v_side
        AND submission.outcome::TEXT IN ('correct', 'wrong')
      GROUP BY submission.normalized_answer
    ) grouped;

    v_winning_answer := NULL;
    v_is_correct := FALSE;
    IF v_top_count > 0 AND v_top_answers = 1 THEN
      SELECT submission.normalized_answer,
             bool_or(submission.outcome::TEXT = 'correct')
      INTO v_winning_answer, v_is_correct
      FROM public.answer_submissions submission
      JOIN public.match_participants participant
        ON participant.match_id = submission.match_id
       AND participant.user_id = submission.user_id
      WHERE submission.round_id = NEW.id
        AND participant.side::TEXT = v_side
        AND submission.outcome::TEXT IN ('correct', 'wrong')
      GROUP BY submission.normalized_answer
      ORDER BY count(*) DESC, submission.normalized_answer
      LIMIT 1;
    END IF;

    v_result_id := NULL;
    INSERT INTO public.team_round_results(
      round_id, match_id, side, winning_answer, winning_vote_count,
      is_tied, is_correct, vote_breakdown
    ) VALUES (
      NEW.id, NEW.match_id, v_side, v_winning_answer, v_top_count,
      (v_top_count > 0 AND v_top_answers > 1), COALESCE(v_is_correct, FALSE),
      COALESCE(v_breakdown, '[]'::JSONB)
    )
    ON CONFLICT (round_id, side) DO NOTHING
    RETURNING round_id INTO v_result_id;

    IF v_result_id IS NOT NULL AND COALESCE(v_is_correct, FALSE) AND v_top_answers = 1 THEN
      UPDATE public.match_participants participant
      SET score = COALESCE(participant.score, 0) + 1
      WHERE participant.id = (
        SELECT anchor.id
        FROM public.match_participants anchor
        WHERE anchor.match_id = NEW.match_id
          AND anchor.side::TEXT = v_side
          AND anchor.user_id IS NOT NULL
        ORDER BY anchor.user_id
        LIMIT 1
      );
    END IF;
  END LOOP;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_capture_team_round_votes ON public.rounds;
CREATE TRIGGER trg_capture_team_round_votes
AFTER UPDATE OF status ON public.rounds
FOR EACH ROW
WHEN (OLD.status IS DISTINCT FROM NEW.status AND NEW.status = 'finished')
EXECUTE FUNCTION private.capture_team_round_votes();

-- Keep individual submissions as private votes in team mode; only the close-time
-- aggregation increments the team score. Direct and solo scoring remain unchanged.
DO $patch_submit_answer$
DECLARE
  v_def TEXT;
  v_new TEXT;
  v_old TEXT := $old$
  UPDATE public.match_participants AS mp
  SET score = COALESCE(mp.score, 0) + v_points + v_bonus
  WHERE mp.match_id = p_match_id AND mp.user_id = p_user_id AND COALESCE(mp.is_ai, false) = false;
$old$;
  v_replacement TEXT := $replacement$
  IF v_match.mode::TEXT <> 'team' THEN
    UPDATE public.match_participants AS mp
    SET score = COALESCE(mp.score, 0) + v_points + v_bonus
    WHERE mp.match_id = p_match_id AND mp.user_id = p_user_id AND COALESCE(mp.is_ai, false) = false;
  END IF;
$replacement$;
BEGIN
  v_def := pg_get_functiondef('public.submit_answer_atomic(text,uuid,uuid,uuid,text,text,text,integer,integer,integer,timestamp with time zone)'::REGPROCEDURE);
  v_new := replace(v_def, v_old, v_replacement);
  IF v_new = v_def THEN RAISE EXCEPTION 'TEAM_ANSWER_SCORE_PATCH_NOT_APPLIED'; END IF;
  EXECUTE v_new;
END;
$patch_submit_answer$;

-- Enforce 15 seconds from the server for both competitive modes, irrespective
-- of client timers or per-question content defaults.
DO $patch_round_timer$
DECLARE v_def TEXT; v_new TEXT;
BEGIN
  v_def := pg_get_functiondef('public.atomic_start_round(uuid,integer)'::REGPROCEDURE);
  v_new := replace(
    v_def,
    'v_limit := COALESCE(v_round.time_limit_ms, 15000);',
    'v_limit := CASE WHEN EXISTS (SELECT 1 FROM public.matches WHERE id = p_match_id AND mode::TEXT IN (''1v1'', ''team'')) THEN 15000 ELSE COALESCE(v_round.time_limit_ms, 15000) END;'
  );
  IF v_new = v_def THEN RAISE EXCEPTION 'COMPETITIVE_TIMER_PATCH_NOT_APPLIED'; END IF;
  EXECUTE v_new;
END;
$patch_round_timer$;

-- Direct match: three five-question groups, then one and only one five-question
-- tiebreak group. If still tied after question 20, the match settles as a draw.
CREATE OR REPLACE FUNCTION public.prepare_1v1_tiebreak_atomic(
  p_match_id UUID,
  p_expected_round INTEGER
)
RETURNS TABLE(created BOOLEAN, code TEXT, current_round INTEGER, total_rounds INTEGER)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_match public.matches%ROWTYPE;
  v_round public.rounds%ROWTYPE;
  v_submissions INTEGER;
  v_humans INTEGER;
  v_a UUID;
  v_b UUID;
  v_a_points BIGINT;
  v_b_points BIGINT;
  v_challenges UUID[];
  v_now TIMESTAMPTZ := clock_timestamp();
BEGIN
  IF p_match_id IS NULL OR p_expected_round IS DISTINCT FROM 15 THEN
    RETURN QUERY SELECT FALSE, 'NOT_APPLICABLE', NULL::INTEGER, NULL::INTEGER;
    RETURN;
  END IF;

  SELECT * INTO v_match FROM public.matches WHERE id = p_match_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT FALSE, 'MATCH_NOT_FOUND', NULL::INTEGER, NULL::INTEGER;
    RETURN;
  END IF;
  IF v_match.mode::TEXT <> '1v1' OR v_match.current_round <> 15 OR v_match.total_rounds <> 15 THEN
    RETURN QUERY SELECT FALSE, 'NOT_APPLICABLE', v_match.current_round, v_match.total_rounds;
    RETURN;
  END IF;

  SELECT user_id INTO v_a FROM public.match_participants
  WHERE match_id = p_match_id AND user_id IS NOT NULL AND COALESCE(is_ai, FALSE) = FALSE
  ORDER BY user_id LIMIT 1;
  SELECT user_id INTO v_b FROM public.match_participants
  WHERE match_id = p_match_id AND user_id IS NOT NULL AND user_id <> v_a AND COALESCE(is_ai, FALSE) = FALSE
  ORDER BY user_id LIMIT 1;
  IF v_a IS NULL OR v_b IS NULL THEN
    RETURN QUERY SELECT FALSE, 'INVALID_PARTICIPANTS', v_match.current_round, v_match.total_rounds;
    RETURN;
  END IF;

  SELECT * INTO v_round FROM public.rounds
  WHERE match_id = p_match_id AND round_number = 15 FOR UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT FALSE, 'ROUND_NOT_FOUND', v_match.current_round, v_match.total_rounds;
    RETURN;
  END IF;

  SELECT count(*)::INTEGER INTO v_humans FROM public.match_participants
  WHERE match_id = p_match_id AND user_id IS NOT NULL AND COALESCE(is_ai, FALSE) = FALSE;
  SELECT count(DISTINCT user_id)::INTEGER INTO v_submissions FROM public.answer_submissions
  WHERE round_id = v_round.id AND user_id IN (v_a, v_b);
  IF (v_round.server_end_at IS NULL OR v_round.server_end_at > v_now) AND v_submissions < v_humans THEN
    RETURN QUERY SELECT FALSE, 'ROUND_NOT_READY', v_match.current_round, v_match.total_rounds;
    RETURN;
  END IF;

  SELECT COALESCE(sum(points + bonus), 0) INTO v_a_points
  FROM public.answer_submissions WHERE match_id = p_match_id AND user_id = v_a AND round_id IN (
    SELECT id FROM public.rounds WHERE match_id = p_match_id AND round_number BETWEEN 1 AND 15
  );
  SELECT COALESCE(sum(points + bonus), 0) INTO v_b_points
  FROM public.answer_submissions WHERE match_id = p_match_id AND user_id = v_b AND round_id IN (
    SELECT id FROM public.rounds WHERE match_id = p_match_id AND round_number BETWEEN 1 AND 15
  );
  IF v_a_points <> v_b_points THEN
    RETURN QUERY SELECT FALSE, 'NO_TIE', v_match.current_round, v_match.total_rounds;
    RETURN;
  END IF;

  SELECT array_agg(candidate.id ORDER BY candidate.pick_order)
  INTO v_challenges
  FROM (
    SELECT prompt_rows.id, row_number() OVER (ORDER BY random()) AS pick_order
    FROM (
      SELECT DISTINCT ON (
        lower(regexp_replace(btrim(challenge.prompt), '[[:space:][:punct:]]+', '', 'g'))
      ) challenge.id
      FROM public.challenges challenge
      WHERE challenge.active = TRUE AND challenge.qa_status = 'approved'
        AND challenge.difficulty = COALESCE(v_match.difficulty, 'normal'::public.difficulty_level)
        AND (
          EXISTS (SELECT 1 FROM public.challenge_answers answer WHERE answer.challenge_id = challenge.id)
          OR EXISTS (
            SELECT 1 FROM public.challenge_choices choice
            WHERE choice.challenge_id = challenge.id
            GROUP BY choice.challenge_id
            HAVING count(*) >= 2 AND bool_or(choice.is_correct = TRUE)
          )
          OR (
            challenge.letter_pool IS NOT NULL
            AND cardinality(challenge.letter_pool) > 0
            AND challenge.max_length IS NOT NULL
            AND challenge.max_length BETWEEN 1 AND cardinality(challenge.letter_pool)
          )
        )
        AND NOT EXISTS (
          SELECT 1 FROM public.rounds used
          JOIN public.challenges prior ON prior.id = used.challenge_id
          WHERE used.match_id = p_match_id
            AND lower(regexp_replace(btrim(prior.prompt), '[[:space:][:punct:]]+', '', 'g')) =
                lower(regexp_replace(btrim(challenge.prompt), '[[:space:][:punct:]]+', '', 'g'))
        )
      ORDER BY lower(regexp_replace(btrim(challenge.prompt), '[[:space:][:punct:]]+', '', 'g')), random()
    ) prompt_rows
  ) candidate
  WHERE candidate.pick_order <= 5;

  IF COALESCE(cardinality(v_challenges), 0) <> 5 THEN
    RETURN QUERY SELECT FALSE, 'TIEBREAK_CONTENT_UNAVAILABLE', v_match.current_round, v_match.total_rounds;
    RETURN;
  END IF;

  UPDATE public.rounds SET status = 'finished', sequence = sequence + 1 WHERE id = v_round.id;
  INSERT INTO public.rounds(match_id, round_number, challenge_id, status, sequence)
  SELECT p_match_id, 15 + slot, v_challenges[slot], 'pending', 0
  FROM generate_series(1, 5) AS slots(slot);
  UPDATE public.matches
  SET current_round = 16, total_rounds = 20, status = 'ROUND_STARTING',
      sequence = sequence + 1, server_now = v_now
  WHERE id = p_match_id;

  RETURN QUERY SELECT TRUE, 'TIEBREAK_CREATED', 16, 20;
END;
$function$;

REVOKE ALL ON FUNCTION public.prepare_1v1_tiebreak_atomic(UUID, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prepare_1v1_tiebreak_atomic(UUID, INTEGER) TO service_role;

-- Keep match settlement's existing coin rewards and statistics, but move XP for
-- 1v1 to the per-correct-answer ledger and team-league XP to the final champion prize.
DO $patch_settlement_xp$
DECLARE v_def TEXT; v_new TEXT;
BEGIN
  v_def := pg_get_functiondef('public.settle_match(uuid)'::REGPROCEDURE);
  v_new := replace(
    v_def,
    'v_xp := CASE WHEN v_draw THEN 30 WHEN v_won THEN 50 ELSE 20 END;',
    'v_xp := CASE WHEN m.mode::TEXT = ''1v1'' OR (m.mode::TEXT = ''team'' AND EXISTS (SELECT 1 FROM public.tournament_matches WHERE match_id = p_match_id)) THEN 0 WHEN v_draw THEN 30 WHEN v_won THEN 50 ELSE 20 END;'
  );
  IF v_new = v_def THEN RAISE EXCEPTION 'COMPETITIVE_SETTLEMENT_XP_PATCH_NOT_APPLIED'; END IF;
  EXECUTE v_new;
END;
$patch_settlement_xp$;

-- One XP award per correct direct-match answer. The answer row and XP event share
-- the same transaction; retries cannot award twice.
CREATE OR REPLACE FUNCTION private.award_direct_match_answer_xp()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private, pg_temp
AS $function$
DECLARE
  v_mode TEXT;
  v_event UUID;
BEGIN
  IF NEW.outcome::TEXT <> 'correct' THEN RETURN NEW; END IF;
  SELECT mode::TEXT INTO v_mode FROM public.matches WHERE id = NEW.match_id;
  IF v_mode <> '1v1' THEN RETURN NEW; END IF;

  INSERT INTO public.xp_events(user_id, source, amount, match_id, type, reference_id)
  VALUES (
    NEW.user_id, 'direct_match_answer', 10, NEW.match_id,
    'direct_match_answer', NEW.match_id::TEXT || ':' || NEW.round_id::TEXT || ':' || NEW.user_id::TEXT
  )
  ON CONFLICT DO NOTHING
  RETURNING id INTO v_event;

  IF v_event IS NOT NULL THEN
    UPDATE public.profiles SET xp = COALESCE(xp, 0) + 10, updated_at = now()
    WHERE id = NEW.user_id;
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_award_direct_match_answer_xp ON public.answer_submissions;
CREATE TRIGGER trg_award_direct_match_answer_xp
AFTER INSERT ON public.answer_submissions
FOR EACH ROW EXECUTE FUNCTION private.award_direct_match_answer_xp();

-- Upgrade existing team tournament fixtures to 25 questions and support ten-player rosters.
DO $patch_team_tournament_match$
DECLARE v_def TEXT; v_new TEXT;
BEGIN
  v_def := pg_get_functiondef('public.start_tournament_team_match(uuid,uuid)'::REGPROCEDURE);
  v_new := replace(v_def, 'v_team_size > 5', 'v_team_size > 10');
  v_new := replace(v_new, 'LIMIT 10', 'LIMIT 25');
  v_new := replace(v_new, 'cardinality(v_challenges), 0) <> 10', 'cardinality(v_challenges), 0) <> 25');
  v_new := replace(v_new, '1, 10, 1,', '1, 25, 1,');
  v_new := replace(v_new, 'generate_series(1, 10)', 'generate_series(1, 25)');
  v_new := replace(v_new, '''totalRounds'', 10', '''totalRounds'', 25');
  IF v_new = v_def OR position('generate_series(1, 25)' IN v_new) = 0 THEN
    RAISE EXCEPTION 'TEAM_TOURNAMENT_25_QUESTION_PATCH_NOT_APPLIED';
  END IF;
  EXECUTE v_new;
END;
$patch_team_tournament_match$;


-- Update the existing 1v1 matchmaking and invitation RPCs to provision 15
-- questions. The separate tiebreak RPC creates the only permitted five more.
DO $patch_direct_match_packs$
DECLARE v_sig REGPROCEDURE; v_def TEXT; v_new TEXT;
BEGIN
  FOREACH v_sig IN ARRAY ARRAY[
    'public.join_matchmaking_atomic(uuid,text,text)'::REGPROCEDURE,
    'public.create_matchmaking_ai_fallback_atomic(uuid,text)'::REGPROCEDURE
  ] LOOP
    v_def := pg_get_functiondef(v_sig);
    v_new := replace(v_def, 'LIMIT 25', 'LIMIT 15');
    v_new := replace(v_new, '<> 25', '<> 15');
    v_new := replace(v_new, '1, 25, 1,', '1, 15, 1,');
    v_new := replace(v_new, 'generate_series(1, 25)', 'generate_series(1, 15)');
    IF v_new = v_def OR position('generate_series(1, 15)' IN v_new) = 0 THEN
      RAISE EXCEPTION 'DIRECT_MATCH_PACK_PATCH_NOT_APPLIED: %', v_sig;
    END IF;
    EXECUTE v_new;
  END LOOP;

  v_sig := 'public.accept_match_invite_atomic(uuid,text)'::REGPROCEDURE;
  v_def := pg_get_functiondef(v_sig);
  v_new := replace(v_def, '1..25 LOOP', '1..15 LOOP');
  v_new := replace(v_new, '1,25,1,', '1,15,1,');
  v_new := replace(v_new, 'generate_series(1,25)', 'generate_series(1,15)');
  IF v_new = v_def OR position('generate_series(1,15)' IN v_new) = 0 THEN
    RAISE EXCEPTION 'DIRECT_INVITE_PACK_PATCH_NOT_APPLIED';
  END IF;
  EXECUTE v_new;
END;
$patch_direct_match_packs$;

-- Complete the team league automatically: the last fixture closes standings
-- and awards the configured XP to every player in the champion roster.
DO $patch_team_prize_auto$
DECLARE v_def TEXT; v_new TEXT;
BEGIN
  v_def := pg_get_functiondef('public.report_tournament_team_result(uuid,uuid,uuid,boolean)'::REGPROCEDURE);
  v_new := replace(
    v_def,
    '    WHERE id = v_m.tournament_id;',
    '    WHERE id = v_m.tournament_id;' || chr(10) ||
    '    PERFORM public.distribute_team_tournament_prizes(v_m.tournament_id);'
  );
  IF v_new = v_def THEN RAISE EXCEPTION 'TEAM_AUTO_PRIZE_PATCH_NOT_APPLIED'; END IF;
  EXECUTE v_new;
END;
$patch_team_prize_auto$;

REVOKE ALL ON FUNCTION private.capture_team_round_votes() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.award_direct_match_answer_xp() FROM PUBLIC, anon, authenticated, service_role;


-- Team league fixtures also receive exactly one five-question tiebreak group
-- when their 25-question team scores are equal. The final round is closed by
-- the existing atomic advance RPC so the vote aggregation trigger runs first.
CREATE OR REPLACE FUNCTION public.prepare_team_tiebreak_atomic(
  p_match_id UUID,
  p_expected_round INTEGER
)
RETURNS TABLE(created BOOLEAN, code TEXT, current_round INTEGER, total_rounds INTEGER)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_match public.matches%ROWTYPE;
  v_challenges UUID[];
  v_a_score BIGINT;
  v_b_score BIGINT;
  v_advance RECORD;
  v_now TIMESTAMPTZ := clock_timestamp();
BEGIN
  IF p_match_id IS NULL OR p_expected_round IS DISTINCT FROM 25 THEN
    RETURN QUERY SELECT FALSE, 'NOT_APPLICABLE', NULL::INTEGER, NULL::INTEGER;
    RETURN;
  END IF;

  SELECT * INTO v_match FROM public.matches
  WHERE id = p_match_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT FALSE, 'MATCH_NOT_FOUND', NULL::INTEGER, NULL::INTEGER;
    RETURN;
  END IF;
  IF v_match.mode::TEXT <> 'team'
     OR v_match.current_round <> 25
     OR v_match.total_rounds <> 25 THEN
    RETURN QUERY SELECT FALSE, 'NOT_APPLICABLE', v_match.current_round, v_match.total_rounds;
    RETURN;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.tournament_matches
    WHERE match_id = p_match_id AND status = 'active'
  ) THEN
    RETURN QUERY SELECT FALSE, 'NOT_APPLICABLE', v_match.current_round, v_match.total_rounds;
    RETURN;
  END IF;

  SELECT array_agg(candidate.id ORDER BY candidate.pick_order)
  INTO v_challenges
  FROM (
    SELECT prompt_rows.id, row_number() OVER (ORDER BY random()) AS pick_order
    FROM (
      SELECT DISTINCT ON (
        lower(regexp_replace(btrim(challenge.prompt), '[[:space:][:punct:]]+', '', 'g'))
      ) challenge.id
      FROM public.challenges challenge
      WHERE challenge.active = TRUE
        AND challenge.qa_status = 'approved'
        AND challenge.difficulty = COALESCE(v_match.difficulty, 'normal'::public.difficulty_level)
        AND (
          EXISTS (SELECT 1 FROM public.challenge_answers answer WHERE answer.challenge_id = challenge.id)
          OR EXISTS (
            SELECT 1 FROM public.challenge_choices choice
            WHERE choice.challenge_id = challenge.id
            GROUP BY choice.challenge_id
            HAVING count(*) >= 2 AND bool_or(choice.is_correct = TRUE)
          )
          OR (
            challenge.letter_pool IS NOT NULL
            AND cardinality(challenge.letter_pool) > 0
            AND challenge.max_length IS NOT NULL
            AND challenge.max_length BETWEEN 1 AND cardinality(challenge.letter_pool)
          )
        )
        AND NOT EXISTS (
          SELECT 1
          FROM public.rounds used
          JOIN public.challenges prior ON prior.id = used.challenge_id
          WHERE used.match_id = p_match_id
            AND lower(regexp_replace(btrim(prior.prompt), '[[:space:][:punct:]]+', '', 'g')) =
                lower(regexp_replace(btrim(challenge.prompt), '[[:space:][:punct:]]+', '', 'g'))
        )
      ORDER BY lower(regexp_replace(btrim(challenge.prompt), '[[:space:][:punct:]]+', '', 'g')), random()
    ) prompt_rows
  ) candidate
  WHERE candidate.pick_order <= 5;

  IF COALESCE(cardinality(v_challenges), 0) <> 5 THEN
    RETURN QUERY SELECT FALSE, 'TIEBREAK_CONTENT_UNAVAILABLE', v_match.current_round, v_match.total_rounds;
    RETURN;
  END IF;

  SELECT * INTO v_advance
  FROM public.advance_match_round(p_match_id, p_expected_round, 0);
  IF NOT FOUND THEN
    RETURN QUERY SELECT FALSE, 'ROUND_ADVANCE_FAILED', v_match.current_round, v_match.total_rounds;
    RETURN;
  END IF;
  IF NOT COALESCE(v_advance.ok, FALSE) THEN
    RETURN QUERY SELECT FALSE, COALESCE(v_advance.code, 'ROUND_ADVANCE_FAILED'),
      v_match.current_round, v_match.total_rounds;
    RETURN;
  END IF;
  IF v_advance.code <> 'MATCH_FINISHED' THEN
    RETURN QUERY SELECT FALSE, COALESCE(v_advance.code, 'ROUND_ADVANCE_FAILED'),
      v_match.current_round, v_match.total_rounds;
    RETURN;
  END IF;

  SELECT COALESCE(sum(score), 0) INTO v_a_score
  FROM public.match_participants
  WHERE match_id = p_match_id AND side::TEXT = 'team_a';
  SELECT COALESCE(sum(score), 0) INTO v_b_score
  FROM public.match_participants
  WHERE match_id = p_match_id AND side::TEXT = 'team_b';

  IF v_a_score <> v_b_score THEN
    RETURN QUERY SELECT FALSE, 'NO_TIE', 25, 25;
    RETURN;
  END IF;

  INSERT INTO public.rounds(match_id, round_number, challenge_id, status, sequence)
  SELECT p_match_id, 25 + slot, v_challenges[slot], 'pending', 0
  FROM generate_series(1, 5) AS slots(slot);

  UPDATE public.matches
  SET current_round = 26,
      total_rounds = 30,
      status = 'ROUND_STARTING',
      sequence = COALESCE(sequence, 0) + 1,
      server_now = v_now,
      ended_at = NULL
  WHERE id = p_match_id;

  RETURN QUERY SELECT TRUE, 'TIEBREAK_CREATED', 26, 30;
END;
$function$;

REVOKE ALL ON FUNCTION public.prepare_team_tiebreak_atomic(UUID, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prepare_team_tiebreak_atomic(UUID, INTEGER) TO service_role;

COMMIT;
