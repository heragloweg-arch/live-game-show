import { Link } from 'react-router-dom';
import { ArrowRight, Trash2 } from 'lucide-react';
import { BRAND } from '../../config/brand';

export function PrivacyScreen() {
  return (
    <main className="q-shell min-h-screen bg-surface-900 px-4 py-6 text-white" dir="rtl">
      <div className="mx-auto max-w-2xl">
        <Link to="/auth" className="q-btn q-btn-ghost mb-5 inline-flex gap-2"><ArrowRight className="h-4 w-4" /> العودة</Link>
        <h1 className="font-display text-2xl font-black">سياسة الخصوصية</h1>
        <p className="mt-2 text-sm text-white/55">آخر تحديث: 30 ديسمبر 2026</p>

        <div className="mt-5 rounded-2xl border border-red-400/25 bg-red-400/5 p-4">
          <div className="flex items-center gap-2 font-bold text-white"><Trash2 className="h-4 w-4" /> حذف الحساب والبيانات</div>
          <p className="mt-2 text-sm leading-6 text-white/75">يمكنك حذف حسابك من صفحة الملف الشخصي داخل التطبيق، أو استخدام مورد الحذف على الويب دون إعادة تثبيت التطبيق.</p>
          <Link to="/delete-account" className="q-btn q-btn-secondary mt-3 inline-flex">الانتقال إلى صفحة حذف الحساب</Link>
        </div>

        <div className="mt-6 space-y-6 text-sm leading-7 text-white/75">
          <section>
            <h2 className="font-display text-base font-bold text-white">1. الجهة المسؤولة</h2>
            <p>
              تطبيق {BRAND.name} («قدها») يقدّم ألعاب أسئلة وتحديات ومباريات وفرقًا وبطولات وغرفًا صوتية مباشرة.
              جهة التشغيل: فريق {BRAND.name}. للتواصل بشأن الخصوصية: {BRAND.supportEmail}.
            </p>
          </section>

          <section>
            <h2 className="font-display text-base font-bold text-white">2. البيانات التي نعالجها</h2>
            <ul className="list-disc space-y-1 pr-5">
              <li>الحساب والملف الشخصي: معرّف الحساب، البريد الإلكتروني المستخدم لتسجيل الدخول، اسم العرض والصورة الرمزية إذا أضفتها.</li>
              <li>اللعب والتفاعل: المباريات والنتائج والنقاط وXP والإنجازات والتحديات اليومية والفرق والبطولات والدعوات.</li>
              <li>الأمان: البلاغات وعمليات الحظر وسجلات منع الغش وإساءة الاستخدام ومكافحة الطلبات الآلية.</li>
              <li>الغرف المباشرة: بيانات الغرفة والمشاركة والاتصال. يُنقل الصوت الحي عبر مزود LiveKit لتشغيل الغرف؛ لا يتضمن مسار التطبيق الحالي ميزة تسجيل صوتي للمستخدم.</li>
              <li>المشتريات: رموز أو مراجع معاملات Google Play وحالة الشراء أو الاشتراك اللازمة للتحقق ومنح الاستحقاق. لا نتلقى رقم بطاقتك البنكية ولا نخزنه.</li>
              <li>الإعلانات: معرّف الإعلان وإشارات التفاعل اللازمة لعرض الإعلانات وقياسها عند تفعيل AdMob، وفق خيارات الموافقة وإعدادات الجهاز.</li>
              <li>البيانات التقنية والأمنية: معلومات الطلبات وأوقاتها وإصدار التطبيق وبيانات الاتصال اللازمة للتشخيص وتحديد المعدل ومنع إساءة الاستخدام.</li>
              <li>الربط الاختياري: إذا ربطت TikTok، نعالج بيانات الربط والحالة اللازمة لتنفيذ الميزة التي طلبتها.</li>
            </ul>
          </section>

          <section>
            <h2 className="font-display text-base font-bold text-white">3. لماذا نستخدم البيانات</h2>
            <p>لإنشاء الحساب وتشغيل اللعب والمباريات والغرف، وحفظ النتائج والتقدم، وتنفيذ المشتريات والاستحقاقات، وعرض الإعلانات عند تفعيلها، ومنع الغش وإساءة الاستخدام، وتقديم الدعم، وحماية الخدمة والامتثال للالتزامات القانونية.</p>
          </section>

          <section>
            <h2 className="font-display text-base font-bold text-white">4. مزودو الخدمات والمشاركة</h2>
            <p>
              نستخدم مزودي خدمات لمعالجة البيانات نيابةً عنا، ومنهم Supabase للمصادقة وقاعدة البيانات،
              وRailway للاستضافة، وLiveKit للغرف الصوتية، وGoogle Play للمشتريات، وGoogle AdMob للإعلانات.
              وقد تتم معالجة بيانات الربط عند اختيارك TikTok. نشارك الحد الأدنى اللازم لتشغيل هذه الخدمات،
              ولا نبيع بياناتك الشخصية.
            </p>
          </section>

          <section>
            <h2 className="font-display text-base font-bold text-white">5. الاحتفاظ والحماية</h2>
            <p>نحتفظ بالبيانات ما دامت لازمة لتشغيل الحساب والخدمات والأمان. عند حذف الحساب، نحذف أو نزيل هوية البيانات الشخصية وفق مسار الحذف المعتمد. قد نحتفظ بحد أدنى من سجلات المعاملات أو مكافحة الاحتيال أو الأمان عندما يلزم ذلك لحماية المستخدمين أو للامتثال القانوني. نستخدم ضوابط وصول وصلاحيات وتشفير أثناء النقل حيثما يدعمه مزود الخدمة.</p>
          </section>

          <section>
            <h2 className="font-display text-base font-bold text-white">6. خياراتك وحقوقك</h2>
            <p>يمكنك إدارة أذونات الميكروفون والإعلانات من إعدادات جهازك. يمكنك طلب حذف الحساب من داخل التطبيق أو عبر صفحة الحذف على الويب. ولطلبات الوصول أو التصحيح أو الاستفسارات المتعلقة بالخصوصية، تواصل عبر {BRAND.supportEmail}.</p>
            <Link to="/delete-account" className="mt-2 inline-flex font-bold text-white underline underline-offset-4">صفحة حذف الحساب والبيانات</Link>
          </section>

          <section>
            <h2 className="font-display text-base font-bold text-white">7. التواصل</h2>
            <p>لأي سؤال أو طلب متعلق بهذه السياسة أو ببياناتك، راسلنا عبر {BRAND.supportEmail}. قد نطلب معلومات إضافية للتحقق من ملكية الحساب قبل تنفيذ طلبات البيانات.</p>
          </section>
        </div>
      </div>
    </main>
  );
}
