import { Link, useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { ArrowRight, DoorOpen, Leaf, Mic2, Sparkles, Swords, Trophy, Users } from 'lucide-react';
import { cn } from '../../utils/cn';

const modes = [
  { icon: Leaf, title: 'غابة التحدي', description: '100 مرحلة ثابتة بصعوبة متدرجة', tone: 'cyan', primary: true, action: '/play/difficulty' },
  { icon: Swords, title: 'المواجهة المباشرة', description: 'اختر لاعبًا متصلًا وتحدّه فورًا', tone: 'violet', action: '/play/matchmaking?diff=normal' },
] as const;

const upcomingModes = [
  { icon: Trophy, title: 'الدوريات', description: 'منافسة موسمية بمكافآت أكبر', action: '/tournament', tone: 'gold' },
  { icon: DoorOpen, title: 'الغرف', description: 'أنشئ أو انضم إلى ساحة خاصة', action: '/room/join', tone: 'cyan' },
  { icon: Users, title: 'الأصدقاء', description: 'اختر منافساً متصلاً وابدأ فوراً', action: '/play/matchmaking?diff=normal', tone: 'violet' },
  { icon: Mic2, title: 'المضيف', description: 'قدّم عرضك أمام الجمهور', action: '/host', tone: 'pink' },
] as const;

export function PlayScreen() {
  const navigate = useNavigate();

  return (
    <main className="play-page" dir="rtl">
      <header className="play-header">
        <Link to="/home" className="btn-ghost play-back" aria-label="العودة للرئيسية"><ArrowRight size={20} /></Link>
        <div><span className="eyebrow">ساحة قدها</span><h1>اختر تحديك</h1></div>
        <span className="play-status"><span /> جاهز</span>
      </header>
      <section className="play-hero">
        <div className="play-hero-content"><span className="auth-kicker"><Sparkles size={14} /> كل إجابة تقرّبك من القمة</span><h2>العب بوضوح،<br /><strong>وأثبت أنك قدّها.</strong></h2></div>
        <div className="play-hero-orbit" aria-hidden="true" />
      </section>

      <section className="play-section">
        <div className="play-section-heading"><div><span className="eyebrow">مساراتك الأساسية</span><h2>ابدأ من هنا</h2></div><span className="play-count">مساران</span></div>
        <div className="play-mode-grid play-mode-grid-featured">
          {modes.map((mode) => <ModeCard key={mode.title} {...mode} onClick={() => navigate(mode.action)} />)}
        </div>
      </section>
      <section className="play-section play-upcoming" aria-labelledby="upcoming-heading">
        <div className="play-section-heading"><div><span className="eyebrow">مسارات إضافية</span><h2 id="upcoming-heading">افتح ساحتك</h2></div><span className="play-count">متاحة الآن</span></div>
        <div className="play-upcoming-grid">
          {upcomingModes.map(({ icon: Icon, title, description, action, tone }) => <button key={title} type="button" className={cn('play-upcoming-card', `play-upcoming-${tone}`)} onClick={() => navigate(action)}><span className="play-mode-icon"><Icon size={19} /></span><span className="play-upcoming-copy"><strong>{title}</strong><small>{description}</small></span><em>افتح</em><ArrowRight className="play-upcoming-arrow" size={17} /></button>)}
        </div>
      </section>
      <Link to="/home" className="play-home-link">العودة إلى لوحة التحكم <ArrowRight size={15} /></Link>
    </main>
  );
}

function ModeCard({ icon: Icon, title, description, tone, primary, onClick }: { icon: typeof Swords; title: string; description: string; tone: string; primary?: boolean; onClick: () => void }) {
  return <motion.button type="button" whileTap={{ scale: 0.985 }} onClick={onClick} className={cn('play-mode-card', `play-mode-${tone}`, primary && 'play-mode-primary')}><span className="play-mode-icon"><Icon size={22} /></span><span className="play-mode-copy"><strong>{title}</strong><small>{description}</small></span><ArrowRight className="play-mode-arrow" size={18} /></motion.button>;
}
