/**
 * The endodontic diagnostic reasoning of the `canals` tool: what the test pattern of ONE tooth points to. Pure functions, no UI.
 * Everything here only PROPOSES. The dentist confirms or chooses another value; the stored value is always theirs.
 *
 * Terminology: AAE Consensus Conference Recommended Diagnostic Terminology (Glickman 2009, J Endod 35:1619-1620). The reading of the
 * tests follows the usual teaching (a response is compared with a control tooth; no response can be a false negative):
 * Jafarzadeh & Abbott 2010 (Int Endod J 43:738-762 and 43:945-958). The wording is the app's own.
 */
import { both, type L10n } from '../schema';
import type { Inputs } from '../inputs';
import { hasRoot, parseToothChart } from '../teeth/model';

export type Response = 'normal' | 'exaggerated' | 'lingering' | 'none' | 'unreliable';
type Proposal = { value: string; reason: L10n };

const TEST_NAME: Record<'cold' | 'heat' | 'ept', L10n> = {
  cold: both('cold', 'البرودة'),
  heat: both('heat', 'الحرارة'),
  ept: both('the electric pulp test', 'اختبار اللب الكهربائي'),
};
const joinEn = (items: readonly string[]) => (items.length <= 1 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`);
const joinAr = (items: readonly string[]) => (items.length <= 1 ? (items[0] ?? '') : `${items.slice(0, -1).join('، ')} و${items[items.length - 1]}`);
const names = (keys: readonly ('cold' | 'heat' | 'ept')[]): L10n => ({ en: joinEn(keys.map((k) => TEST_NAME[k].en)), ar: joinAr(keys.map((k) => TEST_NAME[k].ar)) });
const cat = (...parts: L10n[]): L10n => ({ en: parts.map((p) => p.en).join(''), ar: parts.map((p) => p.ar).join('') });
const t = (en: string, ar: string): L10n => both(en, ar);

const str = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);

/** The pulp tests that can be read: not blank and not marked unreliable. */
export function readableTests(x: Inputs): { key: 'cold' | 'heat' | 'ept'; r: Response }[] {
  const out: { key: 'cold' | 'heat' | 'ept'; r: Response }[] = [];
  for (const key of ['cold', 'heat', 'ept'] as const) {
    const r = str(x[key]) as Response | undefined;
    if (r && r !== 'unreliable') out.push({ key, r });
  }
  return out;
}

/** Does the tooth chart mark THIS tooth as root canal treated? (The tooth is the group's own tooth; the chart is the case's typed tooth-chart input.) */
export function rootTreated(x: Inputs): boolean {
  const tooth = Array.isArray(x.tooth) && typeof x.tooth[0] === 'string' ? x.tooth[0] : undefined;
  if (!tooth || !x.chart || typeof x.chart !== 'object') return false;
  const held = parseToothChart(x.chart).teeth[tooth]?.status;
  return held ? hasRoot(held, 'rct') : false;
}

/**
 * What the pulp tests and the history point to. `undefined` when there is nothing to base it on, or the tests disagree.
 * A tooth the tooth chart marks as root canal treated is "previously treated" (AAE): a pulp that was removed cannot be tested, so a
 * "no response" there is never read as necrosis.
 */
export function proposePulpal(x: Inputs): Proposal | undefined {
  if (rootTreated(x)) return { value: 'treated', reason: t('the tooth chart marks this tooth as root canal treated (AAE: previously treated; pulp tests do not apply)', 'مخطط الأسنان يحدد هذا السن معالجًا لبيًا (AAE: معالج سابقًا؛ ولا تنطبق اختبارات اللب)') };
  if (str(x.control) === 'none') return undefined; // the control tooth did not respond: no reading can be trusted
  const tests = readableTests(x);
  if (!tests.length) return undefined;
  const controlOk = str(x.control) === 'normal';
  const none = tests.filter((r) => r.r === 'none');
  if (none.length === tests.length) {
    return {
      value: 'necrosis',
      reason: cat(
        t(`no response to ${names(none.map((n) => n.key)).en}`, `لا استجابة لـ ${names(none.map((n) => n.key)).ar}`),
        controlOk ? t(' while the control tooth responded normally (AAE: the pulp is usually non-responsive to testing)', ' بينما استجاب السن الشاهد بشكل طبيعي (AAE: اللب لا يستجيب عادةً للاختبارات)') : t('. The control tooth was not recorded, so a false negative cannot be excluded', '. لم يُسجَّل السن الشاهد، لذا لا يمكن استبعاد نتيجة سلبية كاذبة'),
      ),
    };
  }
  if (none.length) return undefined; // some respond and some do not: repeat the tests (the form says so)
  const lingering = tests.filter((r) => r.r === 'lingering');
  if (lingering.length) {
    return { value: 'sip', reason: t(`lingering response to ${names(lingering.map((n) => n.key)).en} (AAE: lingering thermal pain describes symptomatic irreversible pulpitis)`, `استجابة ممتدة لـ ${names(lingering.map((n) => n.key)).ar} (AAE: الألم الحراري الممتد يصف التهاب اللب اللاعكوس مع أعراض)`) };
  }
  if (str(x.spont) === 'yes') return { value: 'sip', reason: t('pain without a stimulus (AAE: spontaneous pain describes symptomatic irreversible pulpitis)', 'ألم دون منبه (AAE: الألم التلقائي يصف التهاب اللب اللاعكوس مع أعراض)') };
  const noPain = str(x.spont) === 'no' ? t(', no spontaneous pain', '، ولا ألم تلقائي') : t('', '');
  const exaggerated = tests.filter((r) => r.r === 'exaggerated');
  if (exaggerated.length) {
    return { value: 'reversible', reason: t(`stronger response to ${names(exaggerated.map((n) => n.key)).en} that stops when the stimulus is removed${noPain.en}`, `استجابة أقوى لـ ${names(exaggerated.map((n) => n.key)).ar} تتوقف بإزالة المنبه${noPain.ar}`) };
  }
  return { value: 'normal', reason: t(`${names(tests.map((n) => n.key)).en} responded normally${noPain.en}`, `استجاب السن بشكل طبيعي لـ ${names(tests.map((n) => n.key)).ar}${noPain.ar}`) };
}

/** What the clinical signs around the root and the radiograph point to. */
export function proposePeriapical(x: Inputs): Proposal | undefined {
  const soft = str(x.soft);
  const tender: { en: string; ar: string }[] = [];
  if (str(x.percussion) === 'tender') tender.push(both('percussion', 'القرع'));
  if (str(x.palpation) === 'tender') tender.push(both('palpation', 'الجس'));
  if (str(x.bite) === 'painful') tender.push(both('biting', 'العض'));
  const tenderEn = joinEn(tender.map((s) => s.en));
  const tenderAr = joinAr(tender.map((s) => s.ar));
  const pai = Number(str(x.pai));
  const hasPai = Number.isFinite(pai) && pai >= 1;
  if (soft === 'sinus') {
    return { value: 'caa', reason: t('a sinus tract is present (AAE: chronic apical abscess drains through a sinus tract, with little or no discomfort)', 'يوجد مسلك ناسور (AAE: الخراج الذروي المزمن يتصرف عبر مسلك ناسور مع ألم قليل أو دونه)') };
  }
  if (soft === 'swelling' && (tender.length || str(x.spont) === 'yes')) {
    return { value: 'aaa', reason: t('swelling with pain or tenderness (AAE: acute apical abscess shows spontaneous pain, tenderness to pressure and swelling)', 'تورم مع ألم أو إيلام (AAE: الخراج الذروي الحاد يظهر بألم تلقائي وإيلام للضغط وتورم)') };
  }
  // Swelling with no pain or tenderness recorded is not enough for an abscess, and an "asymptomatic" periodontitis cannot sit beside a swelling: nothing is proposed.
  if (soft === 'swelling') return undefined;
  if (tender.length) {
    return { value: 'sap', reason: t(`painful on ${tenderEn} (AAE: symptomatic apical periodontitis gives a painful response to biting, percussion or palpation)`, `ألم عند ${tenderAr} (AAE: التهاب الذروة مع أعراض يعطي ألمًا عند العض أو القرع أو الجس)`) };
  }
  const answered = str(x.percussion) === 'normal' || str(x.palpation) === 'normal';
  if (hasPai && pai >= 3 && answered) {
    return { value: 'aap', reason: t(`periapical changes on the radiograph (PAI ${pai}) without tenderness (AAE: asymptomatic apical periodontitis)`, `تغيرات حول الذروة في الأشعة (PAI ${pai}) دون إيلام (AAE: التهاب الذروة دون أعراض)`) };
  }
  const bothNormal = str(x.percussion) === 'normal' && str(x.palpation) === 'normal';
  if (bothNormal && str(x.bite) !== 'painful' && (!hasPai || pai <= 2) && (!soft || soft === 'none')) {
    return { value: 'normal', reason: t('not tender to percussion or palpation' + (hasPai ? `, PAI ${pai}` : ''), 'غير مؤلم للقرع أو الجس' + (hasPai ? `، PAI ${pai}` : '')) };
  }
  return undefined;
}

/** The outcome at a review from the periapical index before treatment and at the review (healed / healing / not healed). */
export function proposeOutcome(x: Inputs): Proposal | undefined {
  const post = Number(str(x.post));
  if (!Number.isFinite(post) || post < 1) return undefined;
  const pre = Number(str(x.pre));
  const hasPre = Number.isFinite(pre) && pre >= 1;
  if (post <= 2) {
    if (str(x.symptoms) === 'present') return undefined; // symptoms: only the dentist can call it
    return { value: 'healed', reason: t(`PAI ${post} at the review: no periapical disease is seen${hasPre && pre >= 3 ? ` (it was ${pre} before treatment)` : ''}`, `PAI ${post} عند المراجعة: لا يظهر مرض حول الذروة${hasPre && pre >= 3 ? ` (كان ${pre} قبل العلاج)` : ''}`) };
  }
  if (!hasPre) return undefined;
  if (pre <= 2) return { value: 'notHealed', reason: t(`PAI ${post} at the review, but ${pre} before treatment: disease has appeared`, `PAI ${post} عند المراجعة بينما كان ${pre} قبل العلاج: ظهر مرض`) };
  if (post < pre) return { value: 'healing', reason: t(`PAI fell from ${pre} to ${post} but is still 3 or more: the lesion is getting smaller`, `انخفض PAI من ${pre} إلى ${post} لكنه ما زال 3 أو أكثر: الآفة تتناقص`) };
  return { value: 'notHealed', reason: t(`PAI ${post} at the review, not lower than ${pre} before treatment (if the review is early, healing may still be under way)`, `PAI ${post} عند المراجعة وليس أقل من ${pre} قبل العلاج (إن كانت المراجعة مبكرة فقد يكون الالتئام جاريًا)`) };
}

/** Do the readable pulp tests disagree (some respond, some do not)? Used for a quiet prompt. */
export function testsDisagree(x: Inputs): boolean {
  const tests = readableTests(x);
  return tests.some((r) => r.r === 'none') && tests.some((r) => r.r !== 'none');
}
