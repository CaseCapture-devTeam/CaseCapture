import type { PhotoKind } from '@/domain/types';
import {
  LEGACY_CASE_TYPES,
  LEGACY_PHOTO_CATS,
  LEGACY_SPECIALTIES,
  type LegacyColumn,
  type LegacyPlanRow,
} from './legacyData';
import type { ClinicalConfig } from './widgets/clinicalConfig';

export interface PhotoCategory {
  id: string;
  label: string;
  kind: PhotoKind;
}

export interface ShotSpec {
  /** Short label shown in the guided checklist. */
  label: string;
  /** Category the shot belongs to. */
  cat: string;
  /** Silhouette icon id (see ShotIcon). */
  icon: 'face-front' | 'face-profile' | 'face-smile' | 'face-34' | 'intra-front' | 'intra-right' | 'intra-left' | 'occ-upper' | 'occ-lower' | 'xray-pano' | 'xray-ceph' | 'xray-pa' | 'xray-cbct' | 'tooth';
}

/**
 * A problem-list column or treatment phase. Cases store what was typed under the column's SLOT (as text: "0", "1" ...), which
 * for the standard content is simply its position. A dentist's own template gives every column a fixed `slot`, so moving or
 * removing columns never moves what is already saved in cases (see features/templates/identity.ts).
 */
export interface Column extends LegacyColumn {
  slot?: number;
}

/** A treatment-plan row. `key` is the name the row had when it was first customised: it keeps old cases and learned suggestions attached after a rename. */
export interface PlanRowSpec extends LegacyPlanRow {
  key?: string;
}

export interface Specialty {
  id: string;
  name: string;
  nameAr: string;
  icon: string;
  desc: string;
  descAr: string;
  titles: { problem: string; steps: string; plan: string };
  problem: Column[];
  steps: Column[];
  plan: PlanRowSpec[];
  findings: string[];
  cc: string[];
  caseTypes: string[];
  photoCats: PhotoCategory[];
  shots: ShotSpec[];
  /** Clinical widgets shown in the "Clinical" step (ids from the widget registry). */
  widgets: string[];
  /** A dentist's own choice of clinical tools and their settings (only on a template; see widgets/clinicalConfig.ts). */
  clinical?: ClinicalConfig;
  /** Built-in (true) or user-cloned template. */
  builtIn: boolean;
  /** Only on a dentist's OWN template (made from scratch, id `t_…`): taken off the New case list. Cases that use it still open (see content/merge.ts). */
  hidden?: boolean;
  /** Only on a dentist's own template: when it was deleted. The row stays as a tombstone so the deletion syncs; it is listed nowhere and still opens the cases that use it. */
  deletedAt?: number;
}

const AR: Record<string, [string, string]> = {
  ortho: ['تقويم الأسنان', 'التقويم، المصففات الشفافة، النمو والإطباق'],
  endo: ['علاج الجذور', 'حشو العصب، أمراض اللب وما حول الذروة'],
  perio: ['أمراض اللثة', 'اللثة، العظم ودعامات الزرعات'],
  prostho: ['التركيبات', 'التيجان، الجسور وأطقم الأسنان'],
  surgery: ['جراحة الفم', 'الخلع، الأسنان المطمورة والآفات'],
  pedo: ['طب أسنان الأطفال', 'علاج الأطفال والوقاية'],
  cosmetic: ['التجميل وتصميم الابتسامة', 'القشور، التبييض وتصميم الابتسامة'],
  resto: ['العلاج التحفظي', 'الحشوات وطب الأسنان الترميمي'],
  implant: ['زراعة الأسنان', 'جراحة الزرعات وتركيباتها'],
  general: ['عام / أخرى', 'قالب مرن لأي حالة'],
  oralmed: ['طب الفم والتشخيص', 'آفات الغشاء المخاطي والتشخيص'],
  tmd: ['المفصل الفكي والإطباق', 'اضطرابات المفصل والألم الفموي الوجهي'],
  aligner: ['المصففات الشفافة', 'التخطيط الرقمي والمصففات'],
  sleep: ['طب أسنان النوم', 'الشخير وانقطاع النفس الانسدادي'],
};

const STD = {
  faceFront: { label: 'Frontal (rest)', cat: 'extraoral', icon: 'face-front' },
  faceSmile: { label: 'Frontal smile', cat: 'extraoral', icon: 'face-smile' },
  faceProfile: { label: 'Right profile', cat: 'extraoral', icon: 'face-profile' },
  face34: { label: '¾ smile', cat: 'extraoral', icon: 'face-34' },
  intraFront: { label: 'Frontal (occlusion)', cat: 'intraoral', icon: 'intra-front' },
  intraRight: { label: 'Right buccal', cat: 'intraoral', icon: 'intra-right' },
  intraLeft: { label: 'Left buccal', cat: 'intraoral', icon: 'intra-left' },
  occU: { label: 'Upper occlusal', cat: 'intraoral', icon: 'occ-upper' },
  occL: { label: 'Lower occlusal', cat: 'intraoral', icon: 'occ-lower' },
  opg: { label: 'Panoramic (OPG)', cat: 'opg', icon: 'xray-pano' },
  ceph: { label: 'Lateral ceph', cat: 'ceph', icon: 'xray-ceph' },
} satisfies Record<string, ShotSpec>;

const SHOTS: Record<string, ShotSpec[]> = {
  ortho: [STD.faceFront, STD.faceSmile, STD.faceProfile, STD.face34, STD.intraFront, STD.intraRight, STD.intraLeft, STD.occU, STD.occL, STD.opg, STD.ceph],
  endo: [
    { label: 'Clinical view', cat: 'intraoral', icon: 'tooth' },
    { label: 'Pre-op PA', cat: 'preop', icon: 'xray-pa' },
    { label: 'Working length', cat: 'worklen', icon: 'xray-pa' },
    { label: 'Post-op PA', cat: 'postop', icon: 'xray-pa' },
  ],
  perio: [
    { label: 'Frontal (retracted)', cat: 'intraoral', icon: 'intra-front' },
    { label: 'Right buccal', cat: 'intraoral', icon: 'intra-right' },
    { label: 'Left buccal', cat: 'intraoral', icon: 'intra-left' },
    { label: 'Full-mouth PA / BW', cat: 'radiograph', icon: 'xray-pa' },
    { label: 'Perio chart', cat: 'chart', icon: 'tooth' },
  ],
  prostho: [
    { label: 'Smile', cat: 'extraoral', icon: 'face-smile' },
    { label: 'Preparation', cat: 'intraoral', icon: 'tooth' },
    { label: 'Shade tab', cat: 'shade', icon: 'tooth' },
    { label: 'Radiograph', cat: 'radiograph', icon: 'xray-pa' },
  ],
  surgery: [STD.faceFront, STD.intraFront, STD.opg, { label: 'CBCT slice', cat: 'cbct', icon: 'xray-cbct' }],
  pedo: [STD.faceFront, STD.intraFront, STD.occU, STD.occL, { label: 'Bitewings', cat: 'radiograph', icon: 'xray-pa' }],
  cosmetic: [STD.faceSmile, STD.face34, { label: 'Retracted frontal', cat: 'intraoral', icon: 'intra-front' }, { label: 'Shade / mock-up', cat: 'shade', icon: 'tooth' }],
  resto: [{ label: 'Pre-op tooth', cat: 'intraoral', icon: 'tooth' }, { label: 'Shade', cat: 'shade', icon: 'tooth' }, { label: 'Bitewing / PA', cat: 'radiograph', icon: 'xray-pa' }],
  implant: [STD.intraFront, { label: 'Site (occlusal)', cat: 'intraoral', icon: 'occ-upper' }, STD.opg, { label: 'CBCT planning', cat: 'cbct', icon: 'xray-cbct' }],
  general: [STD.faceFront, STD.intraFront, STD.opg],
  // These two have no panoramic category, so they get shots that point at categories they really have.
  oralmed: [STD.faceFront, STD.intraFront, { label: 'Imaging', cat: 'radiograph', icon: 'xray-pano' }],
  sleep: [STD.faceProfile, STD.intraFront, STD.ceph],
};

const WIDGETS: Record<string, string[]> = {
  ortho: ['teeth', 'orthoAnalysis', 'ceph', 'caseComplexity', 'teethPlan'],
  endo: ['teeth', 'canals', 'medicalRisk', 'teethPlan'],
  perio: ['teeth', 'perioChart', 'medicalRisk', 'teethPlan'],
  prostho: ['teeth', 'shade', 'prosthoDiagnosis', 'abutmentEval', 'teethPlan'],
  surgery: ['teeth', 'medicalRisk', 'thirdMolar', 'lesion', 'teethPlan'],
  pedo: ['teeth', 'pedoRisk', 'pedoTrauma', 'pedoPulp', 'teethPlan'],
  cosmetic: ['teeth', 'shade', 'smileDesign', 'faceAnalysis', 'teethPlan'],
  resto: ['teeth', 'shade', 'cariesRecord', 'cariesRisk', 'teethPlan'],
  implant: ['teeth', 'implantSite', 'medicalRisk', 'implantRisk', 'implantSurgery', 'teethPlan'],
  general: ['teeth', 'medicalRisk', 'bpeScreen', 'cariesRisk', 'softTissueScreen', 'teethPlan'],
  oralmed: ['medicalRisk', 'oralLesion'],
  tmd: ['tmdExam'],
  aligner: ['teeth', 'orthoAnalysis', 'alignerPlan', 'caseComplexity', 'teethPlan'],
  sleep: ['sleepScreen', 'tmdExam'],
};

/* ---------- Specialties that did not exist in v1 (data only) ---------- */
const NEW_SPECIALTIES: Record<string, Omit<Specialty, 'id' | 'nameAr' | 'descAr' | 'shots' | 'widgets' | 'builtIn'>> = {
  oralmed: {
    name: 'Oral Medicine', icon: '🔬', desc: 'Mucosal lesions & diagnosis',
    titles: { problem: 'Clinical findings', steps: 'Management', plan: 'Diagnostic plan' },
    problem: [
      { label: 'Lesion description', presets: ['White lesion', 'Red lesion', 'Ulcer', 'Vesiculobullous', 'Pigmented', 'Swelling / mass', 'Well-defined', 'Ill-defined', 'Indurated'] },
      { label: 'Site', presets: ['Buccal mucosa', 'Lateral tongue', 'Floor of mouth', 'Palate', 'Gingiva', 'Lip', 'Retromolar area'] },
      { label: 'Risk factors', presets: ['Smoking', 'Alcohol', 'Betel / areca', 'Immunosuppression', 'Sun exposure', 'Chronic trauma'] },
      { label: 'Differential diagnosis', presets: ['Lichen planus', 'Leukoplakia', 'Candidiasis', 'Aphthous ulcer', 'Traumatic ulcer', 'Mucocele', 'Fibroma', 'SCC — rule out'] },
    ],
    steps: [
      { label: 'Investigation', presets: ['Photograph lesion', 'Incisional biopsy', 'Excisional biopsy', 'Blood tests', 'Swab / culture', 'Imaging'] },
      { label: 'Treatment', presets: ['Remove irritant', 'Topical steroid', 'Antifungal', 'Analgesic mouthwash', 'Referral'] },
      { label: 'Follow-up', presets: ['Review in 2 weeks', 'Review in 3 months', 'Histopathology review', 'Long-term surveillance'] },
    ],
    plan: [
      { label: 'Working diagnosis', presets: ['Oral lichen planus', 'Leukoplakia', 'Pseudomembranous candidiasis', 'Recurrent aphthous stomatitis'], why: ['Clinical appearance', 'History & duration', 'Biopsy confirmed'] },
      { label: 'Investigation', presets: ['Incisional biopsy', 'Excisional biopsy', 'Blood tests', 'None'], why: ['Definitive diagnosis', 'Exclude dysplasia', 'Systemic cause suspected'] },
      { label: 'Management', presets: ['Topical corticosteroid', 'Antifungal therapy', 'Observation', 'Surgical excision', 'Specialist referral'], why: ['Symptom control', 'Remove lesion', 'Monitor for change'] },
    ],
    findings: ['White patch', 'Non-healing ulcer', 'Burning sensation', 'Lump', 'Red patch', 'Recurrent ulcers'],
    cc: ['I have a white patch in my mouth', 'I have an ulcer that does not heal', 'My mouth burns', 'There is a lump in my cheek', 'I keep getting mouth ulcers'],
    caseTypes: ['Diagnosis', 'Biopsy', 'Follow-up'],
    photoCats: [
      { id: 'intraoral', label: 'Lesion photos', kind: 'intra' },
      { id: 'extraoral', label: 'Extraoral', kind: 'face' },
      { id: 'radiograph', label: 'Imaging', kind: 'rad' },
      { id: 'during', label: 'Biopsy / treatment', kind: 'during' },
      { id: 'final', label: 'Review', kind: 'final' },
    ],
  },
  tmd: {
    name: 'TMD / Occlusion', icon: '🦴', desc: 'Jaw joint, orofacial pain & occlusion',
    titles: { problem: 'Examination', steps: 'Management', plan: 'Treatment plan' },
    problem: [
      { label: 'Symptoms', presets: ['Joint pain', 'Muscle pain', 'Clicking', 'Crepitus', 'Locking', 'Headache', 'Ear pain'] },
      { label: 'Examination', presets: ['Limited opening', 'Deviation on opening', 'Deflection on opening', 'Masseter tenderness', 'Temporalis tenderness', 'Joint tenderness'] },
      { label: 'Contributing factors', presets: ['Bruxism', 'Clenching', 'Stress', 'Poor sleep', 'Occlusal interference', 'Trauma'] },
      { label: 'Diagnosis (DC/TMD)', presets: ['Myalgia', 'Local myalgia', 'Myofascial pain', 'Myofascial pain with referral', 'Arthralgia', 'Headache attributed to TMD', 'Disc displacement with reduction', 'Disc displacement with reduction and intermittent locking', 'Disc displacement without reduction', 'Degenerative joint disease', 'Subluxation'] },
    ],
    steps: [
      { label: 'Conservative', presets: ['Education & reassurance', 'Soft diet', 'Jaw exercises', 'Heat / cold', 'NSAIDs', 'Habit reversal'] },
      { label: 'Appliance', presets: ['Stabilisation splint', 'Anterior repositioning splint', 'Splint adjustment'] },
      { label: 'Review / referral', presets: ['Review in 4 weeks', 'Physiotherapy referral', 'Maxillofacial referral', 'Imaging (MRI/CBCT)'] },
    ],
    plan: [
      { label: 'Diagnosis', presets: ['Myalgia', 'Local myalgia', 'Myofascial pain', 'Myofascial pain with referral', 'Arthralgia', 'Headache attributed to TMD', 'Disc displacement with reduction', 'Disc displacement with reduction and intermittent locking', 'Disc displacement without reduction', 'Degenerative joint disease', 'Subluxation'], why: ['DC/TMD criteria', 'Clinical examination', 'Imaging findings'] },
      { label: 'Splint therapy', presets: ['Upper stabilisation splint', 'Lower stabilisation splint', 'None'], why: ['Reduce parafunction load', 'Protect teeth', 'Muscle relaxation'] },
      { label: 'Adjuncts', presets: ['Physiotherapy', 'Medication', 'Occlusal adjustment', 'Botox referral'], why: ['Pain control', 'Improve function'] },
    ],
    findings: ['Clicking', 'Limited opening', 'Muscle tenderness', 'Bruxism facets', 'Deviation on opening'],
    cc: ['My jaw clicks', 'My jaw hurts', 'I can’t open my mouth fully', 'I grind my teeth at night', 'I have headaches in the morning'],
    caseTypes: ['Myofascial pain', 'Joint disorder', 'Occlusal rehabilitation'],
    photoCats: [
      { id: 'extraoral', label: 'Extraoral', kind: 'face' },
      { id: 'intraoral', label: 'Intraoral / wear', kind: 'intra' },
      { id: 'opg', label: 'Panoramic (OPG)', kind: 'opg' },
      { id: 'cbct', label: 'CBCT / MRI', kind: 'rad' },
      { id: 'during', label: 'Splint / during', kind: 'during' },
      { id: 'final', label: 'Review', kind: 'final' },
    ],
  },
  aligner: {
    name: 'Clear Aligners', icon: '🪥', desc: 'Digital planning & aligner therapy',
    titles: { problem: 'Problem list', steps: 'Aligner stages', plan: 'Aligner plan' },
    problem: [
      { label: 'Dental', presets: ['Crowding', 'Spacing', 'Rotations', 'Deep bite', 'Open bite', 'Crossbite', 'Midline shift', 'Flared incisors'] },
      { label: 'Skeletal', presets: ['Class I', 'Mild Class II', 'Mild Class III', 'Normal vertical'] },
      { label: 'Esthetic', presets: ['Uneven smile line', 'Black triangles', 'Gummy smile', 'Narrow arch'] },
      { label: '', presets: [] },
    ],
    steps: [
      { label: 'Records & planning', presets: ['Intraoral scan', 'Photos', 'Radiographs', 'ClinCheck / setup review', 'Consent'] },
      { label: 'Active treatment', presets: ['Attachments bonded', 'IPR', 'Aligner change every 7 days', 'Elastics', 'Mid-course review'] },
      { label: 'Refinement & retention', presets: ['Refinement scan', 'Additional aligners', 'Remove attachments', 'Retainers delivered'] },
    ],
    plan: [
      { label: 'System', presets: ['Invisalign', 'Spark', 'In-house aligners', 'ClearCorrect'], why: ['Predictable movements', 'Patient preference', 'Cost'] },
      { label: 'Number of aligners', presets: ['Up to 14', '15–26', '27–40', '40+'], why: ['Complexity of movement'] },
      { label: 'Auxiliaries', presets: ['Attachments', 'IPR', 'Class II elastics', 'Precision cuts', 'Bite ramps'], why: ['Improve tracking', 'Create space', 'Correct AP relation'] },
      { label: 'Retention', presets: ['Vivera / Essix', 'Fixed lingual retainer', 'Both'], why: ['Prevent relapse'] },
    ],
    findings: ['Crowding', 'Spacing', 'Rotations', 'Deep bite', 'Crossbite', 'Midline shift'],
    cc: ['I want straight teeth without braces', 'My teeth shifted after braces', 'I don’t like the gaps', 'My front teeth are crooked'],
    caseTypes: ['Comprehensive', 'Lite / express', 'Relapse retreatment'],
    photoCats: [
      { id: 'extraoral', label: 'Extraoral (face)', kind: 'face' },
      { id: 'intraoral', label: 'Intraoral', kind: 'intra' },
      { id: 'opg', label: 'Panoramic (OPG)', kind: 'opg' },
      { id: 'ceph', label: 'Cephalometric', kind: 'ceph' },
      { id: 'setup', label: 'Digital setup', kind: 'rad' },
      { id: 'during', label: 'Progress', kind: 'during' },
      { id: 'final', label: 'Final result', kind: 'final' },
    ],
  },
  sleep: {
    name: 'Sleep Dentistry', icon: '🌙', desc: 'Snoring & obstructive sleep apnea',
    titles: { problem: 'Screening', steps: 'Therapy steps', plan: 'Sleep plan' },
    problem: [
      { label: 'Symptoms', presets: ['Loud snoring', 'Witnessed apneas', 'Daytime sleepiness', 'Morning headache', 'Dry mouth', 'Bruxism'] },
      { label: 'Screening', presets: ['OSA risk factors ≥ 3', 'Epworth > 10', 'Mallampati III–IV', 'Large neck circumference', 'BMI > 30'] },
      { label: 'Oral findings', presets: ['Scalloped tongue', 'Retrognathic mandible', 'Narrow maxilla', 'Enlarged tonsils', 'Low soft palate'] },
      { label: '', presets: [] },
    ],
    steps: [
      { label: 'Diagnosis', presets: ['Sleep physician referral', 'Polysomnography', 'Home sleep test', 'Records & scans'] },
      { label: 'Appliance', presets: ['Mandibular advancement device', 'Titration', 'Morning repositioner'] },
      { label: 'Follow-up', presets: ['Efficacy sleep study', 'Check TMJ & occlusion', 'Annual review'] },
    ],
    plan: [
      { label: 'Diagnosis', presets: ['Primary snoring', 'Mild OSA', 'Moderate OSA', 'Severe OSA (AHI >= 30)', 'Severe OSA (CPAP intolerant)'], why: ['Sleep study AHI', 'Physician diagnosis'] },
      { label: 'Appliance', presets: ['Custom MAD (titratable)', 'Monoblock', 'Tongue-retaining device'], why: ['Advance mandible', 'Maintain airway patency'] },
      { label: 'Monitoring', presets: ['Follow-up sleep study', 'Side-effect review'], why: ['Confirm efficacy', 'Detect bite changes'] },
    ],
    findings: ['Loud snoring', 'Daytime sleepiness', 'Retrognathic mandible', 'Scalloped tongue', 'Bruxism'],
    cc: ['My partner says I snore loudly', 'I wake up tired', 'I can’t tolerate CPAP', 'I stop breathing at night'],
    caseTypes: ['Snoring', 'OSA — oral appliance', 'CPAP adjunct'],
    photoCats: [
      { id: 'extraoral', label: 'Profile / airway', kind: 'face' },
      { id: 'intraoral', label: 'Intraoral', kind: 'intra' },
      { id: 'ceph', label: 'Ceph / airway', kind: 'ceph' },
      { id: 'radiograph', label: 'Sleep study / imaging', kind: 'rad' },
      { id: 'during', label: 'Appliance', kind: 'during' },
      { id: 'final', label: 'Review', kind: 'final' },
    ],
  },
};

export const CAT_PROFILE: PhotoCategory = { id: 'profile', label: 'Cover / profile photo', kind: 'profile' };
export const CAT_STEPS: PhotoCategory = { id: 'steps', label: 'Treatment-step photos', kind: 'steps' };
export const CAT_UNUSED: PhotoCategory = { id: 'unused', label: "Don't use", kind: 'unused' };

function build(id: string): Specialty {
  const legacy = LEGACY_SPECIALTIES[id];
  const extra = NEW_SPECIALTIES[id];
  const base = legacy
    ? {
        ...legacy,
        caseTypes: LEGACY_CASE_TYPES[id] ?? LEGACY_CASE_TYPES.general,
        photoCats: (LEGACY_PHOTO_CATS[id] ?? LEGACY_PHOTO_CATS.general) as PhotoCategory[],
      }
    : extra;
  const [nameAr, descAr] = AR[id] ?? [base.name, base.desc];
  return {
    id,
    ...base,
    nameAr,
    descAr,
    shots: SHOTS[id] ?? SHOTS.general,
    widgets: WIDGETS[id] ?? [],
    builtIn: true,
  };
}

export const BUILT_IN_ORDER = ['ortho', 'aligner', 'endo', 'perio', 'prostho', 'implant', 'surgery', 'pedo', 'cosmetic', 'resto', 'oralmed', 'tmd', 'sleep', 'general'];

export const BUILT_IN_SPECIALTIES: Record<string, Specialty> = Object.fromEntries(
  BUILT_IN_ORDER.map((id) => [id, build(id)]),
);

/** Full category list for a specialty: cover photo + specialty categories + step photos + unused. */
export function photoCategoriesFor(sp: Specialty): PhotoCategory[] {
  return [CAT_PROFILE, ...sp.photoCats.map((c) => ({ ...c })), CAT_STEPS, CAT_UNUSED];
}

/** Map a classifier kind to the closest category the specialty actually has. */
export function resolveKind(cats: PhotoCategory[], kind: string): string {
  const hit = cats.find((c) => c.kind === kind);
  if (hit) return hit.id;
  const fb: Record<string, string> = { opg: 'rad', ceph: 'rad', rad: 'intra', face: 'intra', intra: 'intra', during: 'during', final: 'final' };
  let k = kind;
  for (let i = 0; fb[k] && i < 5; i++) {
    const h = cats.find((c) => c.kind === fb[k]);
    if (h) return h.id;
    k = fb[k];
  }
  const any = cats.find((c) => !['profile', 'unused', 'steps'].includes(c.id));
  return any ? any.id : 'unused';
}

/** Photo categories that get their own slide in the deck (not cover/unused/during/final/steps). */
export function deckPhotoCats(cats: PhotoCategory[]): PhotoCategory[] {
  return cats.filter((c) => !['profile', 'unused'].includes(c.id) && !['during', 'final', 'steps'].includes(c.kind));
}
