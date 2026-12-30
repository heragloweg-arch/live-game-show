import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, ShieldCheck, Trash2 } from 'lucide-react';
import { BRAND } from '../../config/brand';
import { deleteAccount } from '../../services/api/accountApi';
import { useAuthStore } from '../../store/authStore';

export function AccountDeletionScreen() {
  const { user, signOut, setUser } = useAuthStore();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  const requestDeletion = async () => {
    if (!window.confirm('سيبدأ هذا الإجراء حذف حسابك وبياناته المرتبطة. لا يمكن التراجع بعد اكتمال الحذف. هل تريد المتابعة؟')) return;
    if (window.prompt('اكتب DELETE_ACCOUNT للتأكيد:') !== 'DELETE_ACCOUNT') return;
    setBusy(true);
    setError(null);
    try {
      await deleteAccount();
      await signOut().catch(() => undefined);
      setUser(null);
      setSuccess(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'تعذر إرسال طلب حذف الحساب.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="q-shell min-h-screen bg-surface-900 px-4 py-6 text-white" dir="rtl">
      <div className="mx-auto max-w-xl">
        <Link to="/legal/privacy" className="q-btn q-btn-ghost mb-5 inline-flex gap-2"><ArrowRight className="h-4 w-4" /> سياسة الخصوصية</Link>
        <h1 className="font-display text-2xl font-black">حذف حساب قدها وبياناته</h1>
        <p className="mt-3 text-sm leading-7 text-white/70">
          هذه صفحة ويب عامة لطلب حذف الحساب والبيانات المرتبطة به دون الحاجة إلى إعادة تثبيت التطبيق.
          يجب تسجيل الدخول بالحساب المطلوب حذفه للتحقق من الملكية.
        </p>

        {success ? (
          <section className="mt-6 rounded-2xl border border-emerald-400/30 bg-emerald-400/5 p-5">
            <ShieldCheck className="h-6 w-6 text-emerald-300" />
            <h2 className="mt-3 font-bold">تم إرسال طلب حذف الحساب بنجاح</h2>
            <p className="mt-2 text-sm leading-6 text-white/70">تم إنهاء جلسة تسجيل الدخول. قد نحتفظ بالحد الأدنى من سجلات المعاملات أو الأمان إذا تطلب القانون أو منع الاحتيال ذلك.</p>
            <Link to="/auth" className="q-btn q-btn-secondary mt-4 inline-flex">العودة إلى تسجيل الدخول</Link>
          </section>
        ) : user ? (
          <section className="mt-6 rounded-2xl border border-red-400/25 bg-red-400/5 p-5">
            <p className="text-sm text-white/70">الحساب المسجل حاليًا: <strong className="text-white">{user.displayName || 'حسابك'}</strong></p>
            <p className="mt-2 text-sm leading-6 text-white/70">سيبدأ الطلب حذف الملف الشخصي وبيانات الحساب المرتبطة وفق سياسة الاحتفاظ الموضحة في سياسة الخصوصية.</p>
            {error && <p role="alert" className="mt-3 text-sm text-red-300">{error}</p>}
            <button type="button" disabled={busy} onClick={() => void requestDeletion()} className="q-btn q-btn-primary mt-4 inline-flex items-center gap-2 disabled:opacity-50">
              <Trash2 className="h-4 w-4" /> {busy ? 'جارٍ إرسال الطلب…' : 'طلب حذف الحساب والبيانات'}
            </button>
          </section>
        ) : (
          <section className="mt-6 rounded-2xl border border-white/10 bg-white/5 p-5">
            <h2 className="font-bold">تسجيل الدخول مطلوب</h2>
            <p className="mt-2 text-sm leading-6 text-white/70">سجّل الدخول من المتصفح بالحساب الذي تريد حذفه، ثم أعد فتح هذا الرابط لإتمام الطلب.</p>
            <Link to="/auth" className="q-btn q-btn-secondary mt-4 inline-flex">تسجيل الدخول</Link>
            <p className="mt-5 text-sm leading-6 text-white/60">إذا تعذر عليك الوصول إلى الحساب، يمكنك مراسلتنا من البريد المرتبط به عبر:</p>
            <a className="mt-1 inline-block font-bold text-white underline underline-offset-4" href={`mailto:${BRAND.supportEmail}?subject=${encodeURIComponent('طلب حذف حساب قدها')}`}>{BRAND.supportEmail}</a>
          </section>
        )}

        <p className="mt-6 text-xs leading-6 text-white/45">قد نطلب تحققًا إضافيًا لحماية الحساب. تفاصيل البيانات والاحتفاظ بها موضحة في <Link to="/legal/privacy" className="underline underline-offset-4">سياسة الخصوصية</Link>.</p>
      </div>
    </main>
  );
}
