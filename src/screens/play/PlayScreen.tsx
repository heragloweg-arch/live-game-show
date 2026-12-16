import { Link, useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { ArrowRight, DoorOpen, Leaf, Mic2, Sparkles, Swords, Trophy, Users } from 'lucide-react';
import { cn } from '../../utils/cn';
import { playSound, type SoundName } from '../../utils/sound';

const modes = [
  { icon: Leaf, title: 'غابة التحدي', description: 'رحلة فردية من 100 مرحلة', tone: 'forest', primary: true, action: '/play/difficulty', sound: 'arena_forest' as SoundName, cta: 'ابدأ الرحلة' },
  { icon: Swords, title: 'المواجهة المباشرة', description: 'تحدَّ لاعباً واثبت سرعتك', tone: 'duel', action: '/play/matchmaking?diff=normal', sound: 'arena_duel' as SoundName, cta: 'تحدَّ الآن' },
  { icon: Trophy, title: 'الدوريات', description: 'نافس على الصدارة والجوائز', tone: 'league', action: '/tournament', sound: 'arena_league' as SoundName, cta: 'دخول الدوري' },
  { icon: DoorOpen, title: 'الغرف', description: 'أنشئ أو انضم إلى ساحة خاصة', tone: 'room', action: '/room/join', sound: 'arena_room' as SoundName, cta: 'دخول الغرف' },
  { icon: Users, title: 'الأصدقاء', description: 'اختر منافساً متصلاً وابدأ', tone: 'friends', action: '/play/matchmaking?diff=normal', sound: 'arena_duel' as SoundName, cta: 'اختيار منافس' },
  { icon: Mic2, title: 'المضيف', description: 'قدّم عرضك أمام الجمهور', tone: 'host', action: '/host', sound: 'arena_host' as SoundName, cta: 'ابدأ الاستضافة' },
] as const;

export function PlayScreen() {
  const navigate = useNavigate();

  return (
    <main className="q-shell play-page" dir="rtl">
      <header className="q-card play-header">
        <Link to="/home" className="q-btn q-btn-ghost play-back" aria-label="العودة للرئيسية"><ArrowRight size={20} /></Link>
        <div><span className="eyebrow">ساحة قدها</span><h1>اختر تحديك</h1></div>
        <span className="play-status"><span /> جاهز</span>
      </header>
      <section className="q-card play-hero">
        <div className="play-hero-content"><span className="auth-kicker"><Sparkles size={14} /> كل إجابة تقرّبك من القمة</span><h2>العب بوضوح،<br /><strong>وأثبت أنك قدّها.</strong></h2></div>
        <div className="play-hero-orbit" aria-hidden="true" />
      </section>

      <section className="play-section">
        <div className="play-section-heading"><div><span className="eyebrow">ساحات اللعب</span><h2>اختر طريقتك</h2></div><span className="play-count">6 ساحات</span></div>
        <div className="play-mode-grid play-mode-grid-featured">
          {modes.map((mode) => <ModeCard key={mode.title} {...mode} onClick={() => { playSound(mode.sound); navigate(mode.action); }} />)}
        </div>
      </section>
      <Link to="/home" className="play-home-link">العودة إلى لوحة التحكم <ArrowRight size={15} /></Link>
    </main>
  );
}

function ModeCard({ icon: Icon, title, description, tone, primary, cta, onClick }: { icon: typeof Swords; title: string; description: string; tone: string; cta: string; primary?: boolean; onClick: () => void }) {
  return <motion.button type="button" data-sound="arena" whileTap={{ scale: 0.975 }} onClick={onClick} className={cn('q-card play-mode-card', `play-mode-${tone}`, primary && 'play-mode-primary')}><span className="play-mode-icon"><Icon size={24} /></span><span className="play-mode-copy"><strong>{title}</strong><small>{description}</small><em>{cta}</em></span><span className="play-mode-launch"><ArrowRight size={18} /></span></motion.button>;
}
