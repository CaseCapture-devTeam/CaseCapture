/**
 * The usual treatments for the common problems that are NOT tied to a tooth, per specialty: the starter list "You use most" falls back on after the dentist's own habits (see `otherPlan.ts`).
 * Each rule is the problem's words (a problem matches when its text contains one of them, in English or Arabic) or the key of the point / clinical reading it came from, and two short lists of
 * catalogue items (`orthoMouthCatalog.ts`, named by their short id): what is usual for a GROWING patient and for an ADULT. Orthodontics first; the owner reviews the rules in
 * docs/ortho-catalogue-review.md.
 *
 * Until the dentist says whether the patient is growing or adult (a switch in the pop-up, kept in the case), both lists show: growing and adult picks take turns, growing first, each item once.
 * Crowding is graded by its size (mild under 4 mm, moderate 4 to under 8, severe 8 or more) from the words of the problem or its reading; when no size can be read the moderate list shows.
 */
import { orthoItem } from '@/features/specialties/widgets/teeth/orthoMouthCatalog';

/** One treatment as a plan row writes it. */
export type StarterPick = readonly [row: string, value: string];
export type Growth = 'growing' | 'adult';

/** A problem as the suggestions need it: its words, the keys it was told by (a point's, a reading's `r:<tool>|<field>`) and, for a reading, what it measured ("Upper arch: crowding or spacing 6 mm"). */
export interface ProblemRef {
  text: string;
  keys?: readonly string[];
  detail?: string;
}

export type Severity = 'mild' | 'moderate' | 'severe';

export interface StarterProblem {
  /** Lower-case words or phrases; the problem matches when its text contains any of them (a whole word, so "class ii" never matches "class iii"). Arabic phrases match anywhere. */
  match?: readonly string[];
  /** Lower-case pieces of a key (`r:ceph|fma`); the problem matches when one of its keys contains any of them. */
  keys?: readonly string[];
  /** Only for this size of crowding. */
  severity?: Severity;
  /** Catalogue item ids, best first. */
  growing: readonly string[];
  adult: readonly string[];
}

const same = (...ids: string[]) => ({ growing: ids, adult: ids });

const ORTHO: readonly StarterProblem[] = [
  { match: ['class ii skeletal', 'class ii', 'retrognathia', 'الصنف الثاني', 'ارتداد الفك السفلي'], growing: ['twinBlock', 'herbst', 'forsus', 'class2'], adult: ['upper4', 'tad', 'class2', 'orthognathic'] },
  { match: ['class iii skeletal', 'class iii', 'الصنف الثالث'], growing: ['faceMask', 'bamp', 'reverseTb', 'class3'], adult: ['class3', 'lowerPm', 'lowerIncisor', 'orthognathic'] },
  { match: ['mandibular prognathism', 'بروز الفك السفلي'], growing: ['chinCup', 'class3', 'reverseTb'], adult: ['orthognathic', 'lowerPm', 'class3'] },
  { match: ['maxillary deficiency', 'قصور الفك العلوي'], growing: ['rme', 'faceMask', 'bamp'], adult: ['marpe', 'sarpe', 'orthognathic'] },
  { match: ['increased overjet', 'increased oj', 'overjet', 'بروز القواطع'], keys: ['|overjet'], growing: ['twinBlock', 'class2', 'forsus'], adult: ['upper4', 'enMasse', 'tad', 'class2'] },
  { match: ['anterior crossbite', 'عضة متصالبة أمامية'], growing: ['partial', 'turbos', 'faceMask'], adult: ['turbos', 'class3', 'orthognathic'] },
  { match: ['posterior crossbite', 'عضة متصالبة خلفية'], keys: ['|crossbite'], growing: ['rme', 'quadHelix', 'plate'], adult: ['marpe', 'sarpe', 'crossElastics'] },
  { match: ['crowding', 'ازدحام'], keys: ['|crowdingu', '|crowdingl'], severity: 'mild', growing: ['ipr', 'archExpansion', 'none'], adult: ['ipr', 'archExpansion', 'none', 'aligners'] },
  { match: ['crowding', 'ازدحام'], keys: ['|crowdingu', '|crowdingl'], severity: 'moderate', ...same('ipr', 'distalTad', 'fours') },
  { match: ['crowding', 'ازدحام'], keys: ['|crowdingu', '|crowdingl'], severity: 'severe', growing: ['fours', 'serial', 'maximum'], adult: ['fours', 'distalTad', 'tad'] },
  { match: ['spacing', 'diastema', 'فراغات', 'فرجة'], growing: ['closureSliding', 'frenectomy', 'bondedUpper'], adult: ['closureSliding', 'frenectomy', 'bondedUpper', 'composite'] },
  { match: ['increased overbite', 'deep bite', 'عضة عميقة'], keys: ['|overbite'], growing: ['turbos', 'reverseCurve', 'postExtrusion'], adult: ['incisorIntrusion', 'turbos', 'reverseCurve'] },
  { match: ['anterior open bite', 'open bite', 'عضة مفتوحة'], keys: ['|openbite'], growing: ['crib', 'myo', 'biteBlocks'], adult: ['molarIntrusion', 'verticalElastics', 'orthognathic'] },
  { match: ['curve of spee', 'deep spee', 'منحنى سبي'], keys: ['|spee'], growing: ['reverseCurve', 'turbos'], adult: ['reverseCurve', 'turbos', 'incisorIntrusion'] },
  { match: ['midline shift', 'midline', 'انحراف الخط الوسطي', 'الخط الوسطي'], keys: ['|midlineu', '|midlinel'], growing: ['midline', 'asymmetric'], adult: ['midline', 'asymmetric', 'distalTad'] },
  { match: ['impacted canine', 'impacted', 'ناب مطمور'], growing: ['extractPrimary', 'openSpace', 'exposureClosed'], adult: ['exposureClosed', 'openSpace', 'autotransplant'] },
  { match: ['missing lateral', 'missing laterals', 'agenesis', 'congenitally missing'], growing: ['canineSub', 'implantSpace'], adult: ['canineSub', 'implantSpace', 'restorative'] },
  { match: ['bolton'], keys: ['|bolton'], ...same('boltonIpr', 'composite') },
  { match: ['gummy smile', 'ابتسامة لثوية'], growing: ['incisorIntrusion', 'gingivectomy'], adult: ['incisorIntrusion', 'gingivectomy', 'orthognathic'] },
  { match: ['mouth breather', 'mouth breathing', 'تنفس من الفم'], growing: ['ent', 'rme', 'myo'], adult: ['ent', 'myo'] },
  { match: ['bimaxillary', 'convex profile', 'proclined incisors', 'وجه محدب'], growing: ['fours', 'maximum'], adult: ['fours', 'maximum', 'tad', 'enMasse'] },
  // the cephalometric readings name each arch ("Proclined upper incisors", "Protrusive lower lip"): the same usual treatments as bimaxillary protrusion
  { match: ['proclined upper incisors', 'proclined lower incisors', 'proclined incisor', 'proclination', 'protrusive upper lip', 'protrusive lower lip', 'protrusive lips', 'بروز القواطع العلوية', 'بروز القواطع السفلية', 'بروز الشفاه'], growing: ['fours', 'maximum', 'enMasse'], adult: ['fours', 'tad', 'enMasse', 'maximum'] },
  { match: ['increased fma', 'high fma', 'high angle', 'hyperdivergent', 'vertical growth', 'vertical pattern: high', 'large gonial', 'open gonial', 'increased sn-mp', 'زاوية عالية'], keys: ['|jarabaksum'], growing: ['highPull', 'biteBlocks', 'molarIntrusion'], adult: ['molarIntrusion', 'biteBlocks'] },
  { match: ['decreased fma', 'low fma', 'low angle', 'hypodivergent', 'small gonial', 'closed gonial', 'counter-clockwise', 'horizontal growth', 'horizontal pattern', 'زاوية منخفضة'], ...same('none', 'postExtrusion', 'turbos') },
  { match: ['concave profile', 'وجه مقعر'], growing: ['faceMask'], adult: ['orthognathic'] },
  { match: ['incompetent lips', 'lip trap', 'شفاه غير متطابقة'], ...same('lipEx', 'enMasse') },
  { match: ['digit-sucking', 'digit sucking', 'thumb', 'finger sucking', 'مص الإصبع'], keys: ['|habits'], ...same('thumb', 'bead') },
  { match: ['tongue thrust', 'دفع اللسان'], ...same('crib', 'myo') },
  { match: ['active caries', 'تسوس نشط'], ...same('restorative') },
  { match: ['poor oral hygiene', 'gingivitis', 'نظافة الفم'], ...same('perio') },
];

/** The starter rules, by specialty id (the clear-aligner specialty shares Orthodontics' rules). */
export const STARTER_TREATMENTS: Readonly<Record<string, readonly StarterProblem[]>> = { ortho: ORTHO, aligner: ORTHO };

const isAscii = (s: string): boolean => !/[^ -~]/.test(s);
const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Does `text` (lower case) hold the phrase as a whole word (English) or anywhere (Arabic)? */
function hasPhrase(text: string, phrase: string): boolean {
  if (!isAscii(phrase)) return text.includes(phrase);
  return new RegExp(`(^|[^a-z0-9])${escapeRe(phrase)}($|[^a-z0-9])`).test(text);
}

/** The size of a crowding problem: its words ("Moderate crowding", "ازدحام شديد") or its millimetres ("6 mm"); no size can be read = moderate. */
export function crowdingSeverity(...texts: Array<string | undefined>): Severity {
  const text = texts.filter(Boolean).join(' ').toLowerCase();
  if (/severe|marked|شديد/.test(text)) return 'severe';
  if (/moderate|متوسط/.test(text)) return 'moderate';
  if (/mild|slight|خفيف/.test(text)) return 'mild';
  const mm = /(\d+(?:[.,]\d+)?)\s*(?:mm|مم)/.exec(text);
  if (mm) {
    const n = Number(mm[1]!.replace(',', '.'));
    if (n >= 8) return 'severe';
    if (n >= 4) return 'moderate';
    if (n > 0) return 'mild';
  }
  return 'moderate';
}

/** How well a rule fits a problem: the length of the longest words of it found (a key counts as the piece it matched plus one), 0 = it does not fit. */
function fit(rule: StarterProblem, ref: ProblemRef): number {
  const text = ref.text.trim().toLowerCase();
  const keys = (ref.keys ?? []).map((k) => k.toLowerCase());
  let best = 0;
  for (const m of rule.match ?? []) if (text && hasPhrase(text, m)) best = Math.max(best, m.length);
  for (const k of rule.keys ?? []) if (keys.some((x) => x.includes(k))) best = Math.max(best, k.length + 1);
  return best;
}

const asRef = (p: string | ProblemRef): ProblemRef => (typeof p === 'string' ? { text: p } : p);

/** Growing and adult picks take turns (growing first), each item once. */
function interleave(a: readonly string[], b: readonly string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < Math.max(a.length, b.length); i++) for (const x of [a[i], b[i]]) if (x && !out.includes(x)) out.push(x);
  return out;
}

/**
 * The starter items for a problem: every rule that fits, the most specific first (the longest matching words), each item once. `growth`: the patient is growing or adult; missing = both,
 * taking turns. Returns the plan-row words of each item (row, value).
 */
export function starterFor(specialty: string, problem: string | ProblemRef, growth?: Growth): StarterPick[] {
  const ref = asRef(problem);
  if (!ref.text.trim() && !ref.keys?.length) return [];
  const level = crowdingSeverity(ref.text, ref.detail);
  const hits = (STARTER_TREATMENTS[specialty.split('~')[0] ?? ''] ?? [])
    .filter((r) => !r.severity || r.severity === level)
    .map((r) => ({ r, len: fit(r, ref) }))
    .filter((h) => h.len > 0)
    .sort((a, b) => b.len - a.len);
  const out: StarterPick[] = [];
  for (const { r } of hits) {
    const ids = growth === 'growing' ? r.growing : growth === 'adult' ? r.adult : interleave(r.growing, r.adult);
    for (const id of ids) {
      const target = orthoItem(id);
      if (target && !out.some((x) => x[0] === target.row && x[1] === target.value)) out.push([target.row, target.value]);
    }
  }
  return out;
}
