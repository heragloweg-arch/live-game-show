import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion, useReducedMotion } from 'framer-motion';
import { useAuthStore } from '../../store/authStore';
import { trackAppOpen } from '../../services/analytics/events';

export function SplashScreen() {
  const { sessionLoading, isAuthenticated } = useAuthStore();
  const navigate = useNavigate();
  const reduceMotion = useReducedMotion();

  useEffect(() => {
    trackAppOpen();
  }, []);

  useEffect(() => {
    if (sessionLoading) return;

    let cancelled = false;
    (async () => {
      try {
        if (!isAuthenticated) {
          navigate('/auth', { replace: true });
          return;
        }
        const u = useAuthStore.getState().user as any;
        const needsOnboarding = !u || u.onboardingDone === false || u.onboarding_done === false;
        if (!cancelled) navigate(needsOnboarding ? '/onboarding' : '/home', { replace: true });
      } catch {
        if (!cancelled) navigate('/home', { replace: true });
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [sessionLoading, isAuthenticated, navigate]);

  const instant = { duration: 0 };
  const enter = reduceMotion ? instant : { duration: 0.22, ease: [0.23, 1, 0.32, 1] as const };

  return (
    <div className="q-shell relative flex min-h-screen flex-col items-center justify-center overflow-hidden bg-surface-950" dir="rtl" role="status" aria-live="polite">
      <motion.div
        className="pointer-events-none absolute -left-20 top-10 h-72 w-72 rounded-full bg-violet-600/25 blur-3xl"
        animate={reduceMotion ? { opacity: 0.4 } : { opacity: [0.4, 0.7, 0.4], scale: [1, 1.08, 1] }}
        transition={reduceMotion ? instant : { duration: 5, repeat: Infinity, ease: 'easeInOut' }}
      />
      <motion.div
        className="pointer-events-none absolute -right-16 bottom-20 h-64 w-64 rounded-full bg-amber-500/15 blur-3xl"
        animate={reduceMotion ? { opacity: 0.3 } : { opacity: [0.3, 0.55, 0.3] }}
        transition={reduceMotion ? instant : { duration: 5, repeat: Infinity, ease: 'easeInOut', delay: 0.5 }}
      />

      <motion.div
        initial={reduceMotion ? false : { scale: 0.97, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={enter}
        className="relative z-10 flex flex-col items-center gap-5"
      >
        <div className="relative">
          <motion.div
            className="flex h-40 w-40 items-center justify-center overflow-hidden rounded-[2rem] border-2 border-violet-400/40 bg-surface-800/80 shadow-[0_0_40px_rgba(124,58,237,0.45)] backdrop-blur-sm"
            animate={reduceMotion ? undefined : { boxShadow: ['0 0 30px rgba(124,58,237,0.35)', '0 0 60px rgba(234,179,8,0.35)', '0 0 30px rgba(124,58,237,0.35)'] }}
            transition={reduceMotion ? instant : { duration: 2.8, repeat: Infinity }}
          >
            <img src="/images/logo-qaddaha.webp" alt="قدها" width="160" height="160" className="h-full w-full object-cover" draggable={false} />
          </motion.div>
          <motion.div
            className="absolute -inset-3 rounded-[2.25rem] border border-gold-500/25"
            animate={reduceMotion ? undefined : { rotate: 360 }}
            transition={reduceMotion ? instant : { duration: 14, repeat: Infinity, ease: 'linear' }}
            aria-hidden="true"
          />
        </div>
        <motion.h1 initial={reduceMotion ? false : { y: 8, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={enter} className="font-display text-4xl font-black tracking-tight text-white">قدها</motion.h1>
        <motion.p initial={reduceMotion ? false : { y: 6, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={enter} className="text-sm text-white/65">نجهز لك أول ورقة تحدٍ…</motion.p>
      </motion.div>

      <motion.div initial={reduceMotion ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={enter} className="absolute bottom-16 flex gap-1.5" aria-hidden="true">
        {[0, 1, 2].map((i) => (
          <motion.div key={i} className="h-1.5 w-1.5 rounded-full bg-violet-400" animate={reduceMotion ? { opacity: 0.6 } : { opacity: [0.3, 1, 0.3], scale: [1, 1.3, 1] }} transition={reduceMotion ? instant : { duration: 1.2, repeat: Infinity, delay: i * 0.2 }} />
        ))}
      </motion.div>
    </div>
  );
}
