/**
 * Periodontics sample: a 52-year-old man, smoker (15 a day for 25 years), controlled type 2 diabetes (HbA1c 6.7%), generalized periodontitis.
 *
 * Staging follows the periodontal chart's own rules and every input is on the chart:
 *  - STAGE III: margin positions are entered on both sides of every tooth, so the stage comes from the greatest interdental attachment loss (probing depth plus the margin
 *    position, here 8 mm and more on the lower incisors, 12 mm on 37), far above the 5 mm line; pockets of 6 mm and more, furcation II on 36 and 46 and one tooth lost to
 *    periodontitis (26) are Stage III complexity factors. Radiographic bone loss 62% at the worst tooth (37) is the same stage by bone (above 33%).
 *  - EXTENT: generalized (pockets of 4 mm or more on more than 30% of the teeth).
 *  - GRADE C: bone loss 62% / age 52 = 1.19, above 1.0, so Grade C by the ratio alone; smoking 10 or more a day is a Grade C modifier too, and diabetes under 7.0% is a Grade B one.
 * The tooth chart is drawn from the same chart: pocket 4 to 5 mm and pocket 6 mm or more per tooth (the deepest site of each tooth), furcation per tooth, recession class 2
 * on the lower incisors, mobility, calculus, the missing 26, and 37 marked hopeless (mobile grade 3, pockets of 8 to 9 mm, extraction planned).
 *
 * Plan: phase 1 (hygiene instruction, smoking cessation advice, full-mouth scaling and root planing under local anaesthesia), re-evaluation at 6 to 8 weeks, flap surgery for
 * the residual deep molar sites, extraction of 37, then, only once the gums are stable and smoking has stopped, root coverage on the lower incisors and an implant for 26;
 * supportive periodontal care every 3 months. Journey: records, hygiene instruction, smoking advice and scaling done; re-evaluation and everything after it open.
 */
import type { SampleRecipe } from '../recipe';

/** One tooth of the periodontal chart. pd = MB, B, DB, then ML/MP, L/P, DL/DP (mesial toward the midline); bop = the sites that bled; rec = margin below the CEJ, buccal and lingual. */
const T = (pd: number[], bop: number[], recB: number, recL: number, extra: { mob?: number; fur?: number; plaque?: boolean } = {}) => ({ pd, bop, recB, recL, ...extra });

export const recipe: SampleRecipe = {
  specialty: 'perio',
  caseType: 'Non-Surgical',
  patient: {
    name: { en: 'Sample Patient', ar: 'مريض تجريبي' },
    age: '52',
    gender: 'Male',
    cc: 'My gums bleed when I brush',
  },
  look: {
    dentition: 'permanent',
    crowding: { before: 0.2 },
    whiteness: { before: 0.35, after: 0.45 },
    gingiva: { before: 'inflamed', during: 'mild', after: 'recession' },
    calculus: { before: 0.8, during: 0.15, after: 0.05 },
    wear: { before: 0.1 },
    focusTooth: '37',
    molarClass: 1,
    seed: 52,
  },
  teeth: {
    dentition: 'permanent',
    findings: {
      'missing.extracted': ['26'],
      'periodontal.pocket45': ['15', '14', '13', '12', '11', '21', '22', '23', '24', '31', '32', '33', '34', '35', '41', '42', '43', '44', '45'],
      'periodontal.pocket6': ['17', '16', '25', '27', '36', '37', '46', '47'],
      'periodontal.furcation.grade1': ['16'],
      'periodontal.furcation.grade2': ['36', '46'],
      'periodontal.furcation.grade3': ['37'],
      'periodontal.calculus': ['17', '16', '27', '25', '31', '32', '33', '41', '42', '43', '34', '44'],
      'recession.class2': ['31', '32', '41', '42'],
      'mobile.grade1': ['12', '31', '41', '35', '46'],
      'mobile.grade3': ['37'],
      extraction: ['37'],
    },
  },
  tools: {
    perioChart: {
      formatVersion: 1,
      boneLossPct: 62,
      teethLost: 1,
      smoking: 'heavy',
      diabetes: 'controlled',
      plaqueWholeMouth: true,
      grade: { value: 'C', decision: 'accepted', suggested: 'C' },
      extentPattern: { value: 'generalized', decision: 'accepted', suggested: 'generalized' },
      teeth: {
        // upper right
        '17': T([5, 4, 6, 5, 4, 6], [0, 2, 3, 5], 1, 1, { plaque: true }),
        '16': T([6, 4, 7, 6, 5, 7], [0, 1, 2, 3, 5], 1, 1, { fur: 1, plaque: true }),
        '15': T([5, 3, 5, 5, 3, 5], [0, 2, 3, 5], 1, 0),
        '14': T([5, 3, 5, 4, 3, 5], [0, 2, 5], 1, 1, { plaque: true }),
        '13': T([4, 3, 4, 4, 3, 4], [0, 2], 1, 1),
        '12': T([4, 3, 4, 5, 3, 4], [0, 2, 3], 0, 1, { mob: 1, plaque: true }),
        '11': T([5, 3, 4, 4, 3, 5], [0, 2, 3, 5], 1, 1, { plaque: true }),
        // upper left (26 is missing)
        '21': T([4, 3, 5, 5, 3, 4], [0, 2, 3], 1, 1),
        '22': T([4, 3, 4, 4, 3, 4], [0, 2, 3, 5], 1, 0, { plaque: true }),
        '23': T([4, 3, 4, 4, 3, 4], [2, 5], 1, 1),
        '24': T([5, 3, 5, 5, 4, 5], [0, 2, 3, 4, 5], 1, 1, { plaque: true }),
        '25': T([5, 3, 5, 5, 3, 6], [0, 2, 3, 5], 1, 1),
        '27': T([6, 4, 6, 5, 4, 6], [0, 2, 3, 5], 1, 1, { plaque: true }),
        // lower left
        '31': T([5, 3, 4, 5, 3, 4], [0, 2, 3, 5], 3, 1, { mob: 1, plaque: true }),
        '32': T([5, 3, 4, 5, 3, 5], [0, 2, 3, 5], 3, 1, { plaque: true }),
        '33': T([4, 2, 4, 4, 3, 4], [0, 2, 3], 1, 1),
        '34': T([4, 3, 4, 4, 3, 5], [2, 3, 5], 1, 1, { plaque: true }),
        '35': T([5, 3, 5, 5, 4, 5], [0, 2, 3, 5], 1, 1, { mob: 1, plaque: true }),
        '36': T([6, 4, 7, 7, 5, 6], [0, 1, 2, 3, 4, 5], 2, 1, { fur: 2, plaque: true }),
        '37': T([9, 6, 8, 9, 7, 9], [0, 1, 2, 3, 4, 5], 3, 2, { mob: 3, fur: 3, plaque: true }),
        // lower right
        '41': T([5, 3, 5, 5, 3, 5], [0, 2, 3, 5], 3, 1, { mob: 1, plaque: true }),
        '42': T([5, 3, 4, 4, 3, 5], [0, 2, 5], 3, 1, { plaque: true }),
        '43': T([4, 3, 4, 4, 3, 4], [0, 2, 3], 1, 1),
        '44': T([4, 3, 4, 4, 3, 5], [2, 5], 1, 1),
        '45': T([5, 3, 5, 5, 3, 5], [0, 2, 3, 5], 1, 1, { plaque: true }),
        '46': T([7, 4, 7, 6, 5, 7], [0, 1, 2, 3, 5], 2, 1, { mob: 1, fur: 2, plaque: true }),
        '47': T([6, 4, 5, 5, 4, 6], [0, 2, 3, 5], 1, 1, { plaque: true }),
      },
    },
    medicalRisk: {
      asa: 'II',
      conditions: ['diabetes', 'smoking'],
      hba1c: 6.7,
      allergies: { en: 'No known drug allergies', ar: 'لا توجد حساسية دوائية معروفة' },
    },
  },
  problems: {
    'Risk factors': ['Poor oral hygiene'],
    'Clinical findings': ['Heavy calculus', 'Radiographic bone loss'],
  },
  keyFindings: [{ text: 'Generalized bleeding on probing' }, { text: 'Heavy calculus' }, { text: 'Radiographic bone loss' }],
  treatments: [
    // scaling and root planing under local anaesthesia, one quadrant at a time (two visits)
    { item: 'scaling.rootPlaning', teeth: ['17', '16', '15', '14', '13', '12', '11'], why: ['Reduce bacterial load', 'Arrest disease progression'] },
    { item: 'scaling.rootPlaning', teeth: ['47', '46', '45', '44', '43', '42', '41'], why: ['Reduce bacterial load', 'Arrest disease progression'] },
    { item: 'scaling.rootPlaning', teeth: ['21', '22', '23', '24', '25', '27'], why: ['Reduce bacterial load', 'Arrest disease progression'] },
    { item: 'scaling.rootPlaning', teeth: ['31', '32', '33', '34', '35', '36', '37'], why: ['Reduce bacterial load', 'Arrest disease progression'] },
    { item: 'perioSurgery.flap', teeth: ['16', '17'], why: ['Residual deep pockets'] },
    { item: 'perioSurgery.flap', teeth: ['36', '46'], why: ['Residual deep pockets', 'Access for debridement'] },
    { item: 'extraction.simple', teeth: ['37'], why: ['Attachment level & mobility'] },
    {
      item: 'perioSurgery.graft',
      teeth: ['31', '32', '41', '42'],
      why: [{ en: 'Only after the gums are stable and smoking has stopped', ar: 'بعد استقرار اللثة والإقلاع عن التدخين فقط' }],
    },
    {
      item: 'implant.delayed',
      teeth: ['26'],
      why: [{ en: 'Only after the gums are stable and smoking has stopped', ar: 'بعد استقرار اللثة والإقلاع عن التدخين فقط' }],
    },
  ],
  planRows: {
    Diagnosis: [
      {
        value: { en: 'Generalized Stage III Grade C', ar: 'التهاب دواعم السن معمم Stage III Grade C' },
        why: ['Based on CAL & bone loss', 'Rate of progression', 'Extent of involvement'],
      },
    ],
    Prognosis: [{ value: 'Questionable', why: ['Depends on hygiene & compliance'] }],
    'Non-surgical therapy': [
      { value: 'SRP by quadrant', why: ['Reduce bacterial load', 'Arrest disease progression'] },
      { value: { en: 'Smoking cessation advice', ar: 'نصيحة الإقلاع عن التدخين' }, why: ['Arrest disease progression'] },
    ],
    'Surgical therapy': [{ value: 'Flap surgery', why: ['Residual deep pockets'] }],
    Maintenance: [{ value: '3-month recall', why: ['Prevent recurrence', 'Long-term stability'] }],
  },
  steps: {
    'Phase I – Non-surgical': ['Oral hygiene instruction'],
    'Re-evaluation': ['Re-probe pockets', 'Assess bleeding on probing', 'Plaque score', 'Decide surgical need'],
    'Phase II – Surgical / Maintenance': ['Supportive maintenance recall'],
  },
  // records and hygiene instruction six weeks ago; the quadrants were scraped on two visits (the right side first); the re-evaluation is not yet due (6 to 8 weeks after the last visit)
  done: [
    { of: 'Oral hygiene instruction', daysAgo: 41 },
    { of: 'scaling.rootPlaning', daysAgo: 31, teeth: ['17', '16', '15', '14', '13', '12', '11'] },
    { of: 'scaling.rootPlaning', daysAgo: 31, teeth: ['47', '46', '45', '44', '43', '42', '41'] },
    { of: 'scaling.rootPlaning', daysAgo: 24, teeth: ['21', '22', '23', '24', '25', '27'] },
    { of: 'scaling.rootPlaning', daysAgo: 24, teeth: ['31', '32', '33', '34', '35', '36', '37'] },
  ],
  nextVisitInDays: 25,
  photos: [
    { cat: 'intraoral', kind: 'retracted', phase: 'before', name: 'Retracted frontal before.jpg', cover: true, role: 'before', forFinding: 'i:teeth|periodontal.calculus' },
    { cat: 'intraoral', kind: 'lateralRight', phase: 'before', name: 'Right buccal before.jpg' },
    { cat: 'intraoral', kind: 'lateralLeft', phase: 'before', name: 'Left buccal before.jpg' },
    { cat: 'intraoral', kind: 'occlusalUpper', phase: 'before', name: 'Upper occlusal before.jpg' },
    { cat: 'intraoral', kind: 'occlusalLower', phase: 'before', name: 'Lower occlusal before.jpg' },
    { cat: 'radiograph', kind: 'pano', phase: 'before', name: 'Panoramic before.jpg', cover: true },
    { cat: 'radiograph', kind: 'bitewing', phase: 'before', name: 'Bitewings right and left before.jpg' },
    { cat: 'radiograph', kind: 'periapical', phase: 'before', tooth: '37', name: 'Periapical 37 before.jpg', forFinding: 'i:teeth|extraction' },
    { cat: 'chart', kind: 'bitewing', phase: 'before', name: 'Bone level evidence for the chart.jpg' },
    { cat: 'during', kind: 'retracted', phase: 'during', name: 'Retracted frontal after scaling.jpg' },
    { cat: 'final', kind: 'retracted', phase: 'after', name: 'Retracted frontal healed.jpg', cover: true, role: 'after' },
  ],
};
