# حالة إطلاق قدها — LIVE

> آخر تحديث: 2026-12-15. هذا الملف يصف ما تم إثباته فقط؛ لا يُعد إعلانًا عن Store Ready أو Global Launch Ready.

## تحديث دفعة إصلاح الأخطاء وNotification Outbox — 2027-01-02

- **Commit المصدر:** `0fa438f0bab0f856bd69b803d543b8601ca6532e` على `main`؛ لا يوجد فرع إضافي ولا force-push.
- **النطاق:** إضافة mapper عربي مركزي لأخطاء الشبكة وEdge Functions، توصيله بمسارات Solo/Match وDaily وRoom، وإغلاق تحذيرات Hooks دون تغيير خدمات اللعب أو RPCs أو routing. أُبقيت request codes/status في طبقة الخطأ ولم تُعرض أخطاء `Failed to fetch` الخام للمستخدم في المسارات المعالجة.
- **البوابات المحلية:** TypeScript PASS، ESLint PASS بلا تحذيرات، Vitest `37/37`، Production Gates `133/133`، runtime graph PASS، repository inventory PASS، `git diff --check` PASS، وbuild PASS. بقي تحذير chunk LiveKit الكبير كما هو ولم يُخفَ.
- **Supabase:** طُبقت migration `20270101211500_notification_outbox_inbox_consumer` على المشروع الصحيح `jwhrbadnirwjyinplbmn`. التحقق الحي أثبت `user_notifications` وRLS وسياستين، تنفيذ دوال enqueue/consumer محصورًا بـ`service_role`، وcron `qaddaha-notification-outbox` نشط كل دقيقة. اختبار dedupe/consumer exactly-once مرّ ثم أُعيد `ROLLBACK` ولم تُترك fixture بيانات.
- **Railway:** فحص حي بعد الدفع في `2027-01-02` أعاد HTTP `200` في `/health` و`/ready` و`/build-info.json`، والخدمة `qaddaha-web` سليمة، لكن البصمة ما زالت `cc39ef0ce46e7143f6e44c6475c2a33c0610797a` في `/ready` و`build-info.json` بدل `7a435bfddeec14eb480ec84aa6047a14879221073`. لذلك النشر التلقائي لم يثبت بعد، وRailway يبقى `NOT PROVEN` لهذه الدفعة.
- **E2E الخارجي:** بقي `10/10 BLOCKED_EXTERNAL`؛ لا يوجد PASS مصطنع لـSolo أو Daily أو Quick Match أو الغرف أو LiveKit أو Billing أو AdMob.
- **القرار:** `NO-GO` مستمر. هذه الدفعة تغلق فحوصًا محلية وmigration إشعارات فقط، ولا تثبت AAB موقعًا أو نشر Railway أو جاهزية Store/Soft Launch.

## تحديث تدقيق فعلي — 2027-01-01

- **مرجع المراجعة:** `e72aa82d5e6e2f76497f3dbe42495001063220ec` على `main` في `/tmp/qaddaha-repo-audit`.
- **البوابات المحلية:** `npm ci`، TypeScript، unit `37/37`، Production Gates `133/133`، `npm run ci`، runtime graph، repository inventory، و`npm audit --omit=dev` نجحت. lint نجح مع 4 تحذيرات Hooks في `MatchScreen.tsx` و`DailyChallengeScreen.tsx`.
- **البناء:** نجح Vite، مع تحذير `livekitClient` بحجم خام يقارب `583KB`. `verify:e2e-log` صادق: `10/10 BLOCKED_EXTERNAL`.
- **Android:** `npm run android:release` وصل إلى Gradle ثم توقف لأن `ADMOB_APP_ID` الإنتاجي والتوقيع غير متوفرين؛ لا يوجد AAB موقع مثبت.
- **Railway:** الفحص الحي في 2027-01-01 للنطاق الحالي `https://live-game-show-production.up.railway.app` أعاد HTTP `200` في `/health` و`/ready` و`/build-info.json`. الخدمة هي `qaddaha-web`، لكن `/ready` و`build-info.json` يثبتان commit `cc39ef0ce46e7143f6e44c6475c2a33c0610797a`، وهو ancestor أقدم من HEAD المدقق `e72aa82d5e6e2f76497f3dbe42495001063220ec`. النطاق القديم `live-game-show-production-31045377.up.railway.app` ليس مرجع الفحص الحالي.
- **Supabase وEdge Functions:** لا أعتبر migrations وcron و`tournament` و`google-play-rtdn` وAdvisors مغلقة لهذه النسخة دون سجل تطبيق حي ومقارنة مصدر قابلة لإعادة الإنتاج واختبارات duplicate/concurrency.
- **خطة الإغلاق:** التفاصيل المرتبة ومصفوفة findings في `docs/COMPREHENSIVE_REPOSITORY_AUDIT_2027-01-01_AR.md`.
- **القرار:** `NO-GO` مستمر للنشر العام وStore Ready وSoft Launch حتى إغلاق P0 والأدلة الخارجية وAAB وبيانات المتجر.

## تحديث 2026-12-16 — هوية شاشة الدخول العربية

- **Commit:** `b2cf4cdf` على `main`، ودُفع إلى `origin/main` دون force-push.
- **التعديل:** أصبح العنوان الرئيسي في شاشة الدخول `هل أنت قدها؟` مع بقاء شعار قدها الحقيقي، RTL، حقول المصادقة، سلوك الدخول/إنشاء الحساب، وخدمات Supabase كما هي.
- **التحقق:** TypeScript وESLint وVitest `75/75` وProduction Gates `75/75` و`git diff --check` نجحت. `verify:e2e-log` بقي `10/10 BLOCKED_EXTERNAL`.
- **الحالة:** هذا تحسين بصري/نسخي فقط ولا يثبت Railway أو E2E أو جاهزية المتجر؛ NO-GO مستمر.

## تحديث 2026-12-15 — اعتماد النظام البصري التدريجي

- **Commit:** `e899b6f0` على `main`، ودُفع إلى `origin/main` دون force-push.
- **المرحلة الأولى:** أضيفت طبقة تصميم إضافية `q-shell` و`q-card` و`q-btn` و`q-field` بألوان Aurora/Glass أخف، مع حالات نجاح/خطأ ومؤثر دخول مختصر ودعم `prefers-reduced-motion`.
- **المرحلة الثانية:** رُبطت الطبقة بالشاشات الحالية: تسجيل الدخول، الرئيسية، Daily، Solo/Match، Room، Couple، Host، وLeaderboard. لم تُنسخ `App.tsx` أو شاشات الحزمة التجريبية، ولم تتغير الخدمات أو RPCs أو routing أو بيانات الخادم.
- **المرحلة الثالثة:** بقي نظام الإجابة الموحد الحالي كما هو؛ السؤال، بنك الأحرف، التحقق التلقائي، التلميح والمساعدة والانتقال تظل تحت سلطة الخادم. تحسين الشكل لا يغيّر عقد الإجابة.
- **بوابة الواجهة:** أضيف regression gate يمنع فقدان الطبقة البصرية أو إدخال شاشات تجريبية. Production Gates أصبحت `75/75`، مع نجاح TypeScript وESLint وVitest، و`git diff --check`.
- **E2E الخارجي:** بقي `10/10 BLOCKED_EXTERNAL` بصدق؛ لا تُعد هذه الدفعة إثباتًا لـRailway أو Solo/Daily/الغرف أو LiveKit أو Billing أو AdMob.
- **الحالة:** NO-GO مستمر حتى ظهور الأدلة الخارجية وإغلاق checklist الإطلاق.

## تحديث 2026-12-15 — Daily auto-advance والدمج البصري التدريجي

- **Commit:** `3f6dbb77` على `main`، ودُفع إلى `origin/main` دون force-push.
- **Daily:** بعد نجاح `submitDailyPackSlot` وتثبيت النتيجة الخادمية، تعرض الشاشة النتيجة لمدة `1100ms` ثم تنتقل تلقائيًا إلى المحطة التالية في حالتي الإجابة الصحيحة والخاطئة. أزيل زر المتابعة اليدوي، وعُطلت أزرار المحطات أثناء عرض النتيجة لمنع قطع الانتقال. الإكمال النهائي يبقى في الشاشة نفسها لعرض المكافأة.
- **السلامة:** فشل RPC لا يغيّر السؤال النشط ولا ينشئ نتيجة محلية. أضيف regression gate لعقد الانتقال؛ لا يوجد تغيير في خدمات Supabase أو RPCs.
- **التصميم:** لم تُنسخ حزمة `qaddaha-ui.zip` فوق `src`. استُخدمت الطبقة الحالية `ScreenShell` و`daily-shell` و`result-glow` كأساس آمن، مع إبقاء routing وخدمات اللعب والبيانات الخادمية كما هي. بقية إعادة التجميل ستتم تدريجيًا.
- **البوابات المحلية:** TypeScript وESLint وVitest وProduction Gates `74/74` و`git diff --check` وbuild نجحت. `verify:e2e-log` بقي صادقًا: `10/10 BLOCKED_EXTERNAL`.
- **النشر الخارجي:** لم يُسجل PASS حي لهذه الدفعة بعد؛ يلزم ظهور commit `3f6dbb77` على Railway وإجراء اختبار ميداني قبل اعتبار Daily مثبتًا خارجيًا.

## تحديث 2026-12-14 — تحقق خارجي إضافي

- **Railway (فحص تاريخي):** الطلبات إلى النطاق القديم `live-game-show-production-317b.up.railway.app` أعادت HTTP `404 Application not found` مع `x-railway-fallback: true`. تم تصحيح النطاق في تحديث 2026-12-15 أدناه.
- **GitHub Actions:** تشغيل `Qaddaha CI` للـcommit `19865300` فشل في job `Supabase Edge Function typecheck` داخل خطوة `deno check`، بينما نجح job الويب. لا أعتبر CI أخضر.
- **Edge Functions:** `tournament` ما زالت ACTIVE version `32` و`google-play-rtdn` ACTIVE version `23`، والمصدران الحيان ليسا مثبتين كمطابقة byte-for-byte للمصدر المحلي. لم تُسجل مطابقة حرفية جديدة في هذه الجولة.
- **Supabase Issues:** لا توجد Critical ظاهرة في الفحص الحالي، لكن تحذيرات anonymous access وleaked password protection وRLS init-plan و`get_public_profiles` وduplicate indexes ما زالت قائمة.
- **E2E الخارجي:** `10/10 BLOCKED_EXTERNAL`؛ لم يُثبت تشغيل Solo وDaily وQuick Match والغرف وLiveKit وGoogle Play Billing وAdMob ميدانيًا.
- **الدليل التفصيلي:** `docs/external-verification-2026-12-14.md`.

## تحديث 2026-12-14 — إصلاح فشل Supabase Edge typecheck

- **سبب الفشل:** كانت `supabase/functions/tournament/index.ts` تمرر نتيجة `entries.map(...)` المستنتجة كـ`unknown[]` إلى `buildSingleEliminationRows` الذي يتطلب `readonly string[]`. ظهر الخطأ في السطر 405 كـ`TS2345`.
- **الإصلاح:** تعريف `playerIds: string[]` وتمريره إلى `shuffle<string>` قبل بناء الشبكة.
- **التحقق المحلي:** `deno check` على جميع نقاط الدخول العشرين نجح، واختبار `answerValidator` نجح `3/3`.
- **GitHub Actions:** تشغيل Qaddaha CI للـcommit `0a41af2c` اكتمل `successfully`، بما في ذلك job `Supabase Edge Function typecheck`.
- **Supabase:** نُشرت `tournament` من مصدر `main` بعد الإصلاح، وأصبحت ACTIVE version `33` و`verify_jwt=true`.
- **ما لم يُغلق:** لم تُثبت بعد مطابقة `tournament` و`google-play-rtdn` byte-for-byte، كما أن E2E الخارجي وBilling/AdMob/LiveKit ما زالت غير مثبتة.

## تحديث 2026-12-15 — متابعة الإغلاق الخارجي

- **google-play-rtdn:** النسخة الحية أصبحت ACTIVE version `24` مع `verify_jwt=false`. تم استخراج الملفات الحية والتحقق من وجود helpers الخاصة بـOIDC وbody limit وrate limit وcircuit breaker وledger. لكن محتوى النسخة الحية minified/مختلف نصيًا عن ملفات `main`، لذلك لا تُعد مطابقة byte-for-byte. Hash المصدر المحلي لـ`index.ts` هو `fdffce0de5d0a088cf7292b4a2a12733636e85067f428ce1dcbf82d8607a52b8`، ولا يساوي hash المنصة الحي.
- **Railway:** كان الفحص السابق يستخدم نطاقًا قديمًا `live-game-show-production-317b.up.railway.app`. النطاق الصحيح الظاهر في لوحة المشروع هو `https://live-game-show-production-31045377.up.railway.app`. في 2026-12-15 أعادت المسارات `/ready` و`/build-info.json` و`/health` HTTP `200`، وكانت الخدمة `qaddaha-web` والبصمة الحية `51a2dfc728685f68a51e4d76b96a7d914015a1d5` بمصدر `git-commit`. سبب `Application not found` هو النطاق القديم، وليس فشل build الحالي.
- **Supabase Advisors:** الفحوص مكتملة ولا توجد Critical، لكن التحذيرات ما زالت قائمة: 44 anonymous-access policy، حماية كلمات المرور المسربة معطلة، 33 RLS init-plan، دالة `get_public_profiles` قابلة للتنفيذ من authenticated، فهرسان مكرران، 29 جدول RLS بلا policies، 61 foreign key بلا index، و39 unused index. لا يجوز حذف policies أو indexes جماعيًا قبل مطابقة نموذج الوصول واستخدامات الاستعلام.

## تحديث 2026-12-14 — انتقالات الغرف الذرية

- **المستودع:** commit `8d51d804` على `main`، ودُفع إلى `origin/main` دون force-push.
- **الفحص المحلي:** TypeScript وESLint والاختبارات وProduction Gates `73/73` واختبارات الغرف/الفريق وRed Team P1 `14/14` و`git diff --check` وbuild نجحت. `verify:e2e-log` أبقى السيناريوهات `10/10 BLOCKED_EXTERNAL`؛ لا يوجد PASS ميداني مزيف.
- **Supabase:** migration `20261214030330 / atomic_room_transitions` موجودة في السجل الحي. RPCs الغرف الخمس `SECURITY DEFINER`، والتنفيذ مرفوض عن `anon` و`authenticated` ومتاح لـ`service_role` حسب استعلام حي محدود.
- **room Edge Function:** الحالة `ACTIVE` version `31` و`verify_jwt=false`، والنسخة المنشورة تستدعي `start_room_challenge_atomic` و`expire_room_round_atomic` و`submit_room_answer_atomic` و`reveal_room_round_atomic` و`close_room_round_atomic`. فشل الطلب الأول بسبب مسار entrypoint غير صحيح ولم يبدأ نشر؛ الطلب الثاني نجح.
- **مطابقة المصدر:** تم إثبات وجود العقد الذري في النسخة الحية، لكن لم تُثبت مطابقة حرفية byte-for-byte للمصدر المحلي؛ لذلك تبقى مواءمة Edge Functions غير مغلقة، ولا أعتبر ذلك بديلًا عن مقارنة الملفات الكاملة.
- **Railway وE2E:** ما زالا `NOT PROVEN`/`BLOCKED_EXTERNAL`؛ لم يُثبت `/ready` أو `build-info.json` على commit `8d51d804`، ولم تُنفذ رحلات Solo/Daily/Quick Match/الغرف ميدانيًا.

## المصدر والـartifact

- **المستودع:** `main`؛ دفعة Red Team P1 المحلية ملتزمة على commit `d1fd0af3` دون force-push.
- **Build:** اجتازت الدفعة TypeScript وESLint وVitest `32/32` وProduction Gates `72/72` و`verify:e2e-log` بنتيجة `10/10 BLOCKED_EXTERNAL` و`npm run build` و`git diff --check`.
- **Performance:** لا يزال تحذير chunk الكبير موجودًا كما هو؛ لم يُخفَ عبر `chunkSizeWarningLimit`.

## Supabase Production — Red Team P1

- **Project ref:** `jwhrbadnirwjyinplbmn` فقط.
- **Migration:** طُبقت migration الحية باسم `red_team_outbox_webhook_circuit_v2` بعد تكييفها مع `event_outbox` الموجود مسبقًا في Production؛ لم تُنشأ نسخة بديلة من الجدول.
- **الجداول الحية:** `event_outbox` و`webhook_events` و`provider_circuit_breakers` موجودة.
- **RPCs الحية:** توجد RPCs الخاصة بإدراج/حجز/إكمال/فشل outbox، وledger للـwebhooks، و`provider_circuit_allow/success/failure`؛ الفحص الحي أظهر `SECURITY DEFINER` للدوال المطلوبة. لم يُعتبر ذلك بديلًا عن اختبار ضغط أو E2E.
- **Outbox:** تسجيل `analytics.app_open` في outbox يحدث بعد نجاح `record_app_open_atomic`، وفشل outbox تحذير لا يستبدل تسجيل الجلسة الخادمي.
- **Webhooks:** AdMob SSV وGoogle Play RTDN يتضمنان تحقق التوقيع/OIDC قبل الأثر المالي، وledger idempotency، وحدود body/timeout حيث ينطبق، وrate limit بالـIP المجزأ، وcircuit breaker. RTDN لا ينشئ entitlement من دون receipt محجوز.
- **CORS:** allowlist صريحة تشمل `qaddaha.app` و`www.qaddaha.app` وRailway الرسمي `live-game-show-production-31045377.up.railway.app` وOrigins Capacitor/localhost المعتمدة؛ أزيل قبول Railway العام بنمط wildcard.

## Edge Functions

- **نشر مثبت:** `analytics` أصبحت `ACTIVE` version `14`، و`admob-ssv` أصبحت `ACTIVE` version `22` بعد النشر من مصدر الدفعة مع الملفات المشتركة المطلوبة.
- **لم يُثبت بعد:** لم تُثبت مطابقة `tournament` و`google-play-rtdn` حرفيًا byte-for-byte مع المصدر المحلي؛ وجود النسخ ACTIVE لا يكفي لإغلاق المواءمة.
- نشر Edge Functions لا يثبت وحده صحة مزودي Google/AdMob أو دورة الدفع الكاملة.

## Railway وE2E والمتجر

- **Railway:** النطاق الحالي `https://live-game-show-production-31045377.up.railway.app` أعاد `/ready` و`/build-info.json` و`/health` HTTP `200`، والبصمة الحية `51a2dfc728685f68a51e4d76b96a7d914015a1d5` بمصدر `git-commit`؛ لا تزال هذه النتيجة لا تثبت E2E.
- **E2E الخارجي:** `BLOCKED_EXTERNAL`؛ لا توجد سجلات ميدانية قابلة لإعادة التحقق لرحلات Solo/Daily/الغرف/1v1/الشبكة/الحظر/الحذف/LiveKit.
- **AAB / Google Play Billing / Restore / RTDN / AdMob SSV / LiveKit:** `NOT PROVEN` ميدانيًا.

## قرار الإطلاق

**NO-GO للإطلاق العام أو إعلان Store Ready.** أغلقت البوابات المحلية وطبقت migration Red Team P1 وتحققنا من كائنات Supabase، لكن نشر/مطابقة كل الوظائف وRailway وE2E الخارجي وChecklist المتجر لم تُثبت بالكامل.

## تقرير الدفعة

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
- **دفعة قدها — 2026-12-13**
- **Commit:** `d1fd0af3` — `security: harden webhooks and add provider resilience`
- **النطاق:** CORS allowlist، حماية webhooks، ledger idempotency، outbox/circuit breaker، bracket batching، واختبارات Red Team P1.
- **المخاطر المتبقية:** نشر tournament وgoogle-play-rtdn والتحقق الحرفي من المصدر الحي، Railway readiness، E2E ميداني، Billing/AdMob/LiveKit/AAB.
- **Soft Launch؟** لا — مشروط بإغلاق الأدلة الخارجية وChecklist المشروع.

## تحديث 2026-12-16 — توحيد الهوية البصرية على كامل التطبيق

- **Commit:** `7fde8726` على `main`؛ دفعة محلية مثبتة دون إنشاء فرع أو تغيير routing.
- **النطاق:** تم تطبيق `q-shell` على جذور الشاشات المباشرة، وتوحيد البطاقات إلى `q-card`، والأزرار إلى `q-btn` مع variants `q-btn-primary/secondary/ghost/gold`، والحقول إلى `q-field` عبر الشاشات الثانوية والمكونات الداخلية: الملف الشخصي، المتجر، الاشتراكات، البطولات، الفرق، الدعوات، Matchmaking، الإدارة/المبدعين، لوحات الغرف، وملخص نهاية المباراة، إضافة إلى الشاشات الرئيسية.
- **الحماية:** لم تتغير الخدمات أو RPCs أو routes أو منطق الإجابة أو مصدر الحقيقة الخادمي. تم إصلاح حالات الأزرار الديناميكية دون خصائص JSX مكررة، وأضيفت تغطية `q-field` لحقل الإجابة النصية.
- **بوابة التصميم:** أضيف regression gate يفحص كل ملفات `src/screens` و`src/components`، يمنع الكلاسات القديمة، ويتحقق من الغلاف المشترك والأزرار التفاعلية.
- **البوابات المحلية:** TypeScript ناجح، ESLint ناجح، Vitest `32/32`، Production Gates `76/76`، build ناجح بلا تحذيرات `Duplicate className`، و`git diff --check` ناجح. تم تحديث `PACKAGE_MANIFEST.json` من build commit الحالي.
- **E2E الخارجي:** `10/10 BLOCKED_EXTERNAL` بصدق؛ لم تثبت هذه الدفعة Railway أو Supabase الحي أو Solo/Daily/Quick Match/الغرف/LiveKit/Billing/AdMob ميدانيًا.
- **الحالة:** NO-GO مستمر. هذه دفعة هوية واجهة محلية ولا تعني Store Ready أو Global Launch Ready.
