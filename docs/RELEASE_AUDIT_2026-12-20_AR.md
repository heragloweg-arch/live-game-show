# تقرير تدقيق إطلاق قدها

**تاريخ التدقيق:** 2026-12-21
**النطاق:** المستودع، طبقات React/Vite/Capacitor، Supabase migrations/RPCs/Edge Functions، الأداء، قابلية التوسع، الواجهة وتجربة الاستخدام.
**الحالة:** Request Changes قبل الإطلاق العام — بانتظار تفعيل حماية كلمات المرور المسربة وإغلاق البنود التشغيلية المتبقية.

## الحكم التنفيذي

يمتلك المشروع أساسًا جيدًا: تقسيم مسارات lazy، سياسات RLS محسّنة جزئيًا، RPCs ذرية لمسارات اللعب والمكافآت، مفاتيح idempotency في الإجابات، واختبارات إنتاجية ناجحة. لا توجد مفاتيح service role أو مفاتيح خاصة متتبعة في المستودع، ولم يظهر استخدام `eval` أو `dangerouslySetInnerHTML` في فحص المصدر. أُضيف نظام Liquid Glass عربي موحد دون تغيير منطق اللعب أو عقود الخدمات.

أُغلقت الثغرتان عاليتا الأولوية اللتان ظهرتا في التدقيق الأول: القراءة المباشرة الواسعة لجدول `profiles`، وحجز رمز Google Play قبل التحقق من Google. كما أُصلح تحذير `security_definer_view` في Supabase بتحويل `public_profiles` إلى `security_invoker`، ثم نُقلت قراءة الملفات العامة إلى Edge Function موثّقة وسُحبت صلاحية تنفيذ RPC من المستخدمين المصادقين. لا يزال الإطلاق العام محجوبًا بإعداد حماية كلمات المرور المسربة وغياب اختبارات load وRUM؛ أما حدود أجسام الطلبات، إخفاء أخطاء الخادم، منع polling المتداخل، حدود قوائم البطولات، ذرية Creator، وبوابة bundle فقد عولجت.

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

### SEC-06 — Warning — إعدادات Auth — تحذير RPC مغلق

بعد الإصلاحات، لم يعد Supabase يعرض تحذير `security_definer_view` أو تحذير تنفيذ `get_public_profiles` للمستخدمين المصادقين؛ أصبح RPC متاحًا لـ`service_role` فقط، وتتم القراءة من خلال Edge Function تتحقق من هوية المستخدم وتفرض rate limit وحدود المدخلات. بقي تحذير حماية كلمات المرور المسربة معطّلًا، وهو إعداد Auth يجب تفعيله من إعدادات المشروع.

### SEC-03 — Medium — إعادة أخطاء داخلية للمستخدم — مغلق لمسارات API المعدّلة

تُعاد `String(e)` أو `error.message` مباشرة في بعض Edge Functions. قد تكشف هذه الرسائل أسماء جداول وأعمدة وقيود PostgreSQL وتفاصيل التنفيذ.

**المواضع:** creator وtournament وvoice ووظائف مشابهة.

**الإجراء المنفذ:** استبدال الاستجابات العامة في وظائف الحساب والتحليلات والإجابة والاقتصاد والمطابقة والغرفة والفريق والبطولات وغيرها برسائل عربية عامة ورموز ثابتة. بقيت قراءة الرسائل داخليًا في مواضع لازمة للتمييز التشغيلي أو تسجيل خطأ مزود خارجي، ولا تُعاد مباشرة للمستخدم في المسارات المعدّلة.

### SEC-04 — Medium — غياب حد مشترك لأجسام طلبات Edge Functions — مغلق للمسارات المشمولة

تستخدم عدة وظائف `await req.json()` مباشرة دون حد bytes أو مهلة parsing مشتركة. هذا يفتح باب استنزاف الذاكرة ووقت التنفيذ للمستخدمين المصادقين.

**الإجراء المنفذ:** توحيد `readJsonWithLimit` بحد 64KiB ومهلة 3 ثوانٍ في وظائف API المشمولة، مع استمرار الحاجة إلى schema validation أدق لبعض المدخلات.

### SEC-05 — Low/Medium — مصدر صلاحية المالك مشتق من بريد لا يتزامن — مفتوح

يُشتق `is_owner` عند تحديث profile، ولا توجد مزامنة عند تغيير بريد `auth.users`. كما لا ينبغي أن يكون flag مكشوفًا مصدرًا للصلاحيات.

**الإجراء المطلوب:** اعتماد دور خادمي مُدار، وإعادة التحقق من الصلاحية داخل كل endpoint إداري.

## نتائج الأداء وقابلية التوسع

- نشر Creator متعدد الخطوات بلا transaction واحد، وقد يترك challenge ناقصًا. **أُغلق بإضافة `publish_creator_challenge_atomic` واستخدامه من وظيفة Creator.**
- قوائم Tournament وبعض standings بلا pagination أو حد server-side. **عولجت حدود server-side الحالية بحدود 50/200/500، وتبقى pagination الحقيقية مطلوبة عند تجاوز هذه الحدود.**
- restore للاشتراكات ينفذ عمليات Google Play متسلسلة بلا حد واضح لعدد العناصر.
- Room وHost وOverlay وبعض matchmaking تستخدم `setInterval(async ...)` وتسمح بتداخل الطلبات. **أضيفت single-flight guards في المسارات الحالية لمنع التداخل.**
- Realtime يطلق refresh كاملًا بالتوازي مع polling احتياطي، وقد يكتب state قديمًا بعد state أحدث.
- Daily يقرأ عدة جداول قبل RPC الذرية، مما يزيد latency وعدد القراءات.
- لا توجد في CI بوابة Lighthouse أو load test أو RUM. **أضيفت بوابة bundle budget تتحقق من حجم أكبر chunk وحجم JavaScript الأولي.**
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

- توحيد tokens للألوان والنصوص والمسافات والزوايا والظلال. **أضيف نظام Liquid Glass عربي مشترك في `src/styles/index.css` مع Aurora منخفضة الحركة، حالات نجاح/خطأ، حقول وأزرار ومساحات لمس لا تقل عن 44px.**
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
- Bundle budget: PASS — أكبر chunk 152.5KB gzip، والحزمة الأولية 79.8KB gzip.
- Deno check: لم يُنفذ محليًا لأن Deno غير مثبت في بيئة Sandbox؛ يلزم تشغيله في CI/بيئة Supabase قبل النشر.
- Secret scan للمصدر: لا مفاتيح إنتاج متتبعة ولا service role في الملفات
- Git branch state: `main` فقط، دون فروع موازية ظاهرة

## ترتيب التنفيذ قبل الإطلاق

1. تفعيل حماية كلمات المرور المسربة من إعدادات Supabase Auth.
2. إضافة pagination حقيقية للبطولات عند الحاجة، بدل حدود السقف الحالية.
3. إضافة Lighthouse/load gates وRUM بعد توفير بيئة متصفح وبيانات استخدام إنتاجية.
4. مراجعة صلاحيات المالك ومزامنتها مع دور خادمي.
5. إصلاح ARIA والتباين والتكبير قبل صقل التصميم.

## قرار الإطلاق

**Request Changes.** المنتج يملك قاعدة تقنية قابلة للبناء، وأُغلقت SEC-01 وSEC-02 وSEC-03 وSEC-04، كما أُغلق تحذير تنفيذ RPC العام وأصبحت عملية Creator ذرية، وعولج تداخل polling وحدود قوائم البطولات وأضيف نظام Liquid Glass وبوابة bundle. لا تزال حماية كلمات المرور المسربة واختبارات Lighthouse/load/RUM النهائية شروطًا قبل فتحه لجمهور عام.
