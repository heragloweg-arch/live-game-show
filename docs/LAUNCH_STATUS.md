# حالة إطلاق قدها — LIVE

> آخر تحديث: 2026-12-05. هذا الملف يصف ما تم إثباته فقط؛ لا يُعد إعلانًا عن Store Ready أو Global Launch Ready.

## المصدر والـartifact

- **المستودع:** `main`، آخر commit مثبت ومدفوع حاليًا هو `a3d32247` (`chore: refresh release manifest for botanical tree`).
- **الرفع:** تم دفع دفعة التصميم النباتي إلى `origin/main` دون force-push؛ `HEAD` و`origin/main` متطابقان.
- **Build:** `npm run build` نجح، و`PACKAGE_MANIFEST.json` يُولد تلقائيًا من `dist/build-info.json`.
- **Performance:** lazy loading لـLiveKit محفوظ. تحذير chunk الكبير ظاهر كما هو ولم يُخفَ عبر `chunkSizeWarningLimit`.

## Supabase Production

- **Project ref:** `jwhrbadnirwjyinplbmn`.
- **Database:** Production يثبت migrations `20261204000002_docx_and_religion_review_queue` و`20261204000003_activate_reviewed_content_and_solo_allocation` و`20261205000001_dedupe_content_and_fix_daily` بعد `20261202014355_fix_daily_progression_and_direct_players`.
- **Database verification:** version 43 يحتوي 12 سؤالًا إضافيًا active/approved، مع 3 اختيارات وإجابة صحيحة واحدة لكل سؤال. جدول Solo يحتوي 500 challenge_id فريدًا ومفتاح prompt فريدًا، موزعة على 100 مرحلة، وكل مرحلة 5 جولات. لا توجد مجموعات prompt مكررة في allocation. RLS مفعّل على `solo_leaf_challenges`، وRPC `create_solo_match_atomic` قابل للتنفيذ من `service_role` فقط.
- **Daily verification:** السجل المصحح `a0000001-0a12-4000-8000-000000000048` أصبح prompt: «ما الشيء الذي يضيء السماء نهارًا؟». تعريف `record_daily_progress(uuid, integer)` في Production يستخدم aliases مؤهلة (`pr.*` و`r.*`) لمنع ambiguity في `daily_challenges_completed`.
- **Security hardening:** طُبقت حماية إضافية بتقييد تحديث profiles من العميل إلى `username/display_name/avatar_url/onboarding_done`، تقييد `get_public_profiles` إلى `authenticated`، وتصحيح predicate قراءة matches ليطابق `mp.match_id = matches.id`.
- **Content release:** أُطلقت أعلام الدول الرسمية المحددة فقط عندما يحتوي كل سؤال على إجابة صحيحة واحدة؛ لا يوجد bulk activation لبنك `needs_review`.
- **Question-bank review queue (2026-12-04):** بعد تأكيد المالك للمراجعة، دخلت الدفعة Production بنجاح. تم أيضًا تصحيح `ON CONFLICT` في مصدر SQL ليتوافق مع القيد الحقيقي `(challenge_id, normalized_answer)`.
- **Edge Functions المعدلة:** النشر Production نجح للوظائف `match 53`, `room 25`, `answer 23`, `daily 40`, `matchmaking 30`, `team 25`, `tournament 27`, `couple 20`, `account 16`, `safety 18`؛ وكلها `ACTIVE` حسب قراءة Supabase بعد النشر.

| الوظيفة | الحالة | الإصدار المثبت |
|---|---|---:|
| answer | ACTIVE | 23 |
| match | ACTIVE | 53 |
| room | ACTIVE | 25 |
| daily | ACTIVE | 40 |
| matchmaking | ACTIVE | 30 |
| team | ACTIVE | 25 |
| tournament | ACTIVE | 27 |
| couple | ACTIVE | 20 |
| account | ACTIVE | 16 |
| safety | ACTIVE | 18 |

- بقية الوظائف الموجودة في Production بقيت `ACTIVE` ولم تُعاد إعادة نشرها دون تغيير مصدر.
- نشر الوظائف لا يثبت وحده دورة شراء أو إعلان أو اختبار أجهزة متعدد.

## بوابات الجودة

- **PASS محلي:** TypeScript، ESLint بلا أخطاء (تحذير React Hook موجود مسبقًا)، Vitest (30 اختبارًا)، production build، وبوابات production (57 اختبارًا)، وطابور المراجعة (119 سجلًا، 3 اختيارات وإجابة واحدة لكل سجل)، و`git diff --check`. الانتقال بعد `wrong/timeout` تلقائي بعد مهلة عرض قصيرة، والإجابة الصحيحة تبقى بمتابعة يدوية. آخر build بعد commit المصدر نجح، و`PACKAGE_MANIFEST.json` يحمل بصمة commit المولدة.
- **Migration Production:** PASS — `20261205000001` مسجلة فعليًا، وقرئت من Production أرقام version 43 وDaily وتوزيع Solo وفحص التكرار.
- **نشر الوظائف:** PASS للوظائف العشر أعلاه؛ البصمات والإصدارات قرئت من قائمة Supabase بعد النشر.
- **RLS/Auth review:** PASS للفحوص الساكنة وبوابات الأمان؛ سياسات profiles وrooms وmatches وprogress تربط القراءة/الكتابة بـ`auth.uid()` أو عضوية الغرفة/المباراة، ولا توجد صلاحية عميل لـRPC Solo الحساسة. لا يُعد ذلك بديلًا عن E2E بحسابات وأجهزة حقيقية.
- **E2E خارجي:** لا يُرفع إلى دليل مستقل في هذه الدفعة لعدم وجود logs أو screenshots أو IDs قابلة لإعادة التحقق داخل البيئة.
- **AAB / Google Play Billing / Restore / RTDN / AdMob SSV / LiveKit:** `NOT PROVEN` ميدانيًا. وجود Functions الخاصة بها لا يثبت دورة التشغيل الكاملة.

## Soft Launch والواجهة

- **مفعّل في الكود:** شجرة التحدي، Daily، الحساب، قراءة المتجر، المطابقة، البطولة، الفرق، الغرف، المضيف، الثنائي، وCreator.
- **مغلق عمدًا:** `ads=false` و`billing=false` حتى تثبيت AdMob production IDs وSSV، Google Play products، service account، RTDN، AAB موقّع، وشراء/Restore فعلي.
- المؤقت الموحد في الواجهة والخادم 20 ثانية، وتظهر حالة `timeout` بصيغة «فات الأوان»، وملخص المباراة يستخدم رسائل فوز/خسارة/تعادل واضحة.
- شجرة التحدي أعيد تنظيمها كواجهة هاتف كاملة الارتفاع: تمرير رأسي داخل الشاشة، 100 صف ورقة بالتتابع من الأسفل إلى الأعلى، أوراق غير متقابلة على الجانبين، شكل ورقة عضوي مع عرق وسطي وعروق ثانوية وسويقة، جذع مركزي يزداد سُمكًا بعد كل ورقة، وتاج/جذور يظهران عند الغصن الأخير، مع responsive و`prefers-reduced-motion`. أضيف صوت فتح الورقة وصوت إكمالها عبر Web Audio مع احترام تعطيل الصوت. لا يُعتبر ذلك بديلًا عن اختبار الأجهزة الحقيقية.
- **منطقة حديقة قدها 01:** أضيفت كمسار تفاعلي مستقل للمراحل 1–10 باستخدام React وTailwind classes وFramer Motion: خلفية طبقية، مسار SVG منحني، عقد مراحل بحالات مقفلة/مفتوحة/مكتملة، لوحة المرحلة التالية، وشعار قدها الحقيقي. التقدم ما زال مستمدًا من `getSoloJourney` server-authoritative، ولم يتغير عقد الخادم.

## قرار الإطلاق

**NO-GO للإطلاق العام أو إعلان Store Ready.** قاعدة البيانات والمحتوى ووظائف اللعب الأساسية مثبتة Production، لكن ما زال يلزم قبل الإطلاق العام AAB موقّع، Google Play Billing وRestore وRTDN، AdMob SSV، LiveKit، واختبارات تشغيل متعددة الأجهزة قابلة للتدقيق، ثم قياس cohort مثل D1/D7 وإكمال Daily وRematch وتحويل Plus. لا يجوز اعتبار نجاح migrations أو نشر Functions وحده إثباتًا لدورة المتجر أو الدفع أو التشغيل الميداني الكامل.
