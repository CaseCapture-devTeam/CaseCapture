import type { SampleRecipe } from '../recipe';

/**
 * General sample: a 41-year-old man at a routine check-up and clean. Plaque and calculus on the lower teeth with mild generalised gingivitis (BPE highest code 2), occlusal caries on 37 and
 * a distal lesion on 15 (upper right SECOND premolar), a sound old amalgam on 26, 28 (upper left third molar) congenitally missing, a normal soft-tissue screen with one benign linea alba,
 * and treated hypertension. Plan: scale and polish with hygiene instruction, composites on 37 and 15, fluoride varnish, review in 6 months, bitewings in 12 to 24 months.
 * Journey: the examination, the scale and polish, the varnish and the 37 filling are done; the 15 filling and the review are open.
 *
 * Caries risk: the app suggests HIGH when a cavity or dentine lesion is present; the dentist here chose MODERATE (two small single-surface lesions, one old filling, good protection),
 * which the form keeps as "overridden".
 */
const ALL_TEETH = ['18', '17', '16', '15', '14', '13', '12', '11', '21', '22', '23', '24', '25', '26', '27', '28', '38', '37', '36', '35', '34', '33', '32', '31', '41', '42', '43', '44', '45', '46', '47', '48'];

export const recipe: SampleRecipe = {
  specialty: 'general',
  caseType: 'New Case',
  patient: { name: { en: 'Sample Patient', ar: 'مريض تجريبي' }, age: '41', gender: 'Male', cc: "I'm here for a checkup" },
  look: {
    whiteness: { before: 0.5 },
    gingiva: { before: 'mild', after: 'healthy' },
    calculus: { before: 0.45, after: 0 },
    crowding: { before: 0.1 },
    molarClass: 1,
    focusTooth: '15',
    seed: 41,
  },
  teeth: {
    findings: {
      'caries.surface.occlusal': ['37'],
      'caries.dentine': ['37', '15'],
      'caries.surface.distal': ['15'],
      'restoration.amalgam': ['26'],
      'missing.congenital': ['28'],
      'periodontal.calculus': ['47', '46', '45', '44', '43', '42', '41', '31', '32', '33'],
    },
  },
  tools: {
    // The dentist's own tap "this treatment answers this problem" (the planning chart's `_for`): the sound amalgam and the missing wisdom tooth need no more than watching.
    teethPlan: { _for: { 'restoration.amalgam': ['observe'], 'missing.congenital': ['observe'] } },
    medicalRisk: {
      asa: 'II',
      conditions: ['hypertension'],
      allergies: { en: 'No known drug allergies', ar: 'لا توجد حساسية دوائية معروفة' },
      sys: 134,
      dia: 84,
    },
    bpeScreen: { ur: '1', ua: '1', ul: '1', lr: '2', la: '2', ll: '1' },
    cariesRisk: {
      indicators: { cavities: true },
      riskFactors: { plaque: true },
      protective: { visits: true },
      riskBand: { value: 'moderate', decision: 'overridden', suggested: 'high' },
    },
    softTissueScreen: {
      sites: ['lips', 'buccal', 'gingiva', 'tongueTop', 'tongueSides', 'floor', 'hardPalate', 'softPalate', 'retromolar', 'neck'],
      findings: ['none'],
      where: { en: 'Linea alba on both cheeks along the bite line', ar: 'خط أبيض (لينيا ألبا) على الخدين على امتداد خط العض' },
      referral: { value: 'none', decision: 'accepted', suggested: 'none' },
      notes: { en: 'Benign, bite-line friction; no action, reviewed at each visit', ar: 'حميد، ناتج عن احتكاك خط العض؛ لا يحتاج علاجًا ويُراجع في كل زيارة' },
    },
  },
  problems: {
    Findings: ['Gingivitis'],
  },
  keyFindings: [{ text: 'Caries', flag: true }, { text: 'Calculus' }, { text: 'Gingivitis' }],
  treatments: [
    { item: 'scaling.supra', teeth: ALL_TEETH, why: ['Clinical & radiographic findings'] },
    { item: 'restoration.class.i', teeth: ['37'], why: ['Restore function'] },
    { item: 'restoration.class.ii', teeth: ['15'], why: ['Restore function'] },
    { item: 'fluoride.varnish', teeth: ALL_TEETH, why: ['Prevent recurrence'] },
    { item: 'observe.sixMonths', teeth: ['26', '28'], why: ['Monitor healing'] },
  ],
  planRows: {
    Diagnosis: [{ value: 'Dental caries', why: ['Clinical & radiographic findings'] }],
    Materials: [{ value: 'Composite', why: ['Suits the case', 'Esthetics'] }],
    'Follow-up': [{ value: 'Recall in 6 months', why: ['Prevent recurrence'] }],
  },
  steps: {
    'Phase 1': ['Oral hygiene instruction'],
    'Phase 3': ['Review', { en: 'Bitewings at 12 to 24 months', ar: 'أشعة العض بعد 12 إلى 24 شهرًا' }],
  },
  done: [
    { of: 'Oral hygiene instruction', daysAgo: 14 },
    { of: 'scaling.supra', daysAgo: 14 },
    { of: 'fluoride.varnish', daysAgo: 14 },
    { of: 'restoration.class.i', daysAgo: 7, teeth: ['37'] },
  ],
  nextVisitInDays: 5,
  photos: [
    { cat: 'extraoral', kind: 'smile', phase: 'before', name: 'Face frontal.jpg', cover: true },
    { cat: 'intraoral', kind: 'retracted', phase: 'before', name: 'Retracted frontal before scale.jpg', cover: true, role: 'before', forFinding: 'i:teeth|periodontal.calculus' },
    { cat: 'final', kind: 'retracted', phase: 'after', name: 'Retracted frontal after scale.jpg', cover: true, role: 'after' },
    { cat: 'intraoral', kind: 'occlusalUpper', phase: 'before', name: 'Upper occlusal.jpg' },
    { cat: 'intraoral', kind: 'occlusalLower', phase: 'before', name: 'Lower occlusal.jpg', forFinding: 'i:teeth|caries.surface.occlusal' },
    { cat: 'opg', kind: 'pano', phase: 'before', name: 'Panoramic.jpg', cover: true },
    { cat: 'radiograph', kind: 'bitewing', phase: 'before', name: 'Bitewing right.jpg', forFinding: 'i:teeth|caries.surface.distal' },
  ],
};
