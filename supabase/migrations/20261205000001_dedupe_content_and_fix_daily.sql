-- Content quality release: fix the reviewed Daily wording and rebuild Solo without repeated prompt text.
-- Different flag answers remain available; Solo selects only one record per normalized prompt.
BEGIN;

-- Twelve additional audited questions close the gap created by removing generated #N duplicates.
INSERT INTO public.challenges (id, type, subtype, prompt, difficulty, time_limit_ms, letter_pool, max_length, version, active, qa_status, qa_notes, weight, validation_mode, validation_rules) VALUES
('a43a0000-0000-4000-8000-000000000001'::uuid, 'knowledge'::challenge_type, 'general'::challenge_subtype, 'ما أكبر قارة في العالم من حيث المساحة؟', 'normal'::difficulty_level, 20000, ARRAY['آ','س','ي','ا']::text[], 4, 43, true, 'approved', 'Audited supplemental question; one correct choice.', 1, 'exact', '{"source":"qaddaha_supplemental_20261205"}'::jsonb),
('a43a0000-0000-4000-8000-000000000002'::uuid, 'knowledge'::challenge_type, 'general'::challenge_subtype, 'ما عاصمة اليابان؟', 'normal'::difficulty_level, 20000, ARRAY['ط','و','ك','ي','و']::text[], 5, 43, true, 'approved', 'Audited supplemental question; one correct choice.', 1, 'exact', '{"source":"qaddaha_supplemental_20261205"}'::jsonb),
('a43a0000-0000-4000-8000-000000000003'::uuid, 'knowledge'::challenge_type, 'general'::challenge_subtype, 'ما الكوكب المعروف بالكوكب الأحمر؟', 'normal'::difficulty_level, 20000, ARRAY['ا','ل','م','ر','ي','خ']::text[], 6, 43, true, 'approved', 'Audited supplemental question; one correct choice.', 1, 'exact', '{"source":"qaddaha_supplemental_20261205"}'::jsonb),
('a43a0000-0000-4000-8000-000000000004'::uuid, 'knowledge'::challenge_type, 'general'::challenge_subtype, 'ما الصيغة الكيميائية للماء؟', 'normal'::difficulty_level, 20000, NULL, NULL, 43, true, 'approved', 'Audited supplemental question; one correct choice.', 1, 'exact', '{"source":"qaddaha_supplemental_20261205"}'::jsonb),
('a43a0000-0000-4000-8000-000000000005'::uuid, 'knowledge'::challenge_type, 'general'::challenge_subtype, 'ما أكبر حيوان ثديي على وجه الأرض؟', 'normal'::difficulty_level, 20000, ARRAY['ا','ل','ح','و','ت','ا','ل','أ','ز','ر','ق']::text[], 11, 43, true, 'approved', 'Audited supplemental question; one correct choice.', 1, 'exact', '{"source":"qaddaha_supplemental_20261205"}'::jsonb),
('a43a0000-0000-4000-8000-000000000006'::uuid, 'knowledge'::challenge_type, 'general'::challenge_subtype, 'ما اللغة الرسمية الأكثر استخدامًا في البرازيل؟', 'normal'::difficulty_level, 20000, ARRAY['ا','ل','ب','ر','ت','غ','ا','ل','ي','ة']::text[], 10, 43, true, 'approved', 'Audited supplemental question; one correct choice.', 1, 'exact', '{"source":"qaddaha_supplemental_20261205"}'::jsonb),
('a43a0000-0000-4000-8000-000000000007'::uuid, 'knowledge'::challenge_type, 'general'::challenge_subtype, 'في أي دولة تقع أهرامات الجيزة؟', 'normal'::difficulty_level, 20000, ARRAY['م','ص','ر']::text[], 3, 43, true, 'approved', 'Audited supplemental question; one correct choice.', 1, 'exact', '{"source":"qaddaha_supplemental_20261205"}'::jsonb),
('a43a0000-0000-4000-8000-000000000008'::uuid, 'knowledge'::challenge_type, 'general'::challenge_subtype, 'ما أسرع حيوان بري؟', 'normal'::difficulty_level, 20000, ARRAY['ا','ل','ف','ه','د']::text[], 5, 43, true, 'approved', 'Audited supplemental question; one correct choice.', 1, 'exact', '{"source":"qaddaha_supplemental_20261205"}'::jsonb),
('a43a0000-0000-4000-8000-000000000009'::uuid, 'knowledge'::challenge_type, 'general'::challenge_subtype, 'أي فيتامين ينتجه الجسم عند التعرض لأشعة الشمس؟', 'normal'::difficulty_level, 20000, ARRAY['د']::text[], 1, 43, true, 'approved', 'Audited supplemental question; one correct choice.', 1, 'exact', '{"source":"qaddaha_supplemental_20261205"}'::jsonb),
('a43a0000-0000-4000-8000-000000000010'::uuid, 'knowledge'::challenge_type, 'general'::challenge_subtype, 'ما المحيط الذي يفصل شرق أفريقيا عن الهند؟', 'normal'::difficulty_level, 20000, ARRAY['ا','ل','ه','ن','د','ي']::text[], 6, 43, true, 'approved', 'Audited supplemental question; one correct choice.', 1, 'exact', '{"source":"qaddaha_supplemental_20261205"}'::jsonb)
ON CONFLICT (id) DO UPDATE SET active = true, qa_status = 'approved', updated_at = now();

INSERT INTO public.challenge_choices (challenge_id, choice_id, label, is_correct) VALUES
('a43a0000-0000-4000-8000-000000000001'::uuid, 'supp_a', 'آسيا', true), ('a43a0000-0000-4000-8000-000000000001'::uuid, 'supp_b', 'أفريقيا', false), ('a43a0000-0000-4000-8000-000000000001'::uuid, 'supp_c', 'أوروبا', false),
('a43a0000-0000-4000-8000-000000000002'::uuid, 'supp_a', 'طوكيو', true), ('a43a0000-0000-4000-8000-000000000002'::uuid, 'supp_b', 'كيوتو', false), ('a43a0000-0000-4000-8000-000000000002'::uuid, 'supp_c', 'أوساكا', false),
('a43a0000-0000-4000-8000-000000000003'::uuid, 'supp_a', 'المريخ', true), ('a43a0000-0000-4000-8000-000000000003'::uuid, 'supp_b', 'الزهرة', false), ('a43a0000-0000-4000-8000-000000000003'::uuid, 'supp_c', 'المشتري', false),
('a43a0000-0000-4000-8000-000000000004'::uuid, 'supp_a', 'H2O', true), ('a43a0000-0000-4000-8000-000000000004'::uuid, 'supp_b', 'CO2', false), ('a43a0000-0000-4000-8000-000000000004'::uuid, 'supp_c', 'O2', false),
('a43a0000-0000-4000-8000-000000000005'::uuid, 'supp_a', 'الحوت الأزرق', true), ('a43a0000-0000-4000-8000-000000000005'::uuid, 'supp_b', 'الفيل الأفريقي', false), ('a43a0000-0000-4000-8000-000000000005'::uuid, 'supp_c', 'الزرافة', false),
('a43a0000-0000-4000-8000-000000000006'::uuid, 'supp_a', 'البرتغالية', true), ('a43a0000-0000-4000-8000-000000000006'::uuid, 'supp_b', 'الإسبانية', false), ('a43a0000-0000-4000-8000-000000000006'::uuid, 'supp_c', 'الفرنسية', false),
('a43a0000-0000-4000-8000-000000000007'::uuid, 'supp_a', 'مصر', true), ('a43a0000-0000-4000-8000-000000000007'::uuid, 'supp_b', 'الأردن', false), ('a43a0000-0000-4000-8000-000000000007'::uuid, 'supp_c', 'العراق', false),
('a43a0000-0000-4000-8000-000000000008'::uuid, 'supp_a', 'الفهد', true), ('a43a0000-0000-4000-8000-000000000008'::uuid, 'supp_b', 'الحصان', false), ('a43a0000-0000-4000-8000-000000000008'::uuid, 'supp_c', 'الأسد', false),
('a43a0000-0000-4000-8000-000000000009'::uuid, 'supp_a', 'فيتامين د', true), ('a43a0000-0000-4000-8000-000000000009'::uuid, 'supp_b', 'فيتامين ج', false), ('a43a0000-0000-4000-8000-000000000009'::uuid, 'supp_c', 'فيتامين ب12', false),
('a43a0000-0000-4000-8000-000000000010'::uuid, 'supp_a', 'المحيط الهندي', true), ('a43a0000-0000-4000-8000-000000000010'::uuid, 'supp_b', 'المحيط الأطلسي', false), ('a43a0000-0000-4000-8000-000000000010'::uuid, 'supp_c', 'المحيط الهادئ', false)
ON CONFLICT (challenge_id, choice_id) DO UPDATE SET label = EXCLUDED.label, is_correct = EXCLUDED.is_correct;

INSERT INTO public.challenge_answers (challenge_id, accepted_answer, normalized_answer) VALUES
('a43a0000-0000-4000-8000-000000000001'::uuid, 'آسيا', 'اسيا'), ('a43a0000-0000-4000-8000-000000000002'::uuid, 'طوكيو', 'طوكيو'), ('a43a0000-0000-4000-8000-000000000003'::uuid, 'المريخ', 'المريخ'), ('a43a0000-0000-4000-8000-000000000004'::uuid, 'H2O', 'h2o'), ('a43a0000-0000-4000-8000-000000000005'::uuid, 'الحوت الأزرق', 'الحوتالأزرق'), ('a43a0000-0000-4000-8000-000000000006'::uuid, 'البرتغالية', 'البرتغالية'), ('a43a0000-0000-4000-8000-000000000007'::uuid, 'مصر', 'مصر'), ('a43a0000-0000-4000-8000-000000000008'::uuid, 'الفهد', 'الفهد'), ('a43a0000-0000-4000-8000-000000000009'::uuid, 'فيتامين د', 'فيتاميند'), ('a43a0000-0000-4000-8000-000000000010'::uuid, 'المحيط الهندي', 'المحيطالهندي')
ON CONFLICT (challenge_id, normalized_answer) DO NOTHING;

INSERT INTO public.challenge_content_approvals (challenge_id, source_version, cohort, factual_reviewed, wording_reviewed, religious_reviewed, reviewer_note, approved_at, updated_at)
SELECT id, 43, 'production', true, true, true, 'Supplemental general questions audited for release; one correct answer and three choices.', now(), now()
FROM public.challenges WHERE version = 43
ON CONFLICT (challenge_id) DO UPDATE SET source_version = 43, cohort = 'production', factual_reviewed = true, wording_reviewed = true, religious_reviewed = true, reviewer_note = EXCLUDED.reviewer_note, approved_at = now(), updated_at = now();


INSERT INTO public.challenges (id, type, subtype, prompt, difficulty, time_limit_ms, letter_pool, max_length, version, active, qa_status, qa_notes, weight, validation_mode, validation_rules) VALUES
('a43a0000-0000-4000-8000-000000000011'::uuid, 'knowledge'::challenge_type, 'general'::challenge_subtype, 'ما الغاز الذي تحتاجه النباتات في عملية البناء الضوئي؟', 'normal'::difficulty_level, 20000, NULL, NULL, 43, true, 'approved', 'Audited supplemental question; one correct choice.', 1, 'exact', '{"source":"qaddaha_supplemental_20261205"}'::jsonb)
ON CONFLICT (id) DO UPDATE SET active = true, qa_status = 'approved', updated_at = now();
INSERT INTO public.challenges (id, type, subtype, prompt, difficulty, time_limit_ms, letter_pool, max_length, version, active, qa_status, qa_notes, weight, validation_mode, validation_rules) VALUES
('a43a0000-0000-4000-8000-000000000012'::uuid, 'knowledge'::challenge_type, 'general'::challenge_subtype, 'كم عدد ألوان قوس قزح التقليدية؟', 'normal'::difficulty_level, 20000, ARRAY['س','ب','ع']::text[], 3, 43, true, 'approved', 'Audited supplemental question; one correct choice.', 1, 'exact', '{"source":"qaddaha_supplemental_20261205"}'::jsonb)
ON CONFLICT (id) DO UPDATE SET active = true, qa_status = 'approved', updated_at = now();
INSERT INTO public.challenge_choices (challenge_id, choice_id, label, is_correct) VALUES
('a43a0000-0000-4000-8000-000000000011'::uuid, 'supp_a', 'ثاني أكسيد الكربون', true), ('a43a0000-0000-4000-8000-000000000011'::uuid, 'supp_b', 'الأكسجين', false), ('a43a0000-0000-4000-8000-000000000011'::uuid, 'supp_c', 'النيتروجين', false),
('a43a0000-0000-4000-8000-000000000012'::uuid, 'supp_a', 'سبعة', true), ('a43a0000-0000-4000-8000-000000000012'::uuid, 'supp_b', 'خمسة', false), ('a43a0000-0000-4000-8000-000000000012'::uuid, 'supp_c', 'ثمانية', false)
ON CONFLICT (challenge_id, choice_id) DO UPDATE SET label = EXCLUDED.label, is_correct = EXCLUDED.is_correct;
INSERT INTO public.challenge_answers (challenge_id, accepted_answer, normalized_answer) VALUES
('a43a0000-0000-4000-8000-000000000011'::uuid, 'ثاني أكسيد الكربون', 'ثانياكسيدالكربون'), ('a43a0000-0000-4000-8000-000000000012'::uuid, 'سبعة', 'سبعة')
ON CONFLICT (challenge_id, normalized_answer) DO NOTHING;
INSERT INTO public.challenge_content_approvals (challenge_id, source_version, cohort, factual_reviewed, wording_reviewed, religious_reviewed, reviewer_note, approved_at, updated_at)
SELECT id, 43, 'production', true, true, true, 'Supplemental general question audited for release.', now(), now()
FROM public.challenges WHERE id IN ('a43a0000-0000-4000-8000-000000000011'::uuid, 'a43a0000-0000-4000-8000-000000000012'::uuid)
ON CONFLICT (challenge_id) DO UPDATE SET source_version = 43, cohort = 'production', factual_reviewed = true, wording_reviewed = true, religious_reviewed = true, reviewer_note = EXCLUDED.reviewer_note, approved_at = now(), updated_at = now();

UPDATE public.challenges
SET prompt = 'ما الشيء الذي يضيء السماء نهارًا؟',
    qa_notes = concat_ws('; ', NULLIF(qa_notes, ''), 'Wording corrected: the answer شمس does not begin with س.'),
    updated_at = now()
WHERE id = 'a0000001-0a12-4000-8000-000000000048'::uuid;

TRUNCATE public.solo_leaf_challenges;

WITH playable AS (
  SELECT DISTINCT ON (prompt_key)
         c.id,
         c.version,
         c.prompt_key
  FROM (
    SELECT c.id,
           c.version,
           lower(regexp_replace(regexp_replace(regexp_replace(regexp_replace(trim(c.prompt), '#[0-9]+', '', 'g'), '[؟?]', '', 'g'), '[أإآ]', 'ا', 'g'), '\s+', '', 'g')) AS prompt_key
    FROM public.challenges c
    WHERE c.active = true
      AND c.qa_status = 'approved'
      AND ((c.letter_pool IS NOT NULL AND c.max_length IS NOT NULL AND cardinality(c.letter_pool) > 0)
        OR EXISTS (
          SELECT 1 FROM public.challenge_choices cc
          WHERE cc.challenge_id = c.id
          GROUP BY cc.challenge_id
          HAVING count(*) = 3 AND count(*) FILTER (WHERE cc.is_correct) = 1
        ))
  ) c
  ORDER BY prompt_key, version DESC, id
), numbered AS (
  SELECT id, row_number() OVER (ORDER BY version, id) AS rn
  FROM playable
)
INSERT INTO public.solo_leaf_challenges(stage_number, round_number, challenge_id)
SELECT ((rn - 1) / 5) + 1, ((rn - 1) % 5) + 1, id
FROM numbered
WHERE rn <= 500;

DO $$
DECLARE v_count integer; v_unique integer; v_stages integer; v_min_rounds integer; v_max_rounds integer;
BEGIN
  SELECT count(*), count(DISTINCT challenge_id), count(DISTINCT stage_number), min(rounds), max(rounds)
  INTO v_count, v_unique, v_stages, v_min_rounds, v_max_rounds
  FROM (
    SELECT stage_number, challenge_id, count(*) OVER (PARTITION BY stage_number) AS rounds
    FROM public.solo_leaf_challenges
  ) x;
  IF v_count <> 500 OR v_unique <> 500 OR v_stages <> 100 OR v_min_rounds <> 5 OR v_max_rounds <> 5 THEN
    RAISE EXCEPTION 'INVALID_DEDUPED_SOLO_ALLOCATION: total %, unique %, stages %, rounds %..%', v_count, v_unique, v_stages, v_min_rounds, v_max_rounds;
  END IF;
END $$;

INSERT INTO supabase_migrations.schema_migrations(version, name)
VALUES ('20261205000001', 'dedupe_content_and_fix_daily');

COMMIT;
