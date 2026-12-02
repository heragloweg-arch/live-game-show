# حالة إطلاق قدها — LIVE

> آخر تحديث: 2026-12-02. هذا الملف يصف ما تم إثباته فقط؛ لا يُعد إعلانًا عن Store Ready أو Global Launch Ready.

## المصدر والـartifact

- **المستودع:** `main`، تم حفظ إصلاحات هذه الدفعة في commit محلي على `main` بعنوان `fix: harden daily progression and match reveal contract`.
- **الرفع:** تم إنشاء commit محلي؛ لم يتم push في هذه الدفعة.
- **Build:** `npm run build` نجح، و`PACKAGE_MANIFEST.json` يُولد تلقائيًا من `dist/build-info.json`.
- **Performance:** lazy loading لـLiveKit محفوظ. تحذير chunk الكبير ظاهر كما هو ولم يُخفَ عبر `chunkSizeWarningLimit`.

## Supabase Production

- **Project ref:** `jwhrbadnirwjyinplbmn`.
- **Database:** سجل Production يثبت migration الإصلاح الجديدة `20261202014355_fix_daily_progression_and_direct_players` بعد migrations العقد النهائي للشجرة والحضور والتقدم.
- **Database verification:** ثبتت قيود الفروع والأوراق `1..10`، حالات الدعوات الخمس، أعمدة `daily_challenges_completed` و`solo_leaves_completed` و`last_seen_at`، فهرس الحضور، إضافة `match_invites` إلى Realtime، والدوال الجديدة. لم تعد هناك migrations متبقية من الدفعة المطلوبة غير مسجلة في سجل Production.
- **Security hardening:** طُبقت حماية إضافية بتقييد تحديث profiles من العميل إلى `username/display_name/avatar_url/onboarding_done`، تقييد `get_public_profiles` إلى `authenticated`، وتصحيح predicate قراءة matches ليطابق `mp.match_id = matches.id`.
- **Content release:** أُطلقت أعلام الدول الرسمية المحددة فقط عندما يحتوي كل سؤال على إجابة صحيحة واحدة؛ لا يوجد bulk activation لبنك `needs_review`.
- **Edge Functions المعدلة:** محاولة نشر `match` من الإصلاح المحلي الأخير وصلت إلى رفع الملفات ثم فشلت قبل النشر برسالة Supabase `401 Invalid access token`. لذلك لم يتغير إصدار `match`، ولا يوجد دليل على نشر الكود المعدل. Production يثبت فقط الإصدارات السابقة: `match` 51، `room` 24، و`answer` 22.

| الوظيفة | الحالة | الإصدار المثبت |
|---|---|---:|
| answer | ACTIVE | 22 |
| match | ACTIVE — الكود الجديد غير منشور | 51 (قديم) |
| room | ACTIVE | 24 |

- بقية الوظائف الموجودة في Production بقيت `ACTIVE` ولم تُعاد إعادة نشرها دون تغيير مصدر.
- نشر الوظائف لا يثبت وحده دورة شراء أو إعلان أو اختبار أجهزة متعدد.

## بوابات الجودة

- **PASS محلي:** TypeScript، ESLint، Vitest، production gates، contract inventory، content release، solo progression (100 مرحلة/5 أسئلة/4 صحيحة)، production build، و`git diff --check`.
- **Migration Production:** PASS — migration `20261202014355` مسجلة، وتواقيع RPC والصلاحيات تحققت بعد التطبيق.
- **نشر match:** BLOCKED — اعتماد Supabase المقدم أعاد `401 Invalid access token`؛ يلزم اعتماد صالح لإعادة المحاولة.
- **E2E خارجي:** لا يُرفع إلى دليل مستقل في هذه الدفعة لعدم وجود logs أو screenshots أو IDs قابلة لإعادة التحقق داخل البيئة.
- **AAB / Google Play Billing / Restore / RTDN / AdMob SSV / LiveKit:** `NOT PROVEN` ميدانيًا. وجود Functions الخاصة بها لا يثبت دورة التشغيل الكاملة.

## Soft Launch والواجهة

- **مفعّل في الكود:** شجرة التحدي، Daily، الحساب، قراءة المتجر، المطابقة، البطولة، الفرق، الغرف، المضيف، الثنائي، وCreator.
- **مغلق عمدًا:** `ads=false` و`billing=false` حتى تثبيت AdMob production IDs وSSV، Google Play products، service account، RTDN، AAB موقّع، وشراء/Restore فعلي.
- المؤقت الموحد في الواجهة والخادم 20 ثانية، وتظهر حالة `timeout` بصيغة «فات الأوان»، وملخص المباراة يستخدم رسائل فوز/خسارة/تعادل واضحة.
- الواجهة تحتفظ بالثيم الداكن والفاتح، safe areas، الهاتف والتابلت، والوضعين الرأسي والأفقي. لا يُعتبر ذلك بديلًا عن اختبار الأجهزة الحقيقية.

## قرار الإطلاق

**NO-GO للإطلاق العام أو إعلان Store Ready.** migration الإصلاح أصبحت مثبتة فعليًا على Production، لكن كود `match` الجديد لم يُنشر بسبب اعتماد غير صالح، وSupabase advisories ما زالت تعرض تحذيرات RLS/صلاحيات وأداء يلزم تنظيفها تدريجيًا. يلزم قبل الإطلاق العام إثبات نشر match بالإصدار/البصمة، ثم AAB موقّع، Google Play Billing وRestore وRTDN، AdMob SSV، LiveKit، واختبارات تشغيل متعددة الأجهزة قابلة للتدقيق، ثم قياس cohort مثل D1/D7 وإكمال Daily وRematch وتحويل Plus.
