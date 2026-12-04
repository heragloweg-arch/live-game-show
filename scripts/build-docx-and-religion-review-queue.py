import hashlib
import json
import re
import unicodedata
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / 'content/question-bank/docx-100-review-queue.json'
OUT_JSON = ROOT / 'content/question-bank/docx-and-religion-review-queue.json'
OUT_SQL = ROOT / 'content/question-bank/20261204000002_docx_and_religion_review_queue.sql'

ARABIC = 'ابتثجحخدذرزسشصضطظعغفقكلمنهوي'
CORRECTIONS = {
    5: {'answer': 'مؤلفون على مر العصور'},
    10: {'answer': 'أوروبا', 'options': ['أوروبا', 'آسيا', 'أمريكا الشمالية']},
    14: {'answer': 'دمشق', 'options': ['دمشق', 'القدس', 'أثينا']},
    17: {'answer': 'كريستوفر كولومبوس'},
    20: {'answer': 'جبال الأنديز', 'options': ['جبال الأنديز', 'جبال الهيمالايا', 'جبال الروكي']},
    23: {'answer': 'عظمة الركاب', 'options': ['عظمة الركاب', 'عظمة الفخذ', 'عظمة الترقوة']},
    30: {'answer': 'الفهد (الشيتا)', 'options': ['الفهد (الشيتا)', 'الحصان', 'الأسد']},
    43: {'answer': 'ألعاب القوى', 'options': ['ألعاب القوى', 'كرة القدم', 'السباحة']},
    47: {'exclude': True},
    51: {'answer': 'أوروغواي', 'options': ['أوروغواي', 'البرازيل', 'الأرجنتين']},
    57: {'answer': 'باريس', 'options': ['باريس', 'روما', 'مدريد']},
    59: {'answer': 'بيليه', 'options': ['بيليه', 'مارادونا', 'رونالدو']},
    65: {'answer': 'بيل غيتس', 'options': ['بيل غيتس', 'ستيف جوبز', 'مارك زوكربيرغ']},
    74: {'answer': 'واي فاي'},
    76: {'exclude': True},
    99: {'answer': 'الحبار الضخم'},
}

RELIGION = [
    ('من لُقّب بالصديق؟', ['أبو بكر الصديق', 'عمر بن الخطاب', 'عثمان بن عفان'], 0, 'companions'),
    ('من لُقّب بالفاروق؟', ['عمر بن الخطاب', 'علي بن أبي طالب', 'خالد بن الوليد'], 0, 'companions'),
    ('من لُقّب بذي النورين؟', ['عثمان بن عفان', 'أبو بكر الصديق', 'سعد بن أبي وقاص'], 0, 'companions'),
    ('من لُقّب بسيف الله المسلول؟', ['خالد بن الوليد', 'حمزة بن عبد المطلب', 'الزبير بن العوام'], 0, 'companions'),
    ('من لُقّب بأمين الأمة؟', ['أبو عبيدة بن الجراح', 'بلال بن رباح', 'معاذ بن جبل'], 0, 'companions'),
    ('من لُقّب بحبر الأمة وترجمان القرآن؟', ['عبد الله بن عباس', 'عبد الله بن عمر', 'زيد بن ثابت'], 0, 'companions'),
    ('من لُقّب بأمين سر رسول الله ﷺ؟', ['حذيفة بن اليمان', 'أبو هريرة', 'سلمان الفارسي'], 0, 'companions'),
    ('من هو مؤذن رسول الله ﷺ الأشهر؟', ['بلال بن رباح', 'سعد بن معاذ', 'أبو ذر الغفاري'], 0, 'companions'),
    ('من الصحابي الذي نام في فراش النبي ﷺ ليلة الهجرة؟', ['علي بن أبي طالب', 'عثمان بن عفان', 'طلحة بن عبيد الله'], 0, 'seerah'),
    ('من صاحب النبي ﷺ في الغار أثناء الهجرة؟', ['أبو بكر الصديق', 'عمر بن الخطاب', 'الزبير بن العوام'], 0, 'seerah'),
    ('إلى أي مدينة هاجر النبي ﷺ؟', ['المدينة المنورة', 'الطائف', 'القدس'], 0, 'seerah'),
    ('ما اسم الغار الذي اختبأ فيه النبي ﷺ وأبو بكر أثناء الهجرة؟', ['غار ثور', 'غار حراء', 'غار أحد'], 0, 'seerah'),
    ('في أي مدينة وُلد النبي محمد ﷺ؟', ['مكة المكرمة', 'المدينة المنورة', 'الطائف'], 0, 'seerah'),
    ('ما اسم والد النبي محمد ﷺ؟', ['عبد الله بن عبد المطلب', 'أبو طالب', 'عبد المطلب بن هاشم'], 0, 'seerah'),
    ('ما اسم أم النبي محمد ﷺ؟', ['آمنة بنت وهب', 'حليمة السعدية', 'خديجة بنت خويلد'], 0, 'seerah'),
    ('من أول زوجات النبي ﷺ إسلامًا؟', ['خديجة بنت خويلد', 'عائشة بنت أبي بكر', 'حفصة بنت عمر'], 0, 'seerah'),
    ('من أول من آمن من الصبيان؟', ['علي بن أبي طالب', 'عبد الله بن عباس', 'الحسن بن علي'], 0, 'seerah'),
    ('ما أول ما نزل من القرآن الكريم؟', ['اقرأ باسم ربك الذي خلق', 'الحمد لله رب العالمين', 'يا أيها المدثر'], 0, 'seerah'),
    ('في أي غار نزل الوحي أول مرة؟', ['غار حراء', 'غار ثور', 'غار أحد'], 0, 'seerah'),
    ('ما اسم مرضعة النبي ﷺ من بني سعد؟', ['حليمة السعدية', 'ثويبة الأسلمية', 'آمنة بنت وهب'], 0, 'seerah'),
    ('ما السورة التي تُسمى أم الكتاب؟', ['الفاتحة', 'البقرة', 'الإخلاص'], 0, 'surahs'),
    ('ما أطول سورة في القرآن الكريم؟', ['البقرة', 'آل عمران', 'النساء'], 0, 'surahs'),
    ('ما أقصر سورة في القرآن الكريم من حيث عدد الآيات؟', ['الكوثر', 'العصر', 'النصر'], 0, 'surahs'),
    ('ما السورة التي لا تبدأ بالبسملة؟', ['التوبة', 'الأنفال', 'يوسف'], 0, 'surahs'),
    ('ما السورة التي تُسمى قلب القرآن؟', ['يس', 'الرحمن', 'الملك'], 0, 'surahs'),
    ('ما السورة التي سُمّيت باسم امرأة؟', ['مريم', 'النساء', 'المجادلة'], 0, 'surahs'),
    ('ما السورة التي وردت فيها البسملة مرتين؟', ['النمل', 'الفاتحة', 'التوبة'], 0, 'surahs'),
    ('ما السورة التي تُسمى عروس القرآن؟', ['الرحمن', 'الواقعة', 'الملك'], 0, 'surahs'),
    ('ما السورة التي تتحدث عن أصحاب الفيل؟', ['الفيل', 'قريش', 'الماعون'], 0, 'surahs'),
    ('ما السورة التي تبدأ بـ: قل هو الله أحد؟', ['الإخلاص', 'الفلق', 'الناس'], 0, 'surahs'),
    ('ما السورة التي تبدأ بـ: قل أعوذ برب الفلق؟', ['الفلق', 'الإخلاص', 'الناس'], 0, 'surahs'),
    ('ما السورة التي تبدأ بـ: قل أعوذ برب الناس؟', ['الناس', 'الفلق', 'الكافرون'], 0, 'surahs'),
    ('كم عدد سور القرآن الكريم؟', ['114 سورة', '110 سور', '120 سورة'], 0, 'surahs'),
    ('ما أول سورة في ترتيب المصحف؟', ['الفاتحة', 'البقرة', 'العلق'], 0, 'surahs'),
    ('ما آخر سورة في ترتيب المصحف؟', ['الناس', 'الإخلاص', 'الفلق'], 0, 'surahs'),
    ('ما السورة التي ورد فيها ذكر ليلة القدر؟', ['القدر', 'الدخان', 'العلق'], 0, 'surahs'),
    ('ما السورة التي تُسمى بني إسرائيل؟', ['الإسراء', 'الكهف', 'طه'], 0, 'surahs'),
    ('ما السورة التي سُمّيت باسم قبيلة النبي ﷺ؟', ['قريش', 'الأنفال', 'محمد'], 0, 'surahs'),
    ('ما أول معركة كبرى في الإسلام؟', ['غزوة بدر', 'غزوة أحد', 'غزوة الخندق'], 0, 'seerah'),
    ('في أي غزوة استُشهد حمزة بن عبد المطلب رضي الله عنه؟', ['غزوة أحد', 'غزوة بدر', 'غزوة تبوك'], 0, 'seerah'),
    ('ما اسم المعاهدة التي عقدها النبي ﷺ مع قريش؟', ['صلح الحديبية', 'بيعة العقبة', 'وثيقة المدينة'], 0, 'seerah'),
    ('ما اسم البيعة التي سبقت الهجرة إلى المدينة؟', ['بيعة العقبة', 'بيعة الرضوان', 'بيعة النساء'], 0, 'seerah'),
    ('ما أول مسجد بُني في الإسلام؟', ['مسجد قباء', 'المسجد النبوي', 'المسجد الحرام'], 0, 'seerah'),
    ('ما المسجد الذي بناه النبي ﷺ بعد الهجرة في المدينة؟', ['المسجد النبوي', 'مسجد قباء', 'المسجد الأقصى'], 0, 'seerah'),
    ('في أي عام وقع فتح مكة؟', ['8 هـ', '2 هـ', '10 هـ'], 0, 'seerah'),
    ('من آخر الأنبياء والمرسلين؟', ['محمد ﷺ', 'عيسى عليه السلام', 'موسى عليه السلام'], 0, 'seerah'),
    ('من الملك الموكل بالوحي؟', ['جبريل عليه السلام', 'ميكائيل عليه السلام', 'إسرافيل عليه السلام'], 0, 'seerah'),
    ('من الصحابي الذي جمع الناس على مصحف واحد في خلافته؟', ['عثمان بن عفان', 'أبو بكر الصديق', 'عمر بن الخطاب'], 0, 'companions'),
    ('من أول الخلفاء الراشدين؟', ['أبو بكر الصديق', 'عمر بن الخطاب', 'علي بن أبي طالب'], 0, 'companions'),
    ('من ثاني الخلفاء الراشدين؟', ['عمر بن الخطاب', 'عثمان بن عفان', 'أبو بكر الصديق'], 0, 'companions'),
    ('من ثالث الخلفاء الراشدين؟', ['عثمان بن عفان', 'علي بن أبي طالب', 'عمر بن الخطاب'], 0, 'companions'),
    ('من رابع الخلفاء الراشدين؟', ['علي بن أبي طالب', 'عثمان بن عفان', 'الحسن بن علي'], 0, 'companions'),
]


def norm(text):
    text = unicodedata.normalize('NFKC', text).lower()
    text = re.sub(r'[\u064B-\u065F\u0670]', '', text)
    text = re.sub(r'[إأآٱ]', 'ا', text).replace('ى', 'ي').replace('ة', 'ه')
    return re.sub(r'[^\w\u0600-\u06FF]+', '', text)


def sql(text):
    return "'" + text.replace("'", "''") + "'"


def uid(prefix, key):
    return hashlib.md5(f'qaddaha:{prefix}:{key}'.encode()).hexdigest()


def letter_pool(answer):
    chars = [c for c in answer if c.strip() and c not in '0123456789.,؛؟!()-/()']
    pool = chars[:]
    for c in ARABIC:
        if len(pool) >= len(chars) + 5:
            break
        if c not in pool:
            pool.append(c)
    return pool, len(chars)


def main():
    source = json.loads(SOURCE.read_text(encoding='utf-8'))
    records = []
    for q in source:
        n = q['sourceQuestionNumber']
        if q.get('correctIndex') is None or CORRECTIONS.get(n, {}).get('exclude'):
            continue
        fix = CORRECTIONS.get(n, {})
        options = fix.get('options') or [q['options'][q['correctIndex']]] + [o for i, o in enumerate(q['options']) if i != q['correctIndex']][:2]
        answer = fix.get('answer') or q['options'][q['correctIndex']]
        if answer not in options:
            options = [answer] + options[:2]
        options = options[:3]
        records.append({'id': uid('docx', n), 'source': '100_سؤال_مسابقات_عامة.docx', 'sourceQuestionNumber': n, 'type': 'knowledge', 'subtype': 'general', 'prompt': q['prompt'], 'options': options, 'correctIndex': options.index(answer), 'answer': answer, 'difficulty': q.get('difficulty', 'normal'), 'active': False, 'qaStatus': 'needs_review', 'reviewFlags': ['wording_review_required'], 'sourceAnswerEvidence': q.get('sourceAnswerEvidence')})
    # Keep the requested release batch exactly at 50 religion questions.
    for i, (prompt, options, correct, subtype) in enumerate(RELIGION[:50], 1):
        answer = options[correct]
        records.append({'id': uid('religion', i), 'source': 'religion-review-queue', 'sourceQuestionNumber': i, 'type': 'knowledge', 'subtype': 'religion', 'prompt': prompt, 'options': options, 'correctIndex': correct, 'answer': answer, 'difficulty': 'normal', 'active': False, 'qaStatus': 'needs_review', 'reviewFlags': ['factual_review_required', 'wording_review_required', 'religious_review_required'], 'sourceAnswerEvidence': 'Quran.com surah index / Ministry of Awqaf seerah source / needs specialist review'})
    OUT_JSON.write_text(json.dumps(records, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')

    lines = ['-- Inactive review queue: repaired DOCX candidates + 50 religion questions.', '-- No row is activated by this migration. Religious questions require specialist review.', 'BEGIN;']
    for r in records:
        pool, max_len = letter_pool(r['answer'])
        rules = {'source': r['source'], 'sourceQuestionNumber': r['sourceQuestionNumber'], 'reviewFlags': r['reviewFlags'], 'answerEvidence': r['sourceAnswerEvidence']}
        lines.append(f"INSERT INTO public.challenges (id,type,subtype,prompt,difficulty,time_limit_ms,letter_pool,max_length,version,active,qa_status,qa_notes,weight,validation_mode,validation_rules) VALUES ('{r['id']}'::uuid,'{r['type']}'::challenge_type,'{r['subtype']}'::challenge_subtype,{sql(r['prompt'])},'{r['difficulty']}'::difficulty_level,20000,ARRAY[{','.join(sql(c) for c in pool)}]::text[],{max_len},42,false,'needs_review',{sql('Review queue; ' + ','.join(r['reviewFlags']))},1,'exact',{sql(json.dumps(rules, ensure_ascii=False, separators=(',', ':')))}::jsonb) ON CONFLICT (id) DO NOTHING;")
        for i, opt in enumerate(r['options']):
            lines.append(f"INSERT INTO public.challenge_choices (challenge_id,choice_id,label,is_correct) VALUES ('{r['id']}'::uuid,'review_{i}',{sql(opt)},{str(i == r['correctIndex']).lower()}) ON CONFLICT (challenge_id,choice_id) DO NOTHING;")
        lines.append(f"INSERT INTO public.challenge_answers (challenge_id,accepted_answer,normalized_answer) VALUES ('{r['id']}'::uuid,{sql(r['answer'])},{sql(norm(r['answer']))}) ON CONFLICT (challenge_id) DO NOTHING;")
    lines += ['COMMIT;', '']
    OUT_SQL.write_text('\n'.join(lines), encoding='utf-8')
    print(f'generated {len(records)} review questions ({len(records)-50} DOCX candidates, 50 religion)')


if __name__ == '__main__':
    main()
