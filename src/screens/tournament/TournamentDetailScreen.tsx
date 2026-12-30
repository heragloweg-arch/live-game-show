import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowRight, Trophy, Loader2, UserPlus, LogOut } from 'lucide-react';
import {
  getTournament,
  joinTournament,
  leaveTournament,
  getMyEntry,
  generateBracket,
  finalizeTournament,
  distributePrizes,
  createNextTournament,
  startBracketMatch,
  joinTeamTournament,
  generateTeamSchedule,
  startTeamTournamentMatch,
} from '../../services/api/tournamentApi';
import { teamMine } from '../../services/api/teamApi';
import { useAuthStore } from '../../store/authStore';
import { useWalletStore } from '../../store/walletStore';
import { cn } from '../../utils/cn';
import { ScreenShell } from '../../components/layout/ScreenShell';
import { track } from '../../services/analytics/events';

export function TournamentDetailScreen() {
  const { tournamentId } = useParams();
  const refreshProfile = useAuthStore((s) => s.refreshProfile);
  const currentUser = useAuthStore((s) => s.user);
  const loadWallet = useWalletStore((s) => s.loadWallet);
  const [data, setData] = useState<any>(null);
  const [entry, setEntry] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [myTeam, setMyTeam] = useState<any>(null);

  const load = useCallback(async () => {
    if (!tournamentId) return;
    setLoading(true);
    try {
      const [t, me] = await Promise.all([
        getTournament(tournamentId),
        getMyEntry(tournamentId),
      ]);
      setData(t);
      setEntry(me.entry);
      if (t.tournament?.prizes_distributed) await refreshProfile();
      if (t.tournament?.competition_mode === 'team_league') {
        try { setMyTeam((await teamMine()).team); } catch { setMyTeam(null); }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [tournamentId, refreshProfile]);

  useEffect(() => {
    void load();
  }, [load]);

  const liveRefreshInFlight = useRef(false);
  const refreshLive = useCallback(async () => {
    if (!tournamentId || liveRefreshInFlight.current) return;
    liveRefreshInFlight.current = true;
    try {
      const latest = await getTournament(tournamentId);
      setData(latest);
      if (latest.tournament?.prizes_distributed) await refreshProfile();
    } catch {
      // Keep the last authoritative snapshot visible during transient network loss.
    } finally {
      liveRefreshInFlight.current = false;
    }
  }, [tournamentId, refreshProfile]);

  useEffect(() => {
    if (data?.tournament?.competition_mode !== 'team_league' || data?.tournament?.status !== 'active') return;
    const timer = window.setInterval(() => { void refreshLive(); }, 5000);
    const onVisible = () => { if (document.visibilityState === 'visible') void refreshLive(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [data?.tournament?.competition_mode, data?.tournament?.status, refreshLive]);

  const join = async () => {
    if (!tournamentId) return;
    setBusy(true);
    setError(null);
    try {
      await joinTournament(tournamentId);
      track('match_start', { mode: 'tournament', tournamentId });
      await load();
      await refreshProfile();
      await loadWallet();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const leave = async () => {
    if (!tournamentId) return;
    setBusy(true);
    try {
      await leaveTournament(tournamentId);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="q-shell flex min-h-screen items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-gold-400" />
      </div>
    );
  }

  const t = data?.tournament;
  const standings = data?.entries ?? [];
  const teamLeague = t?.competition_mode === 'team_league';
  const teamStandings = data?.teams ?? [];

  return (
    <ScreenShell>
      <header className="mb-6 flex items-center gap-3">
        <Link to="/tournament" className="q-btn q-btn-ghost -mr-2 p-2">
          <ArrowRight className="h-5 w-5" />
        </Link>
        <h1 className="font-display text-xl font-bold">{t?.title ?? 'دوري'}</h1>
      </header>

      {error && (
        <div className="mb-4 rounded-2xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300">
          {error}
        </div>
      )}

      <div className="q-card mb-5 p-5">
        <div className="mb-3 flex items-center gap-2">
          <Trophy className="h-6 w-6 text-gold-400" />
          <span className="text-sm text-white/50">{t?.status}</span>
        </div>
        <p className="mb-4 text-sm text-white/60">{teamLeague ? `دوري فرق قدها — مكافأة ${t?.team_reward_xp ?? 3000} XP لكل لاعب في الفريق الفائز.` : t?.description}</p>
        <div className="grid grid-cols-3 gap-2 text-center text-xs">
          <div className="rounded-xl bg-white/5 py-2">
            <p className="text-white/40">{teamLeague ? 'التذكرة (XP)' : 'دخول'}</p>
            <p className="font-bold text-gold-400">{teamLeague ? t?.entry_xp : t?.entry_coins}</p>
          </div>
          <div className="rounded-xl bg-white/5 py-2">
            <p className="text-white/40">{teamLeague ? 'مكافأة لكل لاعب (XP)' : 'الجائزة'}</p>
            <p className="font-bold text-gold-400">{teamLeague ? t?.team_reward_xp : t?.prize_pool}</p>
          </div>
          <div className="rounded-xl bg-white/5 py-2">
            <p className="text-white/40">اللاعبون</p>
            <p className="font-bold">{teamLeague ? teamStandings.length : standings.length}/{t?.max_players}</p>
          </div>
        </div>

        <div className="mt-4">
          {teamLeague ? (
            <div className="space-y-2">
              {!myTeam ? <p className="text-center text-xs text-white/50">أنشئ فريقاً أو انضم لفريق من صفحة الفرق أولاً.</p> : (
                <button onClick={async () => { setBusy(true); setError(null); try { await joinTeamTournament(tournamentId!, myTeam.id); await refreshProfile(); await load(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); } }} disabled={busy || t?.status !== 'registration'} className="q-btn q-btn-primary w-full py-3">تسجيل فريقي ({myTeam.name}) — من 1 إلى 10 لاعبين</button>
              )}
              <p className="text-center text-[11px] text-white/40">يمكن أن يتكوّن الفريق من 1 إلى 10 أعضاء، ويجب أن تتساوى أحجام الفرق داخل الدوري.</p>
              {teamStandings.length >= 2 && <button onClick={async () => { setBusy(true); setError(null); try { await generateTeamSchedule(tournamentId!); await load(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); } }} disabled={busy} className="q-btn q-btn-secondary w-full py-2.5">إنشاء جدول الدوري</button>}
            </div>
          ) : !entry ? (
            <button onClick={join} disabled={busy} className="q-btn q-btn-primary w-full gap-2 py-3.5">
              {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <UserPlus className="h-5 w-5" />}
              انضم للدوري
            </button>
          ) : t?.status === 'registration' ? (
            <button onClick={leave} disabled={busy} className="q-btn q-btn-secondary w-full gap-2 py-3.5">
              <LogOut className="h-5 w-5" />
              انسحاب (قبل البدء)
            </button>
          ) : (
            <p className="text-center text-sm text-zatona-400">أنت مسجّل — حظاً موفقاً 🏆</p>
          )}
        </div>
      </div>


      <h2 className="mb-3 mt-6 font-display text-lg font-bold">{teamLeague ? 'جدول مباريات الدوري' : 'شبكة المواجهات'}</h2>
      <div className="mb-6 space-y-2">
        {(data?.matches ?? []).length === 0 && (
          <p className="py-6 text-center text-sm text-white/35">
            تُولَّد المواجهات تلقائياً عند اكتمال التسجيل
          </p>
        )}
        {(data?.matches ?? []).map((m: any) => (
          <div key={m.id} className="q-card flex items-center gap-2 px-3 py-2.5 text-xs">
            <span className="rounded bg-white/10 px-1.5 py-0.5 text-white/50">R{m.round_number}</span>
            <span className="flex-1 text-white/80">
              {teamLeague ? `${m.team_a_name ?? 'فريق'} vs ${m.team_b_name ?? 'فريق'}` : `${m.player_a?.slice?.(0, 8) || m.player_a || 'BYE'} vs ${m.player_b?.slice?.(0, 8) || m.player_b || 'BYE'}`}
            </span>
            {teamLeague && m.canParticipate && m.status !== 'completed' && (
              <button type="button" className="q-btn q-btn-primary px-2 py-1 text-[11px]" disabled={busy} onClick={async () => {
                setBusy(true); setError(null);
                try {
                  const result = m.match_id ? { matchId: m.match_id } : await startTeamTournamentMatch(m.id);
                  window.location.href = `/match/${result.matchId}`;
                } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
                finally { setBusy(false); }
              }}>{m.match_id ? 'متابعة المباراة' : 'ابدأ المباراة'}</button>
            )}
            {entry && currentUser && (m.player_a === currentUser.id || m.player_b === currentUser.id) && m.status !== 'completed' && (
              <button type="button" className="q-btn q-btn-primary px-2 py-1 text-[11px]" disabled={busy} onClick={async () => {
                setBusy(true); setError(null);
                try { const result = await startBracketMatch(m.id); window.location.href = `/match/${result.matchId}`; }
                catch (e) { setError(e instanceof Error ? e.message : String(e)); }
                finally { setBusy(false); }
              }}>ابدأ المواجهة</button>
            )}
            {teamLeague && m.status === 'completed' && (
              <span className="rounded-lg bg-emerald-500/10 px-2 py-1 font-black text-emerald-300" aria-label="نتيجة المباراة">
                {Number(m.team_a_score ?? 0)} : {Number(m.team_b_score ?? 0)}
              </span>
            )}
            <span className={m.status === 'completed' ? 'text-zatona-400' : 'text-white/35'}>
              {m.status}
            </span>
          </div>
        ))}
        {t?.status === 'registration' && (data?.entries?.length ?? 0) >= 2 && (
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              if (!tournamentId) return;
              setBusy(true);
              try {
                await generateBracket(tournamentId, true);
                await load();
              } catch (e) {
                setError(e instanceof Error ? e.message : String(e));
              } finally {
                setBusy(false);
              }
            }}
            className="q-btn q-btn-secondary w-full py-2.5 text-sm"
          >
            توليد الشبكة الآن
          </button>
        )}
      </div>


      {(t?.status === 'completed' || t?.status === 'active') && (
        <div className="q-card mb-5 space-y-2 p-4">
          <p className="text-sm font-semibold text-amber-300">إدارة ما بعد النهائي</p>
          {!teamLeague && <button type="button" disabled={busy} className="q-btn q-btn-secondary w-full py-2.5 text-sm"
            onClick={async () => {
              if (!tournamentId) return;
              setBusy(true); setError(null);
              try { await finalizeTournament(tournamentId); await load(); }
              catch (e) { setError(e instanceof Error ? e.message : String(e)); }
              finally { setBusy(false); }
            }}>تتويج البطل (Finalize)</button>}
          <button type="button" disabled={busy || !!t?.prizes_distributed} className="q-btn q-btn-primary w-full py-2.5 text-sm"
            onClick={async () => {
              if (!tournamentId) return;
              setBusy(true); setError(null);
              try { await distributePrizes(tournamentId); await load(); }
              catch (e) { setError(e instanceof Error ? e.message : String(e)); }
              finally { setBusy(false); }
            }}>{teamLeague ? 'صرف مكافأة XP للفريق الفائز' : 'توزيع الجوائز على المحافظ'}</button>
          <button type="button" disabled={busy} className="q-btn q-btn-secondary w-full py-2.5 text-sm"
            onClick={async () => {
              if (!tournamentId) return;
              setBusy(true); setError(null);
              try {
                const r = await createNextTournament(tournamentId);
                if (r.tournament?.id) window.location.href = `/tournament/${r.tournament.id}`;
                else await load();
              } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
              finally { setBusy(false); }
            }}>إنشاء الموسم التالي</button>
          {(teamLeague ? t?.champion_team_id : t?.champion_id) && (
            <p className="text-center text-xs text-white/45">البطل: {String(teamLeague ? t.champion_team_id : t.champion_id).slice(0, 8)}…</p>
          )}
        </div>
      )}

      <h2 className="mb-3 font-display text-lg font-bold">الترتيب {teamLeague ? '— نقاط الفرق' : ''}</h2>
      <div className="space-y-2">
        {(teamLeague ? teamStandings : standings).map((e: any, i: number) => (
          <div key={e.id} className="q-card flex items-center gap-3 px-4 py-3">
            <span
              className={cn(
                'flex h-8 w-8 items-center justify-center rounded-full text-sm font-bold',
                i === 0 && 'bg-gold-500 text-surface-900',
                i === 1 && 'bg-white/20',
                i === 2 && 'bg-amber-800/50',
                i > 2 && 'bg-white/5 text-white/50'
              )}
            >
              {i + 1}
            </span>
            <div className="flex-1">
              <p className="font-medium">
                {teamLeague ? (e.team?.name ?? e.name ?? 'فريق') : (e.profile?.display_name ?? e.profile?.username ?? 'لاعب')}
              </p>
              <p className="text-[11px] text-white/40">
                {teamLeague ? `${e.played ?? 0} مباراة · ${e.wins ?? 0} فوز · ${e.draws ?? 0} تعادل` : `${e.wins} فوز · ${e.losses} خسارة`}
              </p>
            </div>
            <p className="font-display font-bold text-zatona-400">{e.points} نقطة</p>
          </div>
        ))}
        {standings.length === 0 && (
          <p className="py-8 text-center text-sm text-white/35">كن أول المنضمين</p>
        )}
      </div>
    </ScreenShell>
  );
}
