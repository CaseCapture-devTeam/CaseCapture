/**
 * Oral Surgery sample: a 24-year-old man with recurrent pericoronitis of a partially erupted, mesio-angular impacted lower right third molar (48) and a
 * 4 mm widened follicular space. Surgical removal of 48 under local anaesthesia with sectioning and enucleation of the sac, histology of the soft tissue.
 * The upper wisdom teeth are left alone: the chart says nothing about them, and the over-erupted 18 is a typed problem chip only (a tooth-chart finding
 * must be answered by a planned treatment, and the usual answer to an over-erupted tooth is orthodontic movement, which does not belong in this case).
 *
 * The numbers agree with each other: Winter mesio-angular (1) + Pell and Gregory Class II (2) + position B (2) = Pederson 5, moderate difficulty; two Rood and
 * Shehab signs (darkening of the root, break in the white line) and a CBCT that shows contact with the canal explain the nerve-risk consent; the lesion record
 * (15 x 12 mm including the crown, 4 mm of follicular space all round, unilocular, corticated) is the dentigerous cyst versus enlarged follicle question the
 * histology answers. The panoramic "after" is the post-operative review film (socket after removal), not a healed one.
 */
import type { SampleRecipe } from '../recipe';

export const recipe: SampleRecipe = {
  specialty: 'surgery',
  caseType: 'Impaction',
  patient: { name: { en: 'Sample Patient', ar: 'مريض تجريبي' }, age: '24', gender: 'Male', cc: 'My gum flap keeps getting infected' },
  look: { dentition: 'permanent', lesion: { kind: 'redPatch', site: 'gingiva', size: 10 }, focusTooth: '48', seed: 11 },
  teeth: {
    findings: {
      'impacted.partial': ['48'],
      'impacted.mesioAngular': ['48'],
      'impacted.pericoronitis': ['48'],
      'caries.surface.distal': ['47'],
    },
  },
  tools: {
    medicalRisk: { asa: 'I', allergies: { en: 'No known drug allergies', ar: 'لا توجد حساسية دوائية معروفة' }, sys: 118, dia: 76 },
    thirdMolar: {
      molars: [
        {
          id: 'a',
          tooth: ['48'],
          winter: 'mesioangular',
          pgClass: 'II',
          pgPosition: 'B',
          difficulty: { value: 'moderate', decision: 'accepted', suggested: 'moderate' },
          rootForm: 'straight',
          ianRelation: 'cbctContact',
          ianSigns: ['rootDark', 'lineBroken'],
        },
      ],
    },
    lesion: {
      lesions: [
        {
          id: 'a',
          site: 'Mandible, angle and ramus',
          teeth: ['48'],
          sizeLong: 15,
          sizeShort: 12,
          clinical: ['none'],
          locularity: 'uni',
          border: 'corticated',
          density: 'lucent',
          effects: ['crown'],
          provisional: { en: 'Dentigerous cyst versus an enlarged follicle', ar: 'كيس سني المنشأ (Dentigerous cyst) مقابل جريب متضخم' },
          biopsy: 'excisional',
        },
      ],
    },
  },
  problems: {
    'Clinical / Radiographic': [{ en: 'Over-erupted upper 18 biting on the gum flap', ar: 'السن العلوي 18 بازغ زائدًا ويعضّ على الغطاء اللثوي' }],
  },
  keyFindings: [{ text: 'Cystic radiolucency' }],
  treatments: [
    { item: 'extraction.surgical.cyst', teeth: ['48'], why: ['Recurrent pericoronitis', 'Definitive diagnosis'] },
    { item: 'restoration', teeth: ['47'] },
  ],
  planRows: {
    Anesthesia: [{ value: 'Local', why: ['Extent of surgery'] }],
    'Bone management': [{ value: 'Bone removal', why: ['Access to tooth'] }],
    Closure: [
      { value: 'Primary closure', why: ['Promote healing'] },
      { value: 'Sutures', why: ['Protect wound'] },
    ],
    'Follow-up': [
      { value: 'Review in 1 week', why: ['Assess healing'] },
      { value: 'Suture removal', why: ['Assess healing'] },
      { value: { en: 'Chlorhexidine 0.2% rinse twice a day for a week', ar: 'غسول كلورهيكسيدين 0.2% مرتين يوميًا لمدة أسبوع' }, why: [{ en: 'Keep the wound clean', ar: 'إبقاء الجرح نظيفًا' }] },
      { value: 'Histopathology', why: ['Confirm diagnosis'] },
    ],
  },
  steps: {
    Assessment: ['History & examination', 'Medical risk assessment', 'Radiographic / CBCT assessment', 'Consent'],
    Procedure: ['Local anesthesia', 'Flap raised', 'Bone removal', 'Tooth sectioning', 'Delivery / enucleation', 'Socket debridement'],
    'Post-op & follow-up': [
      'Hemostasis achieved',
      'Suturing',
      'Post-op instructions',
      'Analgesics / antibiotics',
      'Review & suture removal',
      { en: 'Histology result of the sac reviewed', ar: 'مراجعة نتيجة الفحص النسيجي للكيس' },
    ],
  },
  done: [
    { of: 'History & examination', daysAgo: 30 },
    { of: 'Medical risk assessment', daysAgo: 30 },
    { of: 'Radiographic / CBCT assessment', daysAgo: 28 },
    { of: 'Consent', daysAgo: 21 },
    { of: 'Local anesthesia', daysAgo: 9 },
    { of: 'Flap raised', daysAgo: 9 },
    { of: 'Bone removal', daysAgo: 9 },
    { of: 'Tooth sectioning', daysAgo: 9 },
    { of: 'extraction.surgical.cyst', daysAgo: 9 },
    { of: 'Delivery / enucleation', daysAgo: 9 },
    { of: 'Socket debridement', daysAgo: 9 },
    { of: 'Hemostasis achieved', daysAgo: 9 },
    { of: 'Suturing', daysAgo: 9 },
    { of: 'Post-op instructions', daysAgo: 9 },
    { of: 'Analgesics / antibiotics', daysAgo: 9 },
    { of: 'Review & suture removal', daysAgo: 2 },
  ],
  nextVisitInDays: 12,
  photos: [
    { cat: 'extraoral', kind: 'smile', phase: 'before', name: 'Face frontal at rest.jpg' },
    { cat: 'intraoral', kind: 'retracted', phase: 'before', name: 'Intraoral retracted frontal.jpg' },
    { cat: 'opg', kind: 'pano', phase: 'before', name: 'Panoramic before 48 impacted with follicular space.jpg', cover: true, role: 'before', forFinding: 'i:teeth|impacted.mesioAngular' },
    { cat: 'intraoral', kind: 'lesion', phase: 'before', name: 'Retromolar region 48 partly erupted with pericoronitis.jpg', cover: true, forFinding: 'i:teeth|impacted.pericoronitis' },
    { cat: 'cbct', kind: 'periapical', phase: 'before', tooth: '48', name: 'CBCT slice 48 drawn as periapical view.jpg' },
    { cat: 'opg', kind: 'pano', phase: 'after', name: 'Panoramic post-op review.jpg', cover: true, role: 'after' },
    { cat: 'final', kind: 'lateralRight', phase: 'after', name: 'Right side at suture removal.jpg', cover: true },
  ],
};
