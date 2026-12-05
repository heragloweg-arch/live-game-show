import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, Check, Leaf, Loader2, LockKeyhole, TreePine } from 'lucide-react';
import { motion } from 'framer-motion';
import { createSoloMatch, getSoloJourneyProgress } from '../../services/api/matchApi';
import { useAuthStore } from '../../store/authStore';
import { BRANCH_COUNT, LEAF_QUESTION_COUNT, LEAF_REQUIRED_CORRECT, LEAVES_PER_BRANCH, getSoloJourney, type SoloProgressRow } from '../../services/game/soloJourneyProgress';
import { playSound } from '../../utils/sound';

const BRANCHES = Array.from({ length: BRANCH_COUNT }, (_, branchIndex) => ({
  number: branchIndex + 1,
  title: ['البداية', 'المعرفة', 'المغامرة', 'السرعة', 'الأبطال', 'القمة', 'الاحتراف', 'الأساطير', 'النخبة', 'النهائي'][branchIndex],
  leaves: Array.from({ length: LEAVES_PER_BRANCH }, (_, leafIndex) => ({ number: leafIndex + 1 })),
}));

export function DifficultyScreen() {
  const navigate = useNavigate();
  const userId = useAuthStore((s) => s.user?.id);
  const [loading, setLoading] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<SoloProgressRow[]>([]);
  const treeStageRef = useRef<HTMLDivElement>(null);
  const journey = getSoloJourney(progress);
  const completedCount = journey.leaves.filter((leaf) => leaf.completed).length;

  useEffect(() => {
    if (!userId) return;
    void getSoloJourneyProgress().then(setProgress).catch(() => setProgress([]));
  }, [userId]);

  useEffect(() => {
    const stage = treeStageRef.current;
    if (!stage) return;
    stage.scrollTop = stage.scrollHeight;
  }, []);

  const start = async (branchNumber: number, leafNumber: number) => {
    const key = `${branchNumber}-${leafNumber}`;
    setError(null);
    setLoading(key);
    playSound('leaf_open');
    try {
      const match = await createSoloMatch('normal', { branch: branchNumber, leaf: leafNumber });
      navigate(`/match/${match.matchId}?branch=${branchNumber}&leaf=${leafNumber}`, { replace: true });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setError(
        msg.includes('authenticated')
          ? 'يجب تسجيل الدخول أولاً.'
          : msg.includes('JOURNEY_STAGE_LOCKED')
            ? 'أكمل الورقة السابقة لفتح هذه الورقة.'
            : `تعذر بدء الورقة: ${msg}`,
      );
      setLoading(null);
    }
  };

  return (
    <main className="solo-tree-screen" dir="rtl">
      <div className="tree-stars" aria-hidden="true" />
      <header className="solo-tree-header">
        <Link to="/play" className="btn-ghost p-2" aria-label="العودة"><ArrowRight className="h-5 w-5" /></Link>
        <div className="flex-1">
          <p className="eyebrow">شجرة التحدي · لاعب واحد</p>
          <h1 className="font-display text-2xl font-black text-gradient">شجرة التحدي</h1>
          <p className="text-xs text-white/55">أكمل الأوراق بالتوالي؛ كل غصن يضم عشر أوراق ومستوى أعلى من التحدي.</p>
          <p className="mt-1 text-xs text-white/40">لا يوجد منافس أمامك؛ هذه رحلتك الفردية مع قدها.</p>
        </div>
        <div className="tree-progress-badge"><TreePine className="h-4 w-4" /><span>{completedCount}/100</span></div>
      </header>

      {error && <div className="tree-error" role="alert">{error}</div>}

      <section className="tree-journey-section" aria-label="رحلة شجرة التحدي">
        <div className="tree-section-heading"><div><p className="eyebrow">تقدم شجرة التحدي</p><h2>تقدم متسلسل</h2></div><span>{BRANCH_COUNT} أغصان · {BRANCH_COUNT * LEAVES_PER_BRANCH} ورقة</span></div>
        <div ref={treeStageRef} className="tree-stage">
          <div className="tree-trunk" aria-hidden="true"><i /><i /><i /></div>
          <p className="tree-scroll-hint" aria-hidden="true">استكشف الطريق</p>
          {[...BRANCHES].reverse().map((branch, branchIndex) => (
            <section key={branch.number} className={`tree-branch tree-branch-${branchIndex % 2 ? 'left' : 'right'}`} aria-label={`الغصن ${branch.number}: الأوراق ${branch.number === 1 ? 1 : (branch.number - 1) * 10 + 1} إلى ${branch.number * 10}`}>
              <div className="tree-branch-stem" aria-hidden="true" />
              <div className="tree-branch-label"><span className="tree-branch-number">{branch.number}</span><span><small>الغصن {branch.number}</small><strong>{branch.title}</strong></span></div>
              <div className="tree-growth-list">
                {branch.leaves.map((leaf) => {
                  const key = `${branch.number}-${leaf.number}`;
                  const globalLeaf = (branch.number - 1) * LEAVES_PER_BRANCH + leaf.number;
                  const side = (globalLeaf % 7 === 0 || globalLeaf % 5 === 1) ? 'left' : 'right';
                  const leafProgress = journey.leaves.find((item) => item.branch === branch.number && item.leaf === leaf.number);
                  const disabled = !leafProgress?.unlocked || !!loading;
                  return (
                    <div key={key} className={`tree-leaf-row is-${side}`} style={{ '--leaf-progress': `${globalLeaf / 100}` } as CSSProperties}>
                      <span className="tree-growth-node" aria-hidden="true" />
                      <motion.button type="button" whileTap={{ scale: .94 }} disabled={disabled} onClick={() => void start(branch.number, leaf.number)} className={`tree-leaf ${leafProgress?.completed ? 'is-completed' : leafProgress?.unlocked ? 'is-open' : 'is-locked'}`} aria-label={`${branch.title}، ورقة ${leaf.number}`}>
                      <span className="tree-leaf-shine" />
                      {loading === key ? <Loader2 className="h-5 w-5 animate-spin" /> : leafProgress?.completed ? <Check className="h-5 w-5" /> : leafProgress?.unlocked ? <Leaf className="h-5 w-5" /> : <LockKeyhole className="h-4 w-4" />}
                      <strong>{globalLeaf}</strong>
                      <span className="tree-leaf-steps" aria-label={`${leafProgress?.completed ? LEAF_QUESTION_COUNT : 0} من ${LEAF_QUESTION_COUNT} أسئلة`}>{Array.from({ length: LEAF_QUESTION_COUNT }, (_, step) => <i key={step} className={leafProgress?.completed ? 'is-filled' : ''} />)}</span>
                      <small>{leafProgress?.completed ? 'مكتملة · مكافأة خادمية' : leafProgress?.unlocked ? `${LEAF_QUESTION_COUNT} أسئلة · ${LEAF_REQUIRED_CORRECT} تفتح التالية` : 'مقفلة'}</small>
                      </motion.button>
                    </div>
                  );
                })}
              </div>
              {branch.number === BRANCH_COUNT && <><div className="tree-canopy tree-canopy-finale" aria-hidden="true"><span /><span /><span /><span /></div><div className="tree-roots" aria-hidden="true"><i /><i /><i /><i /></div></>}
            </section>
          ))}
        </div>
      </section>
    </main>
  );
}
