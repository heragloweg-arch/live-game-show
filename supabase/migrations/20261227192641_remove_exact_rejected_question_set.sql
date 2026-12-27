-- Permanently remove the exact 17 owner-rejected legacy questions.
-- Guard every delete against unexpected content state or live gameplay references.
BEGIN;

DO $cleanup$
DECLARE
  v_ids uuid[] := ARRAY[
    '02f9c7a8-fd6f-e764-3483-37cfcba00415',
    '10b45c22-3798-919a-d573-ca0a039f0197',
    '296d03f5-982d-72ba-8dea-1617e34e4f77',
    '38c4973c-47e3-f0d5-9ecd-4d31dd1b211e',
    '58751458-8ea6-54b7-7b96-33b8a07d773d',
    '63ea23aa-dcc9-aa0b-90fd-305381149c04',
    '6e6bc9ba-75f2-47a9-8f17-9c994e92fffa',
    '77a3bb30-cbe5-bbaf-eed4-c76be9c11121',
    '78198f35-161a-9c51-086f-a1d3b7ce00bb',
    '7a2f61aa-caed-f0cb-3068-7121bffd77f4',
    '7b6021f0-a2e9-5c8a-4a8a-feb116606160',
    '88b30741-2591-60e3-ada0-604c468b2df1',
    'ae7d135c-98e8-81f5-b7a6-76590429b2d7',
    'afd4bdd2-b899-f326-a26e-f6f5308a7eba',
    'b69eaf06-e404-b32a-a89f-c7182c157c5d',
    'cdc161db-cc12-08fc-4e98-200a20efaa7e',
    'ee45fc2c-07e7-6beb-1c4e-a80421c5a80e'
  ];
  v_found integer;
BEGIN
  SELECT count(*) INTO v_found
  FROM public.challenges
  WHERE id = ANY(v_ids) AND qa_status = 'rejected';

  IF v_found NOT IN (0, 17) THEN
    RAISE EXCEPTION 'REJECTED_QUESTION_SET_MISMATCH: expected 0 or 17, found %', v_found;
  END IF;

  IF v_found = 17 THEN
    IF EXISTS (SELECT 1 FROM public.rounds WHERE challenge_id = ANY(v_ids))
       OR EXISTS (SELECT 1 FROM public.room_rounds WHERE challenge_id = ANY(v_ids))
       OR EXISTS (SELECT 1 FROM public.daily_challenges WHERE challenge_id = ANY(v_ids))
       OR EXISTS (SELECT 1 FROM public.creator_challenges WHERE published_challenge_id = ANY(v_ids))
       OR EXISTS (SELECT 1 FROM public.daily_pack_slots WHERE challenge_id = ANY(v_ids))
       OR EXISTS (SELECT 1 FROM public.solo_leaf_challenges WHERE challenge_id = ANY(v_ids)) THEN
      RAISE EXCEPTION 'REJECTED_QUESTION_HAS_LIVE_GAME_REFERENCES';
    END IF;

    DELETE FROM public.challenges
    WHERE id = ANY(v_ids) AND qa_status = 'rejected';

    GET DIAGNOSTICS v_found = ROW_COUNT;
    IF v_found <> 17 THEN
      RAISE EXCEPTION 'REJECTED_QUESTION_DELETE_COUNT_MISMATCH: deleted %', v_found;
    END IF;
  END IF;

  IF EXISTS (SELECT 1 FROM public.challenges WHERE id = ANY(v_ids)) THEN
    RAISE EXCEPTION 'REJECTED_QUESTION_IDS_REMAIN';
  END IF;
END;
$cleanup$;

COMMIT;
