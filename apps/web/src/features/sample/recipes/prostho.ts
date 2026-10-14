/**
 * Prosthodontics sample: a 54-year-old woman missing the lower right first molar (46) for several years. The second molar (47) has drifted and tilted
 * mesially, the premolar (45) is sound with a small old amalgam (written as a typed chip, not charted: see the report), the opposing 16 is slightly over-erupted. She wants a fixed solution without implants
 * (budget and preference): a three-unit zirconia bridge 45 - 46 - 47, the tilt of 47 corrected by the preparation alone (crown height and bone support
 * allow it), the over-erupted 16 reshaped at the try-in.
 *
 * Agreement between the tools: Kennedy lower Class III with no modification (46 missing, 45 and 47 present, third molars not counted), upper dentate;
 * both abutments have a crown : root ratio under 2:3, mobility 0, vital, three walls, ferrule 2 mm, so both are favourable; the PDI class is II
 * (extent I, abutments II, occlusion II). Ante's law (periodontal area of 45 + 47 above that of 46) has no field in the tool, so it is written as the
 * reason of the "Abutments" plan row.
 */
import type { SampleRecipe } from '../recipe';

export const recipe: SampleRecipe = {
  specialty: 'prostho',
  caseType: 'Fixed Prosthesis',
  patient: {
    name: { en: 'Sample Patient', ar: 'مريضة تجريبية' },
    age: '54',
    gender: 'Female',
    cc: 'I want to replace a missing tooth',
  },
  look: {
    dentition: 'permanent',
    crowding: { before: 0.1 },
    whiteness: { before: 0.5 },
    gingiva: { before: 'healthy' },
    focusTooth: '46',
    molarClass: 1,
    overjet: { before: 2.5 },
    overbite: { before: 2.5 },
    seed: 46,
  },
  teeth: {
    dentition: 'permanent',
    findings: {
      // lost several years ago
      'missing.extracted': ['46'],
    },
  },
  tools: {
    shade: {
      system: 'classical',
      target: 'A3',
      records: [
        {
          id: 'r1',
          teeth: ['45', '46', '47'],
          shade: 'A3',
          stump: 'ND2',
          translucency: 'medium',
          characterisation: { en: 'Match 44 and 36: light staining in the fissures, no incisal effect needed', ar: 'مطابقة السنين 44 و36: تلوّن خفيف في الشقوق دون حاجة لتأثير قاطعي' },
        },
      ],
      bleaching: 'none',
    },
    prosthoDiagnosis: {
      kennedyUpper: { value: 'dentate', decision: 'accepted', suggested: 'dentate' },
      modsUpper: { value: '0', decision: 'accepted', suggested: '0' },
      kennedyLower: { value: 'III', decision: 'accepted', suggested: 'III' },
      modsLower: { value: '0', decision: 'accepted', suggested: '0' },
      pdiJaw: 'I',
      pdiExtent: 'I',
      pdiAbutments: 'II',
      pdiOcclusion: 'II',
      pdiClass: { value: 'II', decision: 'accepted', suggested: 'II' },
      ridgeUpper: 'I',
      ridgeLower: 'III',
      seibertUpper: 'none',
      seibertLower: 'I',
    },
    abutmentEval: {
      abutments: [
        {
          id: 'a45',
          tooth: ['45'],
          crownLength: 8.5,
          rootLength: 13.5,
          mobility: '0',
          probing: 3,
          endo: 'vital',
          remaining: 'walls3',
          ferrule: 2,
          grade: { value: 'favourable', decision: 'accepted', suggested: 'favourable' },
        },
        {
          id: 'a47',
          tooth: ['47'],
          crownLength: 7.5,
          rootLength: 13,
          mobility: '0',
          probing: 4,
          endo: 'vital',
          remaining: 'walls3',
          ferrule: 2,
          grade: { value: 'favourable', decision: 'accepted', suggested: 'favourable' },
        },
      ],
    },
  },
  problems: {
    'Missing / failing teeth': ['Single missing tooth'],
    'Occlusion & function': ['Adequate inter-arch space', { en: 'Opposing 16 slightly over-erupted', ar: 'السن المقابل 16 بازغ زيادة قليلًا' }],
    Findings: [
      { en: 'Second molar 47 tilted mesially', ar: 'الضرس الثاني 47 مائل أنسيًا' },
      { en: 'Small old amalgam on 45, otherwise sound', ar: 'حشوة ملغم قديمة صغيرة على 45، والسن سليم عدا ذلك' },
    ],
  },
  keyFindings: [
    { text: { en: '47 tilted mesially, to be corrected by the preparation', ar: '47 مائل أنسيًا ويُصحَّح بالتحضير' } },
    { text: { en: 'Abutments 45 and 47 favourable: crown to root ratio under 2:3, no mobility', ar: 'الدعامتان 45 و47 مناسبتان: نسبة التاج إلى الجذر أقل من 2:3 ولا حركة' } },
  ],
  treatments: [
    { item: 'bridgeAbutment.conventional', teeth: ['45', '47'], why: ['Sufficient support', 'Distribute load'] },
    { item: 'bridgePontic.conventional', teeth: ['46'], why: ['Replace missing teeth', 'Patient preference'] },
    { item: 'occlusalAdjust.selective', teeth: ['16'], why: [{ en: 'Over-erupted, restore the occlusal plane', ar: 'بازغ زيادة، لاستعادة مستوى الإطباق' }] },
  ],
  planRows: {
    'Prosthesis type': [{ value: '3-unit bridge', why: ['Replace missing teeth', 'Patient preference'] }],
    Abutments: [
      {
        value: 'Adjacent vital teeth',
        why: [
          'Sufficient support',
          'Distribute load',
          {
            en: "Ante's law met: the root surface of 45 and 47 together is larger than that of 46",
            ar: 'قانون Ante محقق: مساحة جذري 45 و47 معًا أكبر من مساحة جذر 46',
          },
        ],
      },
    ],
    Material: [{ value: 'Zirconia', why: ['Strength for posterior'] }],
    Shade: [{ value: 'A3', why: ['Match adjacent teeth'] }],
    Provisional: [{ value: 'Direct chairside', why: ['Protect prep'] }],
  },
  steps: {
    'Assessment & prep': ['Diagnostic wax-up', 'Shade selection', 'Tooth preparation', 'Gingival retraction'],
    'Impression & provisional': ['Final impression / scan', 'Bite registration', 'Fabricate provisional', 'Cement provisional'],
    'Try-in & cementation': ['Framework try-in', 'Bisque / esthetic try-in', 'Final cementation', 'Polish & review'],
  },
  done: [
    { of: 'Diagnostic wax-up', daysAgo: 38 },
    { of: 'Shade selection', daysAgo: 34 },
    { of: 'Tooth preparation', daysAgo: 28 },
    { of: 'Gingival retraction', daysAgo: 28 },
    { of: 'Final impression / scan', daysAgo: 28 },
    { of: 'Bite registration', daysAgo: 28 },
    { of: 'Fabricate provisional', daysAgo: 28 },
    { of: 'Cement provisional', daysAgo: 28 },
    { of: 'Framework try-in', daysAgo: 6 },
  ],
  nextVisitInDays: 7,
  photos: [
    { cat: 'extraoral', kind: 'smile', phase: 'before', name: 'Smile before.jpg', cover: true },
    { cat: 'intraoral', kind: 'occlusalLower', phase: 'before', name: 'Lower occlusal before gap at 46.jpg', cover: true, role: 'before', forFinding: 'i:teeth|missing.extracted' },
    { cat: 'intraoral', kind: 'lateralRight', phase: 'before', name: 'Right buccal gap at 46 and tilted 47.jpg' },
    { cat: 'shade', kind: 'lateralRight', phase: 'before', name: 'Shade tab next to 45 and 47.jpg' },
    { cat: 'radiograph', kind: 'periapical', phase: 'before', tooth: '46', name: 'Periapical 45 to 47 before.jpg', forFinding: 'i:teeth|missing.extracted' },
    { cat: 'radiograph', kind: 'bitewing', phase: 'before', name: 'Bitewing right molars.jpg' },
    { cat: 'intraoral', kind: 'occlusalLower', phase: 'during', name: 'Lower occlusal at the preparation visit.jpg' },
    { cat: 'radiograph', kind: 'periapical', phase: 'after', tooth: '46', name: 'Periapical 45 to 47 with the bridge.jpg' },
    { cat: 'intraoral', kind: 'occlusalLower', phase: 'after', name: 'Lower occlusal after with the bridge.jpg', cover: true, role: 'after' },
    { cat: 'final', kind: 'lateralRight', phase: 'after', name: 'Final bridge right buccal view.jpg', cover: true },
  ],
};
