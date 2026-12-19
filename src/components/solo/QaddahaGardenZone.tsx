import { motion } from 'framer-motion';
import { Check, ChevronLeft, LockKeyhole, Sparkles, Sprout, Trophy } from 'lucide-react';
import { playSound } from '../../utils/sound';

export interface ForestLeaf {
  branch: number;
  leaf: number;
  globalNumber: number;
  completed: boolean;
  unlocked: boolean;
}

interface QaddahaForestProps {
  leaves: ForestLeaf[];
  completedCount: number;
  loading: string | null;
  onStart: (branch: number, leaf: number) => void;
}

const FOREST_ZONES = [
  ['بداية الغابة', 'ندى الصباح', 'أول ضوء بين الأشجار'],
  ['وادي الهمس', 'أصوات بعيدة', 'المعرفة تبدأ بالإنصات'],
  ['ممر السرخس', 'خطوات خضراء', 'كل التفاتة تحمل سؤالًا'],
  ['بحيرة القمر', 'انعكاس هادئ', 'التركيز يصنع الفرق'],
  ['غابة اليراعات', 'ضوء يتحرك', 'منتصف الرحلة لا يعني التوقف'],
  ['جسر الضباب', 'فوق المجهول', 'ثقة اللاعب هي البوصلة'],
  ['شلال المعرفة', 'قوة متدفقة', 'السرعة مع الدقة'],
  ['قمة السرو', 'هواء أعلى', 'أنت أقرب مما تتخيل'],
  ['بوابة النجوم', 'آخر العتبات', 'الأساطير تُبنى هنا'],
  ['تاج الغابة', 'نهاية البداية', 'بطل قدها'],
] as const;

const NODE_POSITIONS = [
  [[22, 89], [69, 81], [38, 70], [79, 59], [18, 48], [58, 39], [32, 29], [77, 20], [48, 12], [68, 4]],
  [[73, 90], [28, 82], [57, 73], [14, 62], [76, 53], [42, 44], [68, 34], [24, 25], [84, 15], [47, 6]],
  [[38, 91], [81, 82], [17, 72], [56, 63], [29, 53], [76, 43], [45, 34], [11, 24], [68, 15], [29, 6]],
  [[78, 90], [49, 81], [19, 71], [66, 61], [34, 52], [84, 42], [18, 33], [54, 24], [31, 14], [73, 5]],
  [[24, 90], [61, 82], [84, 72], [42, 63], [14, 53], [70, 43], [34, 34], [78, 24], [50, 14], [18, 5]],
  [[67, 90], [21, 81], [45, 72], [78, 62], [29, 52], [62, 43], [14, 33], [48, 24], [82, 14], [32, 5]],
  [[31, 90], [74, 81], [53, 71], [16, 61], [79, 52], [37, 43], [66, 33], [24, 24], [88, 14], [51, 5]],
  [[82, 90], [42, 81], [18, 71], [65, 62], [31, 52], [87, 42], [50, 33], [12, 24], [70, 14], [34, 5]],
  [[20, 90], [58, 81], [78, 71], [35, 62], [68, 52], [15, 42], [48, 33], [83, 24], [28, 14], [64, 5]],
  [[70, 90], [26, 81], [48, 71], [84, 62], [18, 52], [60, 42], [33, 33], [76, 24], [46, 14], [21, 5]],
] as const;

function stageState(leaf: ForestLeaf) {
  return leaf.completed ? 'completed' : leaf.unlocked ? 'open' : 'locked';
}

export function QaddahaGardenZone({ leaves, completedCount, loading, onStart }: QaddahaForestProps) {
  const current = leaves.find((leaf) => leaf.unlocked && !leaf.completed) ?? leaves[leaves.length - 1];
  const currentZone = current ? Math.floor((current.globalNumber - 1) / 10) : 0;

  return (
    <section className="forest-journey" aria-label="غابة التحدي، المراحل من 1 إلى 100">
      <header className="forest-journey__header">
        <div className="forest-brand">
          <img src="/images/logo-qaddaha.webp" alt="قدها" />
          <div><span>رحلة البطل</span><h1>غابة التحدي</h1></div>
        </div>
        <div className="forest-score" aria-label={`أكملت ${completedCount} من 100 مرحلة`}><Sprout size={15} /><strong>{completedCount}</strong><small>/100</small></div>
      </header>

      <div className="forest-hero">
        <div className="forest-hero__mist forest-hero__mist--one" aria-hidden="true" />
        <div className="forest-hero__mist forest-hero__mist--two" aria-hidden="true" />
        <div className="forest-hero__moon" aria-hidden="true" />
        <div className="forest-hero__copy"><span><i /> المنطقة {String(currentZone + 1).padStart(2, '0')} <i /></span><h2>{FOREST_ZONES[currentZone]?.[0] ?? 'غابة التحدي'}</h2><p>{FOREST_ZONES[currentZone]?.[2] ?? 'كل إجابة تفتح طريقًا جديدًا.'}</p></div>
        <div className="forest-hero__canopy" aria-hidden="true"><b /><b /><b /><b /><b /></div>
      </div>

      <div className="forest-map">
        {FOREST_ZONES.map(([title, mood, description], zoneIndex) => {
          const zoneLeaves = leaves.filter((leaf) => leaf.globalNumber > zoneIndex * 10 && leaf.globalNumber <= (zoneIndex + 1) * 10);
          return (
            <section key={title} className={`forest-zone forest-zone--${zoneIndex + 1}`} aria-label={`${title}: المراحل ${zoneIndex * 10 + 1} إلى ${(zoneIndex + 1) * 10}`}>
              <div className="forest-zone__backdrop" aria-hidden="true"><span /><span /><span /><i /><i /></div>
              <div className="forest-zone__heading"><div><span>منطقة {String(zoneIndex + 1).padStart(2, '0')}</span><h2>{title}</h2><p>{description}</p></div><em>{mood}</em></div>
              <div className="forest-zone__floor" aria-hidden="true" />
              <div className="forest-nodes">
                {zoneLeaves.map((leaf, localIndex) => {
                  const [x, y] = NODE_POSITIONS[zoneIndex][localIndex];
                  const state = stageState(leaf);
                  const isCurrent = current?.globalNumber === leaf.globalNumber;
                  const key = `${leaf.branch}-${leaf.leaf}`;
                  return (
                    <motion.div
                      key={key}
                      className={`forest-node forest-node--${state} ${isCurrent ? 'is-current' : ''}`}
                      style={{ left: `${x}%`, top: `${y}%` }}
                      initial={{ opacity: 0, scale: .94, y: 8 }}
                      whileInView={{ opacity: 1, scale: isCurrent ? 1.04 : 1, y: 0 }}
                      viewport={{ once: true, amount: .25 }}
                      transition={{ duration: .28, delay: localIndex * .025, ease: [0.23, 1, 0.32, 1] }}
                    >
                      <span className="forest-node__leaf-shadow" aria-hidden="true" />
                      <button type="button" disabled={!leaf.unlocked || !!loading} onClick={() => { playSound('click'); onStart(leaf.branch, leaf.leaf); }} className="q-btn forest-node__button" aria-label={`المرحلة ${leaf.globalNumber}${leaf.completed ? '، مكتملة' : leaf.unlocked ? '، افتح التحدي' : '، مقفلة'}`}>
                        <span className="forest-node__icon">{loading === key ? <span className="forest-node__loader" /> : leaf.completed ? <Check size={17} strokeWidth={3} /> : leaf.unlocked ? <Sprout size={18} /> : <LockKeyhole size={16} />}</span>
                        <strong>{String(leaf.globalNumber).padStart(2, '0')}</strong>
                      </button>
                      <span className="forest-node__label">{leaf.completed ? 'مكتملة' : leaf.unlocked ? 'افتح التحدي' : 'مقفلة'}</span>
                    </motion.div>
                  );
                })}
              </div>
              <div className="forest-zone__fireflies" aria-hidden="true"><i /><i /><i /><i /></div>
            </section>
          );
        })}
      </div>

      <motion.footer className="forest-next" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .25, ease: [0.23, 1, 0.32, 1] }}>
        <span className="forest-next__icon">{completedCount === 100 ? <Trophy size={16} /> : <Sparkles size={16} />}</span>
        <div><small>{completedCount === 100 ? 'اكتملت الغابة' : 'رحلتك مستمرة'}</small><strong>{completedCount === 100 ? 'أنت بطل قدها' : `المرحلة ${current?.globalNumber ?? 1} تنتظرك`}</strong></div>
        {current?.unlocked && !current.completed && <button className="q-btn q-btn-secondary" type="button" disabled={!!loading} onClick={() => { playSound('click'); onStart(current.branch, current.leaf); }}>ابدأ <ChevronLeft size={16} /></button>}
      </motion.footer>
    </section>
  );
}

export function toForestLeaves(progress: Array<{ branch: number; leaf: number; completed: boolean; unlocked: boolean }>): ForestLeaf[] {
  return Array.from({ length: 100 }, (_, index) => {
    const branch = Math.floor(index / 10) + 1;
    const leaf = (index % 10) + 1;
    const row = progress.find((item) => item.branch === branch && item.leaf === leaf);
    return { branch, leaf, globalNumber: index + 1, completed: row?.completed ?? false, unlocked: row?.unlocked ?? false };
  });
}
