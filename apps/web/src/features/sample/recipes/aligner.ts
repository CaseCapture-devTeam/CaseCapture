import type { SampleRecipe } from '../recipe';

/**
 * Clear aligners sample: a 27-year-old woman who had braces as a teenager and did not keep wearing her retainer. Relapse: mild lower anterior crowding
 * (4 mm), mild upper anterior crowding (2.5 mm) and a rotated upper left lateral incisor (22). Class I molars and canines, overjet 3 mm, overbite 3 mm,
 * no extractions, healthy gums.
 *
 * Plan: clear aligners (14 upper, 12 lower, changed every 7 days, 22 hours a day) with attachments on 22, 23, 13, 33 and 43, interproximal reduction of
 * 1.5 mm in the lower and 0.9 mm in the upper anterior segment (the rest of the space comes from slight labial advancement), no elastics, one refinement kept
 * in reserve for the rotation of 22; retention with a fixed lingual retainer plus Vivera / Essix. Journey: scan and ClinCheck approval are done, attachments
 * are bonded and the first aligners are in; the mid-course review and the refinement / retention stage are still open.
 *
 * The case has no ceph, so the orthodontic analysis rows that normally fill themselves from the cephalogram are chosen by hand, and the three angles of
 * the complexity record (ANB, SN-MP, IMPA) are typed there.
 */
const IPR_TEETH = ['12', '11', '21', '22', '23', '33', '32', '31', '41', '42', '43'];
const ATTACHED = ['13', '22', '23', '33', '43'];

export const recipe: SampleRecipe = {
  specialty: 'aligner',
  caseType: 'Relapse retreatment',
  patient: { name: { en: 'Sample Patient', ar: 'مريضة تجريبية' }, age: '27', gender: 'Female', cc: 'My teeth shifted after braces' },
  look: {
    dentition: 'permanent',
    crowding: { before: 0.4, during: 0.2, after: 0.03 },
    overjet: { before: 3 },
    overbite: { before: 3 },
    gingiva: { before: 'healthy' },
    whiteness: { before: 0.55 },
    appliance: { before: 'none', during: 'aligner', after: 'retainer' },
    molarClass: 1,
    face: { profile: 'straight', mandible: 'normal' },
    seed: 27,
  },
  teeth: {
    dentition: 'permanent',
    findings: {
      'malposition.rotated': ['22'],
      'malposition.crowded': ['12', '21', '33', '32', '31', '41', '42', '43'],
    },
  },
  tools: {
    orthoAnalysis: {
      skeletalClass: 'I',
      verticalPattern: 'average',
      upperIncisors: 'normal',
      lowerIncisors: 'normal',
      lips: 'normal',
      profile: 'straight',
      molarR: 'I',
      molarL: 'I',
      canineR: 'I',
      canineL: 'I',
      overjet: 3,
      overbite: 3,
      overbitePct: 30,
      openBite: 'none',
      spee: 1.5,
      crowdingU: 2.5,
      crowdingL: 4,
      midlineU: 0.5,
      midlineUSide: 'R',
      midlineL: 1,
      midlineLSide: 'L',
      boltonAnterior: 77.5,
      boltonOverall: 91.5,
    },
    alignerPlan: {
      arches: 'both',
      upperAligners: 14,
      lowerAligners: 12,
      daysPerAligner: 7,
      hoursPerDay: 22,
      attachments: ATTACHED,
      attachmentNote: { en: 'Optimised rotation attachment on 22; conventional rectangular attachments on 13, 23, 33 and 43 for tracking and anchorage', ar: 'مرفق محسّن لتدوير 22؛ ومرفقات مستطيلة تقليدية على 13 و23 و33 و43 لتحسين التتبع والتثبيت' },
      auxNote: { en: 'No elastics needed: Class I molars and canines, overjet and overbite already normal', ar: 'لا حاجة إلى مطاطات: الأرحاء والأنياب Class I والبروز والعضة طبيعيان أصلاً' },
      ipr: [
        { id: 'i1', teeth: ['33', '32'], amount: 0.3, stage: 3 },
        { id: 'i2', teeth: ['32', '31'], amount: 0.3, stage: 3 },
        { id: 'i3', teeth: ['41', '42'], amount: 0.3, stage: 3 },
        { id: 'i4', teeth: ['42', '43'], amount: 0.3, stage: 3 },
        { id: 'i5', teeth: ['31', '41'], amount: 0.3, stage: 3 },
        { id: 'i6', teeth: ['12', '11'], amount: 0.3, stage: 5 },
        { id: 'i7', teeth: ['21', '22'], amount: 0.3, stage: 5 },
        { id: 'i8', teeth: ['22', '23'], amount: 0.3, stage: 5 },
      ],
      refinements: [{ id: 'r1', reason: ['rotation', 'gaps'], aligners: 6, note: { en: 'Kept in reserve if the rotation of 22 lags behind the plan', ar: 'محجوزة احتياطاً إذا تأخر تدوير 22 عن الخطة' } }],
    },
    caseComplexity: {
      impinging: 'no',
      openBitePts: 0,
      crossbitePts: 0,
      otherPts: 0,
      anbTyped: 2.5,
      snmpTyped: 31,
      impaTyped: 94,
    },
  },
  problems: {
    Skeletal: [{ en: 'Class I', ar: 'الصنف الأول Class I' }, 'Normal vertical'],
  },
  keyFindings: [{ text: 'Crowding', flag: true }, { text: 'Rotations', flag: true }],
  treatments: [
    { item: 'orthoMove.derotation', teeth: ['22'] },
    { item: 'orthoMove.attachment', teeth: ATTACHED },
    { item: 'orthoMove.ipr', teeth: IPR_TEETH },
  ],
  planRows: {
    System: [{ value: 'Invisalign', why: ['Predictable movements'] }],
    'Number of aligners': [{ value: 'Up to 14', why: ['Complexity of movement'] }],
    Auxiliaries: [
      { value: 'Attachments', why: ['Improve tracking'] },
      { value: 'IPR', why: ['Create space'] },
    ],
    Retention: [{ value: 'Both', why: ['Prevent relapse'] }],
  },
  steps: {
    'Records & planning': ['Intraoral scan', 'Photos', 'Radiographs', 'ClinCheck / setup review', 'Consent'],
    'Active treatment': ['Aligner change every 7 days', 'Mid-course review'],
    'Refinement & retention': ['Refinement scan', 'Additional aligners', 'Remove attachments', 'Retainers delivered'],
  },
  done: [
    { of: 'Photos', daysAgo: 75 },
    { of: 'Radiographs', daysAgo: 75 },
    { of: 'Intraoral scan', daysAgo: 74 },
    { of: 'ClinCheck / setup review', daysAgo: 60 },
    { of: 'Consent', daysAgo: 60 },
    { of: 'orthoMove.attachment', daysAgo: 38 },
    { of: 'orthoMove.ipr', daysAgo: 5 },
    { of: 'Aligner change every 7 days', daysAgo: 38 },
  ],
  nextVisitInDays: 14,
  photos: [
    { cat: 'extraoral', kind: 'smile', phase: 'before', name: 'Smile before.jpg', cover: true, role: 'before' },
    { cat: 'intraoral', kind: 'retracted', phase: 'before', name: 'Retracted frontal before.jpg', role: 'before', forFinding: 'i:teeth|malposition.rotated' },
    { cat: 'intraoral', kind: 'occlusalUpper', phase: 'before', name: 'Upper occlusal before.jpg' },
    { cat: 'intraoral', kind: 'occlusalLower', phase: 'before', name: 'Lower occlusal before.jpg' },
    { cat: 'opg', kind: 'pano', phase: 'before', name: 'Panoramic before.jpg' },
    { cat: 'setup', kind: 'occlusalUpper', phase: 'after', name: 'Digital setup upper.jpg' },
    { cat: 'setup', kind: 'occlusalLower', phase: 'after', name: 'Digital setup lower.jpg' },
    { cat: 'during', kind: 'retracted', phase: 'during', name: 'Progress at aligner 6.jpg', cover: true },
    { cat: 'final', kind: 'smile', phase: 'after', name: 'Smile after.jpg', cover: true, role: 'after' },
    { cat: 'final', kind: 'retracted', phase: 'after', name: 'Retracted frontal after.jpg', role: 'after' },
    { cat: 'final', kind: 'occlusalUpper', phase: 'after', name: 'Upper occlusal after.jpg' },
    { cat: 'final', kind: 'occlusalLower', phase: 'after', name: 'Lower occlusal after.jpg' },
  ],
};
