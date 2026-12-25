# Sprint 2 — Database Integrity Closeout (2026-12-25)

## الحالة التنفيذية
**تم تنفيذ إصلاحات الإنتاج واختبار صلاحيات قاعدة الإنتاج. إثبات Clean-Room الكامل ما زال معلقًا على نتيجة GitHub Actions الجديدة.**

Repository: `heragloweg-arch/live-game-show`  
Branch: `main`  
Supabase project: `jwhrbadnirwjyinplbmn`

## 1. مطابقة سجل الهجرات

- عدد ملفات SQL في `supabase/migrations`: **135**
- عدد السجلات في `supabase_migrations.schema_migrations`: **135**
- الملفات التي لا يقابلها إصدار في سجل الإنتاج: **0**
- إصدارات الإنتاج التي لا يقابلها ملف مصدر: **0**

تمت إعادة تسمية ستة ملفات مصدر كانت تحمل timestamps مختلفة عن الإصدارات المسجلة فعليًا في الإنتاج. لم تُعد هذه الملفات للتطبيق؛ تمت مواءمة أسماء الملفات مع سجل التنفيذ الموجود:
- `20261213005503_red_team_outbox_webhook_circuit_v2.sql`
- `20261214030330_atomic_room_transitions.sql`
- `20261219014348_security_rls_hardening.sql`
- `20261220003754_profiles_privacy_hardening_v2.sql`
- `20261220014341_public_profiles_security_invoker.sql`
- `20261220232247_harden_public_profiles_and_creator_publish.sql`

Migration الحزمة الحالية مطبقة ومسجلة بالإصدار:
`20261225140916_database_integrity_default_privileges_and_fk_indexes`

## 2. إصلاحات الامتيازات وRLS

- جداول `public`: **74**
- جداول عليها RLS: **74/74**
- جداول بلا سياسات: **30** — مصنفة كجداول داخلية server-only / default-deny، ولم تُنشأ لها سياسات عميل لمجرد إزالة تحذير Advisor.
- جداول بلا سياسات ولديها امتيازات عميل بعد الإصلاح: **0**
- امتيازات العميل الخطرة `TRUNCATE/TRIGGER/REFERENCES`: **0**
- `daily_pack_ad_claims`: أصبحت server-only، مع إبقاء صلاحية `service_role`.

تم ضبط default privileges لدور `postgres` (مالك جميع جداول public الحالية) بحيث لا ترث الجداول/التسلسلات/الدوال الجديدة صلاحيات العميل تلقائيًا. يجب على أي migration تنشئ واجهة عميل أن تمنح الصلاحيات المطلوبة صراحةً، مع RLS وسياسات مناسبة.

ملاحظة تشغيلية: لم يتم تعديل default ACL لدور `supabase_admin` لأن دور `postgres` ليس عضوًا فيه في المشروع المُدار. جميع جداول `public` الحالية مملوكة لـ `postgres`، ولذلك إعدادات default privileges لدور migrations الفعلي هي التي تم إصلاحها.

## 3. فهارس العلاقات ذات الأولوية

أضيفت **15** فهرسًا لعلاقات عالية الأهمية: إجابات المستخدمين، الغرف والمشاركون، الدعوات، lifelines، مكافآت الإعلانات، الفرق والبطولات، إيصالات الشراء، وتصفية/حذف بيانات المستخدم.

لم تتم إضافة فهرس لكل مفتاح أجنبي تلقائيًا؛ تجنبًا لفهارس زائدة غير مبررة. تم الإبقاء على الفهارس والقيود الفريدة الحالية.

## 4. اختبارات قاعدة الإنتاج

تم تشغيل `supabase/tests/sprint2_permissions.sql` على قاعدة الإنتاج بعد تطبيق Migration. نجحت جميع التأكيدات:
- RLS على جميع جداول public.
- عدم وجود امتيازات عميل خطرة.
- عدم وجود صلاحيات عميل على جداول default-deny.
- دالة `get_public_profiles` تبقى service-role-only حسب عقد الخصوصية الأحدث.
- تثبيت search_path لدوال SECURITY DEFINER.
- عدم توريث صلاحيات العميل افتراضيًا من دور migrations.
- وجود الفهارس الخمسة عشر المطلوبة.

## 5. إثبات Clean-Room

أضيف Job مستقل إلى `.github/workflows/ci.yml`:
1. تشغيل Supabase المحلي على GitHub-hosted runner.
2. إنشاء قاعدة محلية نظيفة من الصفر.
3. تطبيق كل ملفات migrations من المستودع بالترتيب.
4. تشغيل `supabase/tests/sprint2_permissions.sql` على القاعدة المعاد بناؤها.

**لا يُعلن نجاح إعادة البناء حتى تنتهي هذه المهمة بنجاح على آخر commit في main.** نجاح الاختبارات على قاعدة الإنتاج وحدها ليس إثباتًا لإعادة البناء من قاعدة فارغة.

## 6. المتبقي

- انتظار نتيجة Job `database-clean-room` على آخر commit.
- مراجعة أي فشل في migration ordering أو الاعتماديات وإصلاحه قبل إعلان الإغلاق.
- تحذير Supabase Auth الخاص بـ `auth_leaked_password_protection` ما زال قائمًا من الحزمة 1، وهو ليس ضمن إصلاحات هذه الحزمة.
- تحذير Advisor عن 30 جدولًا بلا سياسات يبقى INFO مقصودًا: الجداول محمية بـ RLS دون سياسات، ولا يملك العميل صلاحيات مباشرة عليها.
