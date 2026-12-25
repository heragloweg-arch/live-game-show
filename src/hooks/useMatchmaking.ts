import { useCallback, useEffect, useRef, useState } from 'react';
import {
  joinMatchmaking,
  cancelMatchmaking,
  getMatchmakingStatus,
} from '../services/api/matchApi';
import type { Difficulty } from '../types';

export type MmPhase = 'idle' | 'searching' | 'matched' | 'timeout' | 'error';

export function useMatchmaking() {
  const [phase, setPhase] = useState<MmPhase>('idle');
  const [matchId, setMatchId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [waitedMs, setWaitedMs] = useState(0);
  const [aiFallback, setAiFallback] = useState(false);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const pollInFlight = useRef(false);

  const stopPolling = () => {
    if (pollRef.current) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
  };

  const startSearch = useCallback(async (difficulty: Difficulty = 'normal') => {
    setError(null);
    setMatchId(null);
    setAiFallback(false);
    setPhase('searching');
    setWaitedMs(0);

    try {
      const res = await joinMatchmaking(difficulty);
      if (res.status === 'matched') {
        const id = res.matchId ?? res.match?.matchId ?? null;
        setMatchId(id);
        setAiFallback(Boolean(res.fallbackAi));
        setPhase('matched');
        return;
      }
      // Start polling status
      stopPolling();
      pollRef.current = setInterval(async () => {
        if (pollInFlight.current) return;
        pollInFlight.current = true;
        try {
          const st = await getMatchmakingStatus();
          if (st.status === 'matched') {
            stopPolling();
            const id = (st as any).matchId ?? (st as any).match?.matchId ?? null;
            setMatchId(id);
            setAiFallback(Boolean((st as any).fallbackAi));
            setPhase('matched');
          } else if (st.status === 'timeout') {
            stopPolling();
            setPhase('timeout');
          } else if (st.status === 'queued' && st.waitedMs) {
            setWaitedMs(st.waitedMs);
          } else if (st.status === 'idle') {
            stopPolling();
            setPhase('idle');
            setMatchId(null);
            setAiFallback(false);
            setWaitedMs(0);
            setError(null);
          }
        } catch (e) {
          console.warn('[mm poll]', e);
        } finally { pollInFlight.current = false; }
      }, 2000);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setPhase('error');
    }
  }, []);

  const cancel = useCallback(async () => {
    try {
      const result = await cancelMatchmaking();
      if (result.status === 'matched') {
        stopPolling();
        setMatchId(result.matchId ?? result.match?.matchId ?? null);
        setAiFallback(Boolean(result.fallbackAi));
        setError(null);
        setPhase('matched');
        return;
      }
      stopPolling();
      setPhase('idle');
      setMatchId(null);
      setAiFallback(false);
      setWaitedMs(0);
      setError(null);
    } catch (cancelError) {
      // A failed cancellation must not silently present the player as idle:
      // leave status polling active so a match already claimed by the server
      // can still be surfaced.
      setError(cancelError instanceof Error ? cancelError.message : 'تعذر تأكيد إلغاء البحث.');
      setPhase('searching');
    }
  }, []);

  useEffect(() => () => stopPolling(), []);

  return { phase, matchId, error, waitedMs, aiFallback, startSearch, cancel };
}
