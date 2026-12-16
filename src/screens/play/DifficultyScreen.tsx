import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { createSoloMatch, getSoloJourneyProgress } from '../../services/api/matchApi';
import { useAuthStore } from '../../store/authStore';
import { getSoloJourney, type SoloProgressRow } from '../../services/game/soloJourneyProgress';
import { playSound } from '../../utils/sound';
import { QaddahaGardenZone, toForestLeaves } from '../../components/solo/QaddahaGardenZone';

export function DifficultyScreen() {
  const navigate = useNavigate();
  const userId = useAuthStore((s) => s.user?.id);
  const [loading, setLoading] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<SoloProgressRow[]>([]);
  const journey = getSoloJourney(progress);
  const completedCount = journey.leaves.filter((leaf) => leaf.completed).length;

  useEffect(() => {
    if (!userId) return;
    void getSoloJourneyProgress().then(setProgress).catch(() => setProgress([]));
  }, [userId]);

  const start = async (branchNumber: number, leafNumber: number) => {
    const key = `${branchNumber}-${leafNumber}`;
    setError(null);
    setLoading(key);
    playSound('forest_open');
    try {
      const match = await createSoloMatch('normal', { branch: branchNumber, leaf: leafNumber });
      navigate(`/match/${match.matchId}?branch=${branchNumber}&leaf=${leafNumber}`, { replace: true });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setError(
        msg.includes('authenticated')
          ? 'يجب تسجيل الدخول أولاً.'
          : msg.includes('JOURNEY_STAGE_LOCKED')
            ? 'أكمل المرحلة السابقة لفتح هذه المرحلة.'
            : `تعذر بدء المرحلة: ${msg}`,
      );
      setLoading(null);
    }
  };

  return (
    <main className="q-shell solo-tree-screen forest-screen" dir="rtl">
      <Link to="/play" className="forest-back-button" aria-label="العودة إلى ساحة قدها">
        <ArrowRight size={19} aria-hidden="true" />
      </Link>
      {error && <div className="garden-error" role="alert">{error}</div>}
      <p className="sr-only">لا يوجد منافس أمامك؛ هذه رحلة فردية داخل غابة التحدي.</p>
      <QaddahaGardenZone
        leaves={toForestLeaves(journey.leaves)}
        completedCount={completedCount}
        loading={loading}
        onStart={(branch, leaf) => void start(branch, leaf)}
      />
    </main>
  );
}
