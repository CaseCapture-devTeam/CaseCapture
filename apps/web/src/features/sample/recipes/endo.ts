/**
 * Endodontics sample: a 38-year-old man with ten days of lingering cold pain and pain without a stimulus on the lower right first molar (46).
 * The tooth has deep distal caries under an old failing filling. Everything agrees on ONE diagnosis:
 *   pulpal: symptomatic irreversible pulpitis   (cold test lingering, pain without a stimulus, electric test still responds, control tooth 36 normal)
 *   apical: symptomatic apical periodontitis    (tender to percussion and to biting, widened PDL on the film = PAI 2, no swelling, no sinus tract)
 * (the "small periapical radiolucency" story was NOT chosen: the pre-op film shows a widened ligament space only.)
 * Plan: root canal treatment of 46 in two visits (calcium hydroxide between the visits because of the tenderness and the pain), core build-up, zirconia crown.
 * Canals of a lower first molar: four, MB and ML (about 20 mm) and DB and DL (about 19 mm), rotary shaping with 25/.06 mesially and 35/.04 distally, warm vertical
 * obturation with a resin sealer.
 * Medical: healthy except a penicillin allergy; no swelling or fever, so no antibiotic is needed (clindamycin only if one became necessary).
 * Journey: visit 1 (access, canals, working length, shaping, calcium hydroxide) and visit 2 (master cone, obturation, post-op film) done; core build-up and crown still open.
 */
import type { SampleRecipe } from '../recipe';

export const recipe: SampleRecipe = {
  specialty: 'endo',
  caseType: 'Root Canal Treatment',
  patient: {
    name: { en: 'Sample Patient', ar: 'مريض تجريبي' },
    age: '38',
    gender: 'Male',
    cc: 'My tooth hurts with hot and cold',
  },
  look: {
    dentition: 'permanent',
    crowding: { before: 0.1 },
    whiteness: { before: 0.5 },
    gingiva: { before: 'healthy' },
    focusTooth: '46',
    molarClass: 1,
    seed: 46,
  },
  teeth: {
    dentition: 'permanent',
    findings: {
      'caries.deep': ['46'],
      'restoration.defective': ['46'],
    },
  },
  tools: {
    canals: {
      teeth: [
        {
          id: 't46',
          tooth: ['46'],
          controlTooth: ['36'],
          controlResponse: 'normal',
          spontaneous: 'yes',
          coldTest: 'lingering',
          eptTest: 'normal',
          percussion: 'tender',
          palpation: 'normal',
          biteTest: 'painful',
          softTissue: 'none',
          probing: 3,
          mobility: '0',
          paiPre: '2',
          pulpalDx: { value: 'sip', decision: 'accepted', suggested: 'sip' },
          periapicalDx: { value: 'sap', decision: 'accepted', suggested: 'sap' },
          rubberDam: 'yes',
          visits: 2,
          restoration: 'crown',
          recall: '6m',
          canals: [
            { id: 'c1', name: 'MB', refPoint: 'Mesiobuccal cusp tip', wl: 20.5, maf: 25, taper: '06', system: 'Vortex Blue', irrigation: ['naocl', 'edta', 'activation'], medicament: 'caoh', obturation: 'warm', sealer: 'AH Plus' },
            { id: 'c2', name: 'ML', refPoint: 'Mesiobuccal cusp tip', wl: 20, maf: 25, taper: '06', system: 'Vortex Blue', irrigation: ['naocl', 'edta', 'activation'], medicament: 'caoh', obturation: 'warm', sealer: 'AH Plus' },
            { id: 'c3', name: 'DB', refPoint: 'Mesiobuccal cusp tip', wl: 19.5, maf: 35, taper: '04', system: 'Vortex Blue', irrigation: ['naocl', 'edta', 'activation'], medicament: 'caoh', obturation: 'warm', sealer: 'AH Plus' },
            { id: 'c4', name: 'DL', refPoint: 'Mesiobuccal cusp tip', wl: 19.5, maf: 35, taper: '04', system: 'Vortex Blue', irrigation: ['naocl', 'edta', 'activation'], medicament: 'caoh', obturation: 'warm', sealer: 'AH Plus' },
          ],
        },
      ],
    },
    medicalRisk: {
      asa: 'I',
      allergies: { en: 'Penicillin (skin rash)', ar: 'البنسلين (طفح جلدي)' },
    },
  },
  problems: {
    'Clinical / Radiographic': ['Widened PDL'],
  },
  keyFindings: [
    { text: 'Tender to percussion', flag: true },
    { text: { en: 'Lingering cold pain and pain without a stimulus', ar: 'ألم ممتد مع البرودة وألم تلقائي' }, flag: true },
    { text: { en: 'Penicillin allergy: no antibiotic needed now (no swelling or fever)', ar: 'حساسية من البنسلين: لا حاجة لمضاد حيوي الآن (لا تورم ولا حمى)' } },
  ],
  treatments: [
    { item: 'rct.multiVisit', teeth: ['46'], why: ['Confirmed by pulp testing', 'Symptomatic on percussion'] },
    { item: 'restoration.coreBuildUp', teeth: ['46'], why: ['Structurally compromised tooth'] },
    { item: 'crown.zirconia', teeth: ['46'], why: ['Cuspal protection needed', 'Restore function & seal'] },
  ],
  planRows: {
    Diagnosis: [{ value: 'Irreversible pulpitis', why: ['Confirmed by pulp testing', 'Symptomatic on percussion'] }],
    Technique: [{ value: 'Rotary NiTi' }],
    'Irrigation protocol': [
      { value: 'NaOCl + EDTA', why: ['Maximize disinfection', 'Remove smear layer'] },
      { value: 'Ultrasonic activation', why: ['Maximize disinfection'] },
    ],
  },
  steps: {
    'Access & disinfection': ['Local anesthesia', 'Rubber dam isolation', 'Access cavity', 'Locate canals', 'Working length (apex locator)', 'Confirmatory radiograph'],
    'Cleaning & shaping': ['Establish glide path', 'Rotary NiTi shaping', 'NaOCl irrigation', 'EDTA', 'Ca(OH)₂ medicament'],
    'Obturation & restore': ['Master cone fit', 'Warm vertical / lateral obturation', 'Post-op radiograph'],
  },
  // visit 1 about two weeks ago (access to medicament), visit 2 a week later (obturation); the core build-up and the crown are still to do
  done: [
    { of: 'Local anesthesia', daysAgo: 16 },
    { of: 'Rubber dam isolation', daysAgo: 16 },
    { of: 'Access cavity', daysAgo: 16 },
    { of: 'Locate canals', daysAgo: 16 },
    { of: 'Working length (apex locator)', daysAgo: 16 },
    { of: 'Confirmatory radiograph', daysAgo: 16 },
    { of: 'Establish glide path', daysAgo: 16 },
    { of: 'Rotary NiTi shaping', daysAgo: 16 },
    { of: 'NaOCl irrigation', daysAgo: 16 },
    { of: 'EDTA', daysAgo: 16 },
    { of: 'Ca(OH)₂ medicament', daysAgo: 16 },
    { of: 'Master cone fit', daysAgo: 9 },
    { of: 'Warm vertical / lateral obturation', daysAgo: 9 },
    { of: 'Post-op radiograph', daysAgo: 9 },
    { of: 'rct.multiVisit', daysAgo: 9 },
  ],
  nextVisitInDays: 5,
  photos: [
    { cat: 'intraoral', kind: 'lateralRight', phase: 'before', name: 'Clinical view 46 before.jpg', cover: true, forFinding: 'i:teeth|caries.deep' },
    { cat: 'intraoral', kind: 'occlusalLower', phase: 'before', name: 'Lower occlusal view before.jpg' },
    { cat: 'preop', kind: 'bitewing', phase: 'before', name: 'Pre-op bitewing right.jpg' },
    { cat: 'preop', kind: 'periapical', phase: 'before', tooth: '46', name: 'Pre-op PA 46.jpg', cover: true, role: 'before', forFinding: 'c:widened pdl' },
    { cat: 'worklen', kind: 'periapical', phase: 'before', tooth: '46', name: 'Working length film 46.jpg' },
    { cat: 'postop', kind: 'periapical', phase: 'during', tooth: '46', name: 'Post-op PA 46.jpg', cover: true, role: 'after' },
    { cat: 'final', kind: 'lateralRight', phase: 'after', name: 'Final crown 46 clinical view.jpg', cover: true },
    { cat: 'final', kind: 'occlusalLower', phase: 'after', name: 'Final crown 46 occlusal view.jpg' },
  ],
};
