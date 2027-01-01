import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
  ArrowLeft,
  Bell,
  Coins,
  Crown,
  Flame,
  Home,
  Medal,
  Play,
  Sparkles,
  ShoppingBag,
  Swords,
  Trophy,
  User,
  Volume2,
  VolumeX,
  Zap,
} from 'lucide-react';
import { useAuthStore } from '../../store/authStore';
import { useWalletStore } from '../../store/walletStore';
import { claimDailyBonus } from '../../services/economy/walletApi';
import { ScreenShell } from '../../components/layout/ScreenShell';
import { loadActiveMatch } from '../../services/realtime/reconnect';
import { cn } from '../../utils/cn';
import { isSoundEnabled, playSound, setSoundEnabled } from '../../utils/sound';
import { getWeeklyJourney, type WeeklyJourneyDay } from '../../services/daily/weeklyJourneyApi';
import { BottomAdBanner } from '../../components/ads/BottomAdBanner';
import { isBottomNavItemActive } from './navigation';
import { countUnreadNotifications } from '../../services/notifications/notificationApi';

const container = {
  hidden: { opacity: 0 },
  show: { opacity: 1, transition: { staggerChildren: 0.07 } },
};

const item = {
  hidden: { y: 12, opacity: 0 },
  show: { y: 0, opacity: 1, transition: { duration: 0.42, ease: [0.22, 1, 0.36, 1] } },
};

export function HomeScreen() {
  const navigate = useNavigate();
  const location = useLocation();
  const user = useAuthStore((s) => s.user);
  const { wallet, loadWallet, setWallet } = useWalletStore();
  const [soundEnabled, setSoundEnabledState] = useState(true);
  const [weeklyJourney, setWeeklyJourney] = useState<WeeklyJourneyDay[]>([]);
  const [unreadNotifications, setUnreadNotifications] = useState(0);

  useEffect(() => {
    loadWallet();
    setSoundEnabledState(isSoundEnabled());
    void getWeeklyJourney().then((journey) => setWeeklyJourney(journey.days)).catch(() => setWeeklyJourney([]));
    void countUnreadNotifications().then(setUnreadNotifications).catch(() => setUnreadNotifications(0));
  }, [loadWallet]);

  const toggleSound = () => {
    const next = !soundEnabled;
    setSoundEnabledState(next);
    setSoundEnabled(next);
    if (next) playSound('click');
  };

  const onDailyBonus = async () => {
    try {
      const nextWallet = await claimDailyBonus();
      setWallet(nextWallet);
    } catch {
      // The server safely ignores an already claimed bonus.
    }
  };

  const active = loadActiveMatch();
  const level = user?.level ?? 7;

  return (
    <ScreenShell orbs={false} className="q-shell home-screen mx-auto max-w-2xl px-4 pb-28 pt-5 sm:px-6">
      <div className="home-grid pointer-events-none" />
      <header className="relative z-10 mb-6 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="brand-mark">
            <img src="/images/logo-qaddaha.webp" alt="قدها" draggable={false} />
          </div>
          <div>
            <p className="eyebrow">أهلاً بعودتك</p>
            <h1 className="font-display text-xl font-black tracking-tight text-white">
              {user?.displayName ?? 'يا بطل'}
            </h1>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Link to="/notifications" className="icon-button relative" aria-label={unreadNotifications ? `الإشعارات، ${unreadNotifications} غير مقروء` : 'الإشعارات'}>
            <Bell className="h-[18px] w-[18px]" />
            {unreadNotifications > 0 && <span className="absolute -right-1 -top-1 min-w-4 rounded-full bg-rose-500 px-1 text-center text-[9px] font-black leading-4 text-white">{unreadNotifications > 99 ? '99+' : unreadNotifications}</span>}
          </Link>
          <button
            type="button"
            onClick={toggleSound}
            className="q-btn icon-button"
            aria-label={soundEnabled ? 'كتم المؤثرات الصوتية' : 'تشغيل المؤثرات الصوتية'}
            title={soundEnabled ? 'كتم الصوت' : 'تشغيل الصوت'}
          >
            {soundEnabled ? <Volume2 className="h-[18px] w-[18px]" /> : <VolumeX className="h-[18px] w-[18px]" />}
          </button>
          <button type="button" onClick={onDailyBonus} className="q-btn coin-pill" aria-label="استلام المكافأة اليومية">
            <Coins className="h-4 w-4" />
            <span>{wallet?.coins ?? user?.coins ?? 0}</span>
          </button>
          <Link to="/profile" className="icon-button" aria-label="الملف الشخصي">
            <User className="h-[18px] w-[18px]" />
          </Link>
        </div>
      </header>

      {active && (
        <button type="button" onClick={() => navigate(`/match/${active.matchId}`)} className="q-btn resume-banner mb-5 w-full text-right">
          <span className="live-dot" />
          <span className="flex-1">
            <strong>مباراتك لم تنتهِ بعد</strong>
            <small>ارجع للمنافسة قبل أن ينتهي الوقت</small>
          </span>
          <ArrowLeft className="h-5 w-5" />
        </button>
      )}

      <motion.div variants={container} initial="hidden" animate="show" className="relative z-10 space-y-5">
        <motion.section variants={item} className="q-card hero-card">
          <div className="hero-noise" />
          <div className="hero-brand-orb"><img src="/images/logo-qaddaha.webp" alt="" aria-hidden="true" /></div>
          <div className="relative z-10 max-w-[76%]">
            <div className="mb-4 inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/10 px-3 py-1.5 text-xs font-bold text-amber-100">
              <Sparkles className="h-3.5 w-3.5 text-amber-300" />
              الموسم 01 · تحدي الأبطال
            </div>
            <h2 className="font-display text-[2rem] font-black leading-[1.08] text-white sm:text-4xl">
              هل أنت <span className="text-gradient-gold">قدّها؟</span>
            </h2>
            <p className="mt-3 max-w-xs text-sm leading-7 text-white/65">
              أجب أسرع، نافس أذكى، واصعد إلى قمة الترتيب العالمي.
            </p>
            <Link to="/play" className="hero-cta mt-6">
              <img src="/images/logo-qaddaha.webp" alt="قدها" className="h-7 w-7 object-contain" />
              <span>ابدأ التحدي</span>
              <span className="hero-cta-icon"><Play className="h-4 w-4 fill-current" /></span>
            </Link>
          </div>
          <div className="hero-orbit orbit-one" />
          <div className="hero-orbit orbit-two" />
          <div className="hero-bolt"><Zap className="h-10 w-10" /></div>
        </motion.section>

        <motion.section variants={item} className="q-card level-card">
          <div className="flex items-center justify-between">
            <div>
              <p className="eyebrow">غابة التحدي</p>
              <div className="mt-1 flex items-baseline gap-2">
                <strong className="font-display text-2xl font-black text-white">المستوى {level}</strong>
                <span className="text-xs text-white/40">نجم صاعد</span>
              </div>
            </div>
            <div className="level-badge"><Medal className="h-5 w-5" /></div>
          </div>
          <p className="mt-3 text-xs text-white/45">يتحدد مستواك بعدد تحديات اليوم والمراحل المكتملة في الغابة.</p>
        </motion.section>

        <motion.section variants={item}>
          <div className="mb-3 flex items-end justify-between">
            <div>
              <p className="eyebrow">لا تفوّت السلسلة</p>
              <h2 className="section-title mt-1">تحدي اليوم</h2>
            </div>
            <Link to="/daily" className="section-link">عرض الكل <ArrowLeft className="h-3.5 w-3.5" /></Link>
          </div>
          <Link to="/daily" className="q-card daily-card group">
            <div className="daily-icon"><Flame className="h-7 w-7" /></div>
            <div className="min-w-0 flex-1">
              <div className="mb-1 flex items-center gap-2"><span className="live-chip">متاح الآن</span></div>
              <h3 className="font-display text-lg font-black text-white">تحدي اليوم</h3>
            </div>
            <ArrowLeft className="h-5 w-5 text-white/40 transition-transform group-hover:-translate-x-1" />
          </Link>
        </motion.section>

        <motion.div variants={item}>
        <Link to="/play" aria-label="خليك قدها — افتح مركز اللعب" className="q-card group flex items-center gap-4 p-4 transition hover:-translate-y-0.5 hover:border-violet-300/30">
          <div className="level-badge"><Play className="h-5 w-5" /></div>
          <div className="min-w-0 flex-1">
            <p className="eyebrow">كل ساحات اللعب في مكان واحد</p>
            <h2 className="section-title mt-1">خليك قدها</h2>
            <p className="mt-1 text-xs leading-5 text-white/45">افتح ساحة المنافسة واختر طريقك بثقة.</p>
          </div>
          <span className="q-btn q-btn-primary shrink-0 px-3 py-2 text-xs transition group-hover:brightness-110">خليك قدها <ArrowLeft className="h-3.5 w-3.5" /></span>
        </Link>
        </motion.div>
        <motion.section variants={item} className="quick-row">
          <Link to="/leaderboard" className="quick-item"><Trophy /><span>المتصدرون</span><ArrowLeft /></Link>
          <Link to="/subscription" className="quick-item"><Crown /><span>الترقية والباقات</span><ArrowLeft /></Link>
          <Link to="/shop" className="quick-item"><ShoppingBag /><span>المتجر</span><ArrowLeft /></Link>
        </motion.section>
        <motion.section variants={item} className="q-card p-4">
          <div className="mb-3 flex items-center justify-between"><div><p className="eyebrow">تقدمك هذا الأسبوع</p><h2 className="section-title mt-1">سبعة أيام، سبع فرص</h2></div><Link to="/daily" className="section-link">ابدأ <ArrowLeft className="h-3.5 w-3.5" /></Link></div>
          <div className="grid grid-cols-7 gap-1.5">{weeklyJourney.length ? weeklyJourney.map((day, index) => <div key={day.date} className={cn('rounded-xl border p-2 text-center', day.complete ? 'border-emerald-300/25 bg-emerald-400/10 text-emerald-200' : day.date === new Date().toISOString().slice(0, 10) ? 'border-amber-300/30 bg-amber-400/10 text-amber-100' : 'border-white/8 bg-white/[0.03] text-white/35')}><span className="block text-[10px]">{['س','ح','ن','ث','ر','خ','ج'][index] ?? '•'}</span><span className="mt-1 block text-xs font-black">{day.complete ? '✓' : day.completedSlots ? `${day.completedSlots}/3` : '•'}</span></div>) : ['س','ح','ن','ث','ر','خ','ج'].map((day) => <div key={day} className="rounded-xl border border-white/8 bg-white/[0.03] p-2 text-center text-white/35"><span className="block text-[10px]">{day}</span><span className="mt-1 block text-xs font-black">•</span></div>)}</div>
          <p className="mt-3 text-xs text-white/45">أكمل حزمة اليوم لتحافظ على السلسلة وتفتح مكافأة الغد.</p>
        </motion.section>
      </motion.div>

      <nav className="bottom-nav" aria-label="التنقل الرئيسي">
        <NavItem to="/home" icon={<Home />} label="الرئيسية" pathname={location.pathname} />
        <NavItem to="/leaderboard" icon={<Medal />} label="الترتيب" pathname={location.pathname} />
        <Link to="/play" className="play-nav-button" aria-label="ابدأ اللعب"><Swords className="h-6 w-6" /></Link>
        <NavItem to="/daily" icon={<Flame />} label="اليومي" pathname={location.pathname} />
        <NavItem to="/profile" icon={<User />} label="حسابي" pathname={location.pathname} />
      </nav>
      <BottomAdBanner />
    </ScreenShell>
  );
}

function NavItem({ to, icon, label, pathname }: { to: string; icon: React.ReactNode; label: string; pathname: string }) {
  const active = isBottomNavItemActive(pathname, to);
  return <Link to={to} className={cn('nav-item', active && 'nav-item-active')} aria-current={active ? 'page' : undefined}>{icon}<span>{label}</span></Link>;
}
