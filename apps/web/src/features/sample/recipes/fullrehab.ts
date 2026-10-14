/**
 * Full-mouth rehabilitation sample: a 56-year-old man with generalised wear from bruxism and erosion, a lost vertical dimension, a collapsed posterior
 * support (36 and 46 missing), several failing amalgams, a fractured upper left second premolar (25) and mild generalised gingivitis. He wants fixed teeth
 * and a new smile.
 *
 * The plan is staged: stabilise (hygiene, scaling, caries control with core build-ups, night splint, diagnostic wax-up and mock-up, root canal treatment,
 * crown lengthening and post and core of 25), then provisionals at +3 mm tested for two months, implants at 36 and 46, then definitive zirconia crowns
 * and a night guard. Stabilisation and the wax-up and mock-up are done; the provisionals, the implants and the
 * definitive work are open.
 *
 * Agreement between the tools: Kennedy lower Class III with one modification (36 and 46 are two separate areas, each between teeth), upper dentate; the
 * PDI class is IV because the occlusion needs a change of vertical dimension and the abutment teeth need treatment in four or more sextants; 25 is the one
 * questionable abutment (ferrule 1 mm), which is why crown lengthening is planned for it. The tools have no field for parafunction or vertical dimension:
 * those are the problem chips and the "Vertical dimension" plan row.
 */
import type { SampleRecipe } from '../recipe';

const UPPER_ANT = ['13', '12', '11', '21', '22', '23'];
const LOWER_ANT = ['33', '32', '31', '41', '42', '43'];

export const recipe: SampleRecipe = {
  specialty: 'fullrehab',
  caseType: 'Worn dentition',
  patient: {
    name: { en: 'Sample Patient', ar: 'مريض تجريبي' },
    age: '56',
    gender: 'Male',
    cc: 'My teeth are worn down',
  },
  look: {
    dentition: 'permanent',
    crowding: { before: 0.2, after: 0.05 },
    whiteness: { before: 0.3, after: 0.72 },
    gingiva: { before: 'mild', during: 'healthy', after: 'healthy' },
    wear: { before: 0.7, after: 0 },
    overjet: { before: 1.5, after: 2.5 },
    overbite: { before: 4.5, after: 2.5 },
    molarClass: 1,
    appliance: { before: 'none' },
    seed: 56,
  },
  teeth: {
    dentition: 'permanent',
    findings: {
      // the collapsed posterior support
      'missing.extracted': ['36', '46'],
      // bruxism: attrition of the front teeth (short clinical crowns); acid erosion on the palatal side of the upper central incisors
      'wear.attrition': [...UPPER_ANT, ...LOWER_ANT],
      'wear.erosion': ['11', '21'],
      // failing amalgams
      'restoration.defective': ['26', '47'],
      // 25: fractured with the pulp exposed
      'fractured.crown.pulp': ['25'],
      'pulp.irreversible': ['25'],
    },
  },
  tools: {
    shade: {
      system: 'classical',
      target: 'A1',
      records: [
        {
          id: 'r1',
          teeth: UPPER_ANT,
          shade: 'A1',
          translucency: 'medium',
          characterisation: { en: 'Soft mamelons and incisal translucency, lighter than the worn teeth', ar: 'حدبات ناعمة وشفافية قاطعة، أفتح من الأسنان المتآكلة' },
        },
        { id: 'r2', teeth: LOWER_ANT, shade: 'A2', translucency: 'medium' },
        {
          id: 'r3',
          teeth: ['26', '36', '46', '47'],
          shade: 'A2',
          translucency: 'low',
          characterisation: { en: 'Monolithic zirconia with light fissure staining', ar: 'زركون أحادي الكتلة مع تلوين خفيف للشقوق' },
        },
        { id: 'r4', teeth: ['25'], shade: 'A2', stump: 'ND3', translucency: 'low' },
      ],
      bleaching: 'none',
    },
    prosthoDiagnosis: {
      kennedyUpper: { value: 'dentate', decision: 'accepted', suggested: 'dentate' },
      modsUpper: { value: '0', decision: 'accepted', suggested: '0' },
      kennedyLower: { value: 'III', decision: 'accepted', suggested: 'III' },
      modsLower: { value: '1', decision: 'accepted', suggested: '1' },
      pdiJaw: 'I',
      pdiExtent: 'I',
      pdiAbutments: 'IV',
      pdiOcclusion: 'IV',
      pdiClass: { value: 'IV', decision: 'accepted', suggested: 'IV' },
      ridgeUpper: 'I',
      ridgeLower: 'III',
      seibertUpper: 'none',
      seibertLower: 'none',
    },
    abutmentEval: {
      abutments: [
        {
          id: 'a25',
          tooth: ['25'],
          crownLength: 6,
          rootLength: 13.5,
          mobility: '0',
          probing: 3,
          endo: 'treatedSound',
          remaining: 'walls1',
          ferrule: 2,
          grade: { value: 'questionable', decision: 'accepted', suggested: 'questionable' },
        },
        {
          id: 'a26',
          tooth: ['26'],
          crownLength: 7.5,
          rootLength: 12,
          mobility: '0',
          probing: 3,
          endo: 'vital',
          remaining: 'walls2',
          ferrule: 2,
          grade: { value: 'favourable', decision: 'accepted', suggested: 'favourable' },
        },
        {
          id: 'a47',
          tooth: ['47'],
          crownLength: 7,
          rootLength: 13.5,
          mobility: '1',
          probing: 3,
          endo: 'vital',
          remaining: 'walls2',
          ferrule: 2,
          grade: { value: 'favourable', decision: 'accepted', suggested: 'favourable' },
        },
      ],
    },
  },
  problems: {
    'Teeth & restorations': ['Multiple failing restorations', 'Multiple missing teeth', 'Short clinical crowns'],
    'Occlusion & TMJ': ['Loss of vertical dimension', 'Generalised tooth wear', 'Missing posterior support', 'Bruxism / parafunction'],
    Periodontium: ['Gingivitis'],
    'Aesthetics & function': ['Unesthetic smile', 'Short or worn front teeth', 'Reduced lower face height'],
  },
  keyFindings: [
    { text: 'Generalised tooth wear', flag: true },
    { text: 'Loss of vertical dimension', flag: true },
    { text: 'Bruxism facets' },
    { text: 'Failing restorations' },
    {
      text: {
        en: 'Front teeth worn by 2 to 3 mm and lower face height reduced: no room for crowns without opening the bite 3 mm',
        ar: 'تآكل الأسنان الأمامية بمقدار 2 إلى 3 مم وانخفاض ارتفاع الوجه السفلي: لا توجد مساحة للتيجان دون رفع العضة 3 مم',
      },
    },
  ],
  treatments: [
    // 25 (the crown comes first in the list: a step named "crown lengthening" or "post and core" on the same tooth could otherwise be taken for the crown's step)
    { item: 'crown.zirconia', teeth: ['25'], why: ['Protect restorations'] },
    { item: 'rct', teeth: ['25'], why: [{ en: 'Irreversible pulpitis after the fracture', ar: 'التهاب لب غير عكوس بعد الكسر' }] },
    { item: 'postCore.fibre', teeth: ['25'], why: [{ en: 'One wall left, retention for the core', ar: 'بقي جدار واحد، لتثبيت البناء' }] },
    // stabilisation: the two failing amalgams are replaced by core build-ups (one step per tooth)
    { item: 'restoration.coreBuildUp', teeth: ['26', '47'] },
    // implants at the two missing molars, crowns after healing
    { item: 'implant.delayed', teeth: ['36', '46'] },
    { item: 'crown.implantSupported', teeth: ['36', '46'] },
    // definitive zirconia crowns on the worn front teeth and on the two teeth that had failing fillings
    { item: 'crown.zirconia', teeth: [...UPPER_ANT, ...LOWER_ANT] },
    { item: 'crown.zirconia', teeth: ['26', '47'] },
  ],
  planRows: {
    Diagnosis: [
      { value: 'Worn dentition with loss of vertical dimension', why: ['Clinical examination', 'Mounted casts and wax-up'] },
      { value: 'Partially edentulous arches', why: ['Radiographic findings'] },
    ],
    'Vertical dimension': [{ value: 'Increase by 3 mm', why: ['Test first with provisionals', 'Occlusal splint trial successful', 'Restore lost facial height', 'Space for restorative material'] }],
    'Occlusal scheme': [
      { value: 'Reconstruct in centric relation', why: ['Stable jaw position'] },
      { value: 'Canine guidance', why: ['Reduce lateral forces', 'Protect restorations'] },
    ],
    'Prosthesis type': [
      { value: 'Full-coverage crowns', why: ['Restore function & aesthetics', 'Distribute occlusal load'] },
      { value: 'Onlays and partial coverage', why: ['Conserve tooth structure'] },
    ],
    'Sequence & provisionals': [
      { value: 'Staged: control, then rebuild', why: ['Keep a stable bite during treatment', 'Allow healing between stages'] },
      { value: 'Full-arch provisionals first', why: ['Test aesthetics and function'] },
    ],
    Maintenance: [
      { value: 'Night guard', why: ['Protect restorations'] },
      { value: 'Cleaning visits every 3 months', why: ['Prevent relapse'] },
      { value: 'Implant maintenance', why: ['Monitor implants'] },
      { value: 'Occlusal check at each visit', why: ['Detect early wear'] },
    ],
  },
  steps: {
    'Endodontic & periodontal treatment': ['Non-surgical periodontal therapy'],
    'Stabilisation & disease control': ['Full-mouth records and photos', 'Oral hygiene instruction', 'Occlusal splint', 'Diagnostic wax-up', 'Diagnostic mock-up'],
    'Surgery & implants': ['Healing and osseointegration'],
    'Provisional restorations': ['Tooth preparation', 'Full-arch provisional restorations', 'Increase vertical dimension on provisionals', 'Adaptation period', 'Provisional review'],
    'Definitive prosthetics': ['Final impressions or scans', 'Bisque try-in', 'Final cementation or delivery'],
    'Occlusion check & maintenance': ['Night guard delivery'],
  },
  done: [
    { of: 'Full-mouth records and photos', daysAgo: 120 },
    { of: 'Oral hygiene instruction', daysAgo: 112 },
    { of: 'Non-surgical periodontal therapy', daysAgo: 105 },
    { of: 'restoration.coreBuildUp', daysAgo: 92 },
    { of: 'Occlusal splint', daysAgo: 84 },
    { of: 'rct', daysAgo: 80 },
    { of: 'postCore.fibre', daysAgo: 56 },
    { of: 'Diagnostic wax-up', daysAgo: 49 },
    { of: 'Diagnostic mock-up', daysAgo: 42 },
  ],
  nextVisitInDays: 8,
  photos: [
    { cat: 'extraoral', kind: 'smile', phase: 'before', name: 'Smile before.jpg', cover: true, role: 'before' },
    { cat: 'extraoral', kind: 'smile', phase: 'after', name: 'Smile after.jpg', cover: true, role: 'after' },
    { cat: 'intraoral', kind: 'retracted', phase: 'before', name: 'Retracted frontal before worn.jpg', role: 'before', forFinding: 'i:teeth|wear.attrition' },
    { cat: 'intraoral', kind: 'retracted', phase: 'after', name: 'Retracted frontal after.jpg', cover: true, role: 'after' },
    { cat: 'intraoral', kind: 'occlusalUpper', phase: 'before', name: 'Upper occlusal before worn.jpg' },
    { cat: 'intraoral', kind: 'occlusalLower', phase: 'before', name: 'Lower occlusal before worn and missing 36 46.jpg', forFinding: 'i:teeth|missing.extracted' },
    { cat: 'intraoral', kind: 'occlusalUpper', phase: 'after', name: 'Upper occlusal after.jpg' },
    { cat: 'intraoral', kind: 'occlusalLower', phase: 'after', name: 'Lower occlusal after with implant crowns.jpg' },
    { cat: 'shade', kind: 'retracted', phase: 'before', name: 'Shade selection with tabs against the worn front teeth.jpg' },
    { cat: 'opg', kind: 'pano', phase: 'before', name: 'Panoramic before.jpg', cover: true },
    { cat: 'radiograph', kind: 'periapical', phase: 'before', tooth: '25', name: 'Periapical 25 fractured premolar.jpg', forFinding: 'i:teeth|fractured.crown.pulp' },
    { cat: 'radiograph', kind: 'bitewing', phase: 'before', name: 'Bitewing posterior teeth failing amalgams.jpg' },
    { cat: 'during', kind: 'retracted', phase: 'during', name: 'Retracted frontal after stabilisation before provisionals.jpg' },
    { cat: 'final', kind: 'lateralRight', phase: 'after', name: 'Final result right buccal.jpg' },
  ],
};
