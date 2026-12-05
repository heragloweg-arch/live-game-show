import { motion } from 'framer-motion';
import { ArrowDown, Check, ChevronLeft, LockKeyhole, Sparkles, Sprout, Trophy } from 'lucide-react';

export interface GardenLeaf {
  branch: number;
  leaf: number;
  globalNumber: number;
  completed: boolean;
  unlocked: boolean;
}

interface QaddahaGardenZoneProps {
  leaves: GardenLeaf[];
  completedCount: number;
  loading: string | null;
  onStart: (branch: number, leaf: number) => void;
}

const ZONE_LEAVES = [
  { number: 1, label: 'البداية', subtitle: 'أول خطوة' },
  { number: 2, label: 'الندى', subtitle: 'دفء المعرفة' },
  { number: 3, label: 'الممر', subtitle: 'عين الملاحظة' },
  { number: 4, label: 'الظلال', subtitle: 'اختبر تركيزك' },
  { number: 5, label: 'النبض', subtitle: 'منتصف الرحلة' },
  { number: 6, label: 'النسيم', subtitle: 'خطوة أعمق' },
  { number: 7, label: 'الضوء', subtitle: 'اقتربت' },
  { number: 8, label: 'الجسر', subtitle: 'ثقة اللاعب' },
  { number: 9, label: 'البوابة', subtitle: 'قبل القمة' },
  { number: 10, label: 'التاج', subtitle: 'أول انتصار' },
];

const NODE_TOPS = [91, 81, 72, 63, 54, 45, 36, 27, 18, 9];

export function QaddahaGardenZone({ leaves, completedCount, loading, onStart }: QaddahaGardenZoneProps) {
  const currentLeaf = leaves.find((leaf) => leaf.unlocked && !leaf.completed) ?? leaves[leaves.length - 1];
  const zoneCompleted = leaves.filter((leaf) => leaf.completed).length;

  return (
    <section className="garden-zone" aria-label="حديقة قدها، المنطقة الأولى من المرحلة 1 إلى 10">
      <div className="garden-zone__topbar">
        <div className="garden-brand-lockup">
          <img src="/images/logo-qaddaha.png" alt="قدها" className="garden-brand-lockup__logo" />
          <div>
            <p className="garden-kicker">رحلة البطل</p>
            <h1>حديقة قدها</h1>
          </div>
        </div>
        <div className="garden-progress-pill" aria-label={`أكملت ${completedCount} من 100 مرحلة`}>
          <Sprout aria-hidden="true" size={15} />
          <strong>{completedCount}</strong>
          <span>/100</span>
        </div>
      </div>

      <div className="garden-scene">
        <div className="garden-scene__sky" aria-hidden="true" />
        <div className="garden-scene__moon" aria-hidden="true" />
        <div className="garden-scene__glow garden-scene__glow--one" aria-hidden="true" />
        <div className="garden-scene__glow garden-scene__glow--two" aria-hidden="true" />
        <div className="garden-fireflies" aria-hidden="true"><i /><i /><i /><i /><i /></div>

        <div className="garden-intro">
          <div className="garden-intro__eyebrow"><span /> المنطقة 01 <span /></div>
          <h2>بداية الغابة</h2>
          <p>كل إجابة تزرع خطوة جديدة في رحلتك.</p>
        </div>

        <div className="garden-map" aria-label="مسار المراحل من 1 إلى 10">
          <svg className="garden-map__path" viewBox="0 0 360 1000" preserveAspectRatio="none" aria-hidden="true">
            <path className="garden-map__path-shadow" d="M174 960 C130 900 235 850 185 785 C130 715 238 650 179 586 C110 510 250 470 187 397 C132 332 238 277 180 210 C143 168 206 115 178 42" />
            <path className="garden-map__path-line" d="M174 960 C130 900 235 850 185 785 C130 715 238 650 179 586 C110 510 250 470 187 397 C132 332 238 277 180 210 C143 168 206 115 178 42" />
            <path className="garden-map__path-highlight" d="M174 960 C130 900 235 850 185 785 C130 715 238 650 179 586 C110 510 250 470 187 397 C132 332 238 277 180 210 C143 168 206 115 178 42" />
          </svg>

          <div className="garden-root-orb" aria-hidden="true"><span /><span /><span /></div>
          {ZONE_LEAVES.map((zoneLeaf, index) => {
            const leaf = leaves.find((item) => item.globalNumber === zoneLeaf.number);
            if (!leaf) return null;
            const isCurrent = currentLeaf?.globalNumber === leaf.globalNumber;
            const state = leaf.completed ? 'completed' : leaf.unlocked ? 'open' : 'locked';
            const key = `${leaf.branch}-${leaf.leaf}`;
            return (
              <motion.div
                key={key}
                className={`garden-node garden-node--${state} garden-node--${index % 2 ? 'left' : 'right'}`}
                style={{ top: `${NODE_TOPS[index]}%` }}
                initial={{ opacity: 0, y: 10, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: isCurrent ? 1.03 : 1 }}
                transition={{ delay: 0.12 + index * 0.035, duration: 0.32, ease: [0.23, 1, 0.32, 1] }}
              >
                <span className="garden-node__twig" aria-hidden="true" />
                <button
                  type="button"
                  disabled={!leaf.unlocked || !!loading}
                  onClick={() => onStart(leaf.branch, leaf.leaf)}
                  className="garden-node__button"
                  aria-label={`${zoneLeaf.label}، المرحلة ${zoneLeaf.number}${leaf.completed ? '، مكتملة' : leaf.unlocked ? '، ابدأ الآن' : '، مقفلة'}`}
                >
                  <span className="garden-node__halo" aria-hidden="true" />
                  <span className="garden-node__icon">
                    {loading === key ? <span className="garden-node__loader" aria-hidden="true" /> : leaf.completed ? <Check size={20} strokeWidth={3} /> : leaf.unlocked ? <Sprout size={20} /> : <LockKeyhole size={17} />}
                  </span>
                  <span className="garden-node__number">{zoneLeaf.number.toString().padStart(2, '0')}</span>
                </button>
                <span className="garden-node__label"><strong>{zoneLeaf.label}</strong><small>{zoneLeaf.subtitle}</small></span>
              </motion.div>
            );
          })}
        </div>

        <div className="garden-scene__ground" aria-hidden="true"><span /><span /><span /><span /></div>
      </div>

      <motion.div
        className="garden-next-sheet"
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.45, duration: 0.28, ease: [0.23, 1, 0.32, 1] }}
      >
        <div className="garden-next-sheet__copy">
          <span className="garden-next-sheet__icon">{zoneCompleted === 10 ? <Trophy size={17} /> : <Sparkles size={17} />}</span>
          <div>
            <p>{zoneCompleted === 10 ? 'اكتملت المنطقة' : 'المرحلة التالية'}</p>
            <strong>{zoneCompleted === 10 ? 'أزهرت بداية الغابة' : `المرحلة ${currentLeaf?.globalNumber ?? 1}`}</strong>
          </div>
        </div>
        {currentLeaf && currentLeaf.unlocked && !currentLeaf.completed && (
          <button className="garden-next-sheet__cta" type="button" disabled={!!loading} onClick={() => onStart(currentLeaf.branch, currentLeaf.leaf)}>
            ابدأ <ChevronLeft size={17} aria-hidden="true" />
          </button>
        )}
        {zoneCompleted < 10 && <ArrowDown className="garden-next-sheet__hint" size={18} aria-hidden="true" />}
      </motion.div>
    </section>
  );
}

export function toGardenLeaves(progress: Array<{ branch: number; leaf: number; completed: boolean; unlocked: boolean }>): GardenLeaf[] {
  return Array.from({ length: 10 }, (_, index) => {
    const leafNumber = index + 1;
    const row = progress.find((item) => item.branch === 1 && item.leaf === leafNumber);
    return { branch: 1, leaf: leafNumber, globalNumber: leafNumber, completed: row?.completed ?? false, unlocked: row?.unlocked ?? false };
  });
}
