import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, CalendarDays, CheckCircle2, Flame, Gift, Sparkles, Trophy, PlayCircle, Loader2 } from 'lucide-react';
import confetti from 'canvas-confetti';
import { getDailyPack, submitDailyPackSlot, getDailyHintState, revealDailyHint, type DailyHintState, type DailyPackState } from '../../services/daily/dailyApi';
import { getWeeklyJourney, claimWeeklyJourneyReward, type WeeklyJourneyState } from '../../services/daily/weeklyJourneyApi';
import { useAuthStore } from '../../store/authStore';
import { cn } from '../../utils/cn';
import { track } from '../../services/analytics/events';
import { RewardedCoinsCTA } from '../../components/ads/RewardedCoinsCTA';
import { showAd } from '../../services/ads/adMob';
import { AnswerHint } from '../../components/game/AnswerHint';
import { UnifiedAnswerInput } from '../../components/game/UnifiedAnswerInput';
import { hasPlayableAnswerContract } from '../../utils/challengeContract';
import { playSound } from '../../utils/sound';
import { DailySkeleton } from '../../components/ui/Skeleton';

const RESULT_HOLD_MS = 1100;

export function DailyChallengeScreen() {
  const refreshProfile = useAuthStore((s) => s.refreshProfile);
  const [pack, setPack] = useState<DailyPackState | null>(null);
  const [activeSlot, setActiveSlot] = useState(0);
  const [answer, setAnswer] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [result, setResult] = useState<{ correct: boolean; coinGain: number; xpGain: number } | null>(null);
  const [packComplete, setPackComplete] = useState(false);
  const [perfectPack, setPerfectPack] = useState(false);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [startedAt, setStartedAt] = useState(() => Date.now());
  const [hintState, setHintState] = useState<DailyHintState>({ status: 'state', hintCount: 0, revealed: '' });
  const [showHintAdCard, setShowHintAdCard] = useState(false);
  const [hintBusy, setHintBusy] = useState(false);
  const [hintMessage, setHintMessage] = useState<string | null>(null);
  const [weekly, setWeekly] = useState<WeeklyJourneyState | null>(null);
  const [weeklyLoading, setWeeklyLoading] = useState(true);
  const [weeklyBusy, setWeeklyBusy] = useState<number | null>(null);
  const [weeklyMessage, setWeeklyMessage] = useState<string | null>(null);

  useEffect(() => {
    getDailyPack()
      .then((next) => {
        setPack(next);
        track('daily_pack_start', { packId: next.pack.id, slots: next.slots.length });
      })
      .catch((e) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    let cancelled = false;
    getWeeklyJourney()
      .then((state) => { if (!cancelled) setWeekly(state); })
      .catch((e) => { if (!cancelled) setWeeklyMessage(e instanceof Error ? e.message : 'تعذر تحميل رحلة الأسبوع'); })
      .finally(() => { if (!cancelled) setWeeklyLoading(false); });
    return () => { cancelled = true; };
  }, []);

  const slot = pack?.slots[activeSlot];
  const completed = new Set(pack?.completed.map((x) => x.slot_id));

  useEffect(() => {
    if (!slot) return;
    let cancelled = false;
    setHintState({ status: 'state', hintCount: 0, revealed: '' });
    setShowHintAdCard(false);
    setHintMessage(null);
    getDailyHintState(slot.id)
      .then((state) => {
        if (!cancelled) {
          setHintState(state);
          if (state.adPending) setHintMessage('طلب الإعلان السابق قيد التحقق الآمن من AdMob…');
          else if (state.adUnlocked) setHintMessage('تم التحقق من الإعلان. اضغط المساعدة لكشف الحرف التالي.');
        }
      })
      .catch((e) => { if (!cancelled) setHintMessage(e instanceof Error ? e.message : 'تعذر تحميل حالة المساعدة'); });
    return () => { cancelled = true; };
  }, [slot?.id]);

  useEffect(() => {
    if (!slot || !hintState.adPending || hintBusy) return;
    let cancelled = false;
    let attempts = 0;
    let timer: number | undefined;
    const poll = async () => {
      attempts += 1;
      try {
        const state = await getDailyHintState(slot.id);
        if (cancelled) return;
        setHintState(state);
        if (state.adUnlocked) {
          setHintMessage('تم التحقق من الإعلان. اضغط المساعدة لكشف الحرف التالي.');
          return;
        }
        if (state.adPending && attempts < 10) {
          timer = window.setTimeout(() => void poll(), 2000);
          return;
        }
        if (!state.adPending) setHintMessage('انتهت مهلة طلب الإعلان دون تأكيد. يمكنك متابعة الإجابة.');
      } catch {
        if (!cancelled && attempts < 15) timer = window.setTimeout(() => void poll(), 2000);
      }
    };
    timer = window.setTimeout(() => void poll(), 2000);
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [slot?.id, hintState.adPending, hintBusy]);

  const requestHint = async () => {
    if (!slot || hintBusy || result || completed.has(slot.id)) return;
    setHintBusy(true);
    setHintMessage(null);
    try {
      const next = await revealDailyHint(slot.id);
      setHintState(next);
      if (next.status === 'requires_ad') {
        setShowHintAdCard(true);
      } else if (next.status === 'hint') {
        setShowHintAdCard(false);
        setHintMessage(next.position === 1 ? 'تم كشف أول حرف صحيح من الإجابة.' : 'تم كشف الحرف الثاني بعد التحقق من الإعلان.');
      } else if (next.status === 'limit_reached') {
        setShowHintAdCard(false);
        setHintMessage('استخدمت المساعدة المتاحة لهذا السؤال.');
      } else if (next.status === 'completed') {
        setShowHintAdCard(false);
      }
    } catch (e) {
      setHintMessage(e instanceof Error ? e.message : 'تعذر تنفيذ المساعدة');
    } finally {
      setHintBusy(false);
    }
  };

  const watchHintAd = async () => {
    if (!slot || hintBusy) return;
    setHintBusy(true);
    setHintMessage(null);
    try {
      const adResult = await showAd('rewarded_extra_coins', { rewardContext: { dailySlotId: slot.id } });
      if (adResult !== 'reward_pending' && adResult !== 'rewarded') {
        setHintMessage(
          adResult === 'disabled' || adResult === 'skipped'
            ? 'مشاهدة الإعلانات غير متاحة على هذا الجهاز حالياً. يمكنك متابعة الإجابة.'
            : adResult === 'capped'
              ? 'وصلت إلى الحد اليومي للإعلانات. يمكنك متابعة الإجابة.'
              : 'لم يكتمل الإعلان. يمكنك متابعة الإجابة.',
        );
        return;
      }

      setHintMessage('اكتملت المشاهدة. ننتظر تأكيد AdMob الآمن لفتح الحرف الإضافي…');
      for (let attempt = 0; attempt < 10; attempt += 1) {
        await new Promise((resolve) => window.setTimeout(resolve, 3000));
        const state = await getDailyHintState(slot.id);
        setHintState(state);
        if (state.adUnlocked) {
          const unlocked = await revealDailyHint(slot.id);
          setHintState(unlocked);
          if (unlocked.status === 'hint' && unlocked.position === 2) {
            setShowHintAdCard(false);
            setHintMessage('تم كشف الحرف الثاني، وأضيفت مكافأة الإعلان بعد التحقق.');
            void refreshProfile();
            return;
          }
        }
        if (!state.adPending && !state.adUnlocked) break;
      }
      setHintMessage('لم يصل تأكيد الإعلان بعد. لن نكشف حرفاً قبل التحقق؛ يمكنك متابعة الإجابة والمحاولة لاحقاً.');
    } catch (e) {
      setHintMessage(e instanceof Error ? e.message : 'تعذر إكمال مشاهدة الإعلان');
    } finally {
      setHintBusy(false);
    }
  };

  const resetSlot = (index: number) => {
    setActiveSlot(index);
    setStartedAt(Date.now());
    setResult(null);
    setAnswer('');
    setSelected(null);
    setPackComplete(false);
    setPerfectPack(false);
    setHintState({ status: 'state', hintCount: 0, revealed: '' });
    setShowHintAdCard(false);
    setHintMessage(null);
  };

  const moveToSlot = (index: number) => {
    if (submitting || result) return;
    resetSlot(index);
  };

  const refreshWeekly = async () => {
    const state = await getWeeklyJourney();
    setWeekly(state);
    return state;
  };

  const claimWeeklyReward = async (milestoneDays: 3 | 5 | 7) => {
    if (weeklyBusy !== null) return;
    setWeeklyBusy(milestoneDays);
    setWeeklyMessage(null);
    try {
      const claim = await claimWeeklyJourneyReward(milestoneDays);
      await refreshWeekly();
      await refreshProfile();
      setWeeklyMessage(
        claim.alreadyClaimed
          ? 'تم استلام هذه المكافأة الأسبوعية بالفعل.'
          : `استلمت ${claim.coinsAwarded} عملة و${claim.xpAwarded} نقطة خبرة.`,
      );
    } catch (e) {
      setWeeklyMessage(e instanceof Error ? e.message : 'تعذر استلام المكافأة الأسبوعية');
    } finally {
      setWeeklyBusy(null);
    }
  };

  const submit = async (submittedValue: string) => {
    if (!slot || !submittedValue || submitting || result) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await submitDailyPackSlot(slot.id, submittedValue, Date.now() - startedAt);
      if (!res.alreadyCompleted) {
        track('daily_slot_complete', { slotId: slot.id, correct: res.correct, points: res.points, packComplete: !!res.packComplete });
        if (res.packComplete) {
          track('daily_pack_complete', { packId: slot.pack_id, coinGain: res.coinGain, xpGain: res.xpGain, streak: res.streak.current_streak });
          void refreshWeekly().catch((e) => setWeeklyMessage(e instanceof Error ? e.message : 'تعذر تحديث رحلة الأسبوع'));
        }
        setResult({ correct: res.correct, coinGain: res.coinGain ?? 0, xpGain: res.xpGain ?? 0 });
        if (res.packComplete) {
          playSound(res.correct ? 'forest_complete' : 'forest_timeout');
          setPackComplete(true);
          setPerfectPack(!!(res as { perfectPack?: boolean }).perfectPack);
        }
        setPack((current) => current ? {
          ...current,
          completed: [...current.completed, { slot_id: slot.id, outcome: res.correct ? 'correct' : 'wrong', points: res.points }],
          streak: res.streak,
        } : current);
        if (res.correct) {
          if (!res.packComplete) playSound('correct');
          confetti({ particleCount: 85, spread: 70, origin: { y: 0.65 }, colors: ['#22c55e', '#eab308', '#f97316'] });
          try { navigator.vibrate?.([35, 20, 55]); } catch { /* optional haptic */ }
        } else {
          playSound('wrong');
          try { navigator.vibrate?.(70); } catch { /* optional haptic */ }
        }
        void refreshProfile();
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSubmitting(false);
    }
  };

  useEffect(() => {
    if (!result || !pack || packComplete || activeSlot >= pack.slots.length - 1) return;
    const timer = window.setTimeout(() => resetSlot(activeSlot + 1), RESULT_HOLD_MS);
    return () => window.clearTimeout(timer);
  }, [activeSlot, pack, packComplete, result]);

  if (loading) return <DailySkeleton />;
  if (!pack) return <div className="p-6 text-center text-red-300">{error ?? 'تعذر تحميل رحلة اليوم'}</div>;

  return (
    <div className="q-shell daily-shell relative min-h-screen overflow-hidden px-5 pb-12 pt-6">
      <div className="pointer-events-none absolute -left-16 top-24 h-56 w-56 rounded-full bg-orange-500/10 blur-3xl" />
      <header className="q-card daily-hero relative z-10 mb-5 flex items-center gap-3">
        <Link to="/home" className="q-btn q-btn-ghost -mr-2 p-2"><ArrowRight className="h-5 w-5" /></Link>
        <div className="flex-1"><h1 className="font-display text-2xl font-bold">تحدي اليوم</h1></div>
        <div className="streak-chip flex items-center gap-1.5 rounded-full border border-orange-500/30 bg-orange-500/15 px-3 py-1.5 text-sm font-bold text-orange-400"><Flame className="h-4 w-4" />{pack.streak.current_streak}</div>
      </header>
      {error && <div className="relative z-10 mb-4 rounded-2xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300">{error}</div>}
      {weeklyLoading && <p className="relative z-10 mb-4 text-center text-xs text-white/45">جارٍ تحميل رحلة الأسبوع…</p>}
      {weekly && (
        <section className="q-card relative z-10 mb-5 overflow-hidden p-4" aria-label="رحلة الأسبوع والمكافآت">
          <div className="flex items-center gap-3">
            <div className="rounded-xl bg-orange-500/15 p-2 text-orange-300"><CalendarDays className="h-5 w-5" /></div>
            <div className="min-w-0 flex-1">
              <h2 className="font-display text-lg font-bold">رحلة الأسبوع</h2>
              <p className="text-xs text-white/50">أكمل تحدي اليوم بالكامل لاحتساب يوم جديد</p>
            </div>
            <div className="text-left">
              <p className="text-xl font-black text-orange-300">{weekly.completedDays}/7</p>
              <p className="text-[10px] text-white/45">أيام مكتملة</p>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-7 gap-1.5">
            {weekly.days.map((day) => (
              <div key={day.date} className={cn(
                'flex min-w-0 flex-col items-center gap-1 rounded-xl border px-1 py-2 text-center',
                day.complete ? 'border-emerald-400/35 bg-emerald-500/10' : 'border-white/10 bg-white/[0.03]',
              )} title={day.date}>
                <span className="text-[10px] text-white/45">
                  {new Date(`${day.date}T12:00:00Z`).toLocaleDateString('ar-EG', { weekday: 'short', timeZone: 'Asia/Riyadh' })}
                </span>
                {day.complete
                  ? <CheckCircle2 className="h-4 w-4 text-emerald-300" />
                  : <span className="text-[10px] font-bold text-white/60">{day.completedSlots}/3</span>}
              </div>
            ))}
          </div>

          <div className="mt-4 space-y-2">
            {weekly.milestones.map((milestone) => (
              <div key={milestone.days} className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-3">
                <div className="rounded-lg bg-amber-400/10 p-2 text-amber-300"><Gift className="h-4 w-4" /></div>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-bold">{milestone.days} أيام مكتملة</p>
                  <p className="text-[11px] text-white/50">+{milestone.rewardCoins} عملة · +{milestone.rewardXp} XP</p>
                </div>
                <button
                  type="button"
                  disabled={!milestone.canClaim || weeklyBusy !== null}
                  onClick={() => void claimWeeklyReward(milestone.days)}
                  className={cn(
                    'q-btn min-w-24 rounded-lg px-3 py-2 text-xs font-bold',
                    milestone.claimed
                      ? 'border border-emerald-400/20 bg-emerald-500/10 text-emerald-300'
                      : milestone.canClaim
                        ? 'bg-gradient-to-l from-amber-400 to-orange-500 text-white'
                        : 'border border-white/10 bg-white/5 text-white/35',
                  )}
                >
                  {weeklyBusy === milestone.days ? 'جارٍ الاستلام…' : milestone.claimed ? 'تم الاستلام' : milestone.canClaim ? 'استلام' : `متبقي ${milestone.remainingDays}`}
                </button>
              </div>
            ))}
          </div>
          {weeklyMessage && <p className="mt-3 text-center text-xs text-amber-100/80" role="status">{weeklyMessage}</p>}
        </section>
      )}
      {!weeklyLoading && !weekly && weeklyMessage && (
        <p className="relative z-10 mb-4 text-center text-xs text-amber-100/70" role="status">{weeklyMessage}</p>
      )}
      <div className="daily-slot-rail relative z-10 mb-5 grid grid-cols-3 gap-2">
        {pack.slots.map((item, index) => <button key={item.id} type="button" disabled={submitting || Boolean(result)} onClick={() => moveToSlot(index)} className={cn('q-btn', 'q-card flex flex-col items-center gap-1 p-3 text-xs disabled:cursor-not-allowed disabled:opacity-60', index === activeSlot && 'border-orange-400/60 bg-orange-500/10')}><span className="text-white/45">المحطة {item.slot_number}</span>{completed.has(item.id) ? <CheckCircle2 className="h-5 w-5 text-green-400" /> : <Sparkles className="h-5 w-5 text-orange-400" />}</button>)}
      </div>
      {slot && <div className="q-card daily-question-card relative z-10 q-card overflow-hidden p-6">
        <div className="absolute inset-x-0 top-0 h-1 bg-gradient-to-l from-orange-500 via-zatona-500 to-gold-400" />
        <p className="mb-2 text-center text-xs text-orange-400">{slot.challenge.type} · {slot.challenge.difficulty}</p>
        <h2 className="mb-2 text-center font-display text-xl font-bold leading-relaxed">{slot.challenge.prompt}</h2>
        <AnswerHint challenge={slot.challenge} />
        {!hasPlayableAnswerContract(slot.challenge) && <p className="content-warning mt-4 text-center">هذه المحطة غير متاحة حالياً لأن عقد الإجابة غير مكتمل.</p>}
        {result || completed.has(slot.id) ? <div className="result-glow text-center" role="status">
          <p className={cn('font-display text-2xl font-black', result?.correct ? 'text-zatona-400' : 'text-white/60')}>{result ? (result.correct ? 'أحسنت! 🔥' : 'إجابة خاطئة') : 'أنجزت هذه المحطة'}</p>
          {result && <p className={cn('mt-2 text-sm font-bold', result.correct ? 'text-emerald-300' : 'text-red-300')}>{result.correct ? `إجابة صحيحة · +${result.coinGain || 50} عملة` : 'إجابة خاطئة'}</p>}
          {result?.correct && <p className="mt-1 text-sm text-white/55">+{result.xpGain} XP</p>}
          {packComplete && <RewardedCoinsCTA perfect={perfectPack} />}
          {!packComplete && activeSlot < pack.slots.length - 1 && result && <p className="mt-5 text-center text-xs text-white/45" role="status">سيتم الانتقال إلى المحطة التالية تلقائيًا…</p>}
        </div> : hasPlayableAnswerContract(slot.challenge) ? <>
          <div className="mb-4 flex items-center justify-center gap-2 text-xs text-white/45"><Trophy className="h-4 w-4 text-gold-400" />+{slot.bonus_coins} عملة · +{slot.bonus_xp} XP</div>
          <UnifiedAnswerInput
            challenge={slot.challenge}
            value={answer}
            selectedChoice={selected}
            disabled={submitting || hintBusy}
            onChange={setAnswer}
            onChoiceChange={setSelected}
            onSubmit={(value) => void submit(value)}
            showBuiltInHint={false}
            revealedLetters={Array.from(hintState.revealed || '')}
            onRequestHint={() => void requestHint()}
            hintDisabled={hintBusy || hintState.hintCount >= 2 || Boolean(hintState.adPending)}
          />
          {showHintAdCard && (
            <div className="mt-4 rounded-2xl border border-amber-300/35 bg-gradient-to-br from-amber-500/15 to-orange-500/10 p-4" role="dialog" aria-label="فتح مساعدة إضافية">
              <p className="text-sm font-bold text-amber-100">تريد كشف حرف إضافي؟</p>
              <p className="mt-1 text-xs leading-relaxed text-white/70">شاهد إعلانًا مكافئًا واحدًا. بعد تأكيد AdMob ستظهر الحرف التالي بالترتيب، وستحصل أيضًا على 20 عملة. أو ألغِ وتابع الإجابة دون مشاهدة إعلان.</p>
              <div className="mt-3 grid grid-cols-2 gap-2">
                <button type="button" onClick={() => void watchHintAd()} disabled={hintBusy} className="q-btn flex min-h-11 items-center justify-center gap-2 rounded-xl bg-gradient-to-l from-amber-400 to-orange-500 px-3 py-2 text-xs font-black text-white disabled:opacity-50">
                  {hintBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <PlayCircle className="h-4 w-4" />}
                  {hintBusy ? 'جارٍ التحقق…' : 'مشاهدة إعلان'}
                </button>
                <button type="button" onClick={() => setShowHintAdCard(false)} disabled={hintBusy} className="q-btn min-h-11 rounded-xl border border-white/15 bg-white/5 px-3 py-2 text-xs font-bold text-white/80 disabled:opacity-50">إلغاء ومتابعة الإجابة</button>
              </div>
            </div>
          )}
          {hintMessage && <p className="mt-3 text-center text-xs text-amber-100/80" role="status">{hintMessage}</p>}
          {submitting && <p className="mt-3 text-center text-xs text-white/45">جاري التحقق من السيرفر…</p>}
        </> : null}
      </div>}
    </div>
  );
}
