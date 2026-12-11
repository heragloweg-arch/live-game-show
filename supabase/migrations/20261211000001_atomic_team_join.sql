-- Atomic team invite join.
-- Serializes the user and target team so concurrent joins cannot bypass max_members.

CREATE OR REPLACE FUNCTION public.join_team_atomic(
  p_user_id UUID,
  p_invite_code TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_team public.teams;
  v_count INT;
  v_existing UUID;
BEGIN
  IF p_user_id IS NULL OR NULLIF(trim(p_invite_code), '') IS NULL THEN
    RAISE EXCEPTION 'INVALID_TEAM_JOIN_REQUEST';
  END IF;

  -- Serialize all membership changes for this account.
  PERFORM 1 FROM public.profiles WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PROFILE_NOT_FOUND'; END IF;

  SELECT * INTO v_team
  FROM public.teams
  WHERE upper(invite_code) = upper(trim(p_invite_code))
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'TEAM_NOT_FOUND'; END IF;
  IF v_team.max_members < 1 OR v_team.max_members > 5 THEN
    RAISE EXCEPTION 'INVALID_TEAM_CAPACITY';
  END IF;

  SELECT team_id INTO v_existing
  FROM public.team_members
  WHERE user_id = p_user_id
  ORDER BY joined_at DESC
  LIMIT 1;

  IF v_existing = v_team.id THEN
    DELETE FROM public.team_members
    WHERE user_id = p_user_id AND team_id <> v_team.id;
    RETURN jsonb_build_object(
      'ok', true,
      'alreadyJoined', true,
      'teamId', v_team.id,
      'team', jsonb_build_object('id', v_team.id, 'name', v_team.name, 'inviteCode', v_team.invite_code, 'ownerId', v_team.owner_id, 'maxMembers', v_team.max_members)
    );
  END IF;

  SELECT count(*)::INT INTO v_count
  FROM public.team_members
  WHERE team_id = v_team.id;
  IF v_count >= v_team.max_members THEN RAISE EXCEPTION 'TEAM_FULL'; END IF;

  -- Keep the one-team-per-user invariant even for memberships created by older code.
  DELETE FROM public.team_members WHERE user_id = p_user_id;
  INSERT INTO public.team_members(team_id, user_id, role)
  VALUES (v_team.id, p_user_id, CASE WHEN v_team.owner_id = p_user_id THEN 'owner' ELSE 'member' END);

  RETURN jsonb_build_object(
    'ok', true,
    'alreadyJoined', false,
    'teamId', v_team.id,
    'team', jsonb_build_object('id', v_team.id, 'name', v_team.name, 'inviteCode', v_team.invite_code, 'ownerId', v_team.owner_id, 'maxMembers', v_team.max_members)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.join_team_atomic(UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.join_team_atomic(UUID, TEXT) TO service_role;
