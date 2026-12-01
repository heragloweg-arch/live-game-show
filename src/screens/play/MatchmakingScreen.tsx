import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, Bot, Loader2, RefreshCw, Send, Swords, UserRound } from 'lucide-react';
import { createMatchInvite, listDirectPlayers, respondToMatchInvite, type DirectPlayer } from '../../services/api/matchApi';
import { supabase } from '../../services/supabase/client';

export function MatchmakingScreen() {
  const navigate = useNavigate();
  const [players, setPlayers] = useState<DirectPlayer[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [incoming, setIncoming] = useState<any[]>([]);
  const [rejections, setRejections] = useState(0);

  const refresh = useCallback(async () => {
    setLoading(true);
    try { const result = await listDirectPlayers(); setPlayers(result.players ?? []); }
    catch (error) { setNotice(error instanceof Error ? error.message : 'تعذر تحميل اللاعبين المتصلين'); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => {
    void refresh();
    const interval = window.setInterval(() => void refresh(), 15000);
    const channel = supabase.channel('direct-match-invites').on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'match_invites' }, (payload) => {
      const invite = payload.new as any;
      if (invite.to_user) setIncoming((current) => [invite, ...current.filter((item) => item.id !== invite.id)]);
    }).subscribe();
    return () => { window.clearInterval(interval); void supabase.removeChannel(channel); };
  }, [refresh]);

  const invite = async (player: DirectPlayer) => {
    setBusy(player.id); setNotice('');
    try { await createMatchInvite('normal', player.id); setNotice(`تم إرسال طلب مواجهة إلى ${player.display_name}`); }
    catch (error) { setNotice(error instanceof Error ? error.message : 'تعذر إرسال الطلب'); }
    finally { setBusy(null); }
  };

  const respond = async (token: string, response: 'accepted' | 'rejected') => {
    setBusy(token);
    try {
      const result = await respondToMatchInvite(token, response);
      setIncoming((current) => current.filter((item) => item.token !== token));
      if (response === 'rejected') { setRejections((count) => count + 1); setNotice('تم رفض الطلب وإبلاغ اللاعب.'); }
      else if (result.match?.id) navigate(`/match/${result.match.id}`, { replace: true });
    } catch (error) { setNotice(error instanceof Error ? error.message : 'تعذر التعامل مع الطلب'); }
    finally { setBusy(null); }
  };

  return <div className="min-h-screen px-5 pb-10 pt-6">
    <header className="mx-auto flex max-w-2xl items-center justify-between"><Link to="/play" className="btn-ghost" aria-label="العودة"><ArrowRight className="h-5 w-5" /></Link><div className="text-right"><p className="text-xs uppercase tracking-[0.25em] text-zatona-300">مواجهة مباشرة</p><h1 className="font-display text-2xl font-black">اختر منافسك الآن</h1></div></header>
    <main className="mx-auto mt-8 max-w-2xl space-y-5">
      {incoming.length > 0 && <section className="card border border-zatona-400/30 p-4"><h2 className="mb-3 flex items-center gap-2 font-bold"><Swords className="h-5 w-5 text-zatona-300" />طلبات واردة</h2>{incoming.map((item) => <div key={item.id} className="mb-2 flex items-center justify-between rounded-2xl bg-white/5 p-3"><span className="text-sm">طلب مواجهة مباشر</span><div className="flex gap-2"><button className="btn-primary px-3 py-2 text-sm" disabled={busy === item.token} onClick={() => void respond(item.token, 'accepted')}>قبول</button><button className="btn-secondary px-3 py-2 text-sm" disabled={busy === item.token} onClick={() => void respond(item.token, 'rejected')}>رفض</button></div></div>)}</section>}
      <section className="card p-5"><div className="mb-4 flex items-center justify-between"><div><h2 className="font-display text-lg font-bold">اللاعبون المتصلون</h2><p className="text-sm text-white/50">النتيجة بجوار كل لاعب مبنية على سجله الخادمي.</p></div><button className="btn-ghost" onClick={() => void refresh()} aria-label="تحديث"><RefreshCw className={`h-5 w-5 ${loading ? 'animate-spin' : ''}`} /></button></div>
        {loading && players.length === 0 ? <div className="flex justify-center py-10"><Loader2 className="animate-spin text-zatona-300" /></div> : players.length === 0 ? <div className="py-10 text-center text-white/50"><UserRound className="mx-auto mb-3 h-9 w-9" />لا يوجد لاعب متصل الآن. يمكنك بدء مواجهة ضد قدها.</div> : <div className="space-y-2">{players.map((player) => <div key={player.id} className="flex items-center gap-3 rounded-2xl bg-white/5 p-3"><div className="flex h-11 w-11 items-center justify-center rounded-full bg-zatona-500/20"><UserRound className="h-5 w-5 text-zatona-200" /></div><div className="min-w-0 flex-1"><p className="truncate font-bold">{player.display_name}</p><p className="text-xs text-white/45">المستوى {player.level} · score {player.score}</p></div><button className="btn-primary px-3 py-2 text-sm" disabled={busy === player.id} onClick={() => void invite(player)}><Send className="ml-1 inline h-4 w-4" />تحدّه</button></div>)}</div>}
      </section>
      {notice && <p className="text-center text-sm text-zatona-200">{notice}</p>}
      {rejections >= 3 && <section className="card border border-amber-300/20 p-5 text-center"><Bot className="mx-auto mb-2 h-8 w-8 text-amber-200" /><h2 className="font-bold">قدها جاهز لك</h2><p className="my-2 text-sm text-white/50">بعد ثلاث محاولات رفض، ابدأ مواجهة احتراف ضد التطبيق.</p><Link className="btn-primary mt-2 inline-flex" to="/play/difficulty">ابدأ ضد قدها</Link></section>}
    </main>
  </div>;
}
