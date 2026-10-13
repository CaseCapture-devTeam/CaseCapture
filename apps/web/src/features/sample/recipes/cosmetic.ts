import type { SampleRecipe } from '../recipe';

/**
 * Cosmetic sample: a 29-year-old woman, stained and uneven smile, peg lateral 22, small midline diastema, worn incisal edges (night-time clenching).
 * Plan: bleaching of both arches first (in the clinic, then at home), six porcelain veneers 13 to 23 after a digital smile design and a mock-up,
 * and a night guard to protect them. No gingival surgery: the gums are healthy and the gingival display is only 2 mm.
 *
 * In this specialty the photo categories 'during' and 'final' are called Before and After (see `legacyData.ts`): the retracted views before the
 * work sit in 'during' (Before), the retracted view of the result sits in 'final' (After); the smile pair (roles) sits in 'extraoral'.
 */
const UPPER_ARCH = ['15', '14', '13', '12', '11', '21', '22', '23', '24', '25'];
const LOWER_ARCH = ['35', '34', '33', '32', '31', '41', '42', '43', '44', '45'];
const BOTH_ARCHES = [...UPPER_ARCH, ...LOWER_ARCH];
const SIX_VENEERS = ['13', '12', '11', '21', '22', '23'];

export const recipe: SampleRecipe = {
  specialty: 'cosmetic',
  caseType: 'Smile Makeover',
  patient: { name: { en: 'Sample Patient', ar: 'مريضة تجريبية' }, age: '29', gender: 'Female', cc: 'I want a brighter smile' },
  look: {
    // before: yellow-brown stain, worn uneven edges, a small midline gap; during: after bleaching with the mock-up in place; after: the veneers
    whiteness: { before: 0.2, during: 0.7, after: 0.88 },
    crowding: { before: 0.12, during: 0.05, after: 0.02 },
    spacing: { before: 0.2, during: 0.04, after: 0 },
    wear: { before: 0.35, during: 0.1, after: 0 },
    gingiva: { before: 'healthy' },
    // the night guard is worn at night only: no appliance shows in any picture
    appliance: { before: 'none' },
    face: { profile: 'straight', mandible: 'normal' },
    seed: 29,
  },
  teeth: {
    findings: {
      'discoloured.stain': BOTH_ARCHES,
      'wear.attrition': SIX_VENEERS,
      'developmental.pegShaped': ['22'],
      'malposition.diastema': ['11', '21'],
      'restoration.composite': ['12'],
    },
  },
  tools: {
    // The dentist's own tap "this treatment answers this problem" (the planning chart's `_for`): the app's usual choices for a worn or peg-shaped tooth are crowns, so the veneers
    // are linked to the four problems they treat (the wear, the peg lateral, the gap and the old filling on 12). Stains are answered by whitening without a link.
    teethPlan: { _for: { 'wear.attrition': ['veneer'], 'developmental.pegShaped': ['veneer'], 'malposition.diastema': ['veneer'], 'restoration.composite': ['veneer'] } },
    shade: {
      system: 'classical',
      target: 'BL2',
      records: [
        { id: 'sh1', teeth: ['13', '12', '11', '21', '22', '23'], shade: 'A3.5', translucency: 'medium', characterisation: { en: 'Even yellow-brown stain, darker at the necks; worn edges lose their translucency', ar: 'تصبغ أصفر بني متجانس، أغمق عند الرقبة؛ والحواف المتآكلة فقدت شفافيتها' } },
        { id: 'sh2', teeth: ['14', '15', '24', '25', '33', '34', '35', '43', '44', '45'], shade: 'A3', translucency: 'medium' },
        { id: 'sh3', teeth: ['32', '31', '41', '42'], shade: 'A2', translucency: 'low' },
      ],
      bleaching: 'none',
      bleachingNotes: { en: 'Never bleached; coffee and tea daily, no smoking', ar: 'لم يسبق التبييض؛ قهوة وشاي يوميًا، وغير مدخنة' },
    },
    smileDesign: {
      // 2 mm of gum at a full smile is within the app's 3 mm limit, so the smile line is "average": no gummy smile and no gingival surgery
      smileLine: 'average',
      gingivalDisplay: 2,
      restDisplay: 2.5,
      zenithDiff: 0.5,
      midline: 1,
      buccalCorridor: 'average',
      incisorW: 8.4,
      incisorL: 10.2,
      rule: 'golden',
      proportionNote: { en: 'Edges worn about 1 mm; 22 is 5.5 mm wide against 6.8 mm on 12; gap 11/21 is 1.5 mm', ar: 'الحواف متآكلة نحو 1 مم؛ عرض 22 هو 5.5 مم مقابل 6.8 مم في 12؛ والفراغ بين 11 و21 هو 1.5 مم' },
    },
    faceAnalysis: {
      ipLine: 'level',
      cantRelation: 'parallel',
      incisalCant: 0.5,
      midlineSide: 'left',
      upperThird: 61,
      middleThird: 62,
      lowerThird: 64,
      upperLip: 21,
      lowerLipChin: 43,
      profile: 'straight',
      convexity: 13,
      lipsRest: 'competent',
      lipMobility: 8,
      smileArc: 'flat',
      smileTeeth: 10,
    },
  },
  // The problem chips (stains, gap, wear, peg lateral, old filling) are written by the tooth chart itself, so no chip is typed here; these are the key findings a dentist would star.
  keyFindings: [
    { text: 'Discoloration', flag: true },
    { text: 'Peg lateral', flag: true },
    { text: 'Worn incisal edges' },
    { text: 'Diastema' },
  ],
  treatments: [
    { item: 'whitening.inOffice', teeth: BOTH_ARCHES, why: ['Conservative option'] },
    { item: 'whitening.home', teeth: BOTH_ARCHES, why: ['Conservative option'] },
    // veneers are planned tooth by tooth (the app offers one step per tooth for veneers: each is its own visit)
    ...SIX_VENEERS.map((t) => ({ item: 'veneer.ceramic', teeth: [t], why: ['Meets esthetic goal', 'Long-term durability'] })),
  ],
  planRows: {
    Treatment: [{ value: { en: 'Night guard', ar: 'واقي ليلي' }, why: ['Long-term durability'] }],
    Material: [{ value: 'Lithium disilicate (e.max)', why: ['Best esthetics', 'Minimal thickness'] }],
    Shade: [{ value: 'BL2', why: ['Patient wants brighter'] }],
    'Smile design': [
      { value: 'Level incisal edges', why: ['Improve symmetry'] },
      { value: 'Golden proportion', why: ['Improve symmetry', 'Youthful appearance'] },
    ],
    'Gingival management': [{ value: 'None' }],
  },
  steps: {
    'Design & mock-up': ['Photographs & analysis', 'Digital smile design', 'Mock-up try-in', 'Shade selection'],
    Preparation: ['Impression / scan', 'Temporaries'],
    'Delivery & polish': ['Try-in & shade check', 'Bonding / cementation', 'Occlusal adjustment', 'Finishing & polishing', { en: 'Deliver the night guard', ar: 'تسليم الواقي الليلي' }, 'Final photos'],
  },
  done: [
    { of: 'Photographs & analysis', daysAgo: 45 },
    { of: 'Digital smile design', daysAgo: 38 },
    { of: 'Shade selection', daysAgo: 33 },
    { of: 'whitening.inOffice', daysAgo: 30 },
    { of: 'whitening.home', daysAgo: 16 },
    { of: 'Mock-up try-in', daysAgo: 6 },
  ],
  nextVisitInDays: 7,
  photos: [
    { cat: 'extraoral', kind: 'smile', phase: 'before', name: 'Smile before.jpg', cover: true, role: 'before' },
    { cat: 'extraoral', kind: 'smile', phase: 'after', name: 'Smile after.jpg', cover: true, role: 'after' },
    { cat: 'extraoral', kind: 'profile', phase: 'before', name: 'Right profile.jpg' },
    { cat: 'intraoral', kind: 'retracted', phase: 'before', name: 'Upper front close-up.jpg', forFinding: 'i:teeth|discoloured.stain' },
    { cat: 'during', kind: 'retracted', phase: 'before', name: 'Retracted frontal before.jpg', cover: true },
    { cat: 'shade', kind: 'retracted', phase: 'during', name: 'Shade tab.jpg' },
    { cat: 'shade', kind: 'smile', phase: 'during', name: 'Mock-up in the mouth.jpg' },
    { cat: 'final', kind: 'retracted', phase: 'after', name: 'Retracted frontal after.jpg', cover: true },
  ],
};
