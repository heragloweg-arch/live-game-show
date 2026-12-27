-- Enforce one-team-per-player and make team lifecycle transitions atomic.
-- Repair only empty, unreferenced duplicate-owner shells before adding uniqueness.
BEGIN;

DELETE FROM public.teams AS orphan
WHERE NOT EXISTS (
    SELECT 1 FROM public.team_members member WHERE member.team_id = orphan.id
  )
  AND EXISTS (
    SELECT 1 FROM public.teams other
    WHERE other.owner_id = orphan.owner_id AND other.id <> orphan.id
  )
  AND NOT EXISTS (SELECT 1 FROM public.team_match_queue q WHERE q.team_id = orphan.id)
  AND NOT EXISTS (SELECT 1 FROM public.team_pickup_queue q WHERE q.team_id = orphan.id)
  AND NOT EXISTS (
    SELECT 1 FROM public.matches match
    WHERE match.team_a_id = orphan.id OR match.team_b_id = orphan.id
  )
  AND NOT EXISTS (SELECT 1 FROM public.tournament_teams entry WHERE entry.team_id = orphan.id)
  AND NOT EXISTS (SELECT 1 FROM public.tournaments tournament WHERE tournament.champion_team_id = orphan.id);

DO $team_integrity$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.team_members
    GROUP BY user_id HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'TEAM_MEMBERSHIP_DUPLICATES_REQUIRE_MANUAL_RECONCILIATION';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.teams team
    WHERE NOT EXISTS (
      SELECT 1 FROM public.team_members member
      WHERE member.team_id = team.id
        AND member.user_id = team.owner_id
        AND member.role = 'owner'
    )
  ) THEN
    RAISE EXCEPTION 'TEAM_OWNER_MEMBERSHIP_INTEGRITY_REQUIRES_MANUAL_RECONCILIATION';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.teams
    GROUP BY owner_id HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'TEAM_OWNER_DUPLICATES_REQUIRE_MANUAL_RECONCILIATION';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.teams team
    JOIN public.team_members member ON member.user_id = team.owner_id
    WHERE member.team_id <> team.id
  ) THEN
    RAISE EXCEPTION 'TEAM_OWNER_CANNOT_BE_MEMBER_OF_ANOTHER_TEAM';
  END IF;
END;
$team_integrity$;

CREATE UNIQUE INDEX IF NOT EXISTS team_members_one_team_per_user_idx
  ON public.team_members(user_id);
CREATE UNIQUE INDEX IF NOT EXISTS teams_one_owned_team_per_user_idx
  ON public.teams(owner_id);

COMMENT ON INDEX public.team_members_one_team_per_user_idx IS
  'A player may belong to only one active team at a time.';
COMMENT ON INDEX public.teams_one_owned_team_per_user_idx IS
  'A player may own only one team at a time.';

CREATE OR REPLACE FUNCTION private.team_leave_locked(
  p_user_id UUID,
  p_keep_team_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private, pg_temp
AS $function$
DECLARE
  v_team_id UUID;
  v_role TEXT;
  v_team public.teams%ROWTYPE;
  v_successor UUID;
  v_actions JSONB := '[]'::JSONB;
  v_has_membership BOOLEAN;
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'USER_ID_REQUIRED';
  END IF;

  PERFORM 1 FROM public.profiles WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PROFILE_NOT_FOUND'; END IF;

  LOOP
    v_team_id := NULL;
    v_role := NULL;
    v_has_membership := FALSE;

    SELECT member.team_id, member.role
    INTO v_team_id, v_role
    FROM public.team_members AS member
    WHERE member.user_id = p_user_id
      AND (p_keep_team_id IS NULL OR member.team_id <> p_keep_team_id)
    ORDER BY member.joined_at DESC
    LIMIT 1
    FOR UPDATE;

    IF FOUND THEN
      v_has_membership := TRUE;
    ELSE
      SELECT team.id
      INTO v_team_id
      FROM public.teams AS team
      WHERE team.owner_id = p_user_id
        AND (p_keep_team_id IS NULL OR team.id <> p_keep_team_id)
      ORDER BY team.created_at DESC
      LIMIT 1
      FOR UPDATE;

      IF NOT FOUND THEN
        EXIT;
      END IF;
      v_role := 'owner';
    END IF;

    SELECT * INTO v_team
    FROM public.teams
    WHERE id = v_team_id
    FOR UPDATE;

    IF NOT FOUND THEN
      IF v_has_membership THEN
        DELETE FROM public.team_members
        WHERE team_id = v_team_id AND user_id = p_user_id;
      END IF;
      CONTINUE;
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.matches AS match
      WHERE (match.team_a_id = v_team_id OR match.team_b_id = v_team_id)
        AND match.status::TEXT IN ('VS', 'ROUND_STARTING', 'ROUND_ACTIVE')
    ) THEN
      RAISE EXCEPTION 'TEAM_MATCH_ACTIVE';
    END IF;

    IF EXISTS (
      SELECT 1
      FROM public.tournament_teams AS entry
      JOIN public.tournaments AS tournament ON tournament.id = entry.tournament_id
      WHERE entry.team_id = v_team_id
        AND (
          tournament.status::TEXT IN ('registration', 'active')
          OR (tournament.status::TEXT = 'completed' AND tournament.prizes_distributed = FALSE)
        )
    ) THEN
      RAISE EXCEPTION 'TEAM_TOURNAMENT_LOCKED';
    END IF;

    DELETE FROM public.team_match_queue
    WHERE team_id = v_team_id;

    DELETE FROM public.team_pickup_queue
    WHERE user_id = p_user_id OR team_id = v_team_id;

    IF v_team.owner_id = p_user_id OR v_role = 'owner' THEN
      SELECT member.user_id
      INTO v_successor
      FROM public.team_members AS member
      WHERE member.team_id = v_team_id
        AND member.user_id <> p_user_id
      ORDER BY member.joined_at, member.user_id
      LIMIT 1
      FOR UPDATE;

      IF v_successor IS NOT NULL THEN
        UPDATE public.teams
        SET owner_id = v_successor
        WHERE id = v_team_id;

        UPDATE public.team_members
        SET role = 'owner'
        WHERE team_id = v_team_id AND user_id = v_successor;

        DELETE FROM public.team_members
        WHERE team_id = v_team_id AND user_id = p_user_id;

        v_actions := v_actions || jsonb_build_array(jsonb_build_object(
          'teamId', v_team_id,
          'action', 'owner_transferred',
          'newOwnerId', v_successor
        ));
      ELSE
        IF EXISTS (
          SELECT 1 FROM public.matches
          WHERE team_a_id = v_team_id OR team_b_id = v_team_id
        ) OR EXISTS (
          SELECT 1 FROM public.tournament_teams
          WHERE team_id = v_team_id
        ) OR EXISTS (
          SELECT 1 FROM public.tournaments
          WHERE champion_team_id = v_team_id
        ) THEN
          RAISE EXCEPTION 'TEAM_HISTORY_LOCKED';
        END IF;

        DELETE FROM public.teams WHERE id = v_team_id;
        v_actions := v_actions || jsonb_build_array(jsonb_build_object(
          'teamId', v_team_id,
          'action', 'team_deleted'
        ));
      END IF;
    ELSE
      DELETE FROM public.team_members
      WHERE team_id = v_team_id AND user_id = p_user_id;

      v_actions := v_actions || jsonb_build_array(jsonb_build_object(
        'teamId', v_team_id,
        'action', 'member_left'
      ));
    END IF;
  END LOOP;

  DELETE FROM public.team_pickup_queue WHERE user_id = p_user_id;

  RETURN jsonb_build_object(
    'ok', TRUE,
    'alreadyLeft', jsonb_array_length(v_actions) = 0,
    'actions', v_actions
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.create_team_atomic(
  p_user_id UUID,
  p_name TEXT,
  p_max_members INTEGER
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private, pg_temp
AS $function$
DECLARE
  v_name TEXT;
  v_invite TEXT;
  v_attempt INTEGER := 0;
  v_team public.teams%ROWTYPE;
BEGIN
  IF p_user_id IS NULL THEN RAISE EXCEPTION 'USER_ID_REQUIRED'; END IF;
  IF p_max_members IS NULL OR p_max_members < 1 OR p_max_members > 5 THEN
    RAISE EXCEPTION 'INVALID_TEAM_CAPACITY';
  END IF;

  v_name := left(COALESCE(NULLIF(trim(p_name), ''), 'فريق قدها'), 40);

  PERFORM pg_advisory_xact_lock(hashtextextended('qaddaha:team-membership', 0));
  PERFORM 1 FROM public.profiles WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PROFILE_NOT_FOUND'; END IF;

  IF EXISTS (SELECT 1 FROM public.team_members WHERE user_id = p_user_id)
     OR EXISTS (SELECT 1 FROM public.teams WHERE owner_id = p_user_id) THEN
    RAISE EXCEPTION 'USER_ALREADY_IN_TEAM';
  END IF;

  DELETE FROM public.team_pickup_queue WHERE user_id = p_user_id;

  LOOP
    v_attempt := v_attempt + 1;
    v_invite := upper(substr(encode(gen_random_bytes(8), 'hex'), 1, 6));
    EXIT WHEN NOT EXISTS (
      SELECT 1 FROM public.teams WHERE invite_code = v_invite
    );
    IF v_attempt >= 12 THEN
      RAISE EXCEPTION 'INVITE_CODE_GENERATION_FAILED';
    END IF;
  END LOOP;

  INSERT INTO public.teams(name, invite_code, owner_id, max_members)
  VALUES(v_name, v_invite, p_user_id, p_max_members)
  RETURNING * INTO v_team;

  INSERT INTO public.team_members(team_id, user_id, role)
  VALUES(v_team.id, p_user_id, 'owner');

  RETURN jsonb_build_object(
    'ok', TRUE,
    'team', jsonb_build_object(
      'id', v_team.id,
      'name', v_team.name,
      'invite_code', v_team.invite_code,
      'owner_id', v_team.owner_id,
      'max_members', v_team.max_members,
      'created_at', v_team.created_at
    )
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.leave_team_atomic(p_user_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private, pg_temp
AS $function$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('qaddaha:team-membership', 0));
  RETURN private.team_leave_locked(p_user_id, NULL);
END;
$function$;

CREATE OR REPLACE FUNCTION public.set_team_capacity_atomic(
  p_user_id UUID,
  p_max_members INTEGER
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private, pg_temp
AS $function$
DECLARE
  v_team_id UUID;
  v_role TEXT;
  v_count INTEGER;
  v_team public.teams%ROWTYPE;
BEGIN
  IF p_user_id IS NULL THEN RAISE EXCEPTION 'USER_ID_REQUIRED'; END IF;
  IF p_max_members IS NULL OR p_max_members < 1 OR p_max_members > 5 THEN
    RAISE EXCEPTION 'INVALID_TEAM_CAPACITY';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('qaddaha:team-membership', 0));
  PERFORM 1 FROM public.profiles WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PROFILE_NOT_FOUND'; END IF;

  SELECT team_id, role INTO v_team_id, v_role
  FROM public.team_members
  WHERE user_id = p_user_id
  FOR UPDATE;

  IF NOT FOUND OR v_role <> 'owner' THEN RAISE EXCEPTION 'TEAM_OWNER_REQUIRED'; END IF;

  SELECT * INTO v_team FROM public.teams WHERE id = v_team_id FOR UPDATE;
  IF NOT FOUND OR v_team.owner_id <> p_user_id THEN RAISE EXCEPTION 'TEAM_OWNER_REQUIRED'; END IF;

  SELECT count(*)::INTEGER INTO v_count
  FROM public.team_members WHERE team_id = v_team_id;

  IF p_max_members < v_count THEN RAISE EXCEPTION 'TEAM_CAPACITY_BELOW_ROSTER'; END IF;

  IF EXISTS (
    SELECT 1 FROM public.tournament_teams entry
    JOIN public.tournaments tournament ON tournament.id = entry.tournament_id
    WHERE entry.team_id = v_team_id
      AND (
        tournament.status::TEXT IN ('registration', 'active')
        OR (tournament.status::TEXT = 'completed' AND tournament.prizes_distributed = FALSE)
      )
  ) THEN
    RAISE EXCEPTION 'TEAM_TOURNAMENT_LOCKED';
  END IF;

  UPDATE public.teams
  SET max_members = p_max_members
  WHERE id = v_team_id;

  RETURN jsonb_build_object('ok', TRUE, 'maxMembers', p_max_members, 'memberCount', v_count);
END;
$function$;

CREATE OR REPLACE FUNCTION public.join_team_atomic(
  p_user_id UUID,
  p_invite_code TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private, pg_temp
AS $function$
DECLARE
  v_team public.teams%ROWTYPE;
  v_target_team_id UUID;
  v_count INTEGER;
  v_existing UUID;
BEGIN
  IF p_user_id IS NULL OR NULLIF(trim(p_invite_code), '') IS NULL THEN
    RAISE EXCEPTION 'INVALID_TEAM_JOIN_REQUEST';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('qaddaha:team-membership', 0));
  PERFORM 1 FROM public.profiles WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PROFILE_NOT_FOUND'; END IF;

  SELECT * INTO v_team
  FROM public.teams
  WHERE upper(invite_code) = upper(trim(p_invite_code))
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'TEAM_NOT_FOUND'; END IF;
  v_target_team_id := v_team.id;

  SELECT team_id INTO v_existing
  FROM public.team_members
  WHERE user_id = p_user_id
  FOR UPDATE;

  IF v_existing = v_team.id THEN
    RETURN jsonb_build_object(
      'ok', TRUE,
      'alreadyJoined', TRUE,
      'teamId', v_team.id,
      'team', jsonb_build_object(
        'id', v_team.id, 'name', v_team.name, 'inviteCode', v_team.invite_code,
        'ownerId', v_team.owner_id, 'maxMembers', v_team.max_members
      )
    );
  END IF;

  IF v_existing IS NOT NULL THEN
    PERFORM private.team_leave_locked(p_user_id, v_target_team_id);
  ELSIF EXISTS (
    SELECT 1 FROM public.teams
    WHERE owner_id = p_user_id AND id <> v_team.id
  ) THEN
    PERFORM private.team_leave_locked(p_user_id, v_target_team_id);
  END IF;

  SELECT * INTO v_team FROM public.teams WHERE id = v_target_team_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'TEAM_NOT_FOUND'; END IF;

  IF EXISTS (
    SELECT 1 FROM public.matches match
    WHERE (match.team_a_id = v_team.id OR match.team_b_id = v_team.id)
      AND match.status::TEXT IN ('VS', 'ROUND_STARTING', 'ROUND_ACTIVE')
  ) THEN
    RAISE EXCEPTION 'TEAM_MATCH_ACTIVE';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.tournament_teams entry
    JOIN public.tournaments tournament ON tournament.id = entry.tournament_id
    WHERE entry.team_id = v_team.id
      AND (
        tournament.status::TEXT IN ('registration', 'active')
        OR (tournament.status::TEXT = 'completed' AND tournament.prizes_distributed = FALSE)
      )
  ) THEN
    RAISE EXCEPTION 'TEAM_TOURNAMENT_LOCKED';
  END IF;

  SELECT count(*)::INTEGER INTO v_count
  FROM public.team_members
  WHERE team_id = v_team.id;

  IF v_count >= v_team.max_members THEN RAISE EXCEPTION 'TEAM_FULL'; END IF;

  DELETE FROM public.team_match_queue
  WHERE team_id = v_team.id AND status = 'queued';
  DELETE FROM public.team_pickup_queue WHERE user_id = p_user_id;

  INSERT INTO public.team_members(team_id, user_id, role)
  VALUES(
    v_team.id,
    p_user_id,
    CASE WHEN v_team.owner_id = p_user_id THEN 'owner' ELSE 'member' END
  );

  RETURN jsonb_build_object(
    'ok', TRUE,
    'alreadyJoined', FALSE,
    'teamId', v_team.id,
    'team', jsonb_build_object(
      'id', v_team.id, 'name', v_team.name, 'inviteCode', v_team.invite_code,
      'ownerId', v_team.owner_id, 'maxMembers', v_team.max_members
    )
  );
END;
$function$;

-- Pickup is a team-membership mutation too; prevent it from stripping members
-- out of an active match or an unsettled tournament roster.
CREATE OR REPLACE FUNCTION public.join_team_pickup_atomic(
  p_user_id UUID,
  p_desired_size INTEGER DEFAULT 5,
  p_difficulty TEXT DEFAULT 'normal'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_difficulty public.difficulty_level;
  v_batch UUID[];
  v_count INTEGER;
  v_team_id UUID;
  v_owner UUID;
  v_invite TEXT;
  v_attempt INTEGER := 0;
BEGIN
  IF p_user_id IS NULL THEN RAISE EXCEPTION 'USER_ID_REQUIRED'; END IF;
  IF p_desired_size IS NULL OR p_desired_size < 1 OR p_desired_size > 5 THEN
    RAISE EXCEPTION 'INVALID_DESIRED_SIZE';
  END IF;
  IF COALESCE(p_difficulty, '') NOT IN ('easy', 'normal', 'hard') THEN
    RAISE EXCEPTION 'INVALID_DIFFICULTY';
  END IF;

  v_difficulty := p_difficulty::public.difficulty_level;
  PERFORM pg_advisory_xact_lock(hashtextextended(
    'qaddaha:pickup:' || p_desired_size::TEXT || ':' || v_difficulty::TEXT, 0
  ));
  PERFORM pg_advisory_xact_lock(hashtextextended('qaddaha:team-membership', 0));

  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_user_id) THEN
    RAISE EXCEPTION 'PROFILE_NOT_FOUND';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.team_pickup_queue
    WHERE user_id = p_user_id AND status = 'assigned' AND team_id IS NOT NULL
  ) THEN
    SELECT team_id INTO v_team_id
    FROM public.team_pickup_queue
    WHERE user_id = p_user_id AND status = 'assigned' AND team_id IS NOT NULL;
    IF EXISTS (SELECT 1 FROM public.teams WHERE id = v_team_id) THEN
      RETURN jsonb_build_object('status', 'team_ready', 'teamId', v_team_id, 'size', p_desired_size, 'alreadyAssigned', TRUE);
    END IF;
    UPDATE public.team_pickup_queue
    SET status = 'waiting', team_id = NULL, joined_at = now()
    WHERE user_id = p_user_id;
  END IF;

  IF EXISTS (SELECT 1 FROM public.teams WHERE owner_id = p_user_id) THEN
    RAISE EXCEPTION 'TEAM_OWNER_CANNOT_PICKUP';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.team_members member
    JOIN public.tournament_teams entry ON entry.team_id = member.team_id
    JOIN public.tournaments tournament ON tournament.id = entry.tournament_id
    WHERE member.user_id = p_user_id
      AND (
        tournament.status::TEXT IN ('registration', 'active')
        OR (tournament.status::TEXT = 'completed' AND tournament.prizes_distributed = FALSE)
      )
  ) THEN
    RAISE EXCEPTION 'TEAM_TOURNAMENT_LOCKED';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.team_members member
    JOIN public.matches match
      ON match.team_a_id = member.team_id OR match.team_b_id = member.team_id
    WHERE member.user_id = p_user_id
      AND match.status::TEXT IN ('VS', 'ROUND_STARTING', 'ROUND_ACTIVE')
  ) THEN
    RAISE EXCEPTION 'TEAM_MATCH_ACTIVE';
  END IF;

  INSERT INTO public.team_pickup_queue(user_id, desired_size, difficulty, status, team_id, joined_at)
  VALUES(p_user_id, p_desired_size, v_difficulty, 'waiting', NULL, now())
  ON CONFLICT(user_id) DO UPDATE
  SET desired_size = EXCLUDED.desired_size,
      difficulty = EXCLUDED.difficulty,
      status = 'waiting',
      team_id = NULL,
      joined_at = CASE
        WHEN public.team_pickup_queue.status = 'waiting'
         AND public.team_pickup_queue.desired_size = EXCLUDED.desired_size
         AND public.team_pickup_queue.difficulty = EXCLUDED.difficulty
        THEN public.team_pickup_queue.joined_at
        ELSE now()
      END;

  SELECT array_agg(batch.user_id ORDER BY batch.joined_at, batch.user_id)
  INTO v_batch
  FROM (
    SELECT queue.user_id, queue.joined_at
    FROM public.team_pickup_queue AS queue
    WHERE queue.status = 'waiting'
      AND queue.desired_size = p_desired_size
      AND queue.difficulty = v_difficulty
      AND NOT EXISTS (
        SELECT 1 FROM public.teams owned WHERE owned.owner_id = queue.user_id
      )
    ORDER BY queue.joined_at, queue.user_id
    FOR UPDATE SKIP LOCKED
    LIMIT p_desired_size
  ) AS batch;

  v_count := COALESCE(cardinality(v_batch), 0);
  IF v_count < p_desired_size THEN
    RETURN jsonb_build_object('status', 'waiting', 'size', p_desired_size, 'waiting', v_count, 'need', p_desired_size - v_count);
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.team_members member
    JOIN public.tournament_teams entry ON entry.team_id = member.team_id
    JOIN public.tournaments tournament ON tournament.id = entry.tournament_id
    WHERE member.user_id = ANY(v_batch)
      AND (
        tournament.status::TEXT IN ('registration', 'active')
        OR (tournament.status::TEXT = 'completed' AND tournament.prizes_distributed = FALSE)
      )
  ) THEN
    RAISE EXCEPTION 'TEAM_TOURNAMENT_LOCKED';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.team_members member
    JOIN public.matches match
      ON match.team_a_id = member.team_id OR match.team_b_id = member.team_id
    WHERE member.user_id = ANY(v_batch)
      AND match.status::TEXT IN ('VS', 'ROUND_STARTING', 'ROUND_ACTIVE')
  ) THEN
    RAISE EXCEPTION 'TEAM_MATCH_ACTIVE';
  END IF;

  v_owner := v_batch[1];
  LOOP
    v_attempt := v_attempt + 1;
    v_invite := upper(substr(encode(gen_random_bytes(8), 'hex'), 1, 6));
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.teams WHERE invite_code = v_invite);
    IF v_attempt >= 8 THEN RAISE EXCEPTION 'INVITE_CODE_GENERATION_FAILED'; END IF;
  END LOOP;

  INSERT INTO public.teams(name, invite_code, owner_id, max_members)
  VALUES('تجميع ' || p_desired_size::TEXT || 'v' || p_desired_size::TEXT, v_invite, v_owner, p_desired_size)
  RETURNING id INTO v_team_id;

  DELETE FROM public.team_match_queue queue
  USING public.team_members member
  WHERE member.user_id = ANY(v_batch)
    AND queue.team_id = member.team_id
    AND queue.status = 'queued';

  DELETE FROM public.team_members WHERE user_id = ANY(v_batch);

  INSERT INTO public.team_members(team_id, user_id, role)
  SELECT v_team_id, user_id, CASE WHEN user_id = v_owner THEN 'owner' ELSE 'member' END
  FROM unnest(v_batch) AS selected(user_id);

  UPDATE public.team_pickup_queue
  SET status = 'assigned', team_id = v_team_id
  WHERE user_id = ANY(v_batch) AND status = 'waiting';

  RETURN jsonb_build_object('status', 'team_ready', 'teamId', v_team_id, 'size', p_desired_size, 'memberIds', to_jsonb(v_batch));
END;
$function$;

CREATE OR REPLACE FUNCTION private.guard_team_match_queue_tournament()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private, pg_temp
AS $function$
DECLARE
  v_owner UUID;
  v_member_count INTEGER;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('qaddaha:team-membership', 0));
  IF NEW.status = 'queued' THEN
    SELECT team.owner_id,
           (SELECT count(*)::INTEGER FROM public.team_members member WHERE member.team_id = team.id)
    INTO v_owner, v_member_count
    FROM public.teams AS team
    WHERE team.id = NEW.team_id
    FOR UPDATE;

    IF NOT FOUND THEN RAISE EXCEPTION 'TEAM_NOT_FOUND'; END IF;
    IF NEW.team_size < 1 OR NEW.team_size > 5
       OR NEW.owner_id <> v_owner
       OR NEW.team_size <> v_member_count THEN
      RAISE EXCEPTION 'TEAM_QUEUE_ROSTER_MISMATCH';
    END IF;

    IF EXISTS (
      SELECT 1
      FROM public.tournament_teams entry
      JOIN public.tournaments tournament ON tournament.id = entry.tournament_id
      WHERE entry.team_id = NEW.team_id
        AND (
          tournament.status::TEXT IN ('registration', 'active')
          OR (tournament.status::TEXT = 'completed' AND tournament.prizes_distributed = FALSE)
        )
    ) THEN
      RAISE EXCEPTION 'TEAM_TOURNAMENT_LOCKED';
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_guard_team_match_queue_tournament ON public.team_match_queue;
CREATE TRIGGER trg_guard_team_match_queue_tournament
BEFORE INSERT OR UPDATE OF team_id, status ON public.team_match_queue
FOR EACH ROW
EXECUTE FUNCTION private.guard_team_match_queue_tournament();

CREATE OR REPLACE FUNCTION private.guard_tournament_team_registration()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private, pg_temp
AS $function$
DECLARE
  v_tournament_status TEXT;
  v_member_count INTEGER;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('qaddaha:team-membership', 0));
  SELECT status::TEXT INTO v_tournament_status
  FROM public.tournaments
  WHERE id = NEW.tournament_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'TOURNAMENT_NOT_FOUND'; END IF;
  IF v_tournament_status <> 'registration' THEN
    RAISE EXCEPTION 'TOURNAMENT_REGISTRATION_CLOSED';
  END IF;

  PERFORM 1 FROM public.teams WHERE id = NEW.team_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'TEAM_NOT_FOUND'; END IF;

  SELECT count(*)::INTEGER INTO v_member_count
  FROM public.team_members
  WHERE team_id = NEW.team_id;
  IF v_member_count <> NEW.member_count THEN
    RAISE EXCEPTION 'TEAM_ROSTER_CHANGED';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.team_match_queue queue
    LEFT JOIN public.matches match ON match.id = queue.match_id
    WHERE queue.team_id = NEW.team_id
      AND (
        queue.status = 'queued'
        OR (queue.status = 'matched' AND match.status::TEXT IN ('VS', 'ROUND_STARTING', 'ROUND_ACTIVE'))
      )
  ) THEN
    RAISE EXCEPTION 'TEAM_QUEUE_ACTIVE';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.tournament_teams existing
    JOIN public.tournaments tournament ON tournament.id = existing.tournament_id
    WHERE existing.team_id = NEW.team_id
      AND (
        tournament.status::TEXT IN ('registration', 'active')
        OR (tournament.status::TEXT = 'completed' AND tournament.prizes_distributed = FALSE)
      )
  ) THEN
    RAISE EXCEPTION 'TEAM_ALREADY_IN_TOURNAMENT';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.tournament_teams existing
    WHERE existing.tournament_id = NEW.tournament_id
      AND existing.member_count <> NEW.member_count
  ) THEN
    RAISE EXCEPTION 'TEAM_SIZE_MISMATCH';
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_guard_tournament_team_registration ON public.tournament_teams;
CREATE TRIGGER trg_guard_tournament_team_registration
BEFORE INSERT ON public.tournament_teams
FOR EACH ROW
EXECUTE FUNCTION private.guard_tournament_team_registration();

REVOKE ALL ON FUNCTION private.team_leave_locked(UUID, UUID) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.guard_team_match_queue_tournament() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.guard_tournament_team_registration() FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.create_team_atomic(UUID, TEXT, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.leave_team_atomic(UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.set_team_capacity_atomic(UUID, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.join_team_atomic(UUID, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.join_team_pickup_atomic(UUID, INTEGER, TEXT) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.create_team_atomic(UUID, TEXT, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.leave_team_atomic(UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.set_team_capacity_atomic(UUID, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.join_team_atomic(UUID, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.join_team_pickup_atomic(UUID, INTEGER, TEXT) TO service_role;

COMMIT;
