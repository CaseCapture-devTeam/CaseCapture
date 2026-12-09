/**
 * The overjet and overbite limits, in ONE place: the orthodontic analysis (typed from the models or the mouth) and the cephalometric analysis
 * (read from the tracing report) grade the same millimetres with the same words, so the two forms can never disagree.
 */
import { both, type Band, type NumberField } from '../schema';
import { finding, problem } from '../normsKit';

const DENTAL = 'Dental';

type Shared = Pick<NumberField, 'unit' | 'min' | 'max' | 'step' | 'norm' | 'source'> & { bands: readonly Band[] };

export const OVERJET_SHARED: Shared = {
  unit: 'mm',
  min: -15,
  max: 20,
  step: 0.5,
  // Normal 1–3.5 mm: the upper limit is the IOTN grade-1 limit (3.5 mm); 2–4 mm and 2–3 mm are also quoted.
  norm: { low: 1, high: 3.5 },
  source: 'IOTN, Brook & Shaw 1989',
  bands: [
    { when: { lt: 0 }, label: both('Reverse overjet (anterior crossbite)', 'بروز معكوس (Anterior crossbite)'), tone: 'flag', suggest: [problem(DENTAL, 'Anterior crossbite'), finding('Crossbite')] },
    { when: { gte: 0, lt: 1 }, label: both('Edge-to-edge incisors', 'قواطع حافة بحافة (Edge-to-edge)'), tone: 'low' },
    // IOTN: more than 9 mm = grade 5a; more than 6 mm up to 9 mm = grade 4a.
    { when: { gt: 9 }, label: both('Severely increased overjet (more than 9 mm)', 'زيادة شديدة في البروز الأفقي (أكثر من 9 مم)'), tone: 'flag', suggest: [problem(DENTAL, 'Increased overjet'), finding('Increased OJ', true)] },
    { when: { gt: 6 }, label: both('Markedly increased overjet (more than 6 mm)', 'زيادة واضحة في البروز الأفقي (أكثر من 6 مم)'), tone: 'flag', suggest: [problem(DENTAL, 'Increased overjet'), finding('Increased OJ', true)] },
    { when: { gt: 3.5 }, label: both('Increased overjet', 'زيادة في البروز الأفقي (Increased overjet)'), tone: 'high', suggest: [problem(DENTAL, 'Increased overjet'), finding('Increased OJ')] },
    { when: { gte: 1, lte: 3.5 }, label: both('Normal overjet', 'بروز أفقي طبيعي'), tone: 'normal' },
  ],
};

export const OVERBITE_SHARED: Shared = {
  unit: 'mm',
  min: -15,
  max: 15,
  step: 0.5,
  // Textbooks quote 2–4 mm or 1–3 mm; 1–4 mm is used so borderline readings are not flagged.
  norm: { low: 1, high: 4 },
  source: 'Proffit, Contemporary Orthodontics (range widened, see note)',
  bands: [
    { when: { lt: 0 }, label: both('Anterior open bite', 'عضة مفتوحة أمامية (Anterior open bite)'), tone: 'flag', suggest: [problem(DENTAL, 'Anterior open bite'), finding('Open bite', true)] },
    { when: { gte: 0, lt: 1 }, label: both('Reduced overbite / edge-to-edge', 'عضة منخفضة / حافة بحافة'), tone: 'low' },
    { when: { gt: 6 }, label: both('Severely increased overbite (more than 6 mm)', 'عضة عميقة شديدة (أكثر من 6 مم)'), tone: 'flag', suggest: [problem(DENTAL, 'Increased overbite'), finding('Deep bite', true)] },
    { when: { gt: 4 }, label: both('Increased overbite (deep bite)', 'عضة عميقة (Deep bite)'), tone: 'high', suggest: [problem(DENTAL, 'Increased overbite'), finding('Deep bite')] },
    { when: { gte: 1, lte: 4 }, label: both('Normal overbite', 'عضة طبيعية'), tone: 'normal' },
  ],
};

/** The same limits without the problem-list chips: the orthodontic analysis owns the chips, the cephalometric copy only grades and words the reading. */
export const withoutChips = (bands: readonly Band[]): Band[] => bands.map(({ suggest: _s, ...b }) => b);
