import { FormEvent, useState } from 'react';
import { motion } from 'framer-motion';
import { Chrome, Eye, EyeOff, LockKeyhole, Mail, UserRound, ArrowRight, Sparkles } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useAuthStore } from '../../store/authStore';

function readableAuthError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  if (/invalid login credentials/i.test(message)) return 'البريد الإلكتروني أو كلمة المرور غير صحيحة.';
  if (/email not confirmed/i.test(message)) return 'أكد بريدك الإلكتروني أولاً ثم حاول تسجيل الدخول.';
  if (/already registered|user already exists/i.test(message)) return 'هذا البريد مسجل بالفعل. استخدم تسجيل الدخول.';
  if (/password/i.test(message) && /6|short|characters/i.test(message)) return 'كلمة المرور يجب ألا تقل عن 6 أحرف.';
  return message || 'تعذر إكمال العملية. حاول مرة أخرى.';
}

export function AuthScreen() {
  const navigate = useNavigate();
  const { signInOrCreateWithPassword, signInWithGoogle } = useAuthStore();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    setMessage('');
    try {
      if (!email.trim() || !email.includes('@')) throw new Error('اكتب بريداً إلكترونياً صحيحاً.');
      if (password.length < 6) throw new Error('كلمة المرور يجب ألا تقل عن 6 أحرف.');
      const result = await signInOrCreateWithPassword(email, password, displayName);
      if (result.needsEmailConfirmation) {
        setMessage('هذا أول دخول بهذا البريد. افتح رسالة التأكيد في بريدك ثم ارجع لإكمال الدخول.');
        return;
      }
      navigate('/home', { replace: true });
    } catch (err) {
      setError(readableAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  const google = async () => {
    setBusy(true);
    setError('');
    try {
      await signInWithGoogle();
    } catch (err) {
      setError(readableAuthError(err));
      setBusy(false);
    }
  };

  return (
    <main className="auth-page q-shell" dir="rtl">
      <div className="auth-aurora auth-aurora-one" aria-hidden="true" />
      <div className="auth-aurora auth-aurora-two" aria-hidden="true" />
      <div className="auth-aurora auth-aurora-three" aria-hidden="true" />
      <div className="auth-stars" aria-hidden="true" />
      <motion.section initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }} className="auth-card q-card q-enter">
        <div className="auth-brand">
          <div className="brand-mark"><img src="/images/logo-qaddaha.webp" alt="قدها" /></div>
          <div><span className="eyebrow">منصة التحدي العربي</span><strong>قدها</strong></div>
        </div>
        <div className="auth-heading">
          <span className="auth-kicker"><Sparkles size={14} /> رحلتك تبدأ من هنا</span>
          <h1>هل أنت قدها؟</h1>
          <p>سجّل دخولك لتواصل التحديات وتحفظ إنجازاتك ومكافآتك في مكان واحد.</p>
        </div>
        <form onSubmit={submit} className="auth-form">
          <label><span>اسم العرض <small>(اختياري للحساب الجديد)</small></span><div className="q-field auth-input"><UserRound size={18} /><input value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="اسمك في المنافسة" maxLength={32} autoComplete="nickname" /></div></label>
          <label><span>البريد الإلكتروني</span><div className="q-field auth-input"><Mail size={18} /><input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" autoComplete="email" dir="ltr" required /></div></label>
          <label><span>كلمة المرور</span><div className="q-field auth-input"><LockKeyhole size={18} /><input type={showPassword ? 'text' : 'password'} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="6 أحرف على الأقل" autoComplete="current-password" dir="ltr" required /><button type="button" className="q-btn auth-reveal" onClick={() => setShowPassword((v) => !v)} aria-label={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}>{showPassword ? <EyeOff size={17} /> : <Eye size={17} />}</button></div></label>
          {error && <p className="auth-alert auth-alert-error" role="alert" aria-live="assertive">{error}</p>}
          {message && <p className="auth-alert auth-alert-success" role="status" aria-live="polite">{message}</p>}
          <button className="q-btn q-btn-primary auth-submit" disabled={busy}>{busy ? 'جاري التحضير...' : 'دخول أو إنشاء حساب'}</button>
        </form>
        <div className="auth-divider"><span>أو</span></div>
        <button type="button" className="q-btn q-btn-secondary auth-google" onClick={() => void google()} disabled={busy}><Chrome size={18} /> المتابعة بحساب Google</button>
        <p className="auth-footnote">بمتابعة الدخول، أنت مستعد لجولة جديدة من المنافسة.</p>
        <button type="button" className="q-btn auth-back" onClick={() => navigate('/')}><ArrowRight size={16} /> العودة للصفحة الرئيسية</button>
      </motion.section>
    </main>
  );
}
