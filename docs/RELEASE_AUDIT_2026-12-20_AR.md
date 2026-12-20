# تقرير تدقيق إطلاق قدها

**تاريخ التدقيق:** 2026-12-20
**النطاق:** المستودع، طبقات React/Vite/Capacitor، Supabase migrations/RPCs/Edge Functions، الأداء، قابلية التوسع، الواجهة وتجربة الاستخدام.
**الحالة:** Request Changes قبل الإطلاق العام.

## الحكم التنفيذي

يمتلك المشروع أساسًا جيدًا: تقسيم مسارات lazy، سياسات RLS محسّنة جزئيًا، RPCs ذرية لمسارات اللعب والمكافآت، مفاتيح idempotency في الإجابات، واختبارات إنتاجية ناجحة. لا توجد مفاتيح service role أو مفاتيح خاصة متتبعة في المستودع، ولم يظهر استخدام `eval` أو `dangerouslySetInnerHTML` في فحص المصدر.

لا تزال هناك ثغرتان عاليتا الأولوية قبل النشر: القراءة المباشرة الواسعة لجدول `profiles`، وحجز رمز Google Play قبل التحقق من Google. توجد أيضًا فجوات متوسطة في إخفاء أخطاء الخادم، حدود أحجام الطلبات، ذرية نشر تحديات المبدعين، pagination، وتداخل polling.

## نتائج أمنية

### SEC-01 — High — كشف أعمدة داخلية من `profiles`

`profiles_select` تستخدم `USING (true)` مع منح SELECT للمستخدمين المصادقين. هذا يسمح بقراءة أعمدة مثل `coins` و`xp` و`wins` و`losses` و`total_matches` و`is_owner` من أي ملف شخصي.

**المواضع:**

- `supabase/migrations/20260311000001_init_schema.sql:12-25,291-293`
- `supabase/migrations/20261018015744_separate_public_profile_view.sql:3-4`
- `supabase/migrations/20261219000001_security_rls_hardening.sql:11-35`

**الإجراء المطلوب:** سحب SELECT المباشر من `anon` و`authenticated`، ثم توفير projection عام محدود عبر view/RPC. يجب إضافة اختبار امتيازات يتأكد من فشل القراءة المباشرة وعدم كشف الحقول الداخلية.

### SEC-02 — High — حجز رمز Google Play قبل التحقق

`verify_google` يحجز رمز الشراء ويربطه بالمستخدم قبل التحقق من Google Play. يستطيع مستخدم مصادق إرسال رمز يخص مستخدمًا آخر، فيُحجز الرمز ثم يفشل التحقق، مما يعطل محاولة المالك الحقيقي لاحقًا.

**المواضع:**

- `supabase/functions/subscription/index.ts:147-170`
- `supabase/migrations/20261017151854_google_play_receipt_reservation.sql:28-57`

**الإجراء المطلوب:** التحقق من Google أولًا، ثم تنفيذ claim ذري مشروط بنجاح التحقق. يجب أن تكون حالات `pending/rejected` مؤقتة ولا تمنع المالك الحقيقي بعد الفشل.

### SEC-03 — Medium — إعادة أخطاء داخلية للمستخدم

تُعاد `String(e)` أو `error.message` مباشرة في بعض Edge Functions. قد تكشف هذه الرسائل أسماء جداول وأعمدة وقيود PostgreSQL وتفاصيل التنفيذ.

**المواضع:** creator وtournament وvoice ووظائف مشابهة.

**الإجراء المطلوب:** إعادة رسالة عامة ورمز أعمال ثابت، مع تسجيل التفاصيل داخليًا باستخدام correlation ID.

### SEC-04 — Medium — غياب حد مشترك لأجسام طلبات Edge Functions

تستخدم عدة وظائف `await req.json()` مباشرة دون حد bytes أو مهلة parsing مشتركة. هذا يفتح باب استنزاف الذاكرة ووقت التنفيذ للمستخدمين المصادقين.

**الإجراء المطلوب:** تطبيق قارئ body محدود مع رفض مبكر للحجم، ثم schema validation للنوع والمدى.

### SEC-05 — Low/Medium — مصدر صلاحية المالك مشتق من بريد لا يتزامن

يُشتق `is_owner` عند تحديث profile، ولا توجد مزامنة عند تغيير بريد `auth.users`. كما لا ينبغي أن يكون flag مكشوفًا مصدرًا للصلاحيات.

**الإجراء المطلوب:** اعتماد دور خادمي مُدار، وإعادة التحقق من الصلاحية داخل كل endpoint إداري.

## نتائج الأداء وقابلية التوسع

- نشر Creator متعدد الخطوات بلا transaction واحد، وقد يترك challenge ناقصًا.
- قوائم Tournament وبعض standings بلا pagination أو حد server-side.
- restore للاشتراكات ينفذ عمليات Google Play متسلسلة بلا حد واضح لعدد العناصر.
- Room وHost وOverlay وبعض matchmaking تستخدم `setInterval(async ...)` وتسمح بتداخل الطلبات.
- Realtime يطلق refresh كاملًا بالتوازي مع polling احتياطي، وقد يكتب state قديمًا بعد state أحدث.
- Daily يقرأ عدة جداول قبل RPC الذرية، مما يزيد latency وعدد القراءات.
- لا توجد في CI بوابة Lighthouse أو bundle budget أو load test أو RUM.
- أكبر chunks الحالية تشمل LiveKit بحوالي 583KB raw وSupabase بحوالي 223KB raw، مع تحذير Vite من chunk يتجاوز 500KB.

## نتائج الواجهة وتجربة الاستخدام

### Preserve

- الهوية العربية الداكنة ذات التوهج السينمائي.
- اتجاه RTL والشعار والأصول المحولة إلى WebP.
- lazy routes وProtectedLayout.
- حالات skeleton وempty وerror الموجودة.
- اختيار Cairo وIBM Plex Sans Arabic.
- focus-visible وprefers-reduced-motion في أجزاء مهمة.

### Improve

- توحيد tokens للألوان والنصوص والمسافات والزوايا والظلال.
- رفع تباين النصوص الثانوية التي تستخدم `white/35–55`.
- إزالة `maximum-scale=1.0, user-scalable=no`.
- إضافة labels وARIA إلى Room code وmic toggle وMatch back وRoom errors.
- رفع hit areas الصغيرة في Play على شاشات 320–390px إلى 44px.
- توحيد Loading/Empty/Error primitives.
- إضافة retry للحالات القابلة للاسترداد.
- تقليل تراكب blur/glow والحركة في الشاشات الكثيفة.
- دعم reduced motion داخل Framer Motion نفسه.
- إضافة route ErrorBoundary وfocus/scroll restoration.
- lazy loading ونسخ responsive للشعار وصورة الشجرة.

### Remove

- النص التقني `SERVER` من واجهة المستخدم النهائية.
- النصوص التشغيلية الأصغر من 12px.
- الأسهم التفاعلية التي تقل مساحة لمسها عن 44px.
- منع تكبير الصفحة.

## الفحوصات المنفذة

- TypeScript: PASS
- ESLint: PASS
- Vitest: PASS — 12 ملفًا و32 اختبارًا
- Production gates: PASS — 76/76
- Production build: PASS
- Secret scan للمصدر: لا مفاتيح إنتاج متتبعة ولا service role في الملفات
- Git branch state: `main` فقط، دون فروع موازية ظاهرة

## ترتيب التنفيذ قبل الإطلاق

1. إصلاح SEC-01 وSEC-02.
2. إضافة body limits وإخفاء أخطاء الخادم.
3. جعل نشر Creator ذريًا.
4. منع polling المتداخل ودمج refresh المتكرر.
5. إضافة pagination للبطولات.
6. إضافة Lighthouse/bundle/load gates إلى CI.
7. إصلاح ARIA والتباين والتكبير قبل صقل التصميم.
8. تنفيذ اتجاه بصري سينمائي منضبط بعد اعتماد design system، مع الحفاظ على المسارات وعقود البيانات.

## قرار الإطلاق

**Request Changes.** المنتج يملك قاعدة تقنية قابلة للبناء، لكنه يحتاج إصلاحات أمنية وذرية قبل فتحه لجمهور عام. إعادة التصميم الواسعة لا تسبق إغلاق SEC-01 وSEC-02 وفجوات الأداء المذكورة.
