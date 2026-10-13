import type { SampleRecipe } from '../recipe';

/**
 * TMD sample: a 34-year-old woman with six months of a clicking, painful right jaw (pain felt in the jaw, temple and in front of the ear), morning headaches,
 * a tight jaw on waking, night-time grinding with wear facets on the incisors and canines, and a stressful job. Examination: pain-free opening 34 mm,
 * maximum unassisted opening 38 mm (assisted 42 mm, so no disc without reduction), deviation to the right on opening, lateral movements 9 mm and 8 mm,
 * protrusion 8 mm, a reciprocal click of the right joint (opening and closing), no locking, tender masseters and temporalis muscles with the familiar pain on the
 * right (the right temporalis refers to the temple), pain 4 of 10. The panoramic image shows normal condyles, no degenerative change.
 *
 * DC/TMD reading: myofascial pain with referral (right) and disc displacement with reduction (right), plus headache attributed to TMD. No arthralgia
 * (the joint itself is not the familiar pain on palpation), no degenerative joint disease.
 * Plan: education and self-care, upper stabilisation splint, physiotherapy, a short NSAID course, review in 4 weeks; no occlusal adjustment now (the occlusal
 * review comes after the splint phase). Journey: education, self-care, NSAIDs, the splint and the physiotherapy referral are done; the splint adjustment,
 * the review at 4 weeks and the occlusal review are still open.
 *
 * This specialty has no tooth chart and no planning chart: the plan rows and the steps are typed. The CBCT / MRI category is left out on purpose: the art kit
 * has no joint image, and an MRI is only requested if the click turns into locking or the pain does not settle.
 */
export const recipe: SampleRecipe = {
  specialty: 'tmd',
  caseType: 'Myofascial pain',
  patient: { name: { en: 'Sample Patient', ar: 'مريضة تجريبية' }, age: '34', gender: 'Female', cc: 'I have headaches in the morning' },
  look: {
    dentition: 'permanent',
    // wear facets on the incisors and canines from night grinding; the splint is worn from the second picture on
    wear: { before: 0.45 },
    crowding: { before: 0.08 },
    overjet: { before: 2.5 },
    overbite: { before: 3 },
    gingiva: { before: 'healthy' },
    whiteness: { before: 0.55 },
    appliance: { before: 'none', during: 'splint', after: 'splint' },
    molarClass: 1,
    face: { profile: 'straight', mandible: 'normal' },
    seed: 34,
  },
  tools: {
    tmdExam: {
      painFree: 34,
      maxOpening: 38,
      assisted: 42,
      lateralR: 9,
      lateralL: 8,
      protrusive: 8,
      pattern: 'devR',
      soundR: 'click',
      soundL: 'none',
      clickMovesR: ['open', 'close'],
      musclePain: ['masseterR', 'masseterL', 'temporalisR', 'temporalisL'],
      muscleFamiliar: ['masseterR', 'temporalisR'],
      muscleSpread: ['masseterR'],
      muscleReferral: ['temporalisR'],
      familiarOnMove: ['masseterR', 'temporalisR'],
      headacheFamiliar: ['temporalisR'],
      suppPain: ['lateralPterygoidR'],
      pain: 4,
      headache: 'temporal',
      parafunction: ['bruxism', 'clenching'],
      painLocation: ['jaw', 'temple', 'preauricular'],
      painModified: 'yes',
      headacheModified: 'yes',
      noiseHistory: 'yes',
      lockClosed: 'none',
      lockOpen: 'no',
      dxMuscleR: { value: 'myofascialReferral', decision: 'accepted', suggested: 'myofascialReferral' },
      dxMuscleL: { value: 'none', decision: 'chosen' },
      dxArthralgiaR: { value: 'none', decision: 'chosen' },
      dxArthralgiaL: { value: 'none', decision: 'chosen' },
      dxDiscR: { value: 'ddr', decision: 'accepted', suggested: 'ddr' },
      dxDiscL: { value: 'none', decision: 'chosen' },
      dxDjdR: { value: 'none', decision: 'chosen' },
      dxDjdL: { value: 'none', decision: 'chosen' },
      dxSubluxation: { value: 'none', decision: 'chosen' },
      dxHeadache: { value: 'headache', decision: 'accepted', suggested: 'headache' },
    },
  },
  problems: {
    Symptoms: [{ en: 'Muscle pain', ar: 'ألم عضلي' }],
    'Contributing factors': ['Bruxism', 'Stress'],
  },
  keyFindings: [{ text: 'Clicking', flag: true }, { text: 'Muscle tenderness', flag: true }, { text: 'Bruxism facets' }, { text: 'Deviation on opening' }],
  planRows: {
    Diagnosis: [
      { value: 'Myofascial pain with referral', why: ['DC/TMD criteria', 'Clinical examination'] },
      { value: 'Disc displacement with reduction', why: ['DC/TMD criteria', 'Clinical examination'] },
    ],
    'Splint therapy': [{ value: 'Upper stabilisation splint', why: ['Reduce parafunction load', 'Protect teeth', 'Muscle relaxation'] }],
    Adjuncts: [
      { value: 'Physiotherapy', why: ['Pain control', 'Improve function'] },
      { value: 'Medication', why: ['Pain control'] },
    ],
  },
  steps: {
    Conservative: ['Education & reassurance', 'Soft diet', 'Heat / cold', 'NSAIDs', 'Jaw exercises'],
    Appliance: ['Stabilisation splint', 'Splint adjustment'],
    'Review / referral': ['Physiotherapy referral', 'Review in 4 weeks', { en: 'Occlusal review (no adjustment now)', ar: 'مراجعة الإطباق (دون تعديل الآن)' }],
  },
  done: [
    { of: 'Education & reassurance', daysAgo: 24 },
    { of: 'Soft diet', daysAgo: 24 },
    { of: 'Heat / cold', daysAgo: 24 },
    { of: 'NSAIDs', daysAgo: 22 },
    { of: 'Physiotherapy referral', daysAgo: 20 },
    { of: 'Stabilisation splint', daysAgo: 14 },
  ],
  nextVisitInDays: 14,
  photos: [
    { cat: 'extraoral', kind: 'smile', phase: 'before', name: 'Face frontal.jpg', cover: true },
    { cat: 'extraoral', kind: 'profile', phase: 'before', name: 'Right profile.jpg' },
    { cat: 'intraoral', kind: 'retracted', phase: 'before', name: 'Retracted frontal with wear.jpg', role: 'before', cover: true, forFinding: 'c:bruxism' },
    { cat: 'intraoral', kind: 'occlusalUpper', phase: 'before', name: 'Upper occlusal with wear facets.jpg' },
    { cat: 'intraoral', kind: 'occlusalLower', phase: 'before', name: 'Lower occlusal with wear facets.jpg' },
    { cat: 'opg', kind: 'pano', phase: 'before', name: 'Panoramic joints normal.jpg' },
    { cat: 'during', kind: 'occlusalUpper', phase: 'during', name: 'Upper stabilisation splint.jpg', cover: true },
    { cat: 'final', kind: 'retracted', phase: 'after', name: 'Retracted frontal with splint worn.jpg', role: 'after', cover: true },
  ],
};
