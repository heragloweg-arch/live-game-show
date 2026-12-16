import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Coins, Flame, Share2, Sparkles, Trophy } from 'lucide-react';
import { cn } from '../../utils/cn';
import { RewardedCoinsCTA } from '../ads/RewardedCoinsCTA';
import { playSound } from '../../utils/sound';

export interface MatchEndSummaryProps {
  matchId: string;
  mode?: string;
  won: boolean;
  draw: boolean;
  playerScore: number;
  opponentScore: number;
  coinGain: number | null;
  xpGain: number | null;
  streak?: number;
  onShare: () => void;
  onRematch?: () => void;
  onReset: () => void;
  leafCorrect?: number;
  leafQuestions?: number;
  leafUnlocked?: boolean;
  leafBoostContext?: { matchId: string; journeyBranch: number; journeyLeaf: number };
  onLeafBoostComplete?: () => void;
}

export function MatchEndSummary({ mode, won, draw, playerScore, opponentScore, coinGain, xpGain, streak = 0, onShare, onRematch, onReset, leafCorrect, leafQuestions = 3, leafUnlocked, leafBoostContext, onLeafBoostComplete }: MatchEndSummaryProps) {
  const title = mode === 'solo' && won && leafUnlocked ? 'بطل تحديات قدها!' : won || draw ? 'أنت الفائز!' : 'خسرت هذه الجولة';
  const tone = won || draw ? 'text-amber-200' : 'text-white/80';
  const requiredCorrect = 4;
  useEffect(() => {
    if (mode === 'solo' && leafUnlocked) playSound('leaf_finish');
  }, [mode, leafUnlocked]);
  return <div className="w-full max-w-md space-y-3">
    <section className="q-card p-7 text-center">
      <div className="relative z-10"><div className={cn('mx-auto mb-3 flex h-16 w-16 items-center justify-center rounded-3xl bg-amber-400/15', won ? 'text-amber-200' : 'text-violet-200')}><Trophy className="h-8 w-8" /></div><p className="eyebrow">{mode === 'team' ? 'نتيجة الفريق' : 'النتيجة النهائية'}</p><h2 className={cn('mt-2 font-display text-3xl font-black', tone)}>{title}</h2><div className="mt-5 flex items-center justify-center gap-4"><strong className="font-display text-4xl font-black text-white">{playerScore}</strong><span className="text-white/25">—</span><strong className="font-display text-4xl font-black text-white/55">{opponentScore}</strong></div><div className="mt-5 grid grid-cols-2 gap-2"><div className="rounded-2xl bg-amber-400/10 p-3"><Coins className="mx-auto h-4 w-4 text-amber-300" /><p className="mt-1 text-sm font-black text-amber-100">{coinGain == null ? 'جارٍ التحديث' : `+${coinGain}`}</p><span className="text-[10px] text-white/40">عملة</span></div><div className="rounded-2xl bg-violet-400/10 p-3"><Sparkles className="mx-auto h-4 w-4 text-violet-300" /><p className="mt-1 text-sm font-black text-violet-100">{xpGain == null ? 'جارٍ التحديث' : `+${xpGain}`}</p><span className="text-[10px] text-white/40">XP</span></div></div>{streak > 0 && <div className="mt-4 flex items-center justify-center gap-2 text-xs text-orange-200"><Flame className="h-4 w-4" />سلسلتك اليومية {streak} يوم</div>}</div>
    </section>
    {mode === 'solo' && typeof leafCorrect === 'number' && <section className={cn('rounded-2xl border p-4 text-center', leafUnlocked ? 'border-emerald-300/30 bg-emerald-400/10' : 'border-amber-300/25 bg-amber-400/10')}><p className="text-xs font-bold text-white/55">نتيجة الورقة</p><div className="mt-2 flex items-center justify-center gap-3"><strong className={cn('font-display text-3xl font-black', leafUnlocked ? 'text-emerald-200' : 'text-amber-200')}>{leafCorrect}/{leafQuestions}</strong><span className="text-right text-xs leading-5 text-white/65">{leafUnlocked ? 'أحسنت! الورقة التالية مفتوحة' : `أجبت ${leafCorrect} من ${leafQuestions}، تحتاج ${requiredCorrect} إجابات صحيحة`}</span></div>{leafUnlocked ? <p className="mt-2 text-xs font-bold text-emerald-200">أنت الآن بطل هذه الورقة — واصل جمع الكوين</p> : <p className="mt-2 text-sm font-black text-amber-200">ركز وخليك قدها — أعد الورقة وحاول من جديد</p>}</section>}
    {mode === 'solo' && leafUnlocked && leafBoostContext && <RewardedCoinsCTA title="افتح الورقة التالية" rewardContext={leafBoostContext} onComplete={onLeafBoostComplete} />}
    <button type="button" onClick={onShare} className="q-btn q-btn-secondary w-full"><Share2 className="h-4 w-4" />شارك نتيجتك</button>
    <div className="grid grid-cols-2 gap-3">{onRematch ? <button type="button" onClick={onRematch} className="q-btn q-btn-primary w-full">إعادة مباراة</button> : <Link to={mode === 'solo' ? '/play/difficulty' : '/play'} onClick={onReset} className="q-btn q-btn-primary w-full text-center">{mode === 'solo' ? 'إعادة الورقة' : 'العودة للّعب'}</Link>}<Link to="/daily" onClick={onReset} className="q-btn q-btn-secondary w-full text-center">حزمة اليوم</Link></div>
    <Link to={mode === 'solo' ? '/play/difficulty' : '/home'} onClick={onReset} className="q-btn q-btn-ghost w-full"><ArrowLeft className="h-4 w-4" />{mode === 'solo' ? 'غابة التحدي' : 'الرئيسية'}</Link>
  </div>;
}
