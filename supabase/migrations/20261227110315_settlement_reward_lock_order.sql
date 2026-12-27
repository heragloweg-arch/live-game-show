-- P0: acquire the per-user match reward lock before touching the profile row.
-- claim_match_reward_atomic uses lock -> profile row; settlement must use the same order.
-- This prevents a claim/settlement deadlock when both paths race for one match.
BEGIN;

DO $migration$
DECLARE
  v_definition TEXT;
  v_lock_block TEXT := $lock$
    -- Use the same lock as claim_match_reward_atomic so settlement and
    -- the explicit reward-claim endpoint cannot both credit the same match.
    PERFORM pg_advisory_xact_lock(
      hashtextextended('match_reward:' || p.user_id::text || ':' || p_match_id::text, 0)
    );

$lock$;
  v_loop_marker TEXT := $marker$
  FOR p IN
    SELECT * FROM public.match_participants
    WHERE match_id = p_match_id AND user_id IS NOT NULL AND COALESCE(is_ai, false) = false
  LOOP
$marker$;
  v_lock_statement TEXT := $statement$
    -- Acquire the same lock used by claim_match_reward_atomic BEFORE any
    -- profile row is updated. Both paths now follow lock -> profile order.
    PERFORM pg_advisory_xact_lock(
      hashtextextended('match_reward:' || p.user_id::text || ':' || p_match_id::text, 0)
    );

$statement$;
BEGIN
  v_definition := pg_get_functiondef('public.settle_match(uuid)'::regprocedure);

  IF length(v_definition) - length(replace(v_definition, v_lock_block, '')) <> length(v_lock_block) THEN
    RAISE EXCEPTION 'Expected exactly one legacy reward-lock block in settle_match';
  END IF;

  IF length(v_definition) - length(replace(v_definition, v_loop_marker, '')) <> length(v_loop_marker) THEN
    RAISE EXCEPTION 'Expected exactly one participant loop in settle_match';
  END IF;

  v_definition := replace(v_definition, v_lock_block, '');
  v_definition := replace(v_definition, v_loop_marker, v_loop_marker || v_lock_statement);

  IF position('match_reward:' IN v_definition) = 0
     OR position('match_reward:' IN v_definition) > position('UPDATE public.profiles SET' IN v_definition) THEN
    RAISE EXCEPTION 'Reward lock must precede every profile mutation in settle_match';
  END IF;

  EXECUTE v_definition;
END
$migration$;

REVOKE ALL ON FUNCTION public.settle_match(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.settle_match(UUID) TO service_role;

COMMIT;
