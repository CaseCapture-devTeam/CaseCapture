/**
 * Smile design (`smileDesign`): smile line, gingival display, incisor display, zenith, midline, buccal corridor, width / length ratio.
 */
import { both, type ComputedField, type NumberField, type SelectField, type TextField, type WidgetSchema } from '../schema';
import { describeSections, plan, problem, finding } from '../normsKit';
import { schemaTool, type ClinicalTool } from '../tool';


/* ============================================================ smile design */

export const SMILE = {
  /** Gingival display at a full smile (mm): over this is a "gummy" smile; below zero the lip covers part of the crowns. */
  gingivalDisplayMax: 3,
  /** Midline deviation (mm) accepted. */
  midlineMax: 2,
  /** Maxillary incisor display at rest (mm). */
  restDisplay: { low: 2, high: 4 },
  /** Difference between the right and left central gingival zeniths (mm). */
  zenithMax: 1,
  /** Width-to-length ratio of the central incisors (%). */
  ratio: { low: 75, high: 85 },
} as const;
const S = SMILE;
const SMILE_SRC_KOKICH = 'Kokich, Kiyak & Shapiro 1999 (J Esthet Dent 11:311–324; abstract read on PubMed, PMID 10825866)';


const SMILE_LINE: SelectField = {
  kind: 'select',
  key: 'smileLine',
  abbr: 'Smile line',
  label: both('Smile line', 'خط الابتسامة'),
  source: 'Tjan, Miller & The 1984 (J Prosthet Dent 51:24–28)',
  docRules: ['Low: under 75% of the incisor crowns show; average: 75–100%; high: all of the crown and some gingiva. High is flagged and suggests “Gummy smile”.'],
  options: [
    { value: 'low', label: both('Low (under 75% of the crowns)', 'منخفض (أقل من 75% من التيجان)') },
    { value: 'average', label: both('Average (75–100%)', 'متوسط (75–100%)'), tone: 'normal' },
    { value: 'high', label: both('High (gingiva shows)', 'مرتفع (تظهر اللثة)'), tone: 'flag', suggest: [problem('Esthetic concerns', 'Gummy smile')] },
  ],
};
const GINGIVAL_DISPLAY: NumberField = {
  kind: 'number',
  key: 'gingivalDisplay',
  abbr: 'Gingival display',
  sign: { pos: both('Gingiva shows', 'تظهر اللثة'), neg: both('Lip covers', 'تغطيها الشفة') },
  label: both('Gingival display at a full smile', 'ظهور اللثة عند الابتسامة الكاملة'),
  unit: 'mm',
  min: -8,
  max: 12,
  step: 0.5,
  source: `${SMILE_SRC_KOKICH} for the thresholds it reports (2 mm orthodontists, 4 mm dentists and lay people); the 3 mm line used here is the app's own`,
  docRules: ['Negative = the lip covers part of the upper incisors.', 'The 3 mm line is the app’s own commonly used limit. Kokich 1999 measured a different thing (when a gingiva-to-lip distance becomes noticeable): 2 mm for orthodontists, 4 mm for general dentists and lay people.'],
  bands: [
    { when: { gt: S.gingivalDisplayMax }, label: both('Excess gingival display (gummy smile)', 'ظهور زائد للثة (ابتسامة لثوية)'), tone: 'flag', suggest: [problem('Gingival / soft tissue', 'Excess gingival display'), problem('Esthetic concerns', 'Gummy smile')] },
    { when: { gte: 0, lte: S.gingivalDisplayMax }, label: both('Within 3 mm', 'ضمن 3 مم'), tone: 'normal' },
    { when: { lt: 0 }, label: both('Part of the upper incisors is covered by the lip', 'جزء من القواطع العلوية مغطى بالشفة'), tone: 'low' },
  ],
};
const MIDLINE: NumberField = {
  kind: 'number',
  key: 'midline',
  abbr: 'Midline',
  label: both('Dental midline deviation from the face', 'انحراف الخط الوسطي السني عن الوجه'),
  unit: 'mm',
  min: 0,
  max: 10,
  step: 0.5,
  source: `The app’s own 2 mm limit (a widely used rule of thumb). Kokich 1999 is NOT its source: there a 4 mm maxillary midline deviation was needed before orthodontists rated it significantly less esthetic, and general dentists and lay people did not detect even 4 mm`,
  docRules: ['2 mm is the app’s own limit. For comparison, Kokich 1999 found that only orthodontists noticed a 4 mm deviation; dentists and lay people did not.'],
  bands: [
    { when: { gt: S.midlineMax }, label: both('Midline deviation more than 2 mm', 'انحراف الخط الوسطي أكثر من 2 مم'), tone: 'high', suggest: [plan('Smile design', 'Correct midline')] },
    { when: { lte: S.midlineMax }, label: both('Within 2 mm', 'ضمن 2 مم'), tone: 'normal' },
  ],
};
const REST_DISPLAY: NumberField = {
  kind: 'number',
  key: 'restDisplay',
  abbr: 'Incisor display at rest',
  label: both('Upper incisor display at rest', 'ظهور القواطع العلوية في الراحة'),
  unit: 'mm',
  min: -3,
  max: 10,
  step: 0.5,
  norm: { low: S.restDisplay.low, high: S.restDisplay.high },
  source: 'Vig & Brundo 1978 (J Prosthet Dent 39:502–504); Sarver 2001',
  docRules: ['Depends on age and sex: it is larger in young women and shrinks with age.'],
  bands: [
    { at: 'low', label: both('Reduced incisor display at rest', 'ظهور قليل للقواطع في الراحة'), suggest: [plan('Smile design', 'Increase tooth display')] },
    { at: 'high', label: both('Increased incisor display at rest', 'ظهور زائد للقواطع في الراحة') },
  ],
};
const BUCCAL: SelectField = {
  kind: 'select',
  key: 'buccalCorridor',
  abbr: 'Buccal corridor',
  label: both('Buccal corridor', 'الممر الشدقي'),
  source: 'Moore et al. 2005 (Am J Orthod Dentofacial Orthop 127:208–213)',
  options: [
    { value: 'minimal', label: both('Minimal', 'ضئيل') },
    { value: 'average', label: both('Average', 'متوسط'), tone: 'normal' },
    { value: 'wide', label: both('Wide (dark space at the corners)', 'واسع (فراغ داكن عند الزوايا)'), tone: 'flag' },
  ],
};
const ZENITH: NumberField = {
  kind: 'number',
  key: 'zenithDiff',
  abbr: 'Zenith difference',
  label: both('Gingival zenith difference, right vs left central incisor', 'فرق ذروة اللثة بين القاطعين المركزيين'),
  unit: 'mm',
  min: 0,
  max: 5,
  step: 0.5,
  norm: { low: 0, high: S.zenithMax },
  source: 'The app’s own 1 mm limit, to be confirmed by the owner. Chu et al. 2009 (J Esthet Restor Dent 21:113–120) is not cited for it: I could not verify that it gives a right-to-left limit',
  docRules: ['The 1 mm difference between the right and left central incisor zeniths is the app’s own limit, not a published threshold; please confirm it.'],
  bands: [{ at: 'high', label: both('Gingival zenith asymmetry', 'عدم تماثل ذروة اللثة'), tone: 'flag', suggest: [problem('Gingival / soft tissue', 'Uneven gingival levels'), finding('Uneven gingival levels')] }],
};
const INCISOR_W: NumberField = { kind: 'number', key: 'incisorW', abbr: 'W', label: both('Central incisor width', 'عرض القاطع المركزي'), unit: 'mm', min: 5, max: 14, step: 0.1, source: 'Standard measurement' };
const INCISOR_L: NumberField = { kind: 'number', key: 'incisorL', abbr: 'L', label: both('Central incisor length', 'طول القاطع المركزي'), unit: 'mm', min: 6, max: 16, step: 0.1, source: 'Standard measurement' };
const RATIO: ComputedField = {
  kind: 'computed',
  key: 'ratio',
  abbr: 'W/L',
  label: both('Width / length ratio', 'نسبة العرض إلى الطول'),
  unit: '%',
  min: 40,
  max: 140,
  decimals: 0,
  readOnly: true,
  from: ['incisorW', 'incisorL'],
  compute: (v) => (v.incisorW !== undefined && v.incisorL !== undefined && v.incisorL > 0 ? (v.incisorW / v.incisorL) * 100 : undefined),
  norm: { low: S.ratio.low, high: S.ratio.high },
  source: 'Sterrett et al. 1999 (J Clin Periodontol 26:153–157); Wolfart et al. 2005',
  docRules: ['Width ÷ length × 100, whole percent. A typical central incisor reads 75–85%.'],
  bands: [
    { at: 'low', label: both('Long, narrow central incisors', 'قواطع مركزية طويلة وضيقة') },
    { at: 'high', label: both('Short, wide central incisors', 'قواطع مركزية قصيرة وعريضة'), suggest: [problem('Esthetic concerns', 'Short teeth')] },
  ],
};
const RULE: SelectField = {
  kind: 'select',
  key: 'rule',
  abbr: 'Proportion rule',
  label: both('Proportion rule used', 'قاعدة التناسب المستخدمة'),
  source: 'Lombardi 1973 (J Prosthet Dent 29:358–382); Ward 2001 (the RED proportion)',
  options: [
    { value: 'golden', label: both('Golden proportion', 'النسبة الذهبية'), suggest: [plan('Smile design', 'Golden proportion')] },
    { value: 'red', label: both('RED proportion', 'نسبة RED') },
    { value: 'custom', label: both('Custom / none', 'مخصص / لا يوجد') },
  ],
};
const PROPORTION_NOTE: TextField = { kind: 'text', key: 'proportionNote', abbr: 'Proportions', label: both('Tooth proportion note', 'ملاحظة تناسب الأسنان'), maxLength: 120, source: 'Standard record item' };

export const SMILE_SCHEMA: WidgetSchema = {
  id: 'smileDesign',
  version: 1,
  title: both('Smile design', 'تصميم الابتسامة'),
  slideTitle: both('Smile analysis', 'تحليل الابتسامة'),
  standard: both('Vig & Brundo, Sterrett and the other analyses named in each entry (Kokich 1999 for the noticeability thresholds it reports)', 'Vig & Brundo وSterrett والتحليلات المذكورة في كل بند (وKokich 1999 لعتبات الملاحظة التي ذكرها)'),
  sections: [
    { id: 'lips', title: both('Lips and gingiva', 'الشفاه واللثة'), fields: [SMILE_LINE, GINGIVAL_DISPLAY, REST_DISPLAY, ZENITH] },
    { id: 'frame', title: both('Midline and corridors', 'الخط الوسطي والممرات'), fields: [MIDLINE, BUCCAL] },
    { id: 'teeth', title: both('Tooth proportions', 'تناسب الأسنان'), fields: [INCISOR_W, INCISOR_L, RATIO, RULE, PROPORTION_NOTE] },
  ],
};

export const tool: ClinicalTool = schemaTool({
  schema: SMILE_SCHEMA,
  norms: {
    title: 'Smile design (`smileDesign`)',
    order: 160,
    rows: [
      ...describeSections('smileDesign', SMILE_SCHEMA.sections),

    ],
    confirm: [
      { item: 'Smile limits', question: 'Gingival display over 3 mm, midline over 2 mm, incisor display at rest 2–4 mm, zenith difference over 1 mm, width/length ratio 75–85%. The 3 mm, 2 mm and 1 mm limits are the app’s own, not Kokich’s (Kokich 1999: gingiva-to-lip 2 mm for orthodontists and 4 mm for dentists and lay people; midline 4 mm for orthodontists only; incisal cant 1 mm for orthodontists and dentists, 3 mm for lay people). Agree with the app’s limits, or should they follow one of those groups?' },
    ],
    notes: {
      'smileDesign.gingivalDisplay': 'The 3 mm limit is a commonly used one, not Kokich’s. The abstract of Kokich 1999 (read) says the gingiva-to-lip distance became noticeable at 2 mm for orthodontists and at 4 mm for general dentists and lay people (the earlier note here had the 2 mm and 4 mm attached to the wrong groups). Please confirm 3 mm.',
      'smileDesign.midline': 'The 2 mm limit is a commonly used one, not Kokich’s. The abstract of Kokich 1999 (read) says a 4 mm maxillary midline deviation was needed before orthodontists rated it significantly less esthetic, and general dentists and lay people did not detect even 4 mm, so 2 mm is stricter than that paper. Please confirm.',
      'smileDesign.zenithDiff': 'The 1 mm limit is the app’s own; Chu 2009 is not cited for it because a right-to-left limit could not be verified there. Please confirm.',
      'smileDesign.restDisplay': 'Please confirm 2–4 mm (it depends on age and sex).',
    },
  },
});
