-- Atomic room join: lock the room row while checking capacity and inserting membership.
-- The Edge Function remains responsible for authentication and block-list safety.
BEGIN;

CREATE OR REPLACE FUNCTION public.join_room_atomic(
  p_room_id UUID,
  p_user_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_room public.rooms%ROWTYPE;
  v_count INT;
BEGIN
  IF p_room_id IS NULL OR p_user_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_ROOM_JOIN_REQUEST';
  END IF;

  SELECT * INTO v_room
  FROM public.rooms
  WHERE id = p_room_id
  FOR UPDATE;

  IF NOT FOUND THEN RAISE EXCEPTION 'ROOM_NOT_FOUND'; END IF;
  IF v_room.status = 'ended' THEN RAISE EXCEPTION 'ROOM_ENDED'; END IF;

  -- Idempotent re-entry must succeed even when the room is already full.
  IF NOT EXISTS (
    SELECT 1 FROM public.room_participants
    WHERE room_id = p_room_id AND user_id = p_user_id
  ) THEN
    SELECT count(*) INTO v_count
    FROM public.room_participants
    WHERE room_id = p_room_id;

    IF v_count >= v_room.max_participants THEN
      RAISE EXCEPTION 'ROOM_FULL';
    END IF;

    INSERT INTO public.room_participants(room_id, user_id, is_host)
    VALUES (p_room_id, p_user_id, v_room.host_id = p_user_id)
    ON CONFLICT (room_id, user_id) DO NOTHING;
  END IF;

  RETURN jsonb_build_object(
    'room_id', v_room.id,
    'code', v_room.code,
    'title', v_room.title,
    'status', v_room.status,
    'host_id', v_room.host_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.join_room_atomic(UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.join_room_atomic(UUID, UUID) TO service_role;

COMMIT;
