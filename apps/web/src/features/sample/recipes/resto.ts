import type { SampleRecipe } from '../recipe';

/**
 * Restorative sample: a 35-year-old man, no pain, found on routine bitewings. Mesio-occlusal caries on 16 (middle third of dentine), a distal lesion on 25 that reaches the inner
 * third of dentine, a cervical (class V) lesion on the lower left canine 33 with a little recession, and an old amalgam on 46 with recurrent caries at its margin.
 * Plan: direct composite on 16 and 25 (class II, liner on 25), glass ionomer on 33, replace the amalgam on 46 with composite, fluoride varnish and diet advice, bitewings in 12 months.
 * Journey: examination, bitewings, shade and fluoride done; 16 and 25 filled; 33 and 46 still to do.
 *
 * Caries risk: the app's own rule says any visible cavity or dentine lesion is a sign of active decay and so HIGH risk (CAMBRA), so the sample reads HIGH, with the snacking and
 * the exposed root as the habits behind it, and fluoride toothpaste and regular visits as the protection.
 */
const ALL_PERMANENT = ['18', '17', '16', '15', '14', '13', '12', '11', '21', '22', '23', '24', '25', '26', '27', '28', '38', '37', '36', '35', '34', '33', '32', '31', '41', '42', '43', '44', '45', '46', '47', '48'];

export const recipe: SampleRecipe = {
  specialty: 'resto',
  caseType: 'Direct Restoration',
  patient: { name: { en: 'Sample Patient', ar: 'مريض تجريبي' }, age: '35', gender: 'Male', cc: 'Food traps between my teeth' },
  look: {
    whiteness: { before: 0.5 },
    gingiva: { before: 'healthy' },
    calculus: { before: 0.05 },
    crowding: { before: 0.05 },
    molarClass: 1,
    focusTooth: '16',
    seed: 35,
  },
  teeth: {
    findings: {
      'caries.surface.mesial': ['16'],
      'caries.surface.occlusal': ['16'],
      'caries.surface.distal': ['25'],
      'caries.deep': ['25'],
      'caries.surface.cervical': ['33'],
      'recession.class1': ['33'],
      'restoration.amalgam': ['46'],
      'restoration.defective': ['46'],
      'caries.secondary': ['46'],
    },
  },
  tools: {
    // The dentist's own tap "this treatment answers this problem" (the planning chart's `_for`). On 33 the glass ionomer restores the cervical lesion and covers the little recession;
    // on 46 the new composite answers the old amalgam, its leaking margin and the recurrent caries. (A link claims the treatment for those problems on that tooth, so each problem there is linked.)
    teethPlan: { _for: { 'caries.surface.cervical': ['restoration'], 'recession.class1': ['restoration'], 'restoration.amalgam': ['restoration'], 'restoration.defective': ['restoration'], 'caries.secondary': ['restoration'] } },
    shade: {
      system: 'classical',
      target: 'A2',
      records: [
        { id: 'sh1', teeth: ['16', '25', '46'], shade: 'A2', translucency: 'medium' },
        { id: 'sh2', teeth: ['33'], shade: 'A3', translucency: 'low', characterisation: { en: 'Cervical dentine is darker than the crown', ar: 'عاج الرقبة أغمق من التاج' } },
      ],
      bleaching: 'none',
    },
    cariesRecord: {
      teeth: [
        { id: 'c16', tooth: ['16'], surfaces: ['M', 'O'], icdas: '4', activity: 'active', depth: 'D2', pulp: 'normal', management: 'restore', material: 'composite' },
        { id: 'c25', tooth: ['25'], surfaces: ['D'], icdas: '4', activity: 'active', depth: 'D3', pulp: 'normal', management: 'restore', material: 'composite' },
        { id: 'c33', tooth: ['33'], surfaces: ['B'], icdas: '5', activity: 'active', pulp: 'normal', management: 'restore', material: 'rmgic' },
        { id: 'c46', tooth: ['46'], surfaces: ['O', 'D'], icdas: '4', activity: 'active', depth: 'D2', pulp: 'normal', management: 'restore', material: 'composite' },
      ],
    },
    cariesRisk: {
      indicators: { cavities: true },
      riskFactors: { sugar: true, exposedRoots: true },
      protective: { toothpaste: true, visits: true },
      riskBand: { value: 'high', decision: 'accepted', suggested: 'high' },
    },
  },
  problems: {
    'Clinical findings': ['Marginal breakdown'],
  },
  treatments: [
    { item: 'restoration.class.ii', teeth: ['16'], why: ['Extent of lesion', 'Load-bearing area'] },
    { item: 'restoration.class.ii', teeth: ['25'], why: ['Extent of lesion', 'Longevity'] },
    { item: 'restoration.gic', teeth: ['33'], why: ['Extent of lesion'] },
    { item: 'restoration.replace', teeth: ['46'], why: ['Load-bearing area', 'Longevity'] },
    { item: 'fluoride.varnish', teeth: ALL_PERMANENT, why: [{ en: 'High caries risk', ar: 'خطر تسوس مرتفع' }] },
  ],
  planRows: {
    'Restoration type': [
      { value: 'Direct composite', why: ['Extent of lesion', 'Longevity'] },
      { value: 'GIC', why: ['Extent of lesion'] },
    ],
    Material: [
      { value: 'Nanohybrid composite', why: ['Strength', 'Esthetics'] },
      { value: 'RMGIC', why: ['Fluoride release'] },
    ],
    'Liner / base': [{ value: 'RMGIC liner', why: ['Deep lesion near pulp', 'Pulp protection'] }],
    Isolation: [{ value: 'Rubber dam', why: ['Moisture control', 'Bonding quality'] }],
  },
  steps: {
    Diagnosis: ['Caries detection', 'Bitewing assessment', 'Shade selection'],
    'Finishing & review': ['Occlusal check', 'Contact & floss check', { en: 'Diet advice: fewer sugar snacks', ar: 'نصائح غذائية: تقليل الوجبات الخفيفة السكرية' }, 'Recall', { en: 'Bitewings at 12 months', ar: 'أشعة العض بعد 12 شهرًا' }],
  },
  done: [
    { of: 'Caries detection', daysAgo: 35 },
    { of: 'Bitewing assessment', daysAgo: 35 },
    { of: 'Shade selection', daysAgo: 28 },
    { of: 'fluoride.varnish', daysAgo: 28 },
    { of: 'restoration.class.ii', daysAgo: 14, teeth: ['16'] },
    { of: 'restoration.class.ii', daysAgo: 7, teeth: ['25'] },
  ],
  nextVisitInDays: 6,
  photos: [
    { cat: 'radiograph', kind: 'bitewing', phase: 'before', name: 'Bitewing before.jpg', cover: true, role: 'before' },
    { cat: 'radiograph', kind: 'bitewing', phase: 'after', name: 'Bitewing after.jpg', cover: true, role: 'after' },
    { cat: 'radiograph', kind: 'periapical', phase: 'before', name: 'Periapical 25.jpg', tooth: '25', forFinding: 'i:teeth|caries.deep' },
    { cat: 'intraoral', kind: 'occlusalUpper', phase: 'before', name: 'Upper occlusal before.jpg', cover: true, forFinding: 'i:teeth|caries.surface.mesial' },
    { cat: 'intraoral', kind: 'occlusalLower', phase: 'before', name: 'Lower occlusal before.jpg', forFinding: 'i:teeth|caries.secondary' },
    { cat: 'intraoral', kind: 'lateralLeft', phase: 'before', name: 'Left buccal before.jpg', forFinding: 'i:teeth|caries.surface.cervical' },
    { cat: 'shade', kind: 'lateralRight', phase: 'during', name: 'Shade tab.jpg' },
    { cat: 'final', kind: 'occlusalUpper', phase: 'after', name: 'Upper occlusal after.jpg', cover: true },
    { cat: 'final', kind: 'lateralLeft', phase: 'after', name: 'Left buccal after.jpg' },
  ],
};
