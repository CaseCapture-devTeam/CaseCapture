/**
 * Caries record (`cariesRecord`): one entry per lesion / tooth. Surfaces, ICDAS code 0–6 with the merged ICCMS stage (initial / moderate /
 * extensive) written beside it, lesion activity, radiographic depth, pulp status and the planned management and material.
 *
 * Sources: ICDAS / ICCMS (Pitts et al. 2014, ICCMS Guide for Practitioners and Educators, ICDAS Foundation; Ismail et al. 2007,
 * Community Dent Oral Epidemiol 35:170–178). The codes are short descriptions in the app’s own words; the photographs of the manuals are not used.
 */
import { both, type GroupNote, type L10n, type SelectField, type Sug, type ToothPickerField, type WidgetSchema } from '../schema';
import { describeSections, plan, problem, finding, type NormRow } from '../normsKit';
import { implantPages } from '../repeatPages';
import { schemaTool, type ClinicalTool } from '../tool';

const rule = (when: string, text: string, status = '', chips: string[] = []) => ({ when, text, status, chips });
const row = (key: string, measure: string, rules: NormRow['rules'], source: string, notes: string[] = []): NormRow => ({ widget: 'cariesRecord', key, measure, unit: '', normal: '', rules, source, notes });

const ICDAS = 'ICDAS / ICCMS: Pitts et al. 2014 (ICCMS Guide for Practitioners and Educators, ICDAS Foundation); Ismail et al. 2007 (Community Dent Oral Epidemiol 35:170–178). Short descriptions in the app’s own words';
const ICCMS_RADIO = 'ICCMS radiographic scoring (Pitts et al. 2014): RA1 outer half of the enamel, RA2 inner half of the enamel to the enamel–dentine junction, RA3 outer third of the dentine, RB4 middle third, RC5 inner third, RC6 into the pulp. The older names E1, E2, D1, D2, D3 are used here';

const TOOTH: ToothPickerField = { kind: 'toothPicker', key: 'tooth', label: both('Tooth', 'السن'), source: 'FDI two-digit notation' };

const SURFACES: SelectField = {
  kind: 'select',
  key: 'surfaces',
  abbr: 'Surfaces',
  label: both('Surfaces', 'الأسطح'),
  multi: true,
  source: 'Standard record item',
  options: [
    { value: 'M', label: both('Mesial (M)', 'الأنسي (M)') },
    { value: 'O', label: both('Occlusal / incisal (O, I)', 'الإطباقي / القاطع (O, I)') },
    { value: 'D', label: both('Distal (D)', 'الوحشي (D)') },
    { value: 'B', label: both('Buccal / facial (B, F)', 'الشدقي / الوجهي (B, F)') },
    { value: 'L', label: both('Lingual / palatal (L, P)', 'اللساني / الحنكي (L, P)') },
    { value: 'root', label: both('Root surface', 'سطح الجذر') },
  ],
};

const ICDAS_CODE: SelectField = {
  kind: 'select',
  key: 'icdas',
  abbr: 'ICDAS',
  label: both('ICDAS code and stage', 'رمز ICDAS ومرحلته'),
  source: ICDAS,
  docRules: ['The merged stage (ICCMS: sound; initial = codes 1–2; moderate = 3–4; extensive = 5–6) is written beside each code. Codes 3 to 6 are flagged and give chips.'],
  options: [
    { value: '0', label: both('0: sound surface', '0: سطح سليم'), tone: 'normal' },
    { value: '1', label: both('1: first visual change in the enamel, seen only after drying (initial)', '1: أول تغير مرئي في المينا بعد التجفيف فقط (مبدئي)') },
    { value: '2', label: both('2: distinct visual change in the enamel, seen when wet (initial)', '2: تغير واضح في المينا وهو مبلل (مبدئي)') },
    { value: '3', label: both('3: enamel broken down locally, no dentine visible (moderate)', '3: انهيار موضعي في المينا دون ظهور العاج (متوسط)'), tone: 'flag' },
    { value: '4', label: both('4: dark shadow of dentine showing through the enamel (moderate)', '4: ظل داكن للعاج يظهر عبر المينا (متوسط)'), tone: 'flag' },
    { value: '5', label: both('5: distinct cavity with visible dentine, less than half of the surface (extensive)', '5: تجويف واضح مع عاج ظاهر، أقل من نصف السطح (واسع)'), tone: 'flag' },
    { value: '6', label: both('6: extensive cavity with visible dentine, at least half of the surface (extensive)', '6: تجويف واسع مع عاج ظاهر، نصف السطح أو أكثر (واسع)'), tone: 'flag' },
  ],
};

const ACTIVITY: SelectField = {
  kind: 'select',
  key: 'activity',
  abbr: 'Activity',
  label: both('Lesion activity', 'نشاط الآفة'),
  source: 'ICCMS Guide (Pitts et al. 2014), Table 5: active or inactive (arrested) lesions',
  docRules: ['Active lesions are flagged. Arrested = inactive in the ICCMS wording.'],
  options: [
    { value: 'active', label: both('Active (whitish, rough, in a plaque-retaining area; dentine soft)', 'نشطة (مبيضة وخشنة في منطقة تحتجز اللويحة؛ العاج لين)'), tone: 'flag' },
    { value: 'arrested', label: both('Arrested (shiny, smooth, hard; dentine hard)', 'متوقفة (لامعة وملساء وصلبة؛ العاج صلب)'), tone: 'normal' },
  ],
};

const DEPTH: SelectField = {
  kind: 'select',
  key: 'depth',
  abbr: 'Radiograph',
  label: both('Radiographic depth', 'العمق في الأشعة'),
  source: ICCMS_RADIO,
  docRules: ['D2, D3 and “into the pulp” are flagged. D3 and “into the pulp” suggest “Deep lesion near pulp”.', 'In the ICCMS radiographic staging E1, E2 and D1 are the INITIAL stage (RA1 to RA3: outer half of the enamel, inner half of the enamel, outer third of the dentine): managed without drilling, so they give no caries chip. D2 (RB4, moderate) and deeper (D3 = RC5, pulp = RC6, extensive) do.'],
  options: [
    { value: 'E1', label: both('E1: outer half of the enamel', 'E1: النصف الخارجي من المينا') },
    { value: 'E2', label: both('E2: inner half of the enamel', 'E2: النصف الداخلي من المينا') },
    { value: 'D1', label: both('D1: outer third of the dentine', 'D1: الثلث الخارجي من العاج') },
    { value: 'D2', label: both('D2: middle third of the dentine', 'D2: الثلث الأوسط من العاج'), tone: 'flag' },
    { value: 'D3', label: both('D3: inner third of the dentine', 'D3: الثلث الداخلي من العاج'), tone: 'flag', suggest: [problem('Clinical findings', 'Deep lesion near pulp')] },
    { value: 'pulp', label: both('Into the pulp', 'يصل إلى اللب'), tone: 'flag', suggest: [problem('Clinical findings', 'Deep lesion near pulp')] },
  ],
};

const PULP: SelectField = {
  kind: 'select',
  key: 'pulp',
  abbr: 'Pulp',
  label: both('Pulp status', 'حالة اللب'),
  source: 'AAE Consensus Conference Recommended Diagnostic Terminology, Glickman 2009 (J Endod 35:1619)',
  options: [
    { value: 'normal', label: both('Normal pulp', 'لب طبيعي'), tone: 'normal' },
    { value: 'reversible', label: both('Reversible pulpitis', 'التهاب لب عكوس'), suggest: [problem('Clinical findings', 'Sensitivity to cold')] },
    { value: 'sip', label: both('Symptomatic irreversible pulpitis', 'التهاب لب لا عكوس مع أعراض'), tone: 'flag' },
    { value: 'aip', label: both('Asymptomatic irreversible pulpitis', 'التهاب لب لا عكوس دون أعراض'), tone: 'flag' },
    { value: 'necrosis', label: both('Pulp necrosis', 'نخر اللب'), tone: 'flag' },
  ],
};

const MANAGEMENT: SelectField = {
  kind: 'select',
  key: 'management',
  abbr: 'Management',
  label: both('Planned management', 'الإدارة المخططة'),
  source: 'ICCMS non-operative / operative care pathway (Pitts et al. 2014); the options are standard teaching',
  options: [
    { value: 'monitor', label: both('Monitor', 'مراقبة') },
    { value: 'preventive', label: both('Non-operative: fluoride, diet and hygiene advice', 'غير تداخلي: فلورايد ونصائح غذائية وتنظيف') },
    { value: 'sealant', label: both('Sealant', 'مادة سد الشقوق') },
    { value: 'infiltration', label: both('Resin infiltration', 'تسريب راتنجي') },
    { value: 'restore', label: both('Direct restoration', 'ترميم مباشر') },
    { value: 'indirect', label: both('Indirect restoration (inlay, onlay, crown)', 'ترميم غير مباشر (إنلاي، أونلاي، تاج)') },
    { value: 'pulp', label: both('Pulp treatment', 'علاج اللب') },
    { value: 'extract', label: both('Extraction', 'خلع') },
  ],
};

const MATERIAL: SelectField = {
  kind: 'select',
  key: 'material',
  abbr: 'Material',
  label: both('Material', 'المادة'),
  source: 'Standard record item',
  options: [
    { value: 'composite', label: both('Direct composite', 'كومبوزيت مباشر'), suggest: [plan('Restoration type', 'Direct composite')] },
    { value: 'bulkFill', label: both('Bulk-fill composite', 'كومبوزيت كتلي'), suggest: [plan('Restoration type', 'Bulk-fill composite')] },
    { value: 'gic', label: both('Glass ionomer', 'زجاج أيونومر'), suggest: [plan('Restoration type', 'GIC')] },
    { value: 'rmgic', label: both('Resin-modified glass ionomer', 'زجاج أيونومر معدّل بالراتنج'), suggest: [plan('Material', 'RMGIC')] },
    { value: 'amalgam', label: both('Amalgam', 'أملغم'), suggest: [plan('Restoration type', 'Amalgam')] },
    { value: 'inlay', label: both('Inlay', 'إنلاي'), suggest: [plan('Restoration type', 'Inlay')] },
    { value: 'onlay', label: both('Onlay', 'أونلاي'), suggest: [plan('Restoration type', 'Onlay')] },
    { value: 'crown', label: both('Crown', 'تاج') },
  ],
};

/* ---------------------------------------------------------------- reading a lesion as a whole */

const has = (g: Record<string, unknown>, key: string, v: string) => (Array.isArray(g[key]) ? (g[key] as string[]).includes(v) : g[key] === v);
const str = (g: Record<string, unknown>, k: string) => (typeof g[k] === 'string' ? (g[k] as string) : undefined);

/** Quiet prompts, and the chips the lesion gives for the problem list and the key findings (only for a lesion that needs more than watching). */
export function cariesReview(g: Record<string, unknown>): readonly GroupNote[] {
  const notes: GroupNote[] = [];
  const code = Number(str(g, 'icdas'));
  const depth = str(g, 'depth');
  const tooth = Array.isArray(g.tooth) && typeof g.tooth[0] === 'string';
  if (tooth && !Array.isArray(g.surfaces)) notes.push({ key: 'surfaces', tone: 'info', text: both('No surface chosen for this lesion yet', 'لم تُحدَّد أسطح لهذه الآفة بعد') });
  if (tooth && Number.isFinite(code) && code >= 1 && str(g, 'activity') === undefined) notes.push({ key: 'activity', tone: 'info', text: both('Activity (active or arrested) not recorded', 'لم يُسجَّل النشاط (نشط أو متوقف)') });
  // chips: a lesion that needs more than watching (ICDAS 3 or more, or a radiolucency into the middle third of the dentine or deeper).
  // D1 (outer third of the dentine) is RA3 in the ICCMS radiographic staging: still an INITIAL lesion, managed non-operatively, so it gives no chip.
  const operative = (Number.isFinite(code) && code >= 3) || depth === 'D2' || depth === 'D3' || depth === 'pulp';
  if (operative) {
    const chips: Sug[] = [];
    const add = (text: string) => chips.push(problem('Caries / defects', text), finding(text));
    if (has(g, 'surfaces', 'O')) add('Occlusal caries');
    if (has(g, 'surfaces', 'M') || has(g, 'surfaces', 'D')) add('Proximal caries');
    // A buccal or lingual surface is not necessarily a cervical lesion (it can be a smooth-surface lesion mid-crown), so no "Cervical caries" chip is guessed.
    const smooth = has(g, 'surfaces', 'B') || has(g, 'surfaces', 'L');
    if (has(g, 'surfaces', 'root')) add('Root caries');
    if (chips.length) notes.push({ key: 'chips', tone: 'info', suggest: chips });
    if (smooth) notes.push({ key: 'cervical', tone: 'info', text: both('A buccal or lingual lesion: the app cannot tell whether it is cervical, so it suggests no chip for it; add “Cervical caries” yourself if it is', 'آفة شدقية أو لسانية: لا يستطيع التطبيق معرفة إن كانت عنقية، لذا لا يقترح لها علامة؛ أضف «Cervical caries» بنفسك إن كانت كذلك') });
  }
  return notes;
}

export const lesionHeading = (g: Record<string, unknown>, index: number): L10n => {
  const t = Array.isArray(g.tooth) && typeof g.tooth[0] === 'string' ? g.tooth[0] : '';
  return both(t ? `Tooth ${t}` : `Lesion ${index + 1}`, t ? `السن ${t}` : `آفة ${index + 1}`);
};

export const CARIES_RECORD_SCHEMA: WidgetSchema = {
  id: 'cariesRecord',
  version: 1,
  title: both('Caries record', 'سجل التسوس'),
  slideTitle: both('Caries record', 'سجل التسوس'),
  standard: both('ICDAS / ICCMS codes in the app’s own words; AAE pulp terminology', 'رموز ICDAS / ICCMS بصياغة مستقلة؛ ومصطلحات AAE للب'),
  sections: [
    {
      id: 'lesions',
      title: both('Lesions by tooth', 'الآفات حسب السن'),
      fields: [
        {
          kind: 'repeat',
          key: 'teeth',
          label: both('Teeth with decay', 'أسنان بها تسوس'),
          itemLabel: both('Tooth', 'سن'),
          max: 32,
          heading: lesionHeading,
          review: (g) => cariesReview(g),
          fields: [TOOTH, SURFACES, ICDAS_CODE, ACTIVITY, DEPTH, PULP, MANAGEMENT, MATERIAL],
        },
      ],
    },
  ],
};

export const tool: ClinicalTool = schemaTool({
  schema: CARIES_RECORD_SCHEMA,
  pages: implantPages,
  norms: {
    title: 'Caries record (`cariesRecord`)',
    order: 60,
    rows: [
      ...describeSections('cariesRecord', CARIES_RECORD_SCHEMA.sections),
      row(
        'chips',
        'Chips from a lesion that needs more than watching',
        [
          rule('ICDAS 3 or more, or a radiolucency into the middle third of the dentine or deeper (D2, D3, pulp), with an O surface', 'Occlusal caries', '', ['Problem · Caries / defects: Occlusal caries', 'Findings: Occlusal caries']),
          rule('… with an M or D surface', 'Proximal caries', '', ['Problem · Caries / defects: Proximal caries', 'Findings: Proximal caries']),
          rule('… with a B or L surface', 'No chip: a form-only prompt says the app cannot tell if the lesion is cervical, add “Cervical caries” yourself', 'info'),
          rule('… with a root surface', 'Root caries', '', ['Problem · Caries / defects: Root caries', 'Findings: Root caries']),
        ],
        'ICCMS: initial lesions (codes 1–2, and radiographic E1, E2 and D1 = RA1 to RA3) are managed without drilling, so they give no caries chip',
        ['Offered only where the specialty has a “Caries / defects” column. Quiet prompts (no surface, no activity) appear only in the form.'],
      ),
    ],
    confirm: [
      { item: 'ICDAS wording', question: 'The seven ICDAS codes are described in short own-words sentences, each with its ICCMS stage (initial 1–2, moderate 3–4, extensive 5–6). Code 5 is “less than half of the surface” and code 6 “at least half” (ICDAS criteria manual; the ICCMS guide does not state the half-surface line). Is the wording clear for your use?' },
      { item: 'Radiographic depth names', question: 'The ICCMS guide scores radiographs RA1 to RC6; the older E1, E2, D1, D2, D3 names you asked for are used and mapped to it (E1 = RA1 … D3 = RC5, plus “into the pulp” = RC6). Agree?' },
      { item: 'Which lesions give chips', question: 'ICDAS 3 or more, or a radiolucency into the middle third of the dentine or deeper (D2, D3, pulp), gives the caries chips for the surfaces chosen; initial lesions (1–2) and radiolucencies in the enamel or the outer third of the dentine (E1, E2, D1: the ICCMS initial stage RA1 to RA3) do not. A buccal or lingual surface gives no “Cervical caries” chip, because the app cannot tell whether the lesion is cervical: a prompt says so. Agree?' },
      { item: 'Management and material lists', question: 'The planned-management options (monitor, non-operative, sealant, resin infiltration, direct restoration, indirect restoration, pulp treatment, extraction) and the materials follow common teaching and the specialty’s own plan wording. Anything to add or remove?' },
    ],
  },
});
