/**
 * Implantology sample: a 46-year-old woman who lost the lower left first molar (36) two years ago to a vertical root fracture. The site has healed,
 * the neighbours are sound, the bone is adequate (width 7 mm, height 12 mm above the canal, D3), so a single bone-level implant 4.1 x 10 mm is placed
 * (done), then a conventional healing period, then a screw-retained crown (still to do).
 *
 * All tools agree: implantSite (the plan), implantSurgery (what was placed, same tooth, diameter and length), medicalRisk (healthy), implantRisk (every
 * factor low: a straightforward case). Bone each side = (7 - 4.1) / 2 = 1.45 mm (thin but acceptable in the posterior mandible, not an esthetic zone),
 * space to each neighbour = (10.5 - 4.1) / 2 = 3.2 mm, 12 - 10 = 2 mm left above the nerve canal (the 2 mm safety zone).
 */
import type { SampleRecipe } from '../recipe';

export const recipe: SampleRecipe = {
  specialty: 'implant',
  caseType: 'Single Implant',
  patient: {
    name: { en: 'Sample Patient', ar: 'مريضة تجريبية' },
    age: '46',
    gender: 'Female',
    cc: 'I lost a tooth and want it replaced',
  },
  look: {
    dentition: 'permanent',
    crowding: { before: 0.05 },
    whiteness: { before: 0.5 },
    gingiva: { before: 'healthy' },
    focusTooth: '36',
    molarClass: 1,
    seed: 36,
  },
  teeth: {
    dentition: 'permanent',
    findings: {
      // extracted two years ago for a vertical root fracture
      'missing.extracted': ['36'],
    },
  },
  tools: {
    implantSite: {
      sites: [
        {
          id: 's1',
          tooth: ['36'],
          boneWidth: 7,
          boneHeight: 12,
          density: 'D3',
          keratinized: 3,
          mdSpace: 10.5,
          restSpace: 8,
          vitalStructure: 'ian',
          vitalDistance: 2,
          diameter: 4.1,
          length: 10,
          timing: 'delayed',
          loading: 'conventional',
          grafting: 'none',
          restoration: 'screw',
          provisional: 'none',
        },
      ],
    },
    medicalRisk: {
      asa: 'I',
      allergies: { en: 'No known drug allergies. Not taking bisphosphonates or anticoagulants.', ar: 'لا توجد حساسية دوائية معروفة. لا تتناول بيسفوسفونات أو مضادات تخثر.' },
      sys: 118,
      dia: 76,
    },
    implantRisk: {
      medical: 'low',
      smoking: 'low',
      expectations: 'low',
      smileLine: 'low',
      phenotype: 'low',
      crownShape: 'low',
      infection: 'low',
      adjacentBone: 'low',
      neighbours: 'low',
      span: 'low',
      softTissue: 'low',
      boneAnatomy: 'low',
      sacSurgery: { value: 'straightforward', decision: 'accepted', suggested: 'straightforward' },
      sacProsthetics: { value: 'straightforward', decision: 'accepted', suggested: 'straightforward' },
    },
    implantSurgery: {
      implants: [
        {
          id: 'i1',
          tooth: ['36'],
          system: { en: 'Bone-level titanium implant, tapered body, rough surface', ar: 'زرعة تيتانيوم Bone-level بجسم مخروطي وسطح خشن' },
          lot: 'SAMPLE-4110',
          diameter: 4.1,
          length: 10,
          torque: 35,
          isq: 72,
          healing: 'cap',
          misch: 'D3',
        },
      ],
    },
  },
  problems: {
    'Edentulous site': ['Single-tooth gap'],
    'Bone & soft tissue': ['Adequate bone volume', 'Adequate keratinized tissue'],
    Findings: ['Good oral hygiene'],
  },
  keyFindings: [{ text: 'Adequate keratinized tissue' }, { text: { en: 'Bone 7 mm wide and 12 mm high above the canal, density D3', ar: 'العظم بعرض 7 مم وارتفاع 12 مم فوق القناة العصبية، كثافة D3' } }],
  treatments: [
    { item: 'implant.delayed', teeth: ['36'], why: ['Suits site & load', 'Available bone width'] },
    { item: 'crown.zirconia', teeth: ['36'] },
  ],
  planRows: {
    'Implant system': [{ value: 'Bone-level', why: ['Suits site & load'] }, { value: 'Standard diameter', why: ['Available bone width'] }],
    'Bone augmentation': [{ value: 'None' }],
    'Loading protocol': [{ value: 'Delayed / conventional', why: ['Allow undisturbed healing'] }],
    Prosthesis: [{ value: 'Screw-retained crown', why: ['Retrievability'] }],
    'Follow-up': [
      { value: 'Review in 1 week', why: ['Monitor healing'] },
      { value: { en: 'Osseointegration review at 3 to 6 months', ar: 'مراجعة الالتحام العظمي بعد 3 إلى 6 أشهر' }, why: ['Monitor healing'] },
      { value: 'Annual maintenance', why: ['Long-term success'] },
    ],
  },
  steps: {
    Planning: ['CBCT assessment', 'Surgical guide', 'Prosthetically driven planning', 'Medical assessment', 'Consent'],
    'Surgical placement': ['Osteotomy', 'Cover screw / healing abutment'],
    'Prosthetic & review': ['Osseointegration check', 'Impression / scan', 'Abutment selection', 'Occlusal check', 'Maintenance recall'],
  },
  done: [
    { of: 'Medical assessment', daysAgo: 98 },
    { of: 'CBCT assessment', daysAgo: 91 },
    { of: 'Prosthetically driven planning', daysAgo: 84 },
    { of: 'Consent', daysAgo: 77 },
    { of: 'Surgical guide', daysAgo: 63 },
    { of: 'Osteotomy', daysAgo: 42 },
    { of: 'implant.delayed', daysAgo: 42 },
    { of: 'Cover screw / healing abutment', daysAgo: 42 },
  ],
  nextVisitInDays: 35,
  photos: [
    { cat: 'extraoral', kind: 'smile', phase: 'before', name: 'Smile before.jpg', cover: true },
    { cat: 'intraoral', kind: 'retracted', phase: 'before', name: 'Retracted frontal.jpg' },
    { cat: 'intraoral', kind: 'lateralLeft', phase: 'before', name: 'Left buccal gap at 36.jpg' },
    { cat: 'intraoral', kind: 'occlusalLower', phase: 'before', name: 'Lower occlusal before.jpg', cover: true, role: 'before', forFinding: 'i:teeth|missing.extracted' },
    { cat: 'opg', kind: 'pano', phase: 'before', name: 'Panoramic before.jpg', cover: true },
    { cat: 'cbct', kind: 'periapical', phase: 'before', tooth: '36', name: 'CBCT planning slice 36 drawn as periapical.jpg', forFinding: 'i:teeth|missing.extracted' },
    { cat: 'during', kind: 'occlusalLower', phase: 'during', name: 'Surgery implant placed with healing cap.jpg' },
    { cat: 'during', kind: 'periapical', phase: 'during', tooth: '36', name: 'Periapical implant at placement.jpg' },
    { cat: 'opg', kind: 'pano', phase: 'after', name: 'Panoramic after with implant.jpg' },
    { cat: 'intraoral', kind: 'occlusalLower', phase: 'after', name: 'Lower occlusal after with implant crown.jpg', cover: true, role: 'after' },
    { cat: 'final', kind: 'lateralLeft', phase: 'after', name: 'Final crown on 36 left buccal.jpg', cover: true },
  ],
};
