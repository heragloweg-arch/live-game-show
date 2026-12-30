/**
 * Server-backed match lifecycle.
 * Uses Edge Functions + Smart Polling.
 * Falls back is NOT included — caller decides demo vs server via matchId prefix.
 */

import { allowAction } from '../utils/rateLimit';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  createSoloMatch,
  createRematch,
  startRound as apiStartRound,
  nextRound as apiNextRound,
  finishMatch as apiFinishMatch,
  submitAnswer as apiSubmitAnswer,
  getMatch,
  type MatchReward,
  MatchApiError,
} from '../services/api/matchApi';
import { applyMatchRewards } from '../services/economy/matchSettlement';
import { track } from '../services/analytics/events';
import {
  saveActiveMatch,
  clearActiveMatch,
  shouldClearForStatus,
  subscribeOnline,
} from '../services/realtime/reconnect';
import { startMatchRealtime } from '../services/realtime/matchRealtime';
import { useMatchStore } from '../store/matchStore';
import type { Difficulty, MatchState } from '../types';
import { remainingMs } from '../utils/time';

export type ServerMatchPhase =
  | 'idle'
  | 'loading'
  | 'vs'
  | 'playing'
  | 'submitting'
  | 'round_result'
  | 'finished'
  | 'error';

export function useServerMatch() {
  const { match, setMatch, clearMatch } = useMatchStore();
  const [phase, setPhase] = useState<ServerMatchPhase>('idle');
  const [error, setError] = useState<string | null>(null);
  const [lastRewards, setLastRewards] = useState<MatchReward | null>(null);
  const [online, setOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [reconnecting, setReconnecting] = useState(false);
  const [answer, setAnswer] = useState('');
  const stopRealtimeRef = useRef<(() => void) | null>(null);
  const localTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const startRoundTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const nextRoundInFlightRef = useRef(false);

  const clearTimers = () => {
    if (localTimerRef.current) clearInterval(localTimerRef.current);
    localTimerRef.current = null;
    if (startRoundTimerRef.current) clearTimeout(startRoundTimerRef.current);
    startRoundTimerRef.current = null;
    if (stopRealtimeRef.current) {
      stopRealtimeRef.current();
      stopRealtimeRef.current = null;
    }
  };

  const attachRealtime = useCallback((matchId: string) => {
    stopRealtimeRef.current?.();
    stopRealtimeRef.current = startMatchRealtime({
      matchId,
      onState: (state) => {
        setMatch(state);
        if (state.status === 'ROUND_ACTIVE') {
          setAnswer('');
          setPhase('playing');
        }
        // Preserve the local phase for ANSWER_SUBMITTED/ROUND_RESULT: the player may still be
        // answering while the opponent submits, or may already be viewing the round result.
        if (
          state.status === 'MATCH_FINISHED' ||
          state.status === 'FINAL_RESULT'
        ) {
          setPhase('finished');
          clearTimers();
        }
      },
      onError: (err) => {
        console.warn('[realtime]', err);
      },
    });
  }, [setMatch]);

  const startLocalCountdown = useCallback(() => {
    if (localTimerRef.current) clearInterval(localTimerRef.current);
    localTimerRef.current = setInterval(() => {
      const current = useMatchStore.getState().match;
      if (!current?.round || current.status !== 'ROUND_ACTIVE') return;
      setMatch({ ...current, serverNow: new Date().toISOString() });
    }, 250);
  }, [setMatch]);

  const startSolo = useCallback(async (journey: { branch: number; leaf: number }, difficulty: Difficulty = 'normal') => {
    clearTimers();
    clearMatch();
    setError(null);
    setPhase('loading');

    try {
      const state = await createSoloMatch(difficulty, journey);
      setMatch(state);
      saveActiveMatch(state.matchId, state.mode);
      track('match_start', { matchId: state.matchId, mode: state.mode });
      setPhase('vs');
      attachRealtime(state.matchId);

      // Auto start first round after VS
      startRoundTimerRef.current = setTimeout(async () => {
        startRoundTimerRef.current = null;
        if (useMatchStore.getState().match?.matchId !== state.matchId) return;
        try {
          const started = await apiStartRound(state.matchId);
          setMatch(started);
          setAnswer('');
      setPhase('playing');
          startLocalCountdown();
        } catch (e) {
          setError(e instanceof Error ? e.message : String(e));
          setPhase('error');
        }
      }, 1600);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setPhase('error');
    }
  }, [attachRealtime, clearMatch, setMatch, startLocalCountdown]);

  const startRematch = useCallback(async (previousMatchId: string, difficulty: Difficulty = 'normal') => {
    clearTimers(); clearMatch(); setError(null); setPhase('loading');
    try {
      const state = await createRematch(previousMatchId, difficulty);
      setMatch(state); saveActiveMatch(state.matchId, state.mode);
      track('rematch_requested', { previousMatchId, matchId: state.matchId, mode: '1v1' });
      track('match_start', { matchId: state.matchId, mode: 'rematch' });
      setPhase('vs'); attachRealtime(state.matchId);
      startRoundTimerRef.current = setTimeout(async () => {
        startRoundTimerRef.current = null;
        if (useMatchStore.getState().match?.matchId !== state.matchId) return;
        try { const started = await apiStartRound(state.matchId); setMatch(started); setAnswer(''); setPhase('playing'); startLocalCountdown(); }
        catch (e) { setError(e instanceof Error ? e.message : String(e)); setPhase('error'); }
      }, 1200);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); setPhase('error'); }
  }, [attachRealtime, clearMatch, setMatch, startLocalCountdown]);

  const loadMatch = useCallback(async (matchId: string) => {
    clearTimers();
    setError(null);
    setPhase('loading');
    try {
      const state = await getMatch(matchId);
      setMatch(state);
      saveActiveMatch(matchId, state.mode);
      attachRealtime(matchId);
      if (state.status === 'VS' || state.status === 'ROUND_STARTING') {
        setPhase('vs');
        const started = await apiStartRound(matchId);
        setMatch(started);
        setAnswer('');
      setPhase('playing');
        startLocalCountdown();
      } else if (state.status === 'ROUND_ACTIVE') {
        setAnswer('');
      setPhase('playing');
        startLocalCountdown();
      } else if (
        state.status === 'MATCH_FINISHED' ||
        state.status === 'FINAL_RESULT'
      ) {
        setPhase('finished');
      } else {
        setAnswer('');
      setPhase('playing');
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setPhase('error');
    }
  }, [attachRealtime, setMatch, startLocalCountdown]);

  const submitAnswer = useCallback(async (answer: string) => {
    const current = useMatchStore.getState().match;
    if (!current?.round || current.status !== 'ROUND_ACTIVE') return;
    if (!allowAction(`answer:${current.matchId}:${current.round.roundId}`, 500)) return;

    setPhase('submitting');
    const requestStartedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
    try {
      const result = await apiSubmitAnswer({
        matchId: current.matchId,
        roundId: current.round.roundId,
        requestId: `ans-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        answer,
        clientTimestamp: new Date().toISOString(),
      });
      const latencyMs = Math.max(0, Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - requestStartedAt));
      track('latency_sample', { matchId: current.matchId, roundId: current.round.roundId, latency_ms: latencyMs });

      // Optimistic local update
      const updated: MatchState = {
        ...current,
        sequence: current.sequence + 1,
        status: 'ANSWER_SUBMITTED',
        lastAnswerResult: result,
        player: {
          ...current.player,
          score: current.player.score + (result.points + (result.bonus ?? 0)),
        },
        serverNow: new Date().toISOString(),
      };
      setMatch(updated);
      setPhase('round_result');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setPhase('error');
    }
  }, [setMatch]);

  const goNextRound = useCallback(async () => {
    const current = useMatchStore.getState().match;
    if (!current || nextRoundInFlightRef.current) return;
    nextRoundInFlightRef.current = true;

    setError(null);
    try {
      const nextResponse = await apiNextRound(current.matchId);
      const next = nextResponse.match;
      setMatch(next);

      if (next.status === 'MATCH_FINISHED' || next.status === 'FINAL_RESULT') {
        const settled = nextResponse.rewards ? nextResponse : await apiFinishMatch(current.matchId);
        setMatch(settled.match);
        const applied = applyMatchRewards(settled.rewards);
        setLastRewards(applied ?? null);
        clearActiveMatch();
        setPhase('finished');
        clearTimers();
        return;
      }

      const started = await apiStartRound(current.matchId);
      setMatch(started);
      setAnswer('');
      setPhase('playing');
      startLocalCountdown();
    } catch (e) {
      if (e instanceof MatchApiError && e.code === 'ROUND_NOT_READY') {
        try {
          const refreshed = await getMatch(current.matchId);
          setMatch(refreshed);
          setError('بانتظار الخصم أو انتهاء الوقت — يمكنك المحاولة مرة أخرى.');
          setPhase('round_result');
        } catch (refreshError) {
          setError(refreshError instanceof Error ? refreshError.message : String(refreshError));
          setPhase('error');
        }
        return;
      }
      setError(e instanceof Error ? e.message : String(e));
      setPhase('error');
    } finally {
      nextRoundInFlightRef.current = false;
    }
  }, [setMatch, startLocalCountdown]);

  const endMatch = useCallback(async () => {
    const current = useMatchStore.getState().match;
    if (!current) return;
    try {
      const finished = await apiFinishMatch(current.matchId);
      setMatch(finished.match);
      const applied = applyMatchRewards(finished.rewards);
      setLastRewards(applied ?? null);
      clearActiveMatch();
      track('match_finish', { matchId: current.matchId });
      setPhase('finished');
      clearTimers();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setPhase('error');
    }
  }, [setMatch]);

  const reset = useCallback(() => {
    clearTimers();
    nextRoundInFlightRef.current = false;
    clearMatch();
    setPhase('idle');
    setError(null);
    setLastRewards(null);
    clearActiveMatch();
  }, [clearMatch]);



  const reconnect = useCallback(async () => {
    const current = useMatchStore.getState().match;
    if (!current?.matchId) return;
    setReconnecting(true);
    setError(null);
    try {
      const state = await getMatch(current.matchId);
      setMatch(state);
      if (shouldClearForStatus(state.status)) {
        clearActiveMatch();
        setPhase('finished');
        clearTimers();
      } else {
        saveActiveMatch(state.matchId, state.mode);
        attachRealtime(state.matchId);
        if (state.status === 'ROUND_ACTIVE') {
          setAnswer('');
      setPhase('playing');
          startLocalCountdown();
        } else if (state.status === 'VS' || state.status === 'ROUND_STARTING') {
          const started = await apiStartRound(state.matchId);
          setMatch(started);
          setAnswer('');
          setPhase('playing');
          startLocalCountdown();
        }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setReconnecting(false);
    }
  }, [attachRealtime, setMatch, startLocalCountdown]);

  useEffect(() => subscribeOnline((isOnline) => {
    setOnline(isOnline);
    if (isOnline) void reconnect();
  }), [reconnect]);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible' && navigator.onLine) void reconnect();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [reconnect]);

  useEffect(() => () => clearTimers(), []);

  return {
    answer,
    setAnswer,
    match,
    phase,
    error,
    lastRewards,
    online,
    reconnecting,
    reconnect,
    startSolo,
    startRematch,
    loadMatch,
    submitAnswer,
    goNextRound,
    endMatch,
    reset,
    remainingMs: match?.round
      ? remainingMs(match.round.serverEndAt, match.serverNow)
      : 0,
  };
}
