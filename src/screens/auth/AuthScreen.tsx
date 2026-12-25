import { FormEvent, useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { ArrowRight, Chrome, Eye, EyeOff, Flame, Leaf, LockKeyhole, Mail, Medal, Sparkles, UserRound } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuthStore } from '../../store/authStore';

function readableAuthError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  if (/invalid login credentials/i.test(message)) return 'البريد الإلكتروني أو كلمة المرور غير صحيحة.';
  if (/email not confirmed/i.test(message)) return 'أكد بريدك الإلكتروني أولاً ثم حاول تسجيل الدخول.';
  if (/already registered|user already exists/i.test(message)) return 'هذا البريد مسجل بالفعل. انتقل إلى تسجيل الدخول.';
  if (/password/i.test(message) && /6|short|characters/i.test(message)) return 'كلمة المرور يجب ألا تقل عن 6 أحرف.';
  return message || 'تعذر إكمال العملية. حاول مرة أخرى.';
}

type AuthMode = 'signin' | 'signup';

const JOURNEY_POINTS = [
  { icon: Leaf, title: 'غابة التحدي', copy: 'مراحل متتالية، وكل ورقة سؤال جديد.' },
  { icon: Flame, title: 'ورقة اليوم', copy: 'حزمة قصيرة تحافظ على سلسلتك اليومية.' },
  { icon: Medal, title: 'ترتيب الأبطال', copy: 'اجمع النقاط واصعد بين لاعبي العالم العربي.' },
];

export function AuthScreen() {
  const navigate = useNavigate();
  const reduceMotion = useReducedMotion();
  const { signInWithPassword, signUpWithPassword, resetPasswordForEmail, updatePassword, signInWithGoogle } = useAuthStore();
  const recoveryComplete = useAuthStore((state) => state.isPasswordRecovery);
  const [mode, setMode] = useState<AuthMode>('signin');
  const [recovery, setRecovery] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const selectMode = (next: AuthMode) => {
    setMode(next);
    setRecovery(false);
    setError('');
    setMessage('');
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    setMessage('');
    try {
      if (!email.trim() || !email.includes('@')) throw new Error('اكتب بريداً إلكترونياً صحيحاً.');
      if (recovery && !recoveryComplete) {
        await resetPasswordForEmail(email);
        setMessage('إذا كان البريد مسجلًا، فستصلك رسالة لاستعادة كلمة المرور. افحص بريدك ثم افتح الرابط على هذا الجهاز.');
        return;
      }
      if (recoveryComplete) {
        if (password.length < 8) throw new Error('كلمة المرور الجديدة يجب ألا تقل عن 8 أحرف.');
        if (password !== confirmPassword) throw new Error('تأكيد كلمة المرور غير مطابق.');
        await updatePassword(password);
        setPassword('');
        setConfirmPassword('');
        setRecovery(false);
        setMessage('تم تحديث كلمة المرور بنجاح.');
        navigate('/home', { replace: true });
        return;
      }
      if (password.length < 8) throw new Error('كلمة المرور يجب ألا تقل عن 8 أحرف.');
      if (mode === 'signup') {
        const result = await signUpWithPassword(email, password, displayName);
        if (result.needsEmailConfirmation) {
          setMessage('تم إنشاء الحساب. افتح رسالة التأكيد في بريدك ثم ارجع لإكمال الدخول.');
          return;
        }
      } else {
        await signInWithPassword(email, password);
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
    setMessage('');
    try {
      await signInWithGoogle();
    } catch (err) {
      setError(readableAuthError(err));
      setBusy(false);
    }
  };

  const title = recoveryComplete ? 'اختر كلمة مرور جديدة' : recovery ? 'استعد طريقك' : mode === 'signup' ? 'أنشئ حسابك وابدأ' : 'هل أنت قدها؟';
  const description = recoveryComplete
    ? 'أدخل كلمة مرور قوية ثم أكدها لحماية حسابك.'
    : recovery
      ? 'أدخل بريدك وسنرسل لك رابطًا آمنًا لتعيين كلمة مرور جديدة.'
    : mode === 'signup'
      ? 'احفظ تقدمك ومكافآتك وافتح رحلتك داخل غابة التحدي.'
      : 'سجّل دخولك لتواصل التحديات وتحفظ إنجازاتك ومكافآتك.';

  return (
    <main className="auth-page q-shell" dir="rtl">
      <div className="auth-layout">
        <motion.section
          initial={reduceMotion ? false : { opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={reduceMotion ? { duration: 0 } : { duration: 0.22, ease: [0.23, 1, 0.32, 1] }}
          className="auth-card q-card"
          aria-busy={busy}
        >
          <div className="auth-brand">
            <div className="brand-mark"><img src="/images/logo-qaddaha.webp" alt="قدها" width="64" height="64" /></div>
            <div><span className="eyebrow">منصة التحدي العربي</span><strong>قدها</strong></div>
          </div>

          {!recovery && (
            <div className="auth-tabs" role="tablist" aria-label="نوع العملية">
              <button type="button" role="tab" aria-selected={mode === 'signin'} className={mode === 'signin' ? 'is-active' : ''} onClick={() => selectMode('signin')} disabled={busy}>تسجيل الدخول</button>
              <button type="button" role="tab" aria-selected={mode === 'signup'} className={mode === 'signup' ? 'is-active' : ''} onClick={() => selectMode('signup')} disabled={busy}>إنشاء حساب</button>
            </div>
          )}

          <div className="auth-heading">
            <span className="auth-kicker"><Sparkles size={14} /> {recovery ? 'خطوة آمنة وسريعة' : mode === 'signup' ? 'افتح رحلتك الآن' : 'رحلتك تبدأ من هنا'}</span>
            <h1>{title}</h1>
            <p>{description}</p>
          </div>

          <form onSubmit={submit} className="auth-form" aria-describedby="auth-form-status">
            {!recovery && mode === 'signup' && (
              <label>
                <span>اسم العرض <small>(يظهر للمنافسين)</small></span>
                <div className="q-field auth-input"><UserRound size={18} /><input value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="اسمك في المنافسة" maxLength={32} autoComplete="nickname" disabled={busy} /></div>
              </label>
            )}
            {!recoveryComplete && <label>
              <span>البريد الإلكتروني</span>
              <div className="q-field auth-input"><Mail size={18} /><input id="auth-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" autoComplete="email" dir="ltr" required disabled={busy} aria-invalid={Boolean(error)} /></div>
            </label>}
            {(!recovery || recoveryComplete) && (
              <label>
                <span>{recoveryComplete ? 'كلمة المرور الجديدة' : 'كلمة المرور'}</span>
                <div className="q-field auth-input"><LockKeyhole size={18} /><input id="auth-password" type={showPassword ? 'text' : 'password'} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="8 أحرف على الأقل" autoComplete={mode === 'signup' || recoveryComplete ? 'new-password' : 'current-password'} dir="ltr" required disabled={busy} aria-invalid={Boolean(error)} /><button type="button" className="q-btn auth-reveal" onClick={() => setShowPassword((v) => !v)} aria-label={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'} disabled={busy}>{showPassword ? <EyeOff size={17} /> : <Eye size={17} />}</button></div>
                {mode === 'signin' && !recoveryComplete && <button type="button" className="auth-inline-link" onClick={() => { setRecovery(true); setError(''); setMessage(''); }} disabled={busy}>نسيت كلمة المرور؟</button>}
              </label>
            )}
            {recoveryComplete && (
              <label>
                <span>تأكيد كلمة المرور الجديدة</span>
                <div className="q-field auth-input"><LockKeyhole size={18} /><input type="password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} placeholder="أعد كتابة كلمة المرور" autoComplete="new-password" dir="ltr" required disabled={busy} aria-invalid={Boolean(error)} /></div>
              </label>
            )}
            {error && <p id="auth-form-status" className="auth-alert auth-alert-error" role="alert" aria-live="assertive">{error}</p>}
            {message && <p id="auth-form-status" className="auth-alert auth-alert-success" role="status" aria-live="polite">{message}</p>}
            <button className="q-btn q-btn-primary auth-submit" disabled={busy} aria-busy={busy}>{busy ? 'جارٍ تنفيذ الطلب…' : recoveryComplete ? 'حفظ كلمة المرور الجديدة' : recovery ? 'إرسال رابط الاستعادة' : mode === 'signup' ? 'إنشاء الحساب والبدء' : 'دخول إلى قدها'}</button>
          </form>

          {recovery || recoveryComplete ? (
            <button type="button" className="q-btn auth-back" onClick={() => { setRecovery(false); setPassword(''); setConfirmPassword(''); setMessage(''); setError(''); }} disabled={busy}>العودة إلى تسجيل الدخول</button>
          ) : (
            <>
              <div className="auth-divider"><span>أو</span></div>
              <button type="button" className="q-btn q-btn-secondary auth-google" onClick={() => void google()} disabled={busy} aria-busy={busy}><Chrome size={18} /> المتابعة بحساب Google</button>
              <p className="auth-footnote">بالمتابعة، توافق على <Link to="/legal/terms">شروط الاستخدام</Link> و<Link to="/legal/privacy">سياسة الخصوصية</Link>.</p>
              <button type="button" className="q-btn auth-back" onClick={() => navigate('/')} disabled={busy}><ArrowRight size={16} /> العودة للصفحة الرئيسية</button>
            </>
          )}
        </motion.section>

        <aside className="auth-journey" aria-label="ماذا ينتظرك في قدها">
          <p className="eyebrow">عالم اللعب في ثلاث خطوات</p>
          <h2>كل ورقة تقرّبك من القمة</h2>
          <p className="auth-journey-lead">تحديات عربية قصيرة، تقدم محفوظ، ومنافسة لها معنى من أول جولة.</p>
          <div className="auth-journey-list">
            {JOURNEY_POINTS.map(({ icon: Icon, title: pointTitle, copy }, index) => (
              <div className="auth-journey-item" key={pointTitle}>
                <span className="auth-journey-index">0{index + 1}</span>
                <span className="auth-journey-icon"><Icon size={19} /></span>
                <span><strong>{pointTitle}</strong><small>{copy}</small></span>
              </div>
            ))}
          </div>
          <p className="auth-journey-note">لا تحتاج إلى اختيار مستوى الآن. ابدأ من ورقتك التالية ودع الرحلة تتدرج معك.</p>
        </aside>
      </div>
      <div className="auth-aurora auth-aurora-one" aria-hidden="true" />
      <div className="auth-aurora auth-aurora-two" aria-hidden="true" />
      <div className="auth-aurora auth-aurora-three" aria-hidden="true" />
      <div className="auth-stars" aria-hidden="true" />
    </main>
  );
}
