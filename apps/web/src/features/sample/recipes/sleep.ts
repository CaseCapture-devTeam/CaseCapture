/**
 * Sleep Dentistry sample: a 49-year-old man with loud nightly snoring and witnessed apnoeas for 3 years, daytime sleepiness (Epworth style total 13), morning
 * headaches, BMI 29, neck 42 cm, Mallampati III, a retrognathic mandible (Class II skeletal, SNA 82, SNB 76, ANB 6), a narrow upper arch, a scalloped tongue
 * and sleep bruxism. A home sleep test (read by the sleep physician): AHI 18 per hour (moderate OSA), lowest SpO2 86 percent; CPAP not tolerated. A custom
 * titratable mandibular advancement device was delivered four weeks ago and is being titrated; the 3-month review with a follow-up sleep study is open
 * (target AHI under 10 or at least 50 percent lower), so the "AHI with the appliance" is left empty on purpose.
 *
 * Numbers that agree with each other: height 175 cm and weight 89 kg give BMI 29.1; five risk factors are ticked (snoring, tired, observed apnoeas, neck over
 * 40 cm, male; not blood pressure, not BMI over 35, not age over 50) = "many"; AHI 18 is the moderate band (15 to under 30); the jaw's protrusive range is 9 mm
 * in both records, the device started at 50 percent (4.5 mm) and is at 5 mm now (56 percent); the joint exam is a clean baseline (opening 46 mm, no sounds, no pain)
 * with only sleep bruxism ticked, written for the medico-legal record before an advancement device.
 */
import type { SampleRecipe } from '../recipe';

export const recipe: SampleRecipe = {
  specialty: 'sleep',
  caseType: 'OSA — oral appliance',
  patient: { name: { en: 'Sample Patient', ar: 'مريض تجريبي' }, age: '49', gender: 'Male', cc: 'I can’t tolerate CPAP' },
  look: {
    dentition: 'permanent',
    crowding: { before: 0.25 },
    wear: { before: 0.3 },
    overjet: { before: 6 },
    overbite: { before: 3 },
    molarClass: 2,
    appliance: { before: 'none', during: 'splint', after: 'splint' },
    ceph: { sna: 82, snb: 76, u1sn: 104, impa: 95, sngogn: 34, airway: 7 },
    face: { profile: 'convex', mandible: 'retrognathic' },
    seed: 49,
  },
  tools: {
    sleepScreen: {
      stopbang: { snoring: true, tired: true, observed: true, neck: true, male: true },
      ess: 13,
      mallampati: 'III',
      height: 175,
      weight: 89,
      neck: 42,
      ahi: 18,
      protrusiveRange: 9,
      startPct: 50,
      advancement: 5,
      titration: { en: 'Started at 4.5 mm; +0.5 mm per visit while snoring persists; morning repositioner worn', ar: 'بدأ عند 4.5 مم؛ زيادة 0.5 مم كل زيارة طالما استمر الشخير؛ يستعمل معيد وضع الفك صباحًا' },
      titrationLog: [
        { id: 'v1', advance: 4.5, symptoms: ['snoring', 'sleepiness'], sideEffects: ['toothSoreness', 'salivation'] },
        { id: 'v2', advance: 5, symptoms: ['snoring'], sideEffects: ['muscleStiffness'] },
      ],
    },
    tmdExam: {
      painFree: 46,
      maxOpening: 46,
      assisted: 48,
      lateralR: 9,
      lateralL: 9,
      protrusive: 9,
      pattern: 'straight',
      soundR: 'none',
      soundL: 'none',
      pain: 0,
      headache: 'none',
      parafunction: ['bruxism'],
      painModified: 'no',
      noiseHistory: 'no',
      lockClosed: 'none',
      lockOpen: 'no',
    },
  },
  problems: {
    Symptoms: ['Loud snoring', 'Witnessed apneas', 'Daytime sleepiness', 'Morning headache', 'Bruxism'],
    'Oral findings': ['Retrognathic mandible', 'Narrow maxilla', 'Scalloped tongue'],
  },
  keyFindings: [
    { text: 'Loud snoring' },
    { text: 'Retrognathic mandible' },
    { text: 'Scalloped tongue' },
    { text: { en: 'Home sleep test: AHI 18 per hour, lowest oxygen saturation 86%', ar: 'اختبار النوم المنزلي: مؤشر AHI يساوي 18 في الساعة وأدنى تشبع للأكسجين 86%' } },
    { text: { en: 'Class II skeletal pattern (SNA 82, SNB 76, ANB 6) with a narrow airway', ar: 'نمط هيكلي من الصنف الثاني (SNA 82، SNB 76، ANB 6) مع مجرى هوائي ضيق' } },
  ],
  planRows: {
    Diagnosis: [{ value: 'Moderate OSA', why: ['Sleep study AHI', 'Physician diagnosis'] }],
    Appliance: [{ value: 'Custom MAD (titratable)', why: ['Advance mandible', 'Maintain airway patency'] }],
    Monitoring: [
      { value: 'Follow-up sleep study', why: ['Confirm efficacy', { en: 'Target: AHI under 10 or at least 50% lower', ar: 'الهدف: AHI أقل من 10 أو انخفاض 50% على الأقل' }] },
      { value: 'Side-effect review', why: ['Detect bite changes'] },
    ],
  },
  steps: {
    Diagnosis: ['Records & scans', 'Home sleep test', 'Sleep physician referral'],
    Appliance: ['Mandibular advancement device', 'Morning repositioner', 'Titration'],
    'Follow-up': [
      'Efficacy sleep study',
      'Check TMJ & occlusion',
      { en: 'Weight and sleeping position advice', ar: 'نصائح بشأن الوزن ووضعية النوم' },
    ],
  },
  done: [
    { of: 'Records & scans', daysAgo: 60 },
    { of: 'Home sleep test', daysAgo: 55 },
    { of: 'Sleep physician referral', daysAgo: 50 },
    { of: 'Mandibular advancement device', daysAgo: 28 },
    { of: 'Morning repositioner', daysAgo: 28 },
  ],
  nextVisitInDays: 10,
  photos: [
    { cat: 'extraoral', kind: 'profile', phase: 'before', name: 'Right profile retrognathic mandible.jpg', cover: true, role: 'before' },
    { cat: 'during', kind: 'profile', phase: 'after', name: 'Right profile with the appliance advancing the mandible.jpg', cover: true, role: 'after' },
    { cat: 'ceph', kind: 'ceph', phase: 'before', name: 'Lateral ceph narrow airway.jpg', cover: true },
    { cat: 'ceph', kind: 'ceph', phase: 'after', name: 'Lateral ceph with the appliance airway wider.jpg' },
    { cat: 'intraoral', kind: 'retracted', phase: 'before', name: 'Intraoral retracted frontal Class II.jpg', cover: true },
    { cat: 'intraoral', kind: 'lateralRight', phase: 'before', name: 'Right buccal Class II molar relation.jpg' },
    { cat: 'radiograph', kind: 'pano', phase: 'before', name: 'Panoramic before the appliance.jpg' },
    { cat: 'during', kind: 'retracted', phase: 'during', name: 'Mandibular advancement device in place.jpg' },
  ],
};
