import { motion } from 'framer-motion';
import { cn } from '../../utils/cn';

export type TeamParticipant = {
  userId?: string;
  username?: string;
  score?: number;
  side?: string;
  answered?: boolean;
};

export function TeamMatchBoard({
  scoreA,
  scoreB,
  membersA,
  membersB,
  teamSize,
  lastRoundResult,
}: {
  scoreA: number;
  scoreB: number;
  membersA: TeamParticipant[];
  membersB: TeamParticipant[];
  teamSize?: number;
  lastRoundResult?: { roundNumber: number; sides: Array<{ side: string; winning_answer: string | null; winning_vote_count: number; is_tied: boolean; is_correct: boolean; vote_breakdown: Array<{ answer: string; votes: number; correct: boolean; members: Array<{ userId: string; name: string; answer: string }> }> }> } | null;
}) {
  return (
    <div className="w-full space-y-3 px-4 py-3">
      <div className="flex items-center justify-between gap-3">
        <div className="flex-1 rounded-2xl border border-sky-400/30 bg-sky-500/10 p-3 text-center">
          <p className="text-[10px] font-bold uppercase tracking-wider text-sky-300">فريق A</p>
          <p className="font-display text-3xl font-black text-sky-200">{scoreA}</p>
        </div>
        <div className="font-display text-lg font-black text-white/40">
          {teamSize ? `${teamSize}v${teamSize}` : 'VS'}
        </div>
        <div className="flex-1 rounded-2xl border border-rose-400/30 bg-rose-500/10 p-3 text-center">
          <p className="text-[10px] font-bold uppercase tracking-wider text-rose-300">فريق B</p>
          <p className="font-display text-3xl font-black text-rose-200">{scoreB}</p>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <MemberCol title="A" members={membersA} tone="sky" />
        <MemberCol title="B" members={membersB} tone="rose" />
      </div>
      {lastRoundResult && (
        <section className="space-y-2 rounded-xl border border-white/10 bg-black/20 p-3" aria-label="تصويت الجولة السابقة">
          <p className="text-xs font-bold text-white/70">نتيجة تصويت السؤال {lastRoundResult.roundNumber} — ظهرت بعد الإغلاق</p>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {lastRoundResult.sides.map((side) => (
              <div key={side.side} className="rounded-lg bg-white/5 p-2">
                <p className="mb-1 text-xs font-bold">{side.side === 'team_a' ? 'فريق A' : 'فريق B'}</p>
                <p className={cn('mb-2 text-xs font-bold', side.is_correct ? 'text-emerald-300' : 'text-amber-200')}>
                  {side.winning_vote_count === 0 ? 'لم يصوّت أحد — لا نقطة' : side.is_tied ? 'تعادل في التصويت — لا نقطة' : side.is_correct ? 'اختيار الفريق صحيح' : 'اختيار الفريق غير صحيح'}
                </p>
                {side.vote_breakdown.map((choice, index) => (
                  <div key={`${side.side}-${index}`} className="mb-2 rounded-md bg-black/20 p-2 text-[11px]">
                    <p className="font-bold text-white/90">{index === 0 && !side.is_tied && side.winning_vote_count > 0 ? 'الأكثر اختيارًا: ' : ''}{choice.answer || '—'} · {choice.votes} صوت</p>
                    <p className="mt-1 text-white/55">{choice.members.map((member) => member.name || 'لاعب').join('، ')}</p>
                  </div>
                ))}
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

function MemberCol({
  title,
  members,
  tone,
}: {
  title: string;
  members: TeamParticipant[];
  tone: 'sky' | 'rose';
}) {
  return (
    <div className="max-h-36 space-y-1 overflow-y-auto rounded-xl bg-black/20 p-2">
      <p className="mb-1 text-[10px] text-white/40">
        أعضاء {title} ({members.length})
      </p>
      {members.length === 0 && <p className="text-[10px] text-white/30">—</p>}
      {members.map((m, i) => (
        <motion.div
          key={m.userId || i}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          className={cn(
            'flex items-center justify-between rounded-lg px-2 py-1 text-[11px]',
            tone === 'sky' ? 'bg-sky-500/10' : 'bg-rose-500/10'
          )}
        >
          <span className="truncate text-white/80">{m.username || 'لاعب'}</span>
          
        </motion.div>
      ))}
    </div>
  );
}
