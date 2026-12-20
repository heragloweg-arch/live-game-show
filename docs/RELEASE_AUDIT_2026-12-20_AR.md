# تقرير تدقيق إطلاق قدها

**تاريخ التدقيق:** 2026-12-20
**النطاق:** المستودع، طبقات React/Vite/Capacitor، Supabase migrations/RPCs/Edge Functions، الأداء، قابلية التوسع، الواجهة وتجربة الاستخدام.
**الحالة:** Request Changes قبل الإطلاق العام.

## الحكم التنفيذي

يمتلك المشروع أساسًا جيدًا: تقسيم مسارات lazy، سياسات RLS محسّنة جزئيًا، RPCs ذرية لمسارات اللعب والمكافآت، مفاتيح idempotency في الإجابات، واختبارات إنتاجية ناجحة. لا توجد مفاتيح service role أو مفاتيح خاصة متتبعة في المستودع، ولم يظهر استخدام `eval` أو `dangerouslySetInnerHTML` في فحص المصدر.

أُغلقت الثغرتان عاليتا الأولوية اللتان ظهرتا في التدقيق الأول: القراءة المباشرة الواسعة لجدول `profiles`، وحجز رمز Google Play قبل التحقق من Google. كما أُصلح تحذير `security_definer_view` في Supabase بتحويل `public_profiles` إلى `security_invoker`. لا يزال الإطلاق العام محجوبًا بفجوات متوسطة في إخفاء أخطاء الخادم، حدود أحجام الطلبات، ذرية نشر تحديات المبدعين، pagination، وتداخل polling، إضافة إلى إعداد حماية كلمات المرور المسربة.

## نتائج أمنية

### SEC-01 — High — كشف أعمدة داخلية من `profiles` — مغلق

كانت `profiles_select` تستخدم `USING (true)` مع منح SELECT للمستخدمين المصادقين، ما كان يسمح بقراءة أعمدة داخلية من أي ملف شخصي. تم سحب القراءة الشاملة، وقصر القراءة المباشرة على ملف المستخدم نفسه مع projection صريح، مع إبقاء مسار الهوية العامة عبر RPC محدود.

**المواضع:**

- `supabase/migrations/20260311000001_init_schema.sql:12-25,291-293`
- `supabase/migrations/20261018015744_separate_public_profile_view.sql:3-4`
- `supabase/migrations/20261219000001_security_rls_hardening.sql:11-35`

**الإجراء المنفذ:** migration `20261220000001_profiles_privacy_hardening.sql`، تعديل `profileApi.ts` إلى projection صريح، وتطبيق migration على Production. أضيفت أيضًا migration `20261220000002_public_profiles_security_invoker.sql` لمنع الـview من تجاوز RLS.

### SEC-02 — High — حجز رمز Google Play قبل التحقق — مغلق

كان `verify_google` يحجز رمز الشراء ويربطه بالمستخدم قبل التحقق من Google Play. تم نقل التحقق إلى ما قبل الـclaim الذري المشروط بنجاح التحقق، وتم تطبيق الإصلاح في `subscription/index.ts` لمساري `verify_google` و`restore`.

**المواضع:**

- `supabase/functions/subscription/index.ts:147-170`
- `supabase/migrations/20261017151854_google_play_receipt_reservation.sql:28-57`

**الإجراء المنفذ:** التحقق من Google أولًا ثم تنفيذ claim ذري مشروط، مع عدم حجز الرمز عند فشل التحقق.

### SEC-06 — Warning — إعدادات Auth وتحذير RPC المقصود

بعد الإصلاحات، لم يعد Supabase يعرض تحذير `security_definer_view`. بقي تحذير حماية كلمات المرور المسربة معطّلًا، وهو إعداد Auth يجب تفعيله من إعدادات المشروع، كما بقي تحذير `get_public_profiles` لأنه RPC مصمم عمدًا كـ`SECURITY DEFINER` لقراءة projection عام محدود أثناء فرض RLS على `profiles`، مع `search_path` مقيد وحد أقصى للنتائج.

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

1. تفعيل حماية كلمات المرور المسربة من إعدادات Supabase Auth.
2. إضافة body limits وإخفاء أخطاء الخادم.
3. جعل نشر Creator ذريًا.
4. منع polling المتداخل ودمج refresh المتكرر.
5. إضافة pagination للبطولات.
6. إضافة Lighthouse/bundle/load gates إلى CI.
7. إصلاح ARIA والتباين والتكبير قبل صقل التصميم.
8. تنفيذ اتجاه بصري سينمائي منضبط بعد اعتماد design system، مع الحفاظ على المسارات وعقود البيانات.

## قرار الإطلاق

**Request Changes.** المنتج يملك قاعدة تقنية قابلة للبناء، لكنه يحتاج إصلاحات أمنية وذرية قبل فتحه لجمهور عام. إعادة التصميم الواسعة لا تسبق إغلاق SEC-01 وSEC-02 وفجوات الأداء المذكورة.
