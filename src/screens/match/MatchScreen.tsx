import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { ArrowRight, Zap } from 'lucide-react';
import confetti from 'canvas-confetti';
import { useServerMatch } from '../../hooks/useServerMatch';
import type { Difficulty } from '../../types';
import { cn } from '../../utils/cn';
import { hapticSuccess, hapticError, hapticHeavy } from '../../utils/haptics';
import { MatchSkeleton } from '../../components/ui/Skeleton';
import { TeamMatchBoard } from '../../components/match/TeamMatchBoard';
import { formatCountdown } from '../../utils/time';
import { UnifiedAnswerInput } from '../../components/game/UnifiedAnswerInput';
import { showAd } from '../../services/ads/adMob';
import { track } from '../../services/analytics/events';
import { abandonMatch } from '../../services/api/matchApi';
import { playSound } from '../../utils/sound';
import { spendFiftyFifty } from '../../services/api/lifelineApi';
import { reportTeamTournamentResult } from '../../services/api/tournamentApi';
import { MatchEndSummary } from '../../components/match/MatchEndSummary';
import { AnswerHint } from '../../components/game/AnswerHint';
import { hasPlayableAnswerContract } from '../../utils/challengeContract';
import { ChallengeVisual } from '../../components/game/ChallengeVisual';

async function shareMatchResult(text: string) {
  try {
    if (navigator.share) {
      await navigator.share({ title: 'قدها', text, url: window.location.origin });
    } else {
      await navigator.clipboard.writeText(text);
    }
  } catch { /* user cancel */ }
}

export function MatchScreen() {
  const { matchId } = useParams();
  const navigate = useNavigate();
  const [search] = useSearchParams();
  const difficulty = (search.get('diff') as Difficulty) || 'normal';
  const journeyBranch = Number(search.get('branch'));
  const journeyLeaf = Number(search.get('leaf'));
  const server = useServerMatch();
  const match = server.match;
  const latestMatchRef = useRef(match);
  const abandonTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => { latestMatchRef.current = match; }, [match]);
  const finishedMatchId = match?.matchId ?? match?.id;
  const finishedMatchMode = match?.mode;
  const active = server;
  const phase = server.phase as string;
  const remaining = server.remainingMs;

  const [answer, setAnswer] = useState('');
  const [selectedChoice, setSelectedChoice] = useState<string | null>(null);
  const [removedChoices, setRemovedChoices] = useState<string[]>([]);
  const [lifelineBusy, setLifelineBusy] = useState(false);
  const [finalRoundReady, setFinalRoundReady] = useState(false);
  const [finalAdvanceRequested, setFinalAdvanceRequested] = useState(false);
  const [finalRoundAdLoading, setFinalRoundAdLoading] = useState(false);
  const [soloCorrect, setSoloCorrect] = useState(0);
  const countedAnswerRef = useRef<string | null>(null);
  const reportedTeamFixtureRef = useRef<string | null>(null);
  const displayedSoloCorrect = match?.mode === 'solo'
    ? (match.soloCorrectCount ?? soloCorrect)
    : soloCorrect;

  useEffect(() => {
    if (abandonTimerRef.current) {
      clearTimeout(abandonTimerRef.current);
      abandonTimerRef.current = null;
    }
    if (matchId) {
      setFinalRoundReady(false);
      setFinalAdvanceRequested(false);
      server.loadMatch(matchId);
    }
    return () => {
      // Defer one tick so React StrictMode's development-only effect replay can cancel it.
      if (abandonTimerRef.current) clearTimeout(abandonTimerRef.current);
      abandonTimerRef.current = setTimeout(() => {
        const current = latestMatchRef.current;
        const currentId = current?.matchId ?? current?.id;
        const terminal = ['MATCH_FINISHED', 'FINAL_RESULT', 'MATCH_TERMINATED'].includes(String(current?.status ?? ''));
        if (current && currentId && currentId === matchId && !terminal) {
          track('match_abandon', { match_id: currentId, reason: 'navigation', mode: current.mode });
          void abandonMatch(currentId, 'navigation').catch(() => {
            // Server metrics remain best-effort during navigation/offline teardown.
          });
        }
        abandonTimerRef.current = null;
      }, 0);
      server.reset();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [matchId]);

  useEffect(() => {
    if (match?.lastAnswerResult?.outcome === 'correct') {
      confetti({
        particleCount: 70,
        spread: 60,
        origin: { y: 0.7 },
        colors: ['#22c55e', '#eab308', '#22d3ee'],
      });
    }
  }, [match?.lastAnswerResult]);

  useEffect(() => {
    if (match?.mode !== 'solo' || phase !== 'round_result' || !match.round || !match.lastAnswerResult) return;
    const answerKey = `${match.matchId}:${match.round.roundId}:${match.lastAnswerResult.outcome}`;
    if (countedAnswerRef.current === answerKey) return;
    countedAnswerRef.current = answerKey;
    if (match.lastAnswerResult.outcome === 'correct') setSoloCorrect((value) => value + 1);
  }, [match?.lastAnswerResult, match?.matchId, match?.mode, match?.round, phase]);

  // Team league result settlement is server-derived and idempotent. Retry
  // transient network failures because the final XP prize depends on the last
  // fixture being durably reported.
  useEffect(() => {
    const fixtureId = match?.mode === 'team' ? match.tournamentMatchId : null;
    if (phase !== 'finished' || !fixtureId || reportedTeamFixtureRef.current === fixtureId) return;
    reportedTeamFixtureRef.current = fixtureId;
    void (async () => {
      let lastError: unknown = null;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
          await reportTeamTournamentResult(fixtureId);
          return;
        } catch (error) {
          lastError = error;
          if (attempt < 2) await new Promise((resolve) => window.setTimeout(resolve, 400 * (attempt + 1)));
        }
      }
      reportedTeamFixtureRef.current = null;
      console.warn('[tournament] automatic fixture settlement failed after retries; it can be retried safely', lastError);
    })();
  }, [match?.mode, match?.tournamentMatchId, phase]);

  // Post-match interstitial (policy-capped, never during round)
  useEffect(() => {
    if (phase !== 'finished' || !finishedMatchId) return;
    const t = window.setTimeout(() => {
      void showAd('post_match_interstitial');
    }, 1200);
    return () => window.clearTimeout(t);
  }, [phase, finishedMatchId, finishedMatchMode]);

  const handleSubmit = (submittedValue?: string) => {
    const value = submittedValue ?? (match?.round?.challenge?.choices ? selectedChoice ?? '' : answer.trim());
    if (!value) return;
    active.submitAnswer(value);
    setAnswer('');
    setSelectedChoice(null);
  };

  const handleNext = useCallback(() => {
    const isFinalForAdvance = (match?.currentRound ?? 1) >= (match?.totalRounds ?? 5)
      && !(match?.mode === '1v1' && (match?.currentRound ?? 1) === 15)
      && !(match?.mode === 'team' && !!match?.tournamentMatchId && (match?.currentRound ?? 1) === 25 && (match?.totalRounds ?? 0) === 25);
    if (isFinalForAdvance) setFinalAdvanceRequested(true);
    void server.goNextRound();
    setRemovedChoices([]);
  }, [match?.currentRound, match?.totalRounds, match?.mode, server.goNextRound]);

  useEffect(() => {
    if (phase !== 'round_result' || !match?.lastAnswerResult) return;
    const isFinalRound = (match.currentRound ?? 1) >= (match.totalRounds ?? 5)
      && !(match.mode === '1v1' && (match.currentRound ?? 1) === 15)
      && !(match.mode === 'team' && !!match.tournamentMatchId && (match.currentRound ?? 1) === 25 && (match.totalRounds ?? 0) === 25);
    if (isFinalRound) {
      setFinalRoundReady(false);
      setFinalRoundAdLoading(true);
      let cancelled = false;
      void (async () => {
        // A single interstitial at this natural match-completion break.
        // AdMob policy disallows showing another interstitial immediately after one closes.
        await showAd('between_rounds');
        if (!cancelled) {
          setFinalRoundAdLoading(false);
          setFinalRoundReady(true);
          playSound('forest_complete');
        }
      })();
      return () => { cancelled = true; };
    }
    const timer = window.setTimeout(handleNext, 850);
    return () => window.clearTimeout(timer);
    // The request id is the atomic result boundary from the server.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, match?.lastAnswerResult?.requestId]);

  // If the other player does not submit, retry the server transition once the
  // authoritative 15-second deadline has elapsed. A final round still waits for
  // the user to request continuation after the interstitial.
  useEffect(() => {
    if (phase !== 'round_result' || !match?.round?.serverEndAt || remaining > 0) return;
    const isFinalForAdvance = (match.currentRound ?? 1) >= (match.totalRounds ?? 5)
      && !(match.mode === '1v1' && (match.currentRound ?? 1) === 15)
      && !(match.mode === 'team' && !!match.tournamentMatchId && (match.currentRound ?? 1) === 25 && (match.totalRounds ?? 0) === 25);
    if (isFinalForAdvance && !finalAdvanceRequested) return;
    const timer = window.setTimeout(() => { void handleNext(); }, 250);
    return () => window.clearTimeout(timer);
  }, [phase, remaining, match?.round?.roundId, match?.round?.serverEndAt, match?.currentRound, match?.totalRounds, match?.mode, finalAdvanceRequested, handleNext]);

  useEffect(() => {
    if (phase === 'playing' || phase === 'finished') setFinalAdvanceRequested(false);
  }, [phase]);

  const handleFiftyFifty = async () => {
    if (!match?.matchId || !match.round || lifelineBusy) return;
    setLifelineBusy(true);
    try {
      const result = await spendFiftyFifty(match.matchId, match.round.roundId);
      setRemovedChoices(result.removedChoiceIds);
      track('lifeline_use', { type: 'fifty_fifty', matchId: match.matchId, roundId: match.round.roundId, alreadyUsed: !!result.alreadyUsed });
    } catch (e) {
      console.warn('[lifeline]', e);
    } finally {
      setLifelineBusy(false);
    }
  };

  useEffect(() => {
    if (phase !== 'round_result' || !match?.lastAnswerResult) return;
    const o = match.lastAnswerResult.outcome;
    if (o === 'correct') {
      void hapticSuccess();
      playSound('correct');
    } else if (o === 'timeout') {
      void hapticError();
      playSound('forest_timeout');
    } else {
      void hapticError();
      playSound('wrong');
    }
      if (match.lastAnswerResult.outcome === 'wrong') {
      try { navigator.vibrate?.(50); } catch { /* ignore */ }
    }
    if (match.lastAnswerResult.outcome === 'correct') {
      confetti({ particleCount: 55, spread: 60, origin: { y: 0.7 } });
    }
  }, [phase, match?.lastAnswerResult]);

  useEffect(() => {
    if (phase === 'finished') {
      void hapticHeavy();
      playSound('finish');
    }
  }, [phase]);

  if ((phase === 'idle' || phase === 'loading') && !match) {
    return (
      <div className="q-shell flex min-h-screen items-center justify-center">
        <p className="text-white/50">جاري تجهيز المباراة...</p>
      </div>
    );
  }

  if (phase === 'error') {
    return (
      <div className="q-shell flex min-h-screen flex-col items-center justify-center gap-4 px-6">
        <p className="text-red-400">{active.error ?? 'حدث خطأ'}</p>
        <Link to="/play/difficulty" className="q-btn q-btn-primary">العودة إلى غابة التحدي</Link>
      </div>
    );
  }


  return (
    <div className="q-shell flex min-h-screen flex-col bg-surface-900">
      <header className="flex items-center justify-between border-b border-white/5 px-4 py-3">
        <Link to={match?.mode === 'solo' ? '/play/difficulty' : '/play'} className="q-btn q-btn-ghost p-2" onClick={() => active.reset()}>
          <ArrowRight className="h-5 w-5" />
        </Link>
        <div className="flex items-center gap-2 text-sm text-white/50">
          <Zap className="h-4 w-4 text-zatona-400" />
          {match?.mode === 'solo' ? 'غابة التحدي · مرحلة شخصية' : `جولة ${match?.currentRound ?? 1} / ${match?.totalRounds ?? 5}`}
          <span className="text-[10px] text-zatona-500">SERVER</span>
        </div>
        <div className="w-9" />
      </header>

      {match?.mode === 'solo' && (
          <div className="solo-leaf-progress" aria-label={`تقدم الورقة: ${displayedSoloCorrect} من ${match.soloLeafQuestions ?? 5} إجابات صحيحة`}>
          <div className="solo-leaf-progress-copy"><span>تقدم الورقة</span><strong>{displayedSoloCorrect}/{match.soloLeafQuestions ?? 5}</strong></div>
          <div className="solo-leaf-progress-track">
            {Array.from({ length: match.soloLeafQuestions ?? 5 }, (_, step) => <span key={step} className={cn('solo-leaf-progress-dot', step < displayedSoloCorrect && 'is-filled')} />)}
          </div>
          <p>{match.soloRequiredCorrect ?? 4} إجابات صحيحة تفتح الورقة التالية</p>
        </div>
      )}


      {server.online === false && (
        <div className="flex items-center justify-between bg-amber-500/15 px-4 py-2 text-xs text-amber-200">
          <span>انقطع الاتصال — نحاول المزامنة مع السيرفر</span>
          <button
            type="button"
            className="q-btn rounded-lg bg-white/10 px-2 py-1 font-semibold"
            onClick={() => void server.reconnect()}
          >
            {server.reconnecting ? '...' : 'إعادة الاتصال'}
          </button>
        </div>
      )}

      {match?.mode === 'solo' ? (
        <div className="mx-5 my-5 rounded-2xl border border-emerald-300/15 bg-emerald-400/[0.06] px-5 py-4 text-center">
          <p className="text-xs font-bold text-emerald-200/80">أنت وحدك في هذه الورقة</p>
          <p className="mt-1 text-sm text-white/55">أكمل أسئلة الورقة بالكامل لفتح المستوى التالي.</p>
        </div>
      ) : match?.mode === 'team' ? (
        <TeamMatchBoard
          scoreA={Number(match.teamScoreA ?? 0)}
          scoreB={Number(match.teamScoreB ?? 0)}
          teamSize={match.teamSize}
          lastRoundResult={match.teamRoundResult}
          membersA={(match.participants ?? []).filter((x) => x.side === 'team_a' || x.side === 'player')}
          membersB={(match.participants ?? []).filter((x) => x.side === 'team_b' || x.side === 'opponent')}
        />
      ) : (
      <div className="flex items-center justify-around px-6 py-5">
        <PlayerBadge
          name={match?.player?.username ?? 'أنت'}
          score={match?.player?.score ?? 0}
          side="player"
          highlight={phase === 'round_result' && match?.lastAnswerResult?.outcome === 'correct'}
        />
        <div className="font-display text-2xl font-black text-zatona-400">VS</div>
        <PlayerBadge
          name={match?.opponent?.username ?? 'الخصم'}
          score={match?.opponent?.score ?? 0}
          side="opponent"
        />
      </div>
      )}

      {match?.mode === '1v1' && match.groupResults && (
        <section className="mx-4 mb-3 rounded-2xl border border-white/10 bg-white/[0.04] p-3" aria-label="نتائج مجموعات المواجهة">
          <div className="mb-2 flex items-center justify-between text-xs font-bold text-white/75">
            <span>المواجهة · ٣ مجموعات × ٥ أسئلة</span>
            <span className="text-zatona-300">
              {phase === 'finished' ? 'انتهت المواجهة' : match.mode === '1v1' && match.currentRound > 15 ? `كسر التعادل · السؤال ${Math.min(5, match.currentRound - 15)}/٥` : match.mode === 'team' && match.currentRound > 25 ? `كسر التعادل · السؤال ${Math.min(5, match.currentRound - 25)}/٥` : match.mode === 'team' && match.totalRounds >= 25 ? `دوري الأبطال · الجولة ${Math.ceil(match.currentRound / 5)} من ٥ · السؤال ${((match.currentRound - 1) % 5) + 1}/٥` : match.mode === 'team' ? `السؤال ${match.currentRound} من ${match.totalRounds}` : `المجموعة ${Math.ceil(match.currentRound / 5)} · السؤال ${((match.currentRound - 1) % 5) + 1}/٥`}
            </span>
          </div>
          <div className="grid grid-cols-4 gap-1.5">
            {match.groupResults.map((group) => (
              <div key={group.groupNumber} className="rounded-lg bg-black/20 px-1 py-2 text-center">
                <span className="block text-[10px] text-white/45">مجموعة {group.groupNumber === 4 ? 'فاصلة' : group.groupNumber}</span>
                <span className="mt-1 block text-xs font-black text-white">{group.playerPoints} : {group.opponentPoints}</span>
                <span className="mt-1 block text-[9px] text-white/45">{group.completedQuestions}/٥</span>
                <span className="mt-1 block text-[9px] font-bold text-zatona-300">
                  {group.winner === 'pending' ? 'مستمرة' : group.winner === 'draw' ? 'تعادل' : group.winner === 'player' ? 'لك' : 'للخصم'}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      <div className="flex flex-1 flex-col items-center justify-center px-5 pb-8">
        <AnimatePresence mode="wait">
          {phase === 'loading' ? (
            <MatchSkeleton />
          ) : (phase === 'vs' || phase === 'loading') && (
            <motion.div
              key="vs"
              initial={{ scale: 0.7, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ opacity: 0 }}
              className="text-center"
            >
              <p className="mb-2 text-sm text-white/50">استعد</p>
              <h2 className="font-display text-4xl font-black text-gradient">
                {match?.mode === 'team' ? 'معركة الفرق' : match?.mode === 'solo' ? 'غابتك تبدأ' : 'VS'}
              </h2>
              <p className="mt-3 text-white/60">
                {match?.mode === 'team'
                  ? `${match.teamSize || ''} ضد ${match.teamSize || ''}`
                  : match?.mode === 'solo' ? 'مرحلة جديدة في غابة التحدي' : match?.opponent?.username}
              </p>
            </motion.div>
          )}

          {(phase === 'playing' || phase === 'submitting' || phase === 'round_result') && match?.round && (
            <motion.div
              key={'round-' + match.currentRound}
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -12 }}
              className="q-card w-full max-w-md p-6"
            >
              {match.mode === '1v1' && (
                <p className="mb-2 text-center text-xs font-bold text-emerald-200">
                  {match.currentRound > 15 ? `جولة كسر التعادل · السؤال ${match.currentRound - 15} من ٥` : `المجموعة ${Math.ceil(match.currentRound / 5)} من ٣ · السؤال ${((match.currentRound - 1) % 5) + 1} من ٥`}
                </p>
              )}
              {match.mode === 'team' && (
                <p className="mb-2 text-center text-xs font-bold text-emerald-200">
                  {match.totalRounds > 25 && match.currentRound > 25
                    ? `جولة كسر التعادل · السؤال ${match.currentRound - 25} من ٥`
                    : match.totalRounds >= 25
                      ? `دوري الأبطال · الجولة ${Math.ceil(match.currentRound / 5)} من ٥ · السؤال ${((match.currentRound - 1) % 5) + 1} من ٥`
                      : `السؤال ${match.currentRound} من ${match.totalRounds}`}
                </p>
              )}
              <p className="mb-2 text-center text-xs font-semibold uppercase tracking-wider text-zatona-400">
                {match.round.challenge?.type === 'speed' && 'قدها؟ ⚡ سرعة'}
                {match.round.challenge?.type === 'words' && 'كلمات'}
                {match.round.challenge?.type === 'knowledge' && 'معرفة'}
                {match.round.challenge?.type === 'mystery' && 'غامض ❓'}
                {' · '}
                {match.round.challenge?.difficulty}
              </p>

              <ChallengeVisual challenge={match.round.challenge} />
              {!hasPlayableAnswerContract(match.round.challenge) && <p className="content-warning mb-3 text-center">هذه الجولة غير متاحة حالياً لأن عقد الإجابة غير مكتمل.</p>}
              <h2 className="mb-3 text-center font-display text-xl font-bold leading-relaxed text-white">
                {match.round.challenge?.prompt}
              </h2>
              {match.mode !== '1v1' && match.mode !== 'team' && <AnswerHint challenge={match.round.challenge} />}

              {(phase === 'playing' || phase === 'round_result') && hasPlayableAnswerContract(match.round.challenge) && (
                <div className="mb-5">
                  <div className="mb-1.5 flex justify-between text-xs text-white/40">
                    <span>الوقت</span>
                    <span className={cn(remaining < 4000 && 'text-red-400 font-bold')}>
                      {formatCountdown(remaining)}
                    </span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-white/10">
                    <div
                      className={cn(
                        'h-full rounded-full transition-all duration-200',
                        remaining < 4000 ? 'bg-red-500' : 'bg-zatona-500'
                      )}
                      style={{
                        width:
                          Math.max(
                            0,
                          (remaining / (match.round.challenge?.timeLimitMs ?? 20000)) * 100
                          ) + '%',
                      }}
                    />
                  </div>
                </div>
              )}

              {(phase === 'playing' || phase === 'round_result') && (
                <>
                  <UnifiedAnswerInput
                    challenge={match.round.challenge}
                    value={active.answer ?? answer}
                    selectedChoice={selectedChoice}
                    disabled={phase !== 'playing'}
                    feedback={phase === 'round_result' ? (match.lastAnswerResult?.outcome === 'correct' ? 'correct' : match.lastAnswerResult?.outcome === 'timeout' ? 'timeout' : 'wrong') : null}
                    removedChoiceIds={removedChoices}
                    onChange={(value) => { setAnswer(value); active.setAnswer(value); }}
                    onChoiceChange={setSelectedChoice}
                    onSubmit={handleSubmit}
                  />
                  {match.mode !== '1v1' && match.mode !== 'team' && match.round.challenge?.choices && match.round.challenge.choices.length >= 4 && removedChoices.length === 0 && (
                    <button type="button" onClick={() => void handleFiftyFifty()} disabled={lifelineBusy} className="q-btn q-btn-ghost mt-3 w-full text-xs text-gold-300">
                      {lifelineBusy ? 'جاري استخدام المساعدة...' : '50:50 · حذف إجابتين'}
                    </button>
                  )}
                </>
              )}

              {phase === 'submitting' && (
                <p className="text-center text-white/50">جاري التحقق...</p>
              )}

              {phase === 'round_result' && (
                <div className="mt-2 text-center">
                  {match.mode === 'solo' && <div className="mb-3 flex items-center justify-center gap-3 text-xs font-bold"><span className="rounded-full bg-emerald-400/10 px-3 py-1.5 text-emerald-200">صحيح: {displayedSoloCorrect}</span><span className="rounded-full bg-rose-400/10 px-3 py-1.5 text-rose-200">الهدف: {match.soloRequiredCorrect ?? 2} من {match.soloLeafQuestions ?? 3}</span></div>}
                  {active.error && (
                    <p className="mb-3 rounded-lg bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                      {active.error}
                    </p>
                  )}
                  <p
                    className={cn(
                      'mb-3 font-display text-2xl font-bold',
                      match.lastAnswerResult?.outcome === 'correct'
                        ? 'text-zatona-400'
                        : 'text-red-400'
                    )}
                  >
                    {match.lastAnswerResult?.outcome === 'correct' && 'إجابة صحيحة! 🎉'}
                    {match.lastAnswerResult?.outcome === 'wrong' && 'إجابة خاطئة'}
                  {match.lastAnswerResult?.outcome === 'timeout' && 'خليك أسرع'}
                  </p>
                  {(match.currentRound ?? 1) < (match.totalRounds ?? 5) && (
                    <p className="mb-4 text-xs text-white/50">يتم الانتقال تلقائيًا إلى السؤال التالي…</p>
                  )}
                  {(match.currentRound ?? 1) >= (match.totalRounds ?? 5) && !finalRoundReady && (
                    <p className="mb-4 text-xs text-amber-200/70">{finalRoundAdLoading ? 'جارٍ تجهيز المكافأة...' : 'بعد الإعلان يظهر زر متابعة الرحلة.'}</p>
                  )}
                  {match.lastAnswerResult &&
                    match.lastAnswerResult.points + (match.lastAnswerResult.bonus ?? 0) > 0 && (
                      <p className="mb-4 text-sm text-white/60">
                        +{match.lastAnswerResult.points + (match.lastAnswerResult.bonus ?? 0)} نقطة
                      </p>
                    )}
                  {match.lastAnswerResult?.outcome !== 'correct' && match.round.challenge?.correctAnswer && (
                    <p className="mb-4 rounded-xl border border-emerald-300/30 bg-emerald-400/10 px-3 py-2 text-sm font-bold text-emerald-200">
                      الإجابة الصحيحة: {match.round.challenge.correctAnswer}
                    </p>
                  )}
                  {(match.currentRound ?? 1) >= (match.totalRounds ?? 5) && finalRoundReady && (
                    <button onClick={handleNext} className="q-btn q-btn-primary w-full">
                      متابعة
                    </button>
                  )}
                </div>
              )}
            </motion.div>
          )}

          {phase === 'finished' && match && (
            <motion.div
              key="final"
              initial={{ scale: 0.85, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              className="w-full"
            >
              <MatchEndSummary
                matchId={match.matchId ?? match.id}
                mode={match.mode}
                won={match.winnerId === match.player?.id}
                draw={match.winnerId === null}
                playerScore={Number(match.mode === 'team' ? match.teamScoreA : match.player?.score ?? 0)}
                opponentScore={Number(match.mode === 'team' ? match.teamScoreB : match.opponent?.score ?? 0)}
                coinGain={typeof server.lastRewards?.coinGain === 'number' ? server.lastRewards.coinGain : null}
                xpGain={match.tournamentMatchId ? null : typeof server.lastRewards?.xpGain === 'number' ? server.lastRewards.xpGain : null}
                onShare={() => {
                  const a = match.mode === 'team' ? match.teamScoreA : match.player?.score;
                  const b = match.mode === 'team' ? match.teamScoreB : match.opponent?.score;
                  track('share_result', { matchId: match.matchId ?? match.id });
                  void shareMatchResult(`🔥 قدها؟ نتيجتي ${a ?? 0} — ${b ?? 0}\nتحداك تكسر رقمي 👇 ${window.location.origin}`);
                }}
                onRematch={match.mode === '1v1' && match.matchId ? () => server.startRematch(match.matchId!, difficulty) : undefined}
                leafCorrect={match.mode === 'solo' ? displayedSoloCorrect : undefined}
                leafQuestions={match.mode === 'solo' ? (match.soloLeafQuestions ?? 5) : undefined}
                leafUnlocked={match.mode === 'solo' ? displayedSoloCorrect >= (match.soloRequiredCorrect ?? 4) : undefined}
                leafBoostContext={match.mode === 'solo' && Number.isInteger(journeyBranch) && Number.isInteger(journeyLeaf) ? { matchId: match.matchId ?? match.id ?? '', journeyBranch, journeyLeaf } : undefined}
                onLeafBoostComplete={() => { active.reset(); navigate('/play/difficulty', { replace: true }); }}
                onReset={() => active.reset()}
              />
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}

function PlayerBadge({
  name,
  score,
  side,
  highlight,
}: {
  name: string;
  score: number;
  side: 'player' | 'opponent';
  highlight?: boolean;
}) {
  return (
    <div className="flex flex-col items-center gap-1">
      <div
        className={cn(
          'flex h-14 w-14 items-center justify-center rounded-full border-2 text-lg font-bold transition-all',
          side === 'player'
            ? 'border-zatona-500 bg-zatona-500/10 text-zatona-400'
            : 'border-white/20 bg-white/5 text-white/80',
          highlight && 'scale-110 shadow-glow'
        )}
      >
        {name[0]}
      </div>
      <span className="max-w-[80px] truncate text-sm font-medium text-white/80">{name}</span>
      <span className="font-display text-xl font-bold text-zatona-400">{score}</span>
    </div>
  );
}
