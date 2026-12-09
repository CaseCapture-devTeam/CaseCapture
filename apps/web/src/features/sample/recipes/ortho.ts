import type { SampleRecipe } from '../recipe';

/**
 * Orthodontics sample: a 14-year-old girl, Class II division 1 malocclusion on a mild Class II skeletal base (SNA 82, SNB 76.5, ANB 5.5, normal to slightly
 * high mandibular plane, FMA 28 / SN-MP 36, proclined upper incisors U1-SN 115, IMPA 100), overjet 7 mm, deep overbite 5 mm, severe crowding in both arches
 * (8 mm in each arch), the upper canines blocked out high labial (13, 23) and the lower incisors crowded. Growth is nearly finished (CS4).
 *
 * Plan: fixed appliances (MBT) after extraction of the four first premolars (14, 24, 34, 44) to relieve the crowding and retract the incisors, upper
 * anchorage reinforced with a TPA, then space closure with Class II elastics, finishing, and retention (upper Hawley + lower bonded 3-3).
 * Journey: records, bonding and the first months of levelling are done, the extractions are done, space closure and finishing are still open.
 *
 * The extraction teeth are one treatment; the bonding of the appliance (all teeth that carry brackets), the space closure of the six upper and six lower
 * anterior teeth and the lower bonded retainer are separate treatments, so each reads as its own step.
 */
const EXTRACTIONS = ['14', '24', '34', '44'];
const BONDED = ['16', '15', '13', '12', '11', '21', '22', '23', '25', '26', '36', '35', '33', '32', '31', '41', '42', '43', '45', '46'];
const ANTERIOR = ['13', '12', '11', '21', '22', '23', '33', '32', '31', '41', '42', '43'];
const LOWER_3_3 = ['33', '32', '31', '41', '42', '43'];

export const recipe: SampleRecipe = {
  specialty: 'ortho',
  caseType: 'Extraction Case',
  patient: { name: { en: 'Sample Patient', ar: 'مريضة تجريبية' }, age: '14', gender: 'Female', cc: 'My upper teeth protrude' },
  look: {
    dentition: 'permanent',
    // severe crowding and a big overjet before; braces during; aligned, overjet and overbite corrected, retainers after
    crowding: { before: 0.85, during: 0.35, after: 0.03 },
    overjet: { before: 7, during: 4.5, after: 2.5 },
    overbite: { before: 5, during: 3.5, after: 2.5 },
    gingiva: { before: 'mild', during: 'mild', after: 'healthy' },
    whiteness: { before: 0.5 },
    appliance: { before: 'none', during: 'braces', after: 'retainer' },
    molarClass: 2,
    ceph: { sna: 82, snb: 76.5, u1sn: 115, impa: 100, sngogn: 36 },
    face: { profile: 'convex', mandible: 'retrognathic' },
    seed: 14,
  },
  teeth: {
    dentition: 'permanent',
    findings: {
      'malposition.ectopic': ['13', '23'],
      'malposition.crowded': ['12', '22', '33', '32', '31', '41', '42', '43'],
      'malposition.rotated': ['12', '32'],
    },
  },
  tools: {
    ceph: {
      sna: 82,
      snb: 76.5,
      snd: 73,
      wits: 3,
      fma: 28,
      snmp: 36,
      lafh: 57,
      u1sn: 115,
      u1na: 33,
      u1naMm: 7,
      l1nb: 31,
      l1nbMm: 7,
      impa: 100,
      interincisal: 114,
      occSn: 17,
      nla: 94,
      eUpper: 0.5,
      eLower: 2,
      cvm: 'CS4',
      skeletalClass: { value: 'II', decision: 'accepted', suggested: 'II' },
    },
    orthoAnalysis: {
      molarR: 'II-half',
      molarL: 'II-half',
      canineR: 'II',
      canineL: 'II',
      overjet: 7,
      overbite: 5,
      overbitePct: 50,
      openBite: 'none',
      spee: 3.5,
      crowdingU: 8,
      crowdingL: 8,
      midlineU: 1,
      midlineUSide: 'R',
      midlineL: 2,
      midlineLSide: 'L',
      boltonAnterior: 78,
      boltonOverall: 91.8,
      habits: ['lip'],
      profile: 'convex',
    },
    caseComplexity: {
      impinging: 'no',
      openBitePts: 0,
      crossbitePts: 0,
      otherPts: 0,
    },
  },
  problems: {
    'Soft tissue': [{ en: 'Convex profile', ar: 'بروفايل محدب' }, 'Incompetent lips', 'Lip trap'],
  },
  keyFindings: [{ text: 'Class II', flag: true }, { text: 'Increased OJ', flag: true }, { text: 'Crowding', flag: true }, { text: 'Deep bite' }],
  treatments: [
    { item: 'extraction', teeth: EXTRACTIONS },
    { item: 'orthoMove.bracket', teeth: BONDED },
    { item: 'orthoMove.spaceClosure', teeth: ANTERIOR },
    { item: 'splint.retainer', teeth: LOWER_3_3 },
  ],
  planRows: {
    Appliance: [{ value: 'MBT', why: ['Best control for this malocclusion', 'Proven, predictable results'] }],
    Extractions: [{ value: 'UR4 / UL4 / LR4 / LL4', why: ['To relieve crowding', 'To reduce incisor protrusion'] }],
    Anchorage: [
      { value: 'Maximum', why: ['Maximum retraction required'] },
      { value: 'TPA reinforced', why: ['Reinforced to protect molar position'] },
    ],
    'Special procedure': [{ value: 'TPA', why: ['Reinforce anchorage'] }],
    'Additional dental TTT': [{ value: 'None' }],
    Retention: [{ value: 'Upper Hawley + lower bonded', why: ['Prevent relapse', 'Maintain the corrected positions'] }],
  },
  steps: {
    Initial: ['Records & impressions', 'Place separators', 'Fit bands', 'Levelling & alignment'],
    'In progress': ['Class II elastics', 'Torque control'],
    Finishing: ['Detailing & finishing', 'Debond', 'Deliver retainers'],
  },
  done: [
    { of: 'Records & impressions', daysAgo: 150 },
    { of: 'Place separators', daysAgo: 140 },
    { of: 'extraction', daysAgo: 135 },
    { of: 'Fit bands', daysAgo: 128 },
    { of: 'orthoMove.bracket', daysAgo: 120 },
    { of: 'Levelling & alignment', daysAgo: 45 },
  ],
  nextVisitInDays: 28,
  photos: [
    { cat: 'extraoral', kind: 'smile', phase: 'before', name: 'Smile before.jpg', cover: true, role: 'before' },
    { cat: 'extraoral', kind: 'profile', phase: 'before', name: 'Right profile before.jpg' },
    { cat: 'intraoral', kind: 'retracted', phase: 'before', name: 'Intraoral frontal before.jpg', cover: true, forFinding: 'i:teeth|malposition.ectopic' },
    { cat: 'intraoral', kind: 'lateralRight', phase: 'before', name: 'Right buccal before.jpg' },
    { cat: 'intraoral', kind: 'lateralLeft', phase: 'before', name: 'Left buccal before.jpg' },
    { cat: 'intraoral', kind: 'occlusalUpper', phase: 'before', name: 'Upper occlusal before.jpg' },
    { cat: 'intraoral', kind: 'occlusalLower', phase: 'before', name: 'Lower occlusal before.jpg' },
    { cat: 'opg', kind: 'pano', phase: 'before', name: 'Panoramic before.jpg' },
    { cat: 'ceph', kind: 'ceph', phase: 'before', name: 'Lateral ceph before.jpg' },
    { cat: 'during', kind: 'retracted', phase: 'during', name: 'Braces after four months.jpg' },
    { cat: 'final', kind: 'smile', phase: 'after', name: 'Smile after.jpg', cover: true, role: 'after' },
    { cat: 'final', kind: 'retracted', phase: 'after', name: 'Intraoral frontal after.jpg', role: 'after' },
    { cat: 'final', kind: 'occlusalUpper', phase: 'after', name: 'Upper occlusal after.jpg' },
  ],
};
