# حالة إطلاق قدها — LIVE

> آخر تحديث: 2026-12-11. هذا الملف يصف ما تم إثباته فقط؛ لا يُعد إعلانًا عن Store Ready أو Global Launch Ready.

## المصدر والـartifact

- **المستودع:** `main`؛ النسخة البرمجية المنشورة لوظائف Supabase في هذه المرحلة مبنية على commit `6e4dfad4`، وأسماء migrations المحلية متزامنة مع أرقام الإصدارات المسجلة في Production.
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

- **مفعّل في الكود:** غابة التحدي، Daily، الحساب، قراءة المتجر، المطابقة، البطولة، الفرق، الغرف، المضيف، الثنائي، وCreator.
- **مغلق عمدًا:** `ads=false` و`billing=false` حتى تثبيت AdMob production IDs وSSV، Google Play products، service account، RTDN، AAB موقّع، وشراء/Restore فعلي.
- المؤقت الموحد في الواجهة والخادم 20 ثانية، وتظهر حالة `timeout` بصيغة «خليك أسرع»، مع رسائل فورية «إجابة صحيحة» و«إجابة خاطئة». الأسئلة 1–4 تنتقل ذريًا تلقائيًا بعد النتيجة، والسؤال الخامس ينتظر الإعلانين ثم يعرض زر «متابعة».
- **غابة التحدي:** أُعيد تنظيم المراحل 1–100 داخل عشر مناطق غابة مختلفة بصريًا، مع توزيع شبه عشوائي مضبوط للعقد، ومن دون خيط/حبل مركزي. لكل منطقة لون ومزاج وطبقات نباتية مختلفة، مع عقد مقفلة/مفتوحة/مكتملة، يراعات، ضباب، جذور وأرضية، responsive و`prefers-reduced-motion`.
- أضيفت أصوات تفاعلية لفتح المرحلة، النقر، الإجابة الصحيحة، الإجابة الخاطئة، انتهاء الوقت، وإكمال المنطقة عبر Web Audio مع احترام تعطيل الصوت. التقدم مستمد من `getSoloJourney` server-authoritative، ولم يتغير عقد الخادم.

## قرار الإطلاق

**NO-GO للإطلاق العام أو إعلان Store Ready.** قاعدة البيانات والمحتوى ووظائف اللعب الأساسية مثبتة Production، لكن ما زال يلزم قبل الإطلاق العام AAB موقّع، Google Play Billing وRestore وRTDN، AdMob SSV، LiveKit، واختبارات تشغيل متعددة الأجهزة قابلة للتدقيق، ثم قياس cohort مثل D1/D7 وإكمال Daily وRematch وتحويل Plus. لا يجوز اعتبار نجاح migrations أو نشر Functions وحده إثباتًا لدورة المتجر أو الدفع أو التشغيل الميداني الكامل.


## تحديث 2026-12-09 — الاستجابة واتساق الجولات

اجتازت هذه المرحلة بواباتها المحلية على فرع `fix/responsive-auth-garden-20261208` المبني على `main` عند `911d86df`. شملت التغييرات تقييد الشعار والوسائط على الشاشات الضيقة، تحسين حقول الدخول وأهداف اللمس، تحديث بيانات الغرفة في polling الاحتياطي، تثبيت تقدير المؤقت بمرساة وقت خادم وساعة رتيبة، والتحقق الخادمي من مرحلة الغابة قبل إنشاء المباراة.

في فحص النشر على Railway، تجاوز عرض الصفحة 1689 بكسل عند نافذة 1280 بكسل بسبب الشعار، وكانت بعض عناصر المصادقة أصغر من أهداف اللمس المعتادة. بعد الإصلاح، لم يظهر تمرير أفقي في المعاينة المحلية عند عروض 320 و375 و390 و768 و1024 و1366 بكسل؛ وبلغ ارتفاع حقول الدخول 46 بكسل على الأقل والأزرار 44 بكسل على الأقل. [1]

أضيف ترحيلان محليان: الأول يزامن حفظ الإجابة مع إغلاق الجولة عبر قفل المباراة والجولة نفسيهما، ويرفض الإجابة بعد الإغلاق أو انتهاء الوقت؛ والثاني يقدّم `pg_catalog` في مسار البحث لدالة تقدم الغابة. كما أصبح استعلام الإجابة المكررة محدودًا بالمستخدم والمباراة والجولة، وأضيفت إعادة محاولة محدودة لتسجيل التقدم واستعادة لقطة الملف والرصيد عند إعادة التسوية.

نجحت بوابات الإنتاج في 60 اختبارًا، ونجحت اختبارات Vitest في 32 اختبارًا ضمن 12 ملفًا. نجحت فحوص TypeScript وESLint، وفحوص عقود 20 Edge Function و45 RPC، والتقدم الفردي ومحتوى الأسئلة، وبناء 99 ملف JavaScript مع قفل الإنتاج. بقي تحذير chunk LiveKit عند 558.99 كيلوبايت بعد التصغير.

طُبّق الترحيلان على مشروع Supabase النشط `jwhrbadnirwjyinplbmn`. يؤكد سجل Supabase البعيد إصداري التطبيق `20261209013722` و`20261209013732`، وتمت مواءمة أسماء ملفات الترحيل المحلية معهما لتفادي إعادة التطبيق عند استخدام CLI لاحقًا. وتأكدت قراءة الدالتين من قاعدة البيانات: `submit_answer_atomic` و`complete_solo_journey_leaf` تعملان بصلاحية `SECURITY DEFINER` مع `search_path` مضبوط، وامتياز التنفيذ محصور في `postgres` و`service_role`.

اكتمل فحص Supabase للأمن والأداء والصحة، لكنه سجّل تحذيرات قائمة تشمل سياسات RLS تمنح دور `public` قراءة على جداول، وتعطيل فحص كلمات المرور المسرّبة، ودالة `get_public_profiles` من نوع `SECURITY DEFINER` قابلة للاستدعاء من `authenticated`، إضافة إلى ملاحظات أداء. على `answer_submissions` تحديدًا، يقيّد شرط السياسة القراءة بـ`auth.uid() = user_id`، لكن يلزم فرز بقية التحذيرات قبل إعلان اجتياز مراجعة الأمان.

دُفع الفرع `fix/responsive-auth-garden-20261208` إلى GitHub، وفُتح PR رقم 3 إلى `main`. عند تسجيل هذا التحديث لم يُدمج PR ولم يحدث نشر يدوي إلى Railway، ولم تُنشر وظائف Edge. لذلك يبقى قرار الإطلاق `NO-GO` إلى أن تُراجع تحذيرات Supabase، وتُختبر وظيفة التدفق الذري بتزامن فعلي، وتُغلق اختبارات E2E للغرف والغابة والأجهزة الفعلية، ثم تُستكمل بوابات Billing وAdMob وLiveKit وAAB الموقّع.

## تحديث 2026-12-09 — بوابات PR #3

فشل أول تشغيل CI لأن اختبار الترحيل أشار إلى اسمي ملفين قبل مواءمتهما مع إصداري Supabase المسجلين `20261209013722` و`20261209013732`. حدّثت مساري الاختبار إلى الاسمين الفعليين. كشف تدقيق الاعتمادات أيضًا ثغرتين عاليتَي الخطورة في `react-router` و`react-router-dom` عند الإصدار `7.18.4`؛ رُفع الاعتمادان إلى `7.18.7` ضمن الإصدار الرئيسي نفسه.

بعد هذه الإصلاحات اجتازت الفحوص المحلية TypeScript وESLint وVitest بنتيجة 32/32، وبوابات الإنتاج بنتيجة 60/60، وبناء Vite، وفحوص العقود والإطلاق والمحتوى والتقدم الفردي. اجتاز تدقيق اعتمادات الإنتاج بنتيجة صفر ثغرات. PR #3 هو بوابة الدمج، ولا يُدمج قبل نجاح فحوص GitHub على رأسه النهائي.

تُظهر سجلات GitHub أن آخر نشر Production المسمى `Deployed to Railway` يطابق رأس `main` عند `911d86df`. هذا يشير إلى احتمال بدء نشر تلقائي بعد الدمج؛ إعداد الفرع المتصل لم يُتحقق منه داخل لوحة Railway لأنها تتطلب تسجيل دخول، ولم يُطلق نشر يدوي.

**References**

[1]: https://live-game-show-production-31045377.up.railway.app/ "تطبيق قدها المنشور على Railway"
[2]: https://github.com/heragloweg-arch/live-game-show "مستودع قدها على GitHub"
[3]: https://github.com/heragloweg-arch/live-game-show/tree/fix/responsive-auth-garden-20261208 "فرع إصلاح الاستجابة واتساق الجولات"


## تحديث 2026-12-11 — ترحيلات الأمان ونشر Edge Functions

طُبقت migrations الثلاث على مشروع Supabase Production `jwhrbadnirwjyinplbmn`، وأعيدت تسمية ملفاتها محليًا حتى يطابق بادئ كل ملف رقم الإصدار المسجل في سجل Supabase:

| الإصدار المسجل | migration |
|---:|---|
| `20261211145934` | `20261211000001_atomic_team_join` |
| `20261211145953` | `20261211000002_atomic_tournament_bracket_claim` |
| `20261211150005` | `20261211000003_rate_limit_cleanup_and_definer_search_path` |

تحققنا من وجود `join_team_atomic` و`claim_tournament_bracket_generation` و`release_tournament_bracket_generation` و`cleanup_rate_limit_buckets`. كل دوال `SECURITY DEFINER` الجديدة والمشددة تستخدم `search_path = pg_catalog, pg_temp`، والتنفيذ محصور في `postgres` و`service_role`. لا يملك `anon` أو `authenticated` صلاحية تنفيذها. بقيت 26 صفًا في `rate_limit_buckets` كما كانت؛ لم تُشغّل دالة التنظيف ولم تُحذف بيانات. `pg_cron` غير مثبت في Production، لذلك لم تُجدول الدالة للتشغيل الدوري.

نُشرت الوظائف الثماني عشرة المتأثرة وأصبحت جميعها `ACTIVE`. بقيت وظيفتا `admob-ssv` و`google-play-rtdn` دون إعادة نشر لأن مصدرهما لم يتغير في هذه الدفعة.

| الوظيفة | الإصدار بعد النشر | `verify_jwt` |
|---|---:|---|
| account | 18 | false |
| analytics | 10 | false |
| answer | 25 | true |
| couple | 22 | true |
| creator | 17 | false |
| daily | 42 | true |
| economy | 24 | true |
| match | 55 | true |
| matchmaking | 32 | true |
| metrics | 33 | true |
| overlay | 21 | false |
| room | 29 | false |
| safety | 20 | true |
| subscription | 26 | true |
| team | 27 | false |
| tiktok | 17 | false |
| tournament | 29 | true |
| voice | 26 | false |

قورنت الملفات المنشورة في `team` و`tournament` حرفيًا بمصدر المستودع. تطابق المصدران وملفات `_shared` التابعة لهما؛ `team` يستدعي `join_team_atomic` و`enforceRequestRateLimit`، و`tournament` يستدعي RPCs الحجز والاسترداد ويتحقق من عدد مباريات الشبكة. تؤكد مراجعة المصدر المحلي أن الوظائف الثماني عشرة المتأثرة تستورد rate limiter المشترك. لم تتغير إعدادات `verify_jwt` عن القيم الحية السابقة.

بعد مواءمة أسماء migrations، نجح `npm run ci`، وVitest بنتيجة 32/32، وProduction Gates بنتيجة 63/63، و`git diff --check`. بقي تحذير حزمة LiveKit الأكبر من 500 كيلوبايت ظاهرًا في build. هذا التحديث لا يغيّر قرار الإطلاق: يبقى `NO-GO` إلى أن تُغلق بوابات Billing وAdMob وLiveKit وAAB الموقّع واختبارات الأجهزة الفعلية.

### المرحلة التالية من خطة Red Team

## تحديث 2026-12-12 — إزالة N+1 في البطولة

أُزيلت استعلامات N+1 من مسارات البطولة في المصدر المحلي: `list` يستخدم RPC `list_tournaments_with_entry_counts` دفعيًا، وتوليد الشبكة يحدّث seeds عبر `update_tournament_entry_seeds_batch` ثم يبني كل الصفوف في الذاكرة ويدخلها دفعة واحدة، كما صار توليد round-robin إدراجًا دفعيًا. أضيفت بوابة regression مستقلة لهذه العقود، وتحديث بوابة البطولة المشتركة.

تحقق Supabase الحي على المشروع `jwhrbadnirwjyinplbmn` من migration `20261211152646` التي توفر RPCs الدفعة، ومن migration الفهارس `20261211232134` المسجلة باسم `20261212020000_tournament_batch_indexes`. الفهارس الحية الثلاثة موجودة: `idx_tournament_entries_tid_points` و`idx_tournament_matches_tid_round_index` و`idx_tournament_matches_tid_status_round`. RPCs الدفعة قابلة للتنفيذ من `service_role` فقط ومرفوضة عن `authenticated`.

البوابات المحلية بعد التعديل: typecheck PASS، lint PASS، Vitest `32/32` PASS، Production Gates `67/67` PASS، regression البطولة `13/13` PASS، build PASS، و`git diff --check` PASS. ظهر تحذير حجم chunk LiveKit المعتاد، كما أبلغ `npm ci` عن 23 تنبيهًا في تبعيات موجودة؛ لم تُجرَ ترقية قسرية.

لم تُغلق هذه الدفعة تضييق CORS أو حماية Webhooks/WAF أو outbox/circuit breakers؛ ولا تغيّر قرار الإطلاق: **NO-GO** حتى الأدلة الخارجية وChecklist الإطلاق، كما أن نشر Edge Function وRailway يحتاج تحققًا حيًا مستقلًا بعد تسجيل commit هذه الدفعة.

### المرحلة التالية من خطة Red Team

بعد نشر نسخة `tournament` الجديدة والتحقق من بصمتها الحية، يلي ذلك تضييق CORS إلى allowlist صريحة، ثم حماية Webhooks بحد body/timeout/rate limit ومراقبة retry، ثم outbox وcircuit breakers ومراقبة الأداء، وفق ترتيب التقرير.

## تحديث 2026-12-12 — Webhooks وOutbox وCircuit Breakers

طُبقت migration `20261212040000_webhook_outbox` فعليًا على Supabase Production للمشروع `jwhrbadnirwjyinplbmn`. تحققت القراءة الحية من جدول `event_outbox` ومن RPCs `enqueue_outbox_event` و`claim_outbox_events` و`complete_outbox_event` و`fail_outbox_event`، كما تحققت صلاحية التنفيذ لـ`service_role` ورفضها عن `authenticated`. يحتوي outbox على dedupe key، وحالات pending/processing/completed/failed، وleases، و`available_at`، وعدّاد محاولات.

أضيف تسجيل حدث analytics داخل المعاملة نفسها في `record_app_open_atomic`. Topics الحالية هي `analytics` و`notification`. لم يُبنَ consumer أو worker مجدول بعد، لذلك تبقى معالجة الأحداث المؤجلة مرحلة لاحقة ولا تُعد الإشعارات مفعّلة بمجرد وجود الجدول.

حُميت `admob-ssv` بحد URL، وrate limiting عام، وECDSA verification، ومنع التكرار، وcircuit breaker لجلب مفاتيح AdMob. حُميت `google-play-rtdn` بحد body قدره 256KB، ومهلة قراءة قدرها 5 ثوانٍ، وrate limiting، والتحقق من OIDC، وcircuit breakers لجلب مفاتيح OIDC وطلبات Google Play الخارجية. استجابات body غير الصالح أو المتجاوز للحد تستخدم 413/408 حيث ينطبق ذلك.

الإصدارات الحية بعد النشر: `admob-ssv` الإصدار 20 وحالته `ACTIVE`، و`google-play-rtdn` الإصدار 22 وحالته `ACTIVE`. كلاهما يستخدم `verify_jwt=false` لأن التحقق الخاص بالـwebhook يتم داخل الوظيفة. اختبار RTDN بدون Authorization أعاد HTTP 503 برسالة أن إعداد مصادقة webhook غير متاح في البيئة الحالية، ولم يشغّل reconciliation. اختبار AdMob بدون إعداد SSV أعاد HTTP 503، لذلك لم يصل إلى مسار التحقق من التوقيع أو حد الرابط.

نتائج التحقق المحلي: Production Gates `72/72`، وVitest `32/32` ضمن 12 ملفًا، وTypeScript PASS، وESLint PASS، وbuild PASS. ظهر تحذير LiveKit المعتاد لأن chunk بعد التصغير أكبر من 500KB. أضيف regression test مستقل لتغطية عقود Webhooks وOutbox وCircuit Breakers.

الـcircuit breaker الحالي process/isolate-local داخل Edge Function، وليس distributed. يحتاج الحمل العالي إلى تقييم تخزين الحالة في Supabase أو Redis. كما أن outbox يحتاج consumer فعليًا مع claim/complete/fail وجدولة تشغيل قبل الاعتماد عليه للتحليلات أو الإشعارات في الإنتاج.
