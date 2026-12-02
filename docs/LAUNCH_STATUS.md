# حالة إطلاق قدها — LIVE

> آخر تحديث: 2026-12-02. هذا الملف يصف ما تم إثباته فقط؛ لا يُعد إعلانًا عن Store Ready أو Global Launch Ready.

## المصدر والـartifact

- **المستودع:** `main`، آخر commit محلي لهذه الدفعة: `a9ed8af9` (`feat: complete solo progression and direct matches`).
- **الرفع:** حالة المستودع قبل هذه المراجعة كانت نظيفة ومتزامنة؛ لم يُنشأ commit جديد هنا.
- **Build:** `npm run build` نجح، و`PACKAGE_MANIFEST.json` يُولد تلقائيًا من `dist/build-info.json`.
- **Performance:** lazy loading لـLiveKit محفوظ. تحذير chunk الكبير ظاهر كما هو ولم يُخفَ عبر `chunkSizeWarningLimit`.

## Supabase Production

- **Project ref:** `jwhrbadnirwjyinplbmn`.
- **Database:** سجل Production يثبت `20261128000001_unified_challenge_runtime_contract`، ثم migration العقد النهائي للشجرة، ثم migration الحضور والتقدم. أداة Supabase سجلتهما فعليًا بأرقام تنفيذ `20261201025017` و`20261201025031` تحت الاسمين `solo_ten_by_ten_five_question_contract` و`direct_presence_progression`.
- **Database verification:** ثبتت قيود الفروع والأوراق `1..10`، حالات الدعوات الخمس، أعمدة `daily_challenges_completed` و`solo_leaves_completed` و`last_seen_at`، فهرس الحضور، إضافة `match_invites` إلى Realtime، والدوال الجديدة. لم تعد هناك migrations متبقية من الدفعة المطلوبة غير مسجلة في سجل Production.
- **Security hardening:** طُبقت حماية إضافية بتقييد تحديث profiles من العميل إلى `username/display_name/avatar_url/onboarding_done`، تقييد `get_public_profiles` إلى `authenticated`، وتصحيح predicate قراءة matches ليطابق `mp.match_id = matches.id`.
- **Content release:** أُطلقت أعلام الدول الرسمية المحددة فقط عندما يحتوي كل سؤال على إجابة صحيحة واحدة؛ لا يوجد bulk activation لبنك `needs_review`.
- **Edge Functions المعدلة:** `match` نُشرت فعليًا بعد إصلاح مسارات `_shared`، وأصبحت `ACTIVE` بالإصدار 51، `verify_jwt=true`، والبصمة `c7a8d94c657a0d562032054f4158c7ef2605931d7e83113e116d859e65e25033`. Production يثبت أيضًا `room` ACTIVE بالإصدار 24 و`answer` ACTIVE بالإصدار 22.

| الوظيفة | الحالة | الإصدار المثبت |
|---|---|---:|
| answer | ACTIVE | 22 |
| match | ACTIVE | 51 |
| room | ACTIVE | 24 |

- بقية الوظائف الموجودة في Production بقيت `ACTIVE` ولم تُعاد إعادة نشرها دون تغيير مصدر.
- نشر الوظائف لا يثبت وحده دورة شراء أو إعلان أو اختبار أجهزة متعدد.

## بوابات الجودة

- **PASS محلي:** TypeScript، ESLint، Vitest، production gates، contract inventory، content release، solo progression (100 مرحلة/5 أسئلة/4 صحيحة)، production build، و`git diff --check`.
- **E2E خارجي:** لا يُرفع إلى دليل مستقل في هذه الدفعة لعدم وجود logs أو screenshots أو IDs قابلة لإعادة التحقق داخل البيئة.
- **AAB / Google Play Billing / Restore / RTDN / AdMob SSV / LiveKit:** `NOT PROVEN` ميدانيًا. وجود Functions الخاصة بها لا يثبت دورة التشغيل الكاملة.

## Soft Launch والواجهة

- **مفعّل في الكود:** شجرة التحدي، Daily، الحساب، قراءة المتجر، المطابقة، البطولة، الفرق، الغرف، المضيف، الثنائي، وCreator.
- **مغلق عمدًا:** `ads=false` و`billing=false` حتى تثبيت AdMob production IDs وSSV، Google Play products، service account، RTDN، AAB موقّع، وشراء/Restore فعلي.
- المؤقت الموحد في الواجهة والخادم 20 ثانية، وتظهر حالة `timeout` بصيغة «فات الأوان»، وملخص المباراة يستخدم رسائل فوز/خسارة/تعادل واضحة.
- الواجهة تحتفظ بالثيم الداكن والفاتح، safe areas، الهاتف والتابلت، والوضعين الرأسي والأفقي. لا يُعتبر ذلك بديلًا عن اختبار الأجهزة الحقيقية.

## قرار الإطلاق

**NO-GO للإطلاق العام أو إعلان Store Ready.** migrations المطلوبة و`match` الإصدار 51 أصبحت مثبتة فعليًا على Production، لكن Supabase advisories ما زالت تعرض تحذيرات RLS/صلاحيات وأداء يلزم تنظيفها تدريجيًا. يلزم قبل الإطلاق العام إثبات AAB موقّع، Google Play Billing وRestore وRTDN، AdMob SSV، LiveKit، واختبارات تشغيل متعددة الأجهزة قابلة للتدقيق، ثم قياس cohort مثل D1/D7 وإكمال Daily وRematch وتحويل Plus.
