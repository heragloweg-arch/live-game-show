-- Make team tournament scheduling, match start, result reporting and payout
-- deterministic, retry-safe, roster-consistent, and bounded by the configured pool.
BEGIN;

CREATE OR REPLACE FUNCTION public.generate_team_round_robin(p_tournament_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_t public.tournaments%ROWTYPE;
  v_teams INTEGER;
  v_expected INTEGER;
  v_existing INTEGER;
  v_unique_pairs INTEGER;
  v_size_variants INTEGER;
  v_generated INTEGER;
BEGIN
  SELECT * INTO v_t
  FROM public.tournaments
  WHERE id = p_tournament_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'TOURNAMENT_NOT_FOUND'; END IF;
  IF v_t.competition_mode <> 'team_league' THEN RAISE EXCEPTION 'NOT_TEAM_TOURNAMENT'; END IF;

  SELECT count(*)::INTEGER INTO v_teams
  FROM public.tournament_teams
  WHERE tournament_id = p_tournament_id;
  IF v_teams < 2 THEN RAISE EXCEPTION 'NOT_ENOUGH_TEAMS'; END IF;

  v_expected := (v_teams * (v_teams - 1)) / 2;

  SELECT count(*)::INTEGER INTO v_existing
  FROM public.tournament_matches
  WHERE tournament_id = p_tournament_id;

  IF v_existing > 0 THEN
    SELECT count(*)::INTEGER INTO v_unique_pairs
    FROM (
      SELECT DISTINCT team_a_id, team_b_id
      FROM public.tournament_matches
      WHERE tournament_id = p_tournament_id
    ) AS pairs;

    IF v_existing <> v_expected OR v_unique_pairs <> v_expected THEN
      RAISE EXCEPTION 'TOURNAMENT_FIXTURE_INTEGRITY_ERROR';
    END IF;

    IF v_t.status = 'registration' THEN
      UPDATE public.tournaments
      SET status = 'active', format = 'round_robin', updated_at = now()
      WHERE id = p_tournament_id;
    ELSIF v_t.status NOT IN ('active', 'completed') THEN
      RAISE EXCEPTION 'TOURNAMENT_NOT_OPEN';
    END IF;

    RETURN jsonb_build_object(
      'ok', TRUE,
      'alreadyGenerated', TRUE,
      'teams', v_teams,
      'fixtures', v_existing
    );
  END IF;

  IF v_t.status <> 'registration' THEN
    RAISE EXCEPTION 'TOURNAMENT_FIXTURES_MISSING';
  END IF;

  SELECT count(DISTINCT member_count)::INTEGER INTO v_size_variants
  FROM public.tournament_teams
  WHERE tournament_id = p_tournament_id;
  IF v_size_variants <> 1 THEN RAISE EXCEPTION 'TEAM_SIZE_MISMATCH'; END IF;

  IF EXISTS (
    SELECT 1
    FROM public.tournament_teams AS entry
    WHERE entry.tournament_id = p_tournament_id
      AND (
        entry.member_count < 1
        OR entry.member_count > 5
        OR (
          SELECT count(*)
          FROM public.tournament_team_members AS snapshot
          WHERE snapshot.tournament_team_id = entry.id
        ) <> entry.member_count
      )
  ) THEN
    RAISE EXCEPTION 'TEAM_ROSTER_SNAPSHOT_INVALID';
  END IF;

  INSERT INTO public.tournament_matches(
    tournament_id, round_number, match_index, team_a_id, team_b_id, status
  )
  SELECT
    p_tournament_id,
    1,
    row_number() OVER (
      ORDER BY team_a.joined_at, team_a.id, team_b.joined_at, team_b.id
    )::INTEGER,
    team_a.id,
    team_b.id,
    'pending'
  FROM public.tournament_teams AS team_a
  JOIN public.tournament_teams AS team_b
    ON team_b.tournament_id = team_a.tournament_id
   AND team_b.id > team_a.id
  WHERE team_a.tournament_id = p_tournament_id;

  GET DIAGNOSTICS v_generated = ROW_COUNT;
  IF v_generated <> v_expected THEN
    RAISE EXCEPTION 'TOURNAMENT_FIXTURE_GENERATION_MISMATCH';
  END IF;

  UPDATE public.tournaments
  SET status = 'active', format = 'round_robin', updated_at = now()
  WHERE id = p_tournament_id;

  RETURN jsonb_build_object(
    'ok', TRUE,
    'generated', v_generated,
    'teams', v_teams,
    'fixtures', v_expected
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.start_tournament_team_match(p_tournament_match_id UUID, p_user_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_tm public.tournament_matches%ROWTYPE;
  v_t public.tournaments%ROWTYPE;
  v_entry_a public.tournament_teams%ROWTYPE;
  v_entry_b public.tournament_teams%ROWTYPE;
  v_match UUID;
  v_challenges UUID[];
  v_team_size INTEGER;
  v_snapshot_a INTEGER;
  v_snapshot_b INTEGER;
BEGIN
  SELECT * INTO v_tm
  FROM public.tournament_matches
  WHERE id = p_tournament_match_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'FIXTURE_NOT_FOUND'; END IF;

  IF v_tm.match_id IS NOT NULL THEN
    RETURN jsonb_build_object(
      'ok', TRUE,
      'matchId', v_tm.match_id,
      'alreadyStarted', TRUE
    );
  END IF;
  IF v_tm.status <> 'pending' THEN RAISE EXCEPTION 'FIXTURE_NOT_AVAILABLE'; END IF;

  SELECT * INTO v_t
  FROM public.tournaments
  WHERE id = v_tm.tournament_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'TOURNAMENT_NOT_FOUND'; END IF;
  IF v_t.status <> 'active' OR v_t.competition_mode <> 'team_league' THEN
    RAISE EXCEPTION 'TOURNAMENT_NOT_ACTIVE';
  END IF;

  SELECT * INTO v_entry_a
  FROM public.tournament_teams
  WHERE id = v_tm.team_a_id AND tournament_id = v_tm.tournament_id
  FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'TOURNAMENT_TEAM_A_NOT_FOUND'; END IF;

  SELECT * INTO v_entry_b
  FROM public.tournament_teams
  WHERE id = v_tm.team_b_id AND tournament_id = v_tm.tournament_id
  FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'TOURNAMENT_TEAM_B_NOT_FOUND'; END IF;

  v_team_size := v_entry_a.member_count;
  IF v_team_size < 1 OR v_team_size > 5 OR v_entry_b.member_count <> v_team_size THEN
    RAISE EXCEPTION 'TEAM_SIZE_MISMATCH';
  END IF;

  SELECT count(*)::INTEGER INTO v_snapshot_a
  FROM public.tournament_team_members
  WHERE tournament_team_id = v_entry_a.id;
  SELECT count(*)::INTEGER INTO v_snapshot_b
  FROM public.tournament_team_members
  WHERE tournament_team_id = v_entry_b.id;

  IF v_snapshot_a <> v_team_size OR v_snapshot_b <> v_team_size THEN
    RAISE EXCEPTION 'TEAM_ROSTER_SNAPSHOT_INVALID';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.tournament_team_members
    WHERE user_id = p_user_id
      AND tournament_team_id IN (v_entry_a.id, v_entry_b.id)
  ) THEN
    RAISE EXCEPTION 'NOT_A_TEAM_MEMBER';
  END IF;

  SELECT array_agg(candidate.id ORDER BY candidate.order_key)
  INTO v_challenges
  FROM (
    SELECT challenge.id, random() AS order_key
    FROM public.challenges AS challenge
    WHERE challenge.active = TRUE
      AND challenge.qa_status = 'approved'
      AND challenge.difficulty = v_t.difficulty
      AND challenge.letter_pool IS NOT NULL
      AND cardinality(challenge.letter_pool) > 0
      AND challenge.max_length IS NOT NULL
      AND challenge.max_length BETWEEN 1 AND cardinality(challenge.letter_pool)
    ORDER BY order_key
    LIMIT 10
  ) AS candidate;

  IF COALESCE(cardinality(v_challenges), 0) <> 10 THEN
    RAISE EXCEPTION 'NOT_ENOUGH_PLAYABLE_CHALLENGES';
  END IF;

  INSERT INTO public.matches(
    mode, status, difficulty, current_round, total_rounds, sequence,
    started_at, server_now, team_size, team_a_id, team_b_id
  )
  VALUES(
    'team', 'VS', v_t.difficulty, 1, 10, 1,
    now(), now(), v_team_size, v_entry_a.team_id, v_entry_b.team_id
  )
  RETURNING id INTO v_match;

  INSERT INTO public.match_participants(match_id, user_id, side, username, avatar_url)
  SELECT
    v_match,
    snapshot.user_id,
    CASE
      WHEN snapshot.tournament_team_id = v_entry_a.id
        THEN 'team_a'::public.participant_side
      ELSE 'team_b'::public.participant_side
    END,
    snapshot.display_name,
    snapshot.avatar_url
  FROM public.tournament_team_members AS snapshot
  WHERE snapshot.tournament_team_id IN (v_entry_a.id, v_entry_b.id)
  ORDER BY snapshot.tournament_team_id, snapshot.user_id;

  INSERT INTO public.rounds(match_id, round_number, challenge_id, status, sequence)
  SELECT v_match, slots.round_number, v_challenges[slots.round_number], 'pending', 0
  FROM generate_series(1, 10) AS slots(round_number);

  UPDATE public.tournament_matches
  SET match_id = v_match, status = 'active'
  WHERE id = v_tm.id;

  RETURN jsonb_build_object(
    'ok', TRUE,
    'matchId', v_match,
    'alreadyStarted', FALSE,
    'totalRounds', 10,
    'teamSize', v_team_size
  );
END;
$function$;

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

  IF NOT EXISTS (
    SELECT 1 FROM public.matches
    WHERE id = v_m.match_id AND status::TEXT = 'MATCH_FINISHED'
  ) THEN
    RAISE EXCEPTION 'MATCH_NOT_SETTLED';
  END IF;

  IF p_is_draw IS NULL THEN RAISE EXCEPTION 'INVALID_RESULT_TYPE'; END IF;
  IF p_is_draw AND p_winner_team_id IS NOT NULL THEN
    RAISE EXCEPTION 'DRAW_WINNER_CONFLICT';
  END IF;
  IF NOT p_is_draw AND p_winner_team_id IS NULL THEN
    RAISE EXCEPTION 'WINNER_TEAM_REQUIRED';
  END IF;
  IF NOT p_is_draw AND p_winner_team_id NOT IN (v_m.team_a_id, v_m.team_b_id) THEN
    RAISE EXCEPTION 'INVALID_WINNER_TEAM';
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
      winning_team_id = p_winner_team_id,
      is_draw = p_is_draw
  WHERE id = v_m.id;

  UPDATE public.tournament_teams
  SET played = played + 1,
      points = points + CASE
        WHEN p_is_draw THEN 1
        WHEN id = p_winner_team_id THEN 3
        ELSE 0
      END,
      wins = wins + CASE
        WHEN NOT p_is_draw AND id = p_winner_team_id THEN 1 ELSE 0
      END,
      draws = draws + CASE WHEN p_is_draw THEN 1 ELSE 0 END,
      losses = losses + CASE
        WHEN NOT p_is_draw AND id <> p_winner_team_id THEN 1 ELSE 0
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
    'championTeamId', v_champion
  );
END;
$function$;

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
  v_reward_per_member INTEGER;
  v_total_paid INTEGER := 0;
  v_prize_pool INTEGER;
  v_balance INTEGER;
  m RECORD;
  paid JSONB := '[]'::JSONB;
BEGIN
  SELECT * INTO v_t
  FROM public.tournaments
  WHERE id = p_tournament_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'TOURNAMENT_NOT_FOUND'; END IF;
  IF v_t.competition_mode <> 'team_league' THEN RAISE EXCEPTION 'NOT_TEAM_TOURNAMENT'; END IF;

  IF v_t.prizes_distributed THEN
    RETURN jsonb_build_object('ok', TRUE, 'already', TRUE);
  END IF;
  IF v_t.status <> 'completed' OR v_t.champion_team_id IS NULL THEN
    RAISE EXCEPTION 'TOURNAMENT_NOT_COMPLETED';
  END IF;

  SELECT * INTO v_entry
  FROM public.tournament_teams
  WHERE team_id = v_t.champion_team_id
    AND tournament_id = p_tournament_id
  FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'CHAMPION_TEAM_NOT_IN_TOURNAMENT'; END IF;

  SELECT count(*)::INTEGER INTO v_members
  FROM public.tournament_team_members
  WHERE tournament_team_id = v_entry.id;
  IF v_members < 1 OR v_members <> v_entry.member_count THEN
    RAISE EXCEPTION 'CHAMPION_TEAM_ROSTER_INVALID';
  END IF;

  v_prize_pool := GREATEST(COALESCE(v_t.prize_pool, 0), 0);
  v_reward_per_member := LEAST(
    3000,
    FLOOR(v_prize_pool::NUMERIC / v_members)::INTEGER
  );

  FOR m IN
    SELECT user_id
    FROM public.tournament_team_members
    WHERE tournament_team_id = v_entry.id
    ORDER BY user_id
  LOOP
    IF v_reward_per_member > 0 THEN
      UPDATE public.profiles
      SET coins = COALESCE(coins, 0) + v_reward_per_member,
          updated_at = now()
      WHERE id = m.user_id
      RETURNING coins INTO v_balance;

      IF NOT FOUND THEN RAISE EXCEPTION 'CHAMPION_MEMBER_PROFILE_NOT_FOUND'; END IF;

      INSERT INTO public.wallet_ledger(
        user_id, amount, type, reference_id, balance_after
      )
      VALUES(
        m.user_id,
        v_reward_per_member,
        'tournament_prize',
        p_tournament_id::TEXT || ':team:' || v_entry.id::TEXT || ':member:' || m.user_id::TEXT,
        v_balance
      );

      v_total_paid := v_total_paid + v_reward_per_member;
      paid := paid || jsonb_build_object(
        'userId', m.user_id,
        'amount', v_reward_per_member,
        'team', TRUE
      );
    END IF;
  END LOOP;

  UPDATE public.tournaments
  SET prizes_distributed = TRUE,
      settled_at = now(),
      updated_at = now()
  WHERE id = p_tournament_id;

  RETURN jsonb_build_object(
    'ok', TRUE,
    'paid', paid,
    'prizePool', v_prize_pool,
    'rewardPerMember', v_reward_per_member,
    'members', v_members,
    'totalPaid', v_total_paid,
    'retainedPool', v_prize_pool - v_total_paid
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.generate_team_round_robin(UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.start_tournament_team_match(UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.report_tournament_team_result(UUID, UUID, UUID, BOOLEAN) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.distribute_team_tournament_prizes(UUID) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.generate_team_round_robin(UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.start_tournament_team_match(UUID, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.report_tournament_team_result(UUID, UUID, UUID, BOOLEAN) TO service_role;
GRANT EXECUTE ON FUNCTION public.distribute_team_tournament_prizes(UUID) TO service_role;

COMMIT;
