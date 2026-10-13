/**
 * Oral Medicine sample: a 52-year-old woman with five months of burning on spicy food and bilateral lacy white (Wickham striae) lesions of both buccal
 * mucosae with a few erosive red areas on the left, and a tender lower left gingiva. Working diagnosis oral lichen planus (reticular and erosive); the
 * differential is candidiasis (swab, negative), a lichenoid reaction to her antihypertensive, and leukoplakia (unlikely: bilateral and symmetrical; the biopsy
 * of the left buccal mucosa shows no dysplasia). No tobacco, no alcohol.
 *
 * Numbers that agree with each other: 22 weeks is the five months; the left lesion is ticked "mixed red and white" because of the erosive areas, so the tool's
 * referral flag proposes "urgent" (NICE: a red or mixed patch); the dentist overrides it to "specialist opinion" because the pattern is bilateral and
 * symmetrical and the biopsy shows no dysplasia. The right buccal lesion is only white, so the proposal is the specialist level and is accepted.
 * No tooth chart and no planning chart: the plan and the steps are typed. The journey: first visit (photographs, panoramic, swab, bloods, biopsy, the sharp
 * cusp smoothed) six weeks ago, topical steroid started a month ago, the 2-week review done; the next review and the 6-monthly surveillance are open.
 */
import type { SampleRecipe } from '../recipe';

export const recipe: SampleRecipe = {
  specialty: 'oralmed',
  caseType: 'Biopsy',
  patient: { name: { en: 'Sample Patient', ar: 'مريضة تجريبية' }, age: '52', gender: 'Female', cc: 'My mouth burns' },
  look: {
    dentition: 'permanent',
    lesion: { kind: 'whiteNet', site: 'buccal', size: 25 },
    gingiva: { before: 'inflamed', after: 'mild' },
    seed: 52,
  },
  tools: {
    medicalRisk: {
      asa: 'II',
      conditions: ['hypertension'],
      allergies: { en: 'No known allergies', ar: 'لا توجد حساسية معروفة' },
      sys: 132,
      dia: 82,
    },
    oralLesion: {
      lesions: [
        {
          id: 'left',
          site: 'buccal',
          side: 'left',
          sizeMm: 35,
          sizeMm2: 20,
          colour: ['white', 'mixed'],
          surface: ['smooth', 'erosion'],
          border: 'ill',
          consistency: 'soft',
          durationWeeks: 22,
          pain: 4,
          habits: ['none'],
          provisionalDx: { en: 'Oral lichen planus, reticular and erosive', ar: 'الحزاز المسطح الفموي، شبكي وتآكلي' },
          opmdType: 'olp',
          biopsy: 'incisional',
          histology: 'noDysplasia',
          referral: { value: 'specialist', decision: 'overridden', suggested: 'urgent' },
        },
        {
          id: 'right',
          site: 'buccal',
          side: 'right',
          sizeMm: 30,
          sizeMm2: 18,
          colour: ['white'],
          surface: ['smooth'],
          border: 'ill',
          consistency: 'soft',
          durationWeeks: 22,
          pain: 2,
          habits: ['none'],
          provisionalDx: { en: 'Oral lichen planus, reticular', ar: 'الحزاز المسطح الفموي، شبكي' },
          opmdType: 'olp',
          biopsy: 'none',
          referral: { value: 'specialist', decision: 'accepted', suggested: 'specialist' },
        },
      ],
    },
  },
  problems: {
    'Lesion description': ['White lesion', 'Red lesion', 'Ill-defined', { en: 'Tender red lower left gingiva', ar: 'لثة سفلية يسرى حمراء ومؤلمة' }],
    Site: ['Buccal mucosa', 'Gingiva'],
    'Risk factors': [
      'Chronic trauma',
      { en: 'Takes an antihypertensive (lichenoid reaction possible)', ar: 'تتناول دواءً خافضًا للضغط (احتمال تفاعل حزازي دوائي)' },
    ],
    'Differential diagnosis': ['Lichen planus', 'Candidiasis', 'Leukoplakia', { en: 'Lichenoid drug reaction', ar: 'تفاعل حزازي دوائي' }],
  },
  keyFindings: [
    { text: 'White patch' },
    { text: 'Burning sensation' },
    { text: { en: 'No enlarged cervical lymph nodes', ar: 'لا يوجد تضخم في العقد اللمفية العنقية' } },
  ],
  planRows: {
    'Working diagnosis': [{ value: 'Oral lichen planus', why: ['Clinical appearance', 'Biopsy confirmed'] }],
    Investigation: [
      { value: 'Incisional biopsy', why: ['Definitive diagnosis', 'Exclude dysplasia'] },
      { value: 'Blood tests', why: ['Systemic cause suspected'] },
    ],
    Management: [
      { value: 'Topical corticosteroid', why: ['Symptom control'] },
      { value: 'Antifungal therapy', why: [{ en: 'Swab negative: cover only if candidiasis appears on the steroid', ar: 'المسحة سلبية: التغطية بمضاد الفطريات فقط إذا ظهر داء المبيضات مع الستيرويد' }] },
      { value: 'Observation', why: ['Monitor for change', { en: 'Examination and photographs every 6 months', ar: 'فحص وصور كل 6 أشهر' }] },
    ],
  },
  steps: {
    Investigation: ['Photograph lesion', 'Imaging', 'Swab / culture', 'Blood tests', 'Incisional biopsy'],
    Treatment: ['Remove irritant', 'Topical steroid'],
    'Follow-up': [
      'Histopathology review',
      'Review in 2 weeks',
      'Review in 3 months',
      'Long-term surveillance',
    ],
  },
  done: [
    { of: 'Photograph lesion', daysAgo: 45 },
    { of: 'Imaging', daysAgo: 45 },
    { of: 'Swab / culture', daysAgo: 45 },
    { of: 'Blood tests', daysAgo: 45 },
    { of: 'Incisional biopsy', daysAgo: 45 },
    { of: 'Remove irritant', daysAgo: 45 },
    { of: 'Histopathology review', daysAgo: 31 },
    { of: 'Topical steroid', daysAgo: 30 },
    { of: 'Review in 2 weeks', daysAgo: 16 },
  ],
  nextVisitInDays: 60,
  photos: [
    { cat: 'extraoral', kind: 'smile', phase: 'before', name: 'Face frontal at rest.jpg' },
    { cat: 'intraoral', kind: 'lesion', phase: 'before', name: 'Left buccal mucosa reticular white lesion with erosive areas.jpg', cover: true, role: 'before' },
    { cat: 'intraoral', kind: 'lesion', phase: 'before', name: 'Right buccal mucosa reticular white lesion.jpg', cover: true },
    { cat: 'intraoral', kind: 'lateralLeft', phase: 'before', name: 'Lower left gingiva tender and red.jpg' },
    { cat: 'radiograph', kind: 'pano', phase: 'before', name: 'Panoramic baseline.jpg' },
    { cat: 'during', kind: 'lesion', phase: 'during', name: 'Biopsy site left buccal mucosa.jpg', cover: true },
    { cat: 'final', kind: 'lesion', phase: 'after', name: 'Left buccal mucosa at 2 week review after topical steroid.jpg', cover: true, role: 'after' },
    { cat: 'final', kind: 'lateralLeft', phase: 'after', name: 'Lower left gingiva at review.jpg' },
  ],
};
