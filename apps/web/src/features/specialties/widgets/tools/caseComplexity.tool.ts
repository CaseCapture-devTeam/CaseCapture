/**
 * Case complexity (`caseComplexity`): a total in the style of the ABO Discrepancy Index, worked out from the other records of the case
 * (overjet, overbite, crowding and the molar relationship from the orthodontic analysis; ANB, SN–MP and IMPA from the cephalometric
 * analysis) plus a few points the dentist counts by hand. Written in our own words, based on the published scoring method. It is NOT an
 * official ABO score, and says so wherever the total is shown.
 *
 * Sources: ABO Discrepancy Index scoring sheet (updated 04/01/2016), https://americanboardortho.com/media/1189/discrepancy_index_scoring_system.pdf ;
 * Cangialosi et al., Am J Orthod Dentofacial Orthop 2004;125:270-8 (crowding bands).
 */
import { both, type ComputedField, type GroupNote, type L10n, type NumberField, type ReadContext, type SelectField, type WidgetSchema } from '../schema';
import { describeSections } from '../normsKit';
import { schemaTool, type ClinicalTool } from '../tool';
import { isPrimary, positionOf } from '../teeth/numbering';

export const ABO_2016 = 'ABO Discrepancy Index scoring sheet, updated 04/01/2016 (https://americanboardortho.com/media/1189/discrepancy_index_scoring_system.pdf)';
export const ABO_2004 = 'Cangialosi et al., Am J Orthod Dentofacial Orthop 2004;125:270-8 (https://www.americanboardortho.com/media/4333/discrepancyindexameasureofcasecomplexity.pdf)';

export const DI_DISCLAIMER: L10n = both(
  'Based on the ABO Discrepancy Index (not an official ABO score)',
  'مبني على مؤشر ABO للتباين Discrepancy Index (وليس درجة رسمية من ABO)',
);

/* ---------------------------------------------------------------- the points (pure, tested one by one) */

const whole = (n: number): number => Math.floor(n + 1e-9);

/**
 * Overjet. Edge to edge (0 to under 1 mm) 1 point; 1 to 3 mm none; over 3 to 5 mm 2; over 5 to 7 mm 3; over 7 to 9 mm 4; over 9 mm 5.
 * A negative overjet (anterior crossbite) is 1 point for each whole millimetre (any part counts as a whole one) for each anterior tooth
 * in crossbite; with no such teeth recorded it cannot be counted (undefined).
 */
export function overjetPoints(oj: number, anteriorCrossbiteTeeth: number): number | undefined {
  if (oj < 0) return anteriorCrossbiteTeeth > 0 ? Math.ceil(-oj - 1e-9) * anteriorCrossbiteTeeth : undefined;
  if (oj < 1) return 1;
  if (oj <= 3) return 0;
  if (oj <= 5) return 2;
  if (oj <= 7) return 3;
  if (oj <= 9) return 4;
  return 5;
}

/**
 * Overbite. Up to 3 mm none; over 3 to 5 mm 2 points; over 5 to 7 mm 3; lower incisors touching the palatal tissue (or a complete
 * overlap) 5. The sheet gives no band above 7 mm, so such a reading counts 3 unless the dentist ticks the palatal contact.
 */
export function overbitePoints(ob: number, impinging: boolean): number {
  if (impinging) return 5;
  if (ob <= 3) return 0;
  if (ob <= 5) return 2;
  return 3;
}

/** Crowding of the more crowded arch (one arch only): 1 to 3 mm 1 point; over 3 to 5 mm 2; over 5 to 7 mm 4; over 7 mm 7; under 1 mm none. */
export function crowdingPoints(crowdingU: number, crowdingL: number): number {
  const c = Math.max(crowdingU, crowdingL);
  if (c < 1) return 0;
  if (c <= 3) return 1;
  if (c <= 5) return 2;
  if (c <= 7) return 4;
  return 7;
}

/** One side of the molar relationship: Class I none; end-on (half unit) 2 points; a full Class II or III 4. */
export function molarSidePoints(cls: string | undefined): number | undefined {
  if (cls === undefined) return undefined;
  if (cls === 'I') return 0;
  if (cls === 'II-half' || cls === 'III-half') return 2;
  if (cls === 'II' || cls === 'III') return 4;
  return undefined;
}

/** ANB of 6° or more, or of -2° or less: 4 points, and 1 more for each whole degree beyond 6° (or beyond -2°). */
export function anbPoints(anb: number): number {
  if (anb >= 6) return 4 + whole(anb - 6);
  if (anb <= -2) return 4 + whole(-2 - anb);
  return 0;
}

/** SN–MP of 38° or more: 2 points and 2 more for each whole degree beyond 38°; of 26° or less: 1 point and 1 more for each whole degree below 26°. */
export function snmpPoints(snmp: number): number {
  if (snmp >= 38) return 2 + 2 * whole(snmp - 38);
  if (snmp <= 26) return 1 + whole(26 - snmp);
  return 0;
}

/** IMPA of 99° or more: 1 point and 1 more for each whole degree beyond 99°. */
export function impaPoints(impa: number): number {
  return impa >= 99 ? 1 + whole(impa - 99) : 0;
}

/** Permanent anterior teeth (incisors and canines) in the list of crossbite teeth. */
export const anteriorCrossbiteCount = (teeth: unknown): number => (Array.isArray(teeth) ? teeth.filter((t): t is string => typeof t === 'string' && !isPrimary(t) && positionOf(t) <= 3).length : 0);

/* ---------------------------------------------------------------- fields */

const ORTHO = 'orthoAnalysis';
const CEPH = 'ceph';

const component = (key: string, abbr: string, label: L10n, max: number, extra: Pick<ComputedField, 'inputs' | 'compute' | 'docRules' | 'source'>): ComputedField => ({
  kind: 'computed',
  key,
  abbr,
  label,
  min: 0,
  max,
  decimals: 0,
  from: [],
  readOnly: true,
  ...extra,
});

const OVERJET_PTS = component('ojPts', 'Overjet', both('Overjet points', 'نقاط البروز الأفقي (Overjet)'), 60, {
  source: ABO_2016,
  docRules: [
    'Edge to edge (0 to under 1 mm) 1 point; 1 to 3 mm none; over 3 to 5 mm 2; over 5 to 7 mm 3; over 7 to 9 mm 4; over 9 mm 5.',
    'Negative overjet: 1 point for each whole millimetre (a part counts as a whole one) for each anterior tooth in crossbite, taken from the crossbite teeth of the orthodontic analysis. With no anterior tooth recorded it is not counted. The sheet measures each tooth; the app uses the one overjet reading for all of them.',
  ],
  inputs: {
    overjet: { tool: ORTHO, key: 'overjet', type: 'number', label: both('Overjet (orthodontic analysis)', 'البروز الأفقي (تحليل التقويم)') },
    crossbite: { tool: ORTHO, key: 'crossbite', type: 'teeth', optional: true },
  },
  compute: (_v, x) => overjetPoints(x.overjet as number, anteriorCrossbiteCount(x.crossbite)),
});

const OVERBITE_PTS = component('obPts', 'Overbite', both('Overbite points', 'نقاط العضة العميقة (Overbite)'), 5, {
  source: ABO_2016,
  docRules: [
    'Up to 3 mm none; over 3 to 5 mm 2; over 5 to 7 mm 3; lower incisors touching the palatal tissue (or a complete overlap) 5. The sheet has no band above 7 mm: such a reading counts 3 unless the palatal contact is ticked below.',
    'An open bite is not scored here: count it in the open bite points below.',
  ],
  inputs: {
    overbite: { tool: ORTHO, key: 'overbite', type: 'number', label: both('Overbite in mm (orthodontic analysis)', 'العضة العميقة بالمم (تحليل التقويم)') },
    impinging: { key: 'impinging', type: 'choice', optional: true },
  },
  compute: (_v, x) => overbitePoints(x.overbite as number, x.impinging === 'yes'),
});

const CROWDING_PTS = component('crowdPts', 'Crowding', both('Crowding points (the more crowded arch)', 'نقاط الازدحام (القوس الأكثر ازدحاماً)'), 7, {
  source: `${ABO_2004} (the 2016 sheet shows the bands only in a picture)`,
  docRules: ['The more crowded arch only: under 1 mm none; 1 to 3 mm 1 point; over 3 to 5 mm 2; over 5 to 7 mm 4; over 7 mm 7. Needs both arches entered in the orthodontic analysis (enter 0 for an arch with none).'],
  inputs: {
    crowdingU: { tool: ORTHO, key: 'crowdingU', type: 'number', label: both('Upper crowding (orthodontic analysis)', 'ازدحام القوس العلوي (تحليل التقويم)') },
    crowdingL: { tool: ORTHO, key: 'crowdingL', type: 'number', label: both('Lower crowding (orthodontic analysis)', 'ازدحام القوس السفلي (تحليل التقويم)') },
  },
  compute: (_v, x) => crowdingPoints(x.crowdingU as number, x.crowdingL as number),
});

const OCCLUSION_PTS = component('occPts', 'Molars', both('Molar relationship points (both sides)', 'نقاط علاقة الأرحاء (الجانبان)'), 8, {
  source: ABO_2016,
  docRules: ['Per side: Class I none; end-on (half unit) 2 points; a full Class II or III 4. The sheet adds 1 point per millimetre beyond a full class, which the form cannot hold: add it to the other points.'],
  inputs: {
    molarR: { tool: ORTHO, key: 'molarR', type: 'choice', label: both('Molar relationship, right (orthodontic analysis)', 'علاقة الرحى اليمين (تحليل التقويم)') },
    molarL: { tool: ORTHO, key: 'molarL', type: 'choice', label: both('Molar relationship, left (orthodontic analysis)', 'علاقة الرحى اليسار (تحليل التقويم)') },
  },
  compute: (_v, x) => {
    const r = molarSidePoints(x.molarR as string);
    const l = molarSidePoints(x.molarL as string);
    return r === undefined || l === undefined ? undefined : r + l;
  },
});

const ANB_PTS = component('anbPts', 'ANB', both('ANB points', 'نقاط ANB'), 60, {
  source: ABO_2016,
  docRules: ['ANB of 6° or more, or of −2° or less: 4 points, plus 1 for each whole degree beyond 6° (or beyond −2°).'],
  inputs: { anb: { tool: CEPH, key: 'anb', type: 'number', fallback: 'anbTyped', label: both('ANB (cephalometric analysis, or typed below)', 'ANB (التحليل السيفالومتري، أو يُكتب أدناه)') } },
  compute: (_v, x) => anbPoints(x.anb as number),
});

const SNMP_PTS = component('snmpPts', 'SN–MP', both('SN–MP points', 'نقاط SN–MP'), 80, {
  source: ABO_2016,
  docRules: ['SN–MP of 38° or more: 2 points, plus 2 for each whole degree beyond 38°. SN–MP of 26° or less: 1 point, plus 1 for each whole degree below 26°.'],
  inputs: { snmp: { tool: CEPH, key: 'snmp', type: 'number', fallback: 'snmpTyped', label: both('SN–MP (cephalometric analysis, or typed below)', 'SN–MP (التحليل السيفالومتري، أو يُكتب أدناه)') } },
  compute: (_v, x) => snmpPoints(x.snmp as number),
});

const IMPA_PTS = component('impaPts', 'IMPA', both('IMPA points', 'نقاط IMPA'), 60, {
  source: ABO_2016,
  docRules: ['IMPA of 99° or more: 1 point, plus 1 for each whole degree beyond 99°.'],
  inputs: { impa: { tool: CEPH, key: 'impa', type: 'number', fallback: 'impaTyped', label: both('IMPA (cephalometric analysis, or typed below)', 'IMPA (التحليل السيفالومتري، أو يُكتب أدناه)') } },
  compute: (_v, x) => impaPoints(x.impa as number),
});

/** The three cephalometric values, for a specialty with no cephalometric analysis (or a case where it is empty): the dentist types them here. */
const typedAngle = (key: string, abbr: string, en: string, ar: string, min: number, max: number): NumberField => ({
  kind: 'number',
  key,
  abbr,
  label: both(en, ar),
  unit: '°',
  min,
  max,
  step: 0.5,
  decimals: 1,
  source: 'Standard record item (the same measurement as the cephalometric analysis)',
  docRules: ['Used only when the case has no value of this measurement in the cephalometric analysis (the analysis wins when it has one). The entry range is the cephalometric analysis’s own.'],
});
const ANB_TYPED = typedAngle('anbTyped', 'ANB', 'ANB, typed here (when there is no cephalometric analysis)', 'ANB، يُكتب هنا (عند عدم وجود التحليل السيفالومتري)', -15, 20);
const SNMP_TYPED = typedAngle('snmpTyped', 'SN–MP', 'SN–MP, typed here (when there is no cephalometric analysis)', 'SN–MP، يُكتب هنا (عند عدم وجود التحليل السيفالومتري)', 10, 70);
const IMPA_TYPED = typedAngle('impaTyped', 'IMPA', 'IMPA, typed here (when there is no cephalometric analysis)', 'IMPA، يُكتب هنا (عند عدم وجود التحليل السيفالومتري)', 65, 125);

const IMPINGING: SelectField = {
  kind: 'select',
  key: 'impinging',
  abbr: 'Palatal contact',
  label: both('Lower incisors touch the palatal tissue, or the overlap is complete (100 %)', 'القواطع السفلية تلامس أنسجة الحنك أو التغطية كاملة (100%)'),
  source: ABO_2016,
  options: [
    { value: 'no', label: both('No', 'لا') },
    { value: 'yes', label: both('Yes: counts 5 points for the overbite', 'نعم: تُحسب 5 نقاط للعضة العميقة') },
  ],
};

const typedPoints = (key: string, abbr: string, en: string, ar: string, rule: string): NumberField => ({
  kind: 'number',
  key,
  abbr,
  label: both(en, ar),
  unit: 'pts',
  min: 0,
  max: 60,
  step: 1,
  decimals: 0,
  source: ABO_2016,
  docRules: [rule],
});

const OPEN_BITE_PTS = typedPoints(
  'openBitePts',
  'Open bite',
  'Open bite points counted by you',
  'نقاط العضة المفتوحة التي تحسبها أنت',
  'Anterior: 1 point for each tooth edge to edge, and 1 point per millimetre for each tooth in open bite. Lateral: 2 points per millimetre for each upper posterior tooth (first premolar to second molar) in open bite. The app has no tooth-by-tooth open bite, so the dentist counts it.',
);
const CROSSBITE_PTS = typedPoints(
  'crossbitePts',
  'Crossbite',
  'Posterior crossbite points counted by you',
  'نقاط العضة المتقاطعة الخلفية التي تحسبها أنت',
  'Lingual crossbite: 1 point for each upper posterior tooth; buccal crossbite: 2 points for each. The app does not tell the two kinds apart, so the dentist counts it.',
);
const OTHER_PTS = typedPoints(
  'otherPts',
  'Other',
  'Other points counted by you',
  'نقاط أخرى تحسبها أنت',
  'The sheet’s “other” list: missing teeth (1 point each, 2 if congenital), supernumerary teeth 1, impacted teeth 2, ankylosis 2, odd tooth shape or size 2, transposition 2, midline difference of 3 mm or more 2, generalized spacing 2, a gap of 2 mm or more between the upper central incisors 2 (the sheet reads “≥ 2.0 mm”), skeletal asymmetry treated without surgery 3.',
);

const COUNTED: ComputedField = {
  kind: 'computed',
  key: 'counted',
  abbr: 'Counted',
  label: both('Parts counted, of the parts available (of 7)', 'الأجزاء المحسوبة، من الأجزاء المتاحة (من 7)'),
  min: 0,
  max: 7,
  decimals: 0,
  from: [],
  readOnly: true,
  docRules: ['How many of overjet, overbite, crowding, molar relationship, ANB, SN–MP and IMPA could be counted, from the other records or from the values typed here (ANB, SN–MP and IMPA). It is a count of the parts available, not a promise that all seven are there: a part whose record is missing is named under it and is not counted.'],
  inputs: Object.fromEntries(['ojPts', 'obPts', 'crowdPts', 'occPts', 'anbPts', 'snmpPts', 'impaPts'].map((k) => [k, { key: k, type: 'number' as const, optional: true }])),
  compute: (_v, x) => Object.values(x).filter((v) => typeof v === 'number').length,
};

const TOTAL: ComputedField = {
  kind: 'computed',
  key: 'total',
  abbr: 'DI-style total',
  label: both('Total points — based on the ABO Discrepancy Index (not an official ABO score)', 'مجموع النقاط — مبني على مؤشر ABO للتباين (وليس درجة رسمية من ABO)'),
  unit: 'pts',
  min: 0,
  max: 300,
  decimals: 0,
  headline: false,
  from: [],
  readOnly: true,
  source: ABO_2016,
  docRules: ['Sum of the parts that could be worked out plus the points counted by hand. A missing part is simply not counted, so read the total together with “parts worked out”. The index has no official bands, so none are used.'],
  inputs: Object.fromEntries(
    ['ojPts', 'obPts', 'crowdPts', 'occPts', 'anbPts', 'snmpPts', 'impaPts', 'openBitePts', 'crossbitePts', 'otherPts'].map((k) => [k, { key: k, type: 'number' as const, optional: true }]),
  ),
  compute: (_v, x) => {
    const parts = Object.values(x).filter((v): v is number => typeof v === 'number');
    return parts.length ? parts.reduce((a, b) => a + b, 0) : undefined;
  },
};

export const COMPLEXITY_SECTIONS = [
  { id: 'auto', scoreSum: true, title: both('Worked out from the other records', 'محسوب من السجلات الأخرى'), fields: [OVERJET_PTS, OVERBITE_PTS, CROWDING_PTS, OCCLUSION_PTS, ANB_PTS, SNMP_PTS, IMPA_PTS] },
  { id: 'entered', scoreSum: true, title: both('Counted by the dentist', 'يحسبها الطبيب'), fields: [IMPINGING, OPEN_BITE_PTS, CROSSBITE_PTS, OTHER_PTS] },
  { id: 'cephTyped', title: both('Cephalometric values typed here (when there is no cephalometric analysis)', 'قيم سيفالومترية تُكتب هنا (عند عدم وجود التحليل السيفالومتري)'), fields: [ANB_TYPED, SNMP_TYPED, IMPA_TYPED] },
  { id: 'total', title: both('Total', 'المجموع'), fields: [COUNTED, TOTAL] },
] as const;

/** Quiet prompts about what the other records are missing so that a part can be counted. */
export function complexityReview(_data: Record<string, unknown>, ctx?: ReadContext): readonly GroupNote[] {
  const read = ctx?.external;
  const oj = read?.(ORTHO, 'overjet');
  if (typeof oj === 'number' && oj < 0 && anteriorCrossbiteCount(read?.(ORTHO, 'crossbite')) === 0) {
    return [
      {
        key: 'noCrossbiteTeeth',
        tone: 'info',
        text: both(
          'The overjet is negative: choose the anterior teeth in crossbite in the orthodontic analysis so the overjet points can be counted (1 point per millimetre per tooth).',
          'البروز الأفقي سالب: اختر الأسنان الأمامية المتقاطعة في تحليل التقويم لتُحسب نقاط البروز (نقطة لكل مم لكل سن).',
        ),
      },
    ];
  }
  return [];
}

export const COMPLEXITY_SCHEMA: WidgetSchema = {
  id: 'caseComplexity',
  version: 1,
  title: both('Case complexity (based on the ABO Discrepancy Index)', 'تعقيد الحالة (مبني على مؤشر ABO للتباين)'),
  slideTitle: both('Case complexity (based on the ABO Discrepancy Index)', 'تعقيد الحالة (مبني على مؤشر ABO للتباين)'),
  standard: both(
    'Based on the ABO Discrepancy Index (not an official ABO score), in our own words. Overjet, overbite, crowding and molar relationship come from the orthodontic analysis; ANB, SN–MP and IMPA from the cephalometric analysis.',
    'مبني على مؤشر ABO للتباين (وليس درجة رسمية من ABO) وبصياغتنا. البروز والعضة والازدحام وعلاقة الأرحاء من تحليل التقويم؛ وANB وSN–MP وIMPA من التحليل السيفالومتري.',
  ),
  sections: COMPLEXITY_SECTIONS,
  review: complexityReview,
};

const built: ClinicalTool = schemaTool({
  schema: COMPLEXITY_SCHEMA,
  norms: {
    title: 'Case complexity (`caseComplexity`)',
    order: 25,
    intro: 'Case complexity is **based on the ABO Discrepancy Index (not an official ABO score)**: our own wording of the published scoring method, with the source cited on each row.',
    rows: describeSections('caseComplexity', COMPLEXITY_SECTIONS),
    confirm: [
      { item: 'Which version of the ABO sheet', question: 'Points follow the 2016 ABO sheet (ANB 6° or more, SN–MP 38° or more, IMPA 99° or more). The 2004 article used other limits (ANB 5.5°, SN–GoGn 37°, IMPA 98°). The 2016 crowding bands are only in a picture, so the 2004 article’s bands are used (1–3 mm 1 point; over 3 to 5 mm 2; over 5 to 7 mm 4; over 7 mm 7). Agree?' },
      { item: 'Overjet 1 to 3 mm counts nothing', question: 'The sheet counts overjet from 1 to 3 mm as normal, while the orthodontic analysis calls up to 3.5 mm normal (IOTN). Keep both?' },
      { item: 'Overbite above 7 mm', question: 'The sheet gives no band above 7 mm. The app counts 3 points for such a reading unless “palatal contact” is ticked (5 points). Agree?' },
      { item: 'Negative overjet', question: 'The sheet scores each tooth in crossbite on its own. The app uses the one overjet reading for every anterior tooth listed as crossbite. Agree?' },
      { item: 'Molar relationship', question: 'The app’s “half unit” counts as end-on (2 points) and “Class II / III” as a full class (4 points). The extra point per millimetre beyond a full class is not in the form. Agree?' },
      { item: 'Parts the dentist counts', question: 'Open bite, posterior crossbite and the “other” list (missing, impacted, supernumerary teeth, midline, spacing, transposition, asymmetry) are typed in by the dentist, because the records do not hold them tooth by tooth. Agree?' },
      { item: 'Wording', question: 'The total always carries the words “based on the ABO Discrepancy Index (not an official ABO score)”. Is that enough credit for ABO?' },
    ],
    notes: {
      total: 'No bands are used: the ABO index has no official complexity categories for a single total.',
      counted: 'A part whose record is missing is named under it and left out of the total.',
    },
  },
});

export const tool: ClinicalTool = built;

// (The slide and the web card appear only once the dentist has entered something here: that is the rule of every schema tool, see schemaTool.)
