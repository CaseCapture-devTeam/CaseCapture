import { addDaysToDateOnly, localDay } from '@casecapture/shared';
import { userTimeZone } from '@/lib/dates';
/**
 * Pediatric dentistry sample: an 8-year-old girl in the mixed dentition, high caries risk, with four different needs that the records and the plan keep apart:
 *   - 75 (primary lower left second molar): deep caries with REVERSIBLE pulpitis (pain to cold and sweet, none at night, no swelling, no tenderness): a pulpotomy with MTA
 *     and a stainless steel crown (the AAPD uses a pulpotomy for a vital pulp, so the pulp is recorded as reversible, never irreversible)
 *   - 85 (primary lower right second molar): occlusal caries into dentine: a composite filling
 *   - 16, 26, 36, 46 (first permanent molars, erupted, sound, deep fissures): resin fissure sealants
 *   - 21: uncomplicated enamel-dentin crown fracture from a fall three weeks ago (the root is still open at 8, as it is in a tooth that erupted about a year ago): dentin
 *     covered with glass ionomer on the day, bonded composite now, follow-up at 6 to 8 weeks and 1 year (IADT 2020)
 * Risk (pedoRisk): caregiver with active caries, frequent sugary snacks, cavities, visible plaque, no professional fluoride = high. Prevention comes first (hygiene instruction,
 * diet counselling, fluoride varnish, parent guidance), then the pulp and restorative work, and a recall every 3 months.
 * Journey: prevention visit and the dentin cover on 21 done; pulpotomy and stainless steel crown on 75 done; the filling on 85, the sealants, the bonded composite on 21 and the
 * recall are still to do.
 */
import type { SampleRecipe } from '../recipe';

/** The sample is built when it is opened, so "three weeks ago" is worked out from today (local date, YYYY-MM-DD, as the date field stores it). */
function daysAgoDate(days: number): string {
  // calendar arithmetic on the dentist's own today (24-hour maths is a day off after a clock change)
  return addDaysToDateOnly(localDay(Date.now(), userTimeZone()), -days);
}

export const recipe: SampleRecipe = {
  specialty: 'pedo',
  caseType: 'Restorative',
  patient: {
    name: { en: 'Sample Patient', ar: 'مريضة تجريبية' },
    age: '8',
    gender: 'Female',
    cc: 'My child has a toothache',
  },
  look: {
    dentition: 'mixed',
    crowding: { before: 0.25 },
    whiteness: { before: 0.6 },
    gingiva: { before: 'mild', after: 'healthy' },
    overjet: { before: 3 },
    overbite: { before: 2.5 },
    focusTooth: '75',
    molarClass: 1,
    seed: 8,
  },
  teeth: {
    dentition: 'mixed',
    findings: {
      'caries.deep': ['75'],
      'caries.surface.occlusal': ['85'],
      'fractured.crown.noPulp': ['21'],
    },
  },
  tools: {
    pedoRisk: {
      riskFactors: { caregiverCaries: true, sugarFrequent: true },
      findings: { cavities: true, plaque: true },
      dp: 2,
      mp: 0,
      fp: 0,
      dt: 0,
      mt: 0,
      ft: 0,
      frankl: '3',
      chronoAge: 8.4,
      dentalAge: 8.2,
      space: { en: 'Enough space for the permanent incisors; no crowding', ar: 'مساحة كافية للقواطع الدائمة؛ لا ازدحام' },
    },
    pedoTrauma: {
      teeth: [
        {
          id: 't21',
          tooth: ['21'],
          injury: 'enameldentin',
          injuryDate: daysAgoDate(21),
          rootMaturity: 'open',
          emergency: ['cover'],
          followUp: { value: 'permEnamel', decision: 'accepted', suggested: 'permEnamel' },
        },
      ],
    },
    pedoPulp: {
      teeth: [
        {
          id: 'p75',
          tooth: ['75'],
          pulpStatus: 'reversible',
          exposure: 'carious',
          treatment: 'pulpotomy',
          isolation: 'rubberDam',
          pulpotomyAgent: 'calciumSilicate',
          restoration: 'ssc',
          recall: '6m',
        },
      ],
    },
  },
  problems: {
    'Dental findings': [{ en: 'Deep fissures on the first permanent molars', ar: 'شقوق عميقة في الأرحاء الدائمة الأولى' }],
  },
  keyFindings: [{ text: 'Dental trauma' }],
  treatments: [
    { item: 'pulpotomy.mta', teeth: ['75'], why: ['Vital pulp exposure'] },
    // the glass ionomer base seals the pulpotomy under the crown (it is also what lets the plan answer the deep caries of 75: see the report)
    { item: 'restoration.gic', teeth: ['75'], why: ['Extent of caries'] },
    { item: 'ssc.conventional', teeth: ['75'], why: ['Multi-surface lesion', 'Durability in children'] },
    { item: 'restoration.composite', teeth: ['85'], why: ['Extent of caries'] },
    { item: 'sealant.resin', teeth: ['16'], why: ['High caries risk', 'Protect erupting molars'] },
    { item: 'sealant.resin', teeth: ['26'], why: ['High caries risk', 'Protect erupting molars'] },
    { item: 'sealant.resin', teeth: ['36'], why: ['High caries risk', 'Protect erupting molars'] },
    { item: 'sealant.resin', teeth: ['46'], why: ['High caries risk', 'Protect erupting molars'] },
    { item: 'restoration.bonding', teeth: ['21'], why: ['Extent of caries'] },
  ],
  planRows: {
    'Behaviour management': [
      { value: 'Tell-show-do', why: ['Build cooperation'] },
      { value: 'Positive reinforcement', why: ['Build cooperation'] },
    ],
    Preventive: [
      { value: 'Fluoride varnish', why: ['High caries risk'] },
      { value: 'Diet advice', why: ['High caries risk'] },
    ],
  },
  steps: {
    Preventive: ['Oral hygiene instruction', 'Diet counseling', 'Fluoride application', 'Parental guidance'],
    'Follow-up': ['Recall in 3 months', 'Behaviour reinforcement'],
  },
  // the family came after the fall and the toothache: prevention first, then the pulp work a week later; the rest is booked
  done: [
    { of: 'Oral hygiene instruction', daysAgo: 18 },
    { of: 'Diet counseling', daysAgo: 18 },
    { of: 'Fluoride application', daysAgo: 18 },
    { of: 'Parental guidance', daysAgo: 18 },
    { of: 'pulpotomy.mta', daysAgo: 7 },
    { of: 'restoration.gic', daysAgo: 7 },
    { of: 'ssc.conventional', daysAgo: 7 },
  ],
  nextVisitInDays: 7,
  photos: [
    { cat: 'extraoral', kind: 'smile', phase: 'before', name: 'Smile before.jpg', cover: true, role: 'before' },
    { cat: 'intraoral', kind: 'retracted', phase: 'before', name: 'Retracted frontal before.jpg', forFinding: 'i:teeth|fractured.crown.noPulp' },
    { cat: 'intraoral', kind: 'occlusalUpper', phase: 'before', name: 'Upper occlusal before.jpg' },
    { cat: 'intraoral', kind: 'occlusalLower', phase: 'before', name: 'Lower occlusal before.jpg' },
    { cat: 'radiograph', kind: 'bitewing', phase: 'before', name: 'Bitewings before.jpg', forFinding: 'i:teeth|caries.surface.occlusal' },
    { cat: 'radiograph', kind: 'periapical', phase: 'before', tooth: '75', name: 'Periapical 75 before.jpg', cover: true, forFinding: 'i:teeth|caries.deep' },
    { cat: 'during', kind: 'periapical', phase: 'after', tooth: '75', name: 'Periapical 75 after pulpotomy and crown.jpg' },
    { cat: 'final', kind: 'smile', phase: 'after', name: 'Smile after.jpg', cover: true, role: 'after' },
    { cat: 'final', kind: 'retracted', phase: 'after', name: 'Retracted frontal after.jpg' },
    { cat: 'final', kind: 'occlusalLower', phase: 'after', name: 'Lower occlusal after.jpg', cover: true },
  ],
};
