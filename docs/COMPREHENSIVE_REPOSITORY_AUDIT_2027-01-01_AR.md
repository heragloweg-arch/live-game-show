# تدقيق مستودع قدها وخطة الإغلاق — 1 يناير 2027

## القرار

المستودع عند `e72aa82d5e6e2f76497f3dbe42495001063220ec` صالح كأساس تنفيذ، لكنه **NO-GO** للنشر العام أو إعلان Store Ready. Railway الحالي يعمل، لكنه منشور على commit أقدم `cc39ef0ce46e7143f6e44c6475c2a33c0610797a` وليس على HEAD المدقق، وAAB الإنتاجي غير مبني، واختبارات E2E وBilling وAdMob وLiveKit لا تملك أدلة ميدانية.

وجود نجاح محلي لا يعوّض الأدلة الخارجية. سيبقى `docs/E2E_EXECUTION_LOG_AR.md` عند `10/10 BLOCKED_EXTERNAL` حتى تُرفق نتائج جهاز وحساب وطلب قابل لإعادة التحقق.

## نطاق التدقيق ومصدر الحقيقة

تمت مراجعة clone كامل من `main` في `/tmp/qaddaha-repo-audit` عند commit `e72aa82d5e6e2f76497f3dbe42495001063220ec`. يحتوي على `src` و`supabase` و`android` و`scripts` و`services` وملفات Railway وCI.

التقارير التاريخية استُخدمت كسجل تغييرات فقط. حالة القرار مبنية على الكود الحالي ونتائج الأوامر الحالية والفحص الحي الذي أُجري في 2027-01-01.

## نتائج الفحوص الحالية

| الفحص | النتيجة الحالية | الدلالة |
|---|---:|---|
| `npm ci --legacy-peer-deps` | PASS | التبعيات قابلة للتثبيت في Node `22.23.4` |
| `npm run typecheck` | PASS | لا أخطاء TypeScript |
| `npm run lint` | PASS مع 4 تحذيرات | التحذيرات في Hooks وليست أخطاء مانعة |
| `npm test -- --run` | 37/37 PASS | تغطية الوحدة الحالية ناجحة |
| `npm run test:production-gates` | 133/133 PASS | العقود والبوابات المحلية الحالية ناجحة |
| `npm run ci` | PASS | build والعقود وmanifest وbundle ناجحة |
| `npm run verify:e2e-log` | PASS كحارس أمانة | 10/10 ما زالت `BLOCKED_EXTERNAL` |
| `npm run verify:runtime-graph` | PASS | 147 ملف runtime قابلة للوصول، ولا جداول public غير مرتبطة |
| `npm run verify:repository-inventory` | PASS | 594 ملفًا لها مسار إنتاج أو سبب موثق |
| `npm audit --omit=dev` | 0 vulnerabilities | لا ثغرات npm إنتاجية معروفة في نتيجة الفحص |
| `npm run android:release` | BLOCKED_EXTERNAL | Gradle بدأ، ثم رفض البناء دون `ADMOB_APP_ID` إنتاجي وتوقيع release |
| Railway `/health`, `/ready`, `/build-info.json` | PASS حي جزئي | HTTP 200، الخدمة `qaddaha-web`، لكن commit الحي أقدم من HEAD الحالي |

ظهر تحذير حجم في البناء: `livekitClient` بحجم خام يقارب `583KB` وgzip يقارب `153KB`. بوابة الميزانية الحالية تمر، لكن يجب تسجيله كعمل أداء قبل التوسع.

## مصفوفة الفجوات الحالية

| ID | الشدة | الدليل الحالي | الأثر | الإغلاق المطلوب | الحالة |
|---|---|---|---|---|---|
| P0-EXT-01 | حرجة | النطاق الحالي يعيد 200، لكن `/ready` و`build-info.json` يثبتان `cc39ef0…` بينما HEAD هو `e72aa82d…` | المستخدم يختبر artifact قديمًا لا يطابق نسخة التدقيق | نشر `main` الحالي، ثم إثبات `/health` و`/ready` و`/build-info.json` و`commit=e72aa82d…` أو commit الإصلاح | مفتوحة |
| P0-EXT-02 | حرجة | `docs/E2E_EXECUTION_LOG_AR.md` = 10/10 `BLOCKED_EXTERNAL` | حلقة اللعب غير مثبتة على Staging | تشغيل Solo وDaily و1v1 وRoom وHost وDelete وnetwork/background بحسابات اختبار منفصلة، مع request/match/round IDs منزوعة الأسرار | مفتوحة |
| P0-EXT-03 | حرجة | `npm run android:release` يتوقف عند `android/app/build.gradle:20-24` | لا يوجد AAB إنتاجي موقع | توفير `ADMOB_APP_ID` إنتاجي وkeystore من secret manager، ثم بناء AAB وتوقيعه وفحص applicationId وtargetSdk وSHA | مفتوحة |
| P0-DB-01 | عالية | migration تنظف `rate_limit_buckets` وتوجد جداول cron، لكن لا يوجد دليل حي مرفق من `cron.job` لهذه النسخة | تراكم buckets قد يرفع كلفة القراءة والتخزين | تطبيق/تأكيد migration `20261227192921_qaddaha_rate_limit_cleanup_cron.sql` على المشروع الصحيح، ثم تسجيل نتيجة job وسطر cleanup دوري | غير مثبتة خارجيًا |
| P0-DB-02 | عالية | outbox consumers موجودة في `20261231131115_analytics_outbox_consumer_and_cron.sql` و`20270101211500_notification_outbox_inbox_consumer.sql` | وجود SQL لا يثبت أن cron يعمل وأن retry/dead-letter تُستهلك | اختبار `process_analytics_outbox_batch` و`process_notification_outbox_batch` حيًا، وإثبات completed/failed/dead_letter وjob schedules | غير مثبتة خارجيًا |
| P0-DB-03 | عالية | تقرير Advisors السابق سجل anonymous policies وRLS init-plan و`get_public_profiles` وindexes | مساحة وصول وصيانة غير محسومة | تصنيف كل تحذير إلى إصلاح أو قبول موثق، ثم إعادة Advisors وحفظ نتيجة المشروع `jwhrbadnirwjyinplbmn` | مفتوحة |
| P0-FN-01 | عالية | `LAUNCH_STATUS.md:35,51,83` يذكر أن `tournament` و`google-play-rtdn` غير مثبتين byte-for-byte | احتمال drift بين source وEdge runtime | نشرهما من `main` الحالي، حفظ versions، استخراج source/hash بطريقة قابلة لإعادة الإنتاج، ومقارنة كل `_shared` dependency | مفتوحة |
| P0-SEC-01 | عالية | `supabase/functions/_shared/cors.ts:19-37` allowlist صريحة؛ هذه نقطة جيدة | يجب منع رجوع wildcard أو نطاقات Railway عامة | إبقاء allowlist محددة، اختبار unknown origin وpreflight لكل webhook وfunction، وإثبات headers الحية | يحتاج دليل حي |
| P0-SEC-02 | عالية | `supabase/functions/account/index.ts:49-74` يحضّر الحذف ثم يحذف Auth ويؤجل finalize عند الفشل | خطأ finalize يحتاج reconciliation حتى لا تبقى حالة معلقة | اختبار حذف كامل، فشل Auth قابل للإعادة، فشل finalize، ثم فحص بقاء البيانات المسموح بها فقط | مفتوحة ميدانيًا |
| P1-UI-01 | متوسطة | `MatchScreen.tsx:164,191` و`DailyChallengeScreen.tsx:80,111` | تحذيرات Hooks قد تسبب stale closure في انتقالات اللعب | إصلاح dependency arrays أو تثبيت callbacks، ثم إعادة lint وtest ورحلة next-round | مفتوحة |
| P1-UX-01 | عالية | `RoomChallengePanel.tsx:114,142,155` و`useServerMatch.ts:129-153` يمران رسائل أخطاء خامًا | قد يظهر للمستخدم `Failed to fetch` أو رسالة داخلية بدل العربية | طبقة `mapUserFacingError` موحدة لكل API، مع حفظ request ID للسجل فقط، واختبار offline/401/409/429/503 | مفتوحة |
| P1-PERF-01 | متوسطة | build يحذر من `livekitClient` 583KB | تحميل أولي وأداء أضعف على الجوال | إبقاء LiveKit في import كسول لمسار الصوت، قياس LCP/INP/CLS وp95 قبل وبعد، وعدم إخفاء التحذير برفع الحد فقط | مفتوحة |
| P1-STORE-01 | عالية | شاشة الحذف موجودة في `App.tsx:62`، لكن Railway 404 يجعل الرابط الخارجي غير قابل للاستخدام | رفض Google Play إذا كان رابط web deletion غير صالح | إصلاح Railway، اختبار الرابط العام دون جلسة، وتأكيد مسار login ثم deletion على حساب تجريبي |
| P1-STORE-02 | عالية | حذف الحساب داخل التطبيق موجود في `ProfileScreen.tsx:157` و`AccountDeletionScreen.tsx:14-28` | يجب إثبات حذف السجل والبيانات والسياسات على Android | تنفيذ اختبار ميداني، توثيق الاحتفاظ القانوني، وإكمال Data Safety/Data deletion في Play Console |
| P1-STORE-03 | عالية | Billing code وRTDN موجودان، لكن التقرير الحالي لا يحمل شراء/restore/duplicate messageId حيًا | لا entitlement موثق | Play internal test: purchase, verify, acknowledge, restore, duplicate RTDN, void/refund، ثم سجل sanitized |
| P1-STORE-04 | عالية | AdMob وSSV موجودان، لكن لا اختبار device/SSV حي | خطر مكافأة غير موثقة أو إعلانات غير صالحة | اختبار consent، rewarded، SSV signature، duplicate event، no-fill، وبيانات الخصوصية |
| P1-STORE-05 | عالية | المشروع Android فقط حاليًا، مع متطلبات Apple مذكورة في نطاق العمل | لا يمكن إعلان توافق Apple دون target iOS فعلي وmetadata وprivacy | قرار نطاق: إما تنفيذ iOS فعلي، أو عدم الإعلان عن توافق Apple في هذه الدفعة. عند التنفيذ: Sign in, IAP/StoreKit, deletion, App Privacy, screenshots, review notes |
| P2-SCALE-01 | متوسطة | لا توجد نتائج load/RUM/traces مرفقة للـHEAD الحالي | السعة وp95 غير معروفة | load 50/250/1000 على Staging، قياس 429/5xx/p95، ثم EXPLAIN للمسارات الساخنة |
| P2-OPS-01 | متوسطة | circuit breaker موجود محليًا داخل Edge isolate | الحالة ليست distributed عند التوسع | إثبات الحدود الحالية، إضافة alerting، وقرار Supabase state أو مزود موزع بناءً على القياسات لا الافتراض |

## ملاحظات كودية لا ينبغي تجاهلها

`write-build-info.mjs:32-47` يدعم متغيرات Railway/CI ويرفض fingerprint غير قائم على commit. هذا السلوك صحيح، لكن Railway الحالي لا يصل إلى مرحلة build أو runtime لأن النطاق يعيد fallback 404. إصلاح النطاق والخدمة يسبق أي تعديل جديد على fingerprint.

`railway.toml:3-7` يكرر build/start commands صحيحة مبدئيًا. يجب فحص أن الخدمة المرتبطة فعلًا بالمستودع والفرع `main` هي `qaddaha-web`، وأن النطاق الحالي يشير إليها، وألا يكون الطلب موجّهًا إلى مشروع قديم.

`android/app/build.gradle:20-24` يمنع release ناقصًا. لا يُلغى هذا الحارس ولا يُستخدم test AdMob ID في release.

`src/components/room/RoomChallengePanel.tsx` و`src/hooks/useServerMatch.ts` يمرران رسائل الاستثناء إلى الواجهة. هذا مصدر مباشر محتمل لظهور `Failed to fetch` أو رسائل مزود خارجي. الإصلاح المطلوب في طبقة API وليس بإخفاء الخطأ داخل شاشة واحدة.

`supabase/functions/match/index.ts:560-581` يعيد `ROUND_ADVANCE_UNAVAILABLE` بعد retry ذري. هذا عقد فشل سليم من جهة منع انتقال محلي كاذب، لكنه يحتاج E2E يثبت أن retry لا يكرر المكافأة وأن الجولة التالية تُقرأ من الخادم عند نجاح المحاولة.

`src/screens/match/MatchScreen.tsx:157-191` يستخدم `handleNext` داخل effect مع تعطيل lint جزئي. يجب تثبيت الاعتماديات بدل إسكات التحذير، لأن هذا المسار يلامس الانتقال التلقائي الذي سبق أن ظهر فيه خلل Solo.

## خطة التنفيذ المرتبة

### P0 — إعادة الخدمة وإغلاق المصدر والقاعدة

1. **Railway:** من لوحة المالك، تأكيد المشروع والخدمة والفرع المتصل، إزالة النطاق الميت أو إعادة ربطه، ثم Redeploy من `e72aa82d…`. يجب تسجيل deployment ID وcommit واسم الخدمة. لا يُقبل نجاح بلا JSON من `/ready` و`/build-info.json`.
2. **Supabase:** أخذ backup/نقطة استرجاع، ثم تطبيق migrations غير المسجلة على `jwhrbadnirwjyinplbmn` فقط. فحص `schema_migrations` و`cron.job` وامتيازات RPC بعد التطبيق.
3. **Functions:** نشر `tournament` و`google-play-rtdn` من نفس `main`. حفظ الإصدار وإعداد `verify_jwt` الصحيح لكل وظيفة. تنفيذ مقارنة مصدر/نسخة حية قابلة لإعادة الإنتاج بدل الاكتفاء بوجود ACTIVE.
4. **Security Advisors:** بناء جدول قرار لكل تحذير. إصلاح leaked-password protection وRLS init-plan و`get_public_profiles` وصلاحيات anonymous فقط بعد فحص callers. لا حذف جماعي للفهارس دون `EXPLAIN`.
5. **Atomicity:** تشغيل اختبارات تزامن منفصلة للمكافأة، الإجابة، next-round، team join/pickup، tournament claim/prizes، room transitions، وRTDN duplicate. النتيجة المطلوبة: أثر واحد ومكافأة واحدة عند الإعادة أو السباق.
6. **Error contract:** إنشاء قاموس أخطاء عربي موحد مع `code`, `retryable`, `requestId`. يمنع إرجاع stack أو provider text للعميل. يحتفظ الخادم بالتفاصيل في logs منزوعة الأسرار.
7. **Hooks:** إصلاح التحذيرات الأربعة، ثم إعادة `lint`, `test`, `production-gates`, `build`.

### P1 — قبول تشغيلي ومتطلبات المتجر

1. بناء AAB موقع من commit ثابت باستخدام Node `22.22+` و`ADMOB_APP_ID` إنتاجي وkeystore خارج Git. فحص `com.qaddaha.challenges`, target SDK 36، versionCode، وmanifest permissions.
2. رفع AAB إلى Play Internal Testing. تنفيذ الشراء التجريبي والتحقق والاستعادة وRTDN المكرر والإلغاء/الاسترداد.
3. تنفيذ E2E على جهازين وحسابين تجريبيين: Solo leaf 1→2، Daily ثلاث محطات، Quick Match، Room start→answer→reveal→close، 1v1، background/network، block/voice، delete account.
4. ملء `E2E_EXECUTION_LOG_AR.md` فقط بنتائج حقيقية. كل PASS يحمل commit والجهاز والتاريخ وrequest/match/round IDs منزوعة الأسرار.
5. إصلاح Railway قبل نشر رابط حذف الحساب. اختبار `/delete-account` من متصفح نظيف، ومن داخل التطبيق، والتحقق من حذف Auth والبيانات المسموح بحذفها.
6. إكمال Google Play Data Safety وData deletion وcontent rating وprivacy URL وsupport URL وstore listing باللغة العربية.
7. Apple: لا يُقال إن التطبيق متوافق مع App Store حتى يوجد target iOS واختبار فعلي. عند التنفيذ، يجب توفير حذف الحساب داخل التطبيق، Privacy Policy داخل التطبيق وApp Store Connect، App Privacy، وشراء StoreKit أو إزالة المسارات غير المدعومة.
8. اختبار LiveKit وAdMob consent/SSV على جهاز فعلي، مع مراقبة التكلفة وعدم كشف tokens.

### P2 — الأداء والتوسع

1. اختبار تحميل Staging على 50 ثم 250 ثم 1000 مستخدم، مع سيناريوهات matchmaking وanswer وroom وdaily.
2. تسجيل p50/p95/p99 و429 و5xx وDB lock wait وfunction latency وcron backlog.
3. تشغيل Lighthouse واتصالات جوال، ثم RUM لـLCP وINP وCLS بعد موافقة الخصوصية.
4. تقسيم LiveKit من المسار الأولي وقياس أثره. لا ترفع `chunkSizeWarningLimit` كحل وحيد.
5. فحص `EXPLAIN ANALYZE` للبطولات والـleaderboard وround reads وoutbox claims. لا تعتمد read replica أو partitioning قبل ظهور قياس يبرره.
6. ربط alerts لـRailway readiness وSupabase errors وdead-letter وprovider circuit وrate-limit cleanup.

## بوابة قبول كل مرحلة

لا تُغلق P0 إلا عندما تكون نتيجة Railway 200 على المسارات الثلاثة، وmigration/cron/function live evidence محفوظة، وAdvisors عالية الخطورة مصنفة، وتنجح concurrency tests.

لا تُغلق P1 إلا عندما يكون AAB موقعًا من commit معروفًا، وتنجح رحلات الأجهزة، وتُثبت دورة Billing/RTDN وAdMob/SSV وLiveKit، وتعمل روابط الحذف.

لا تُغلق P2 إلا بملف قياسات يحوي الحمل والاتصال والـp95 والـ5xx وقرارات السعة.

## ما يحتاجه المالك

- صلاحية Railway على المشروع الذي يجب أن يخدم `qaddaha-web`، وتأكيد النطاق الإنتاجي الصحيح.
- صلاحية Supabase للمشروع `jwhrbadnirwjyinplbmn` مع backup قبل migration.
- حساب Play Console مع Internal Testing، منتجات Billing، RTDN topic، وبيانات Data Safety.
- `ADMOB_APP_ID` وAdMob SSV وإعداد UMP/consent الإنتاجي.
- LiveKit production credentials.
- جهاز Android فعلي وحسابان تجريبيان وشبكة Wi‑Fi وشبكة جوال.
- keystore محفوظ في CI أو secret manager، وليس في Git أو المحادثة.
- قرار صريح بشأن نطاق iOS قبل ادعاء التوافق مع Apple.

## ما لا يجوز اعتباره منجزًا

لا يجوز اعتبار نجاح `npm run ci` اختبارًا ميدانيًا. لا يجوز اعتبار Edge Function `ACTIVE` مطابقة للمصدر دون مقارنة قابلة لإعادة الإنتاج. لا يجوز اعتبار رابط Railway صالحًا مع 404 fallback. لا يجوز رفع AAB debug أو test AdMob ID. لا يجوز تعبئة `PASS` في سجل E2E اعتمادًا على build أو unit tests.

## مراجع المتاجر

تطلب Google Play من التطبيق الذي ينشئ حسابًا مسار حذف داخل التطبيق ورابط ويب لطلب حذف الحساب والبيانات، مع استكمال أسئلة Data Safety الخاصة بالحذف. [1]

توضح Google أن خادم التطبيق يجب أن يدير دورة الشراء والتحقق من entitlement وRTDN، وأن يضمن uniqueness لـ`messageId` حتى لا تعاد معالجة الإشعار. [2]

تطلب Apple من التطبيقات التي تدعم إنشاء الحساب بدء حذف الحساب من داخل التطبيق، مع حذف سجل الحساب والبيانات المرتبطة أو شرح ما يلزم الاحتفاظ به قانونيًا. [3]

## References

[1]: https://support.google.com/googleplay/android-developer/answer/13327111?hl=en "Google Play account deletion requirements"
[2]: https://developer.android.com/google/play/billing/backend "Google Play Billing backend integration"
[3]: https://developer.apple.com/help/app-review/guideline-reference/5-1-1-account-deletion/ "Apple account deletion guideline 5.1.1(v)"
