/** Test fixtures: a believable filled-in case for any built-in specialty (never imported by app code). */
import { justifyKey, type CaseRecord, type PhotoRecord, type PointPhotos } from '@/domain/types';
import { getSpecialty } from '@/app/stores';
import type { CreditMember } from '@/features/team/credit';
import { blankCase } from '@/features/cases/repo';
import { addStage, addStepPhoto, cycleMark, markKey, setAddedSteps, setOwner } from '@/features/cases/journey';
import { diagnosisPoints } from '@/features/cases/diagnosisPoints';
import { addPointPhoto } from '@/features/cases/pointPhotos';
import { treeFor } from '@/features/specialties/widgets/teeth/options.store';
import { deckPhotoCats, type Specialty } from '@/features/specialties/catalog';
import { WIDGET_SCHEMAS } from '@/features/specialties/widgets/registry';
import type { Field } from '@/features/specialties/widgets/schema';
import { TOOTH_STATUSES } from '@/features/specialties/widgets/teeth/model';
import { PLAN_ITEM_IDS } from '@/features/specialties/widgets/teeth/planModel';

export interface Fixture {
  c: CaseRecord;
  sp: Specialty;
  photos: PhotoRecord[];
}

/** Believable clinical-widget data for whichever widgets the specialty has (so the deck tests cover the widget slides too). */
export function fixtureWidgets(ids: readonly string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (ids.includes('teeth')) {
    out.teeth = {
      formatVersion: 1, system: 'FDI', dentition: 'permanent',
      teeth: { '16': { status: ['caries', 'crown'] }, '18': { status: ['missing'] }, '28': { status: ['missing'] }, '26': { status: ['rct'] }, '36': { status: ['other'], note: 'cracked cusp' } },
    };
  }
  if (ids.includes('ceph')) out.ceph = { formatVersion: 1, sna: 86, snb: 79, fma: 31, impa: 98, nla: 90 };
  if (ids.includes('orthoAnalysis')) out.orthoAnalysis = { formatVersion: 1, molarR: 'II', overjet: 7, overbite: 5, crowdingU: 9, crossbite: ['16', '26'], habits: ['digit'] };
  if (ids.includes('perioChart')) {
    out.perioChart = {
      formatVersion: 1,
      smoking: 'heavy',
      teeth: {
        '16': { pd: [3, 6, 4, 3, 5, 3], bop: [1, 2, 4], recB: 1, recL: 0, mob: 1, fur: 2 },
        '26': { pd: [2, 3, 3, 2, 3, 2], bop: [0], recB: 0, recL: 0 },
        '36': { pd: [3, 4, 3, 3, 7, 3], bop: [4], recB: 0, recL: 1, plaque: true },
        '46': { pd: [2, 2, 3, 2, 2, 2], recB: 0, recL: 0 },
      },
    };
  }
  if (ids.includes('implantSite')) {
    out.implantSite = {
      formatVersion: 1,
      sites: [
        { id: 'a1', tooth: ['36'], boneWidth: 7, boneHeight: 11, density: 'D3', keratinized: 3, mdSpace: 9, restSpace: 9, vitalStructure: 'ian', vitalDistance: 1.5, diameter: 4.1, length: 10, timing: 'delayed', loading: 'conventional', grafting: 'none', restoration: 'cement' },
        { id: 'a2', tooth: ['25'], boneWidth: 5, boneHeight: 8, diameter: 4, grafting: 'sinusCrestal' },
      ],
    };
  }
  if (ids.includes('shade')) out.shade = { formatVersion: 1, system: 'classical', target: 'A2', bleaching: 'office', records: [{ id: 's1', teeth: ['11', '21'], shade: 'A2', stump: 'ND3', translucency: 'high' }] };
  if (ids.includes('medicalRisk')) out.medicalRisk = { formatVersion: 1, asa: 'III', conditions: ['diabetes', 'anticoagulant'], hba1c: 9.4, inr: 4.2, allergies: 'Penicillin' };
  if (ids.includes('pedoRisk')) out.pedoRisk = { formatVersion: 1, riskFactors: { sugarFrequent: true, bottleNight: true }, findings: { whiteSpots: true }, protective: { fluorideBrush: true }, dp: 3, fp: 1, frankl: '2' };
  if (ids.includes('smileDesign')) out.smileDesign = { formatVersion: 1, smileLine: 'high', gingivalDisplay: 4.5, midline: 3, incisorW: 9, incisorL: 10.5, rule: 'golden' };
  if (ids.includes('tmdExam')) out.tmdExam = { formatVersion: 1, maxOpening: 32, assisted: 36, pattern: 'defR', soundR: 'click', muscleFamiliar: ['masseterR'], pain: 6, parafunction: ['bruxism'], painLocation: ['jaw'], painModified: 'yes' };
  if (ids.includes('sleepScreen')) out.sleepScreen = { formatVersion: 1, stopbang: { snoring: true, tired: true, observed: true, pressure: true, male: true }, ess: 14, mallampati: 'III', height: 175, weight: 112, neck: 43, ahi: 22, titrationLog: [{ id: 'v1', date: '2026-09-15', advance: 2, symptoms: ['snoring'] }] };
  if (ids.includes('canals')) {
    out.canals = {
      formatVersion: 1,
      teeth: [
        { id: 't1', tooth: ['16'], pulpal: 'necrosis', periapical: 'sap', rubberDam: 'yes', visits: 2, restoration: 'crown', canals: [{ id: 'c1', name: 'MB1', wl: 20.5, maf: 25, taper: '06', system: 'ProTaper Gold', irrigation: ['naocl', 'edta'], obturation: 'warm', sealer: 'AH Plus' }, { id: 'c2', name: 'DB', wl: 19, maf: 25, taper: '06' }, { id: 'c3', name: 'P', wl: 8, maf: 30 }] },
      ],
    };
  }
  // The records added with the clinical engine (modest, believable values)
  if (ids.includes('caseComplexity')) out.caseComplexity = { formatVersion: 1, impinging: 'yes', openBitePts: 0, crossbitePts: 2, otherPts: 1 };
  if (ids.includes('alignerPlan')) out.alignerPlan = { formatVersion: 1, arches: 'both', upperAligners: 24, lowerAligners: 22, daysPerAligner: 14, hoursPerDay: 22, attachments: ['13', '23', '35'], ipr: [{ id: 'p1', teeth: ['12', '11'], amount: 0.3, stage: 4 }], auxiliaries: ['elasticII'] };
  if (ids.includes('bpeScreen')) out.bpeScreen = { formatVersion: 1, ur: '2', ua: '1', ul: '2', ll: '3', la: '1', lr: '2' };
  if (ids.includes('softTissueScreen')) out.softTissueScreen = { formatVersion: 1, sites: ['tongueSides', 'buccal', 'floor'], findings: ['white'], weeks: 4, where: 'Left buccal mucosa, about 6 mm', habits: ['smoking'] };
  if (ids.includes('cariesRecord')) out.cariesRecord = { formatVersion: 1, teeth: [{ id: 'k1', tooth: ['46'], surfaces: ['O', 'D'], icdas: '4', activity: 'active', depth: 'D1', management: 'restore', material: 'composite' }, { id: 'k2', tooth: ['15'], surfaces: ['M'], icdas: '2', management: 'monitor' }] };
  if (ids.includes('cariesRisk')) out.cariesRisk = { formatVersion: 1, indicators: { whiteSpots: true }, riskFactors: { sugar: true, plaque: true }, protective: { toothpaste: true } };
  if (ids.includes('prosthoDiagnosis')) out.prosthoDiagnosis = { formatVersion: 1, ridgeUpper: 'III', ridgeLower: 'IV', seibertUpper: 'II' };
  if (ids.includes('abutmentEval')) out.abutmentEval = { formatVersion: 1, abutments: [{ id: 'u1', tooth: ['34'], crownLength: 8, rootLength: 13, mobility: '1', probing: 3, endo: 'vital', remaining: 'walls3', ferrule: 2 }] };
  if (ids.includes('implantRisk')) out.implantRisk = { formatVersion: 1, medical: 'low', smoking: 'medium', expectations: 'low', smileLine: 'medium', phenotype: 'low' };
  if (ids.includes('implantSurgery')) out.implantSurgery = { formatVersion: 1, implants: [{ id: 'i1', tooth: ['36'], system: 'Straumann BLT', lot: 'LOT-2209', diameter: 4.1, length: 10, torque: 35, isq: 72, healing: 'cap', misch: 'D3' }] };
  if (ids.includes('thirdMolar')) out.thirdMolar = { formatVersion: 1, molars: [{ id: 'm1', tooth: ['48'], winter: 'mesioangular', pgClass: 'II', pgPosition: 'B', rootForm: 'curved', ianRelation: 'overlap' }] };
  if (ids.includes('lesion')) out.lesion = { formatVersion: 1, lesions: [{ id: 'l1', site: 'Mandible, body (right)', teeth: ['45', '46'], sizeLong: 22, sizeShort: 15, locularity: 'uni', border: 'corticated', density: 'lucent', biopsy: 'incisional', provisional: 'Radicular cyst' }] };
  if (ids.includes('oralLesion')) out.oralLesion = { formatVersion: 1, lesions: [{ id: 'o1', site: 'lateralTongue', side: 'left', sizeMm: 12, sizeMm2: 8, colour: ['white'], surface: ['rough'], durationWeeks: 5, habits: ['smoking'], opmdType: 'leukoplakia', biopsy: 'planned' }] };
  if (ids.includes('pedoTrauma')) out.pedoTrauma = { formatVersion: 1, teeth: [{ id: 'x1', tooth: ['21'], injury: 'lateral', injuryDate: '2026-09-30', injuryTime: '16:40', rootMaturity: 'closed', emergency: ['reposition', 'splint'], splintWeeks: 2 }] };
  if (ids.includes('pedoPulp')) out.pedoPulp = { formatVersion: 1, teeth: [{ id: 'y1', tooth: ['74'], pulpStatus: 'reversible', exposure: 'carious', treatment: 'indirect', isolation: 'rubberDam', restoration: 'ssc', recall: '6m' }] };
  if (ids.includes('faceAnalysis')) out.faceAnalysis = { formatVersion: 1, profile: 'straight', lipsRest: 'competent', ipLine: 'level', incisalCant: 1, midlineSide: 'aligned', upperThird: 60, middleThird: 62, lowerThird: 66 };
  return out;
}

export function fixtureCase(specialtyId: string, opts: { lang?: 'en' | 'ar'; notesRows?: number; photoCount?: number } = {}): Fixture {
  const sp = getSpecialty(specialtyId);
  const ar = opts.lang === 'ar';
  const c = blankCase(sp);
  c.output = { ...c.output, lang: ar ? 'ar' : 'en' };
  c.patient = { name: ar ? 'أحمد محمد علي' : 'Jane Q. Patient', age: '27', dob: '1998-04-02', gender: ar ? 'ذكر' : 'Female', cc: ar ? 'أسناني الأمامية بارزة وأريد تصحيحها' : 'My front teeth stick out and I do not like my smile', fileNo: 'F-1' };
  c.doctor = ar ? 'د. سارة' : 'Dr. Sara Hassan';
  c.findings = [
    { text: ar ? 'تزاحم' : 'Crowding', flag: false },
    { text: ar ? 'عضة عميقة' : 'Deep bite', flag: true },
    { text: 'Midline shift', flag: false },
  ];
  sp.problem.forEach((col, i) => {
    c.problem[String(i)] = col.presets.slice(0, 3).map((text, k) => ({ text, hl: k === 1 }));
  });
  sp.steps.forEach((col, i) => {
    c.steps[String(i)] = col.presets.slice(0, 2).map((text, k) => ({ text, hl: k === 0 && i === 0 }));
  });
  c.plan.forEach((row, i) => {
    const preset = sp.plan[i]?.presets[0];
    if (preset) row.values = [preset, ...(i === 0 && sp.plan[i].presets[1] ? [sp.plan[i].presets[1]] : [])];
    const why = sp.plan[i]?.why?.[0];
    if (why && row.values[0]) c.justify[justifyKey(row.label, row.values[0])] = why;
  });
  c.notes = { include: true, rows: opts.notesRows ?? 14, date: true, wire: true, next: true };
  c.widgets = fixtureWidgets(sp.widgets);

  const cats = deckPhotoCats(sp.photoCats);
  const photos: PhotoRecord[] = [];
  const total = opts.photoCount ?? 5;
  for (let i = 0; i < total; i++) {
    const cat = cats[i === 0 ? 0 : Math.min(i, cats.length - 1)];
    photos.push({
      id: `ph${i}`,
      caseId: c.id,
      name: `photo-${i}.jpg`,
      category: cat?.id ?? 'unused',
      order: i,
      cover: i === 1,
      w: i % 2 ? 1200 : 1600,
      h: i % 2 ? 1600 : 1200,
      blob: new Blob(['full'], { type: 'image/jpeg' }),
      thumb: new Blob(['thumb' + i], { type: 'image/jpeg' }),
      mime: 'image/jpeg',
      createdAt: 1,
    });
  }
  c.heroId = photos[0]?.id ?? null;
  return { c, sp, photos };
}

/** A fake thumbnail URL per photo, as the preview hook would provide. */
export const fakeThumbs = (photos: PhotoRecord[]): Map<string, string> => new Map(photos.map((p) => [p.id, `blob:thumb-${p.id}`]));

/* ---------------------------------------------------------------- the fullest realistic record of every tool */

const FDI = ['11', '12', '13', '14', '15', '16', '17', '18', '21', '22', '23', '24', '25', '26', '27', '28', '31', '32', '33', '34', '35', '36', '37', '38', '41', '42', '43', '44', '45', '46', '47', '48'];

const longest = <T extends { label: { en: string } }>(list: readonly T[]): T => list.reduce((a, b) => (b.label.en.length > a.label.en.length ? b : a));

/** A value for one field that fills it as far as a real record can: every option of a multi-choice, the widest text, the most groups. */
function fullValue(f: Field, index: number): unknown {
  switch (f.kind) {
    case 'number': {
      const mid = f.min + (f.max - f.min) / 2;
      const d = f.decimals ?? 1;
      return Math.round(mid * 10 ** d) / 10 ** d;
    }
    case 'computed':
      return undefined; // worked out, never typed
    case 'select':
      return f.multi ? f.options.map((o) => o.value) : longest(f.options).value;
    case 'proposal':
      return { value: longest(f.options).value, decision: 'chosen' };
    case 'score':
      return Object.fromEntries(f.items.map((i) => [i.key, true]));
    case 'toothPicker':
      return f.many ? [FDI[index % 32], FDI[(index + 1) % 32], FDI[(index + 2) % 32]] : [FDI[index % 32]];
    case 'date':
      return '2026-09-30';
    case 'time':
      return '16:40';
    case 'text': {
      const widest = f.suggestions?.length ? longest(f.suggestions.map((s) => ({ label: { en: s }, s }))).s : 'Typed by the dentist about this case';
      return widest.slice(0, Math.min(f.maxLength ?? 60, 60));
    }
    case 'repeat':
      return Array.from({ length: f.max ?? 6 }, (_, i) => fullGroup(f.fields, i, `g${i}`));
  }
}

function fullGroup(fields: readonly Field[], index: number, id: string): Record<string, unknown> {
  const out: Record<string, unknown> = { id };
  for (const f of fields) {
    const v = fullValue(f, index);
    if (v !== undefined) out[f.key] = v;
  }
  return out;
}

/**
 * The fullest realistic record of every tool, for tests of what the slides can hold: each schema tool gets every field filled (the widest
 * option, the longest allowed text), every analysis set switched on and every list at its maximum (32 teeth, 12 visits…); the tooth chart
 * has a status on every tooth and the gum chart a full mouth. Built from the schemas, so a tool added later is covered without edits.
 */
export function fullestWidgets(ids: readonly string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const id of ids) {
    const schema = WIDGET_SCHEMAS[id];
    if (!schema) continue;
    const { id: _unused, ...fields } = fullGroup(schema.sections.flatMap((s) => [...s.fields]), 0, id);
    void _unused;
    out[id] = { formatVersion: schema.version, ...fields, ...(schema.sets ? { _sets: schema.sets.map((s) => s.id) } : {}) };
  }
  if (ids.includes('teeth')) {
    const statuses = TOOTH_STATUSES.map((s) => s.id);
    out.teeth = {
      formatVersion: 1,
      system: 'FDI',
      dentition: 'permanent',
      teeth: Object.fromEntries(FDI.map((t, i) => [t, { status: [statuses[i % statuses.length], statuses[(i + 5) % statuses.length]], ...(i % 3 === 0 ? { note: 'Note about this tooth' } : {}) }])),
    };
  }
  if (ids.includes('perioChart')) {
    out.perioChart = {
      formatVersion: 1,
      smoking: 'heavy',
      teeth: Object.fromEntries(FDI.map((t, i) => [t, { pd: [3 + (i % 4), 6, 4, 3, 5 + (i % 3), 3], bop: [1, 2, 4], recB: i % 3, recL: 1, mob: i % 3, fur: i % 4 === 0 ? 2 : 0, plaque: i % 2 === 0 }])),
    };
  }
  if (ids.includes('teethPlan')) {
    // every planned item on some teeth, and two items on a tooth: the picture's legend and the summary at their longest
    out.teethPlan = { formatVersion: 1, teeth: Object.fromEntries(FDI.map((t, i) => [t, { plan: [PLAN_ITEM_IDS[i % PLAN_ITEM_IDS.length], PLAN_ITEM_IDS[(i + 7) % PLAN_ITEM_IDS.length]], ...(i % 3 === 0 ? { note: 'Note about this tooth' } : {}) }])) };
  }
  return out;
}

/** A case of this specialty with every tool of `ids` listed and filled to the fullest (see {@link fullestWidgets}). */
export function fullestCase(specialtyId: string, ids: readonly string[], lang: 'en' | 'ar'): Fixture {
  const f = fixtureCase(specialtyId, { lang });
  f.sp = { ...f.sp, widgets: [...ids] };
  f.c.widgets = fullestWidgets(ids);
  return f;
}

/* ---------------------------------------------------------------- a case with a started treatment journey */

export interface JourneyFixtureOptions {
  lang?: 'en' | 'ar';
  /** How many stages in all (default 4): the specialty's own phases first, then stages added from other specialties (at least one is added when there are 3 or more). */
  stages?: number;
  /** Steps in every stage (default 3). */
  steps?: number;
}

/** "12 Oct 2026", at noon so that every time zone reads the same day. */
export const journeyDay = (day: number, month = 9): number => new Date(2026, month, day, 12).getTime();

/**
 * A case whose treatment journey is under way: the first stage is done (with dates), the second has one step done, one skipped and the rest
 * still to do (and a colleague as its owner), the added stage from another specialty belongs to a colleague too and has its first step done.
 * The ortho fixture of `fixtureCase` is left as it is: this builds a new one.
 */
export function journeyCase(specialtyId: string, o: JourneyFixtureOptions = {}): Fixture {
  const ar = o.lang === 'ar';
  const n = Math.max(1, o.stages ?? 4);
  const per = Math.max(1, o.steps ?? 3);
  const addedCount = n >= 3 ? Math.min(n - 1, Math.max(1, Math.floor(n / 4))) : 0;
  const phaseCount = n - addedCount;
  const f = fixtureCase(specialtyId, { lang: o.lang });
  const word = ar ? ['فحص', 'تحضير', 'تثبيت', 'متابعة'] : ['Check', 'Prepare', 'Place', 'Review'];
  const stepName = (s: number, k: number) => `${word[k % word.length]} ${s + 1}.${k + 1}`;
  // the specialty gets exactly `phaseCount` phases of its own, named in the deck's language
  f.sp = { ...f.sp, steps: Array.from({ length: phaseCount }, (_, i) => ({ label: `${ar ? 'مرحلة' : 'Phase'} ${i + 1}`, presets: [] })) };
  f.c.steps = {};
  f.sp.steps.forEach((_, i) => {
    f.c.steps[String(i)] = Array.from({ length: per }, (_u, k) => ({ text: stepName(i, k), hl: i === 0 && k === 0 }));
  });
  let j = undefined as ReturnType<typeof setOwner> | undefined;
  const marks = (stageId: string, texts: string[], pattern: ('done' | 'skip' | 'plan')[], day0: number) => {
    texts.forEach((text, k) => {
      const p = pattern[k] ?? 'plan';
      if (p === 'done') j = cycleMark(j, stageId, text, journeyDay(day0 + k));
      // a skipped step is how an older version saved one (a tap can no longer make it, but the exports still show it)
      if (p === 'skip') j = { ...(j ?? { v: 1 }), marks: { ...(j?.marks ?? {}), [markKey(stageId, text)]: { s: 'skipped' } } };
    });
  };
  marks('p:0', f.c.steps['0']!.map((t) => t.text), f.c.steps['0']!.map(() => 'done'), 5);
  if (phaseCount > 1) {
    marks('p:1', f.c.steps['1']!.map((t) => t.text), ['done', 'skip'], 12);
    j = setOwner(j, 'p:1', ar ? 'د. منى' : 'Dr. Mona');
  }
  for (let a = 0; a < addedCount; a++) {
    const id = `x:added${a}`;
    j = addStage(j, { id: 'endo', name: 'Endodontics' }, { title: ar ? `مرحلة جذور ${a + 1}` : `Root canal stage ${a + 1}`, newId: () => `added${a}` });
    const steps = Array.from({ length: per }, (_u, k) => ({ text: `${ar ? 'قناة' : 'Canal'} ${a + 1}.${k + 1}`, hl: false }));
    j = setAddedSteps(j, id, steps);
    j = setOwner(j, id, ar ? 'د. سارة' : 'Dr. Sara');
    marks(id, steps.map((t) => t.text), ['done'], 20 + a);
  }
  f.c.journey = j;
  return f;
}

/* ---------------------------------------------------------------- a shared case's team */

/**
 * The people of a shared case, for the "Treatment team" slide in tests and previews: the lead first, then colleagues who edit (each owns one stage of
 * `journeyCase`: `p:1`, `x:added0`, `p:2`, round again), and, from four people up, a viewer last. `count` includes the lead.
 */
export function sampleTeam(count: number, o: { lang?: 'en' | 'ar' } = {}): CreditMember[] {
  const ar = o.lang === 'ar';
  const names = ar ? ['سارة عادل', 'منى حسن', 'عمر خالد', 'ليلى نور', 'كريم سامي', 'هنا فتحي', 'طارق عزيز', 'دينا علي'] : ['Sara Adel', 'Mona Hassan', 'Omar Khaled', 'Laila Nour', 'Karim Samy', 'Hana Fathy', 'Tarek Aziz', 'Dina Ali'];
  const stages = ['p:1', 'x:added0', 'p:2'];
  const specialties = [{ en: 'Orthodontics', ar: 'تقويم الأسنان' }, { en: 'Endodontics', ar: 'علاج الجذور' }];
  return Array.from({ length: Math.max(1, count) }, (_, i): CreditMember => {
    const name = i < names.length ? names[i]! : `${names[i % names.length]!} ${Math.floor(i / names.length) + 1}`;
    const role = i === 0 ? 'lead' : count >= 4 && i === count - 1 ? 'viewer' : 'contributor';
    return { name, role, ...(i < specialties.length ? { specialty: specialties[i] } : {}), ...(role === 'contributor' ? { stageIds: [stages[(i - 1) % stages.length]!] } : {}) };
  });
}

/* ---------------------------------------------------------------- a case with photos put on its steps */

export interface StepPhotoFixtureOptions extends JourneyFixtureOptions {
  /**
   * What goes on the steps, per step, in order, over the steps of the first stages: 'ba' = a before / after pair, 'b' / 'd' / 'a' = one picture.
   * Default: a pair on the first step and a during picture on the second.
   */
  plan?: ('ba' | 'b' | 'd' | 'a')[];
  /** Extra "Treatment-step photos" that no step holds (the bucket's leftovers). */
  loose?: number;
}

/**
 * A journey case (see {@link journeyCase}) whose steps carry pictures: each entry of `plan` puts pictures on the next step (the first stage's
 * steps first). The pictures are in the "Treatment-step photos" category, with their own ids (`sp0`, `sp1`...), plus `loose` unclaimed ones.
 */
export function stepPhotoCase(specialtyId: string, o: StepPhotoFixtureOptions = {}): Fixture {
  const f = journeyCase(specialtyId, o);
  const plan = o.plan ?? ['ba', 'd'];
  const steps = Object.keys(f.c.steps)
    .sort((a, b) => Number(a) - Number(b))
    .flatMap((slot) => (f.c.steps[slot] ?? []).map((t) => ({ stage: `p:${slot}`, text: t.text })));
  let n = 0;
  const add = (stage: string, text: string, role: 'before' | 'during' | 'after') => {
    const id = `sp${n}`;
    f.photos.push({
      id,
      caseId: f.c.id,
      name: `step-${n}.jpg`,
      category: 'steps',
      order: f.photos.length,
      cover: false,
      w: n % 2 ? 1200 : 1600,
      h: n % 2 ? 1600 : 1200,
      blob: new Blob(['full'], { type: 'image/jpeg' }),
      thumb: new Blob(['thumb' + id], { type: 'image/jpeg' }),
      mime: 'image/jpeg',
      createdAt: 1,
    });
    n++;
    f.c.journey = addStepPhoto(f.c.journey, stage, text, id, role);
  };
  plan.forEach((kind, i) => {
    const at = steps[i];
    if (!at) return;
    if (kind === 'ba') {
      add(at.stage, at.text, 'before');
      add(at.stage, at.text, 'after');
    } else add(at.stage, at.text, kind === 'b' ? 'before' : kind === 'a' ? 'after' : 'during');
  });
  for (let i = 0; i < (o.loose ?? 0); i++) {
    f.photos.push({
      id: `loose${i}`,
      caseId: f.c.id,
      name: `loose-${i}.jpg`,
      category: 'steps',
      order: f.photos.length,
      cover: false,
      w: 1600,
      h: 1200,
      blob: new Blob(['full'], { type: 'image/jpeg' }),
      thumb: new Blob(['thumb' + i], { type: 'image/jpeg' }),
      mime: 'image/jpeg',
      createdAt: 1,
    });
  }
  return f;
}

/* ---------------------------------------------------------------- a case with photos linked to diagnosis points */

export interface FindingPhotoFixtureOptions {
  lang?: 'en' | 'ar';
  /** How many pictures each finding gets, in the order of the diagnosis (`diagnosisPoints`: key findings and the tooth chart's findings first). 0 = none. */
  plan?: readonly number[];
  /** Which category the pictures are in: the "Diagnosis photos" bucket (taken from the point; the default) or an ordinary category of the specialty (picked from the case). */
  category?: 'diagnosis' | 'own';
  /** Extra "Diagnosis photos" that no finding holds (the link was taken off). */
  loose?: number;
  /** Link the first picture of the first finding to the second finding too (one photo under two findings). */
  shared?: boolean;
  /** Give the first finding a very long name (the slide must still hold it). */
  long?: boolean;
  /** Say which tooth the first picture of the first finding shows. */
  tooth?: string;
}

/**
 * A believable case whose diagnosis points carry pictures: each entry of `plan` is the number of pictures of the next point of the diagnosis. The pictures
 * have their own ids (`fp0`, `fp1`...), `loose` more sit in the bucket with no link.
 */
export function findingPhotoCase(specialtyId: string, o: FindingPhotoFixtureOptions = {}): Fixture {
  const f = fixtureCase(specialtyId, { lang: o.lang });
  const lang = o.lang === 'ar' ? 'ar' : 'en';
  if (o.long) f.c.findings[0] = { ...f.c.findings[0]!, text: 'Generalised moderate to severe horizontal bone loss with grade II furcation involvement and deep periodontal pockets around the upper molars' };
  const points = diagnosisPoints(f.c, f.sp, treeFor(f.c), lang);
  const own = deckPhotoCats(f.sp.photoCats)[0]!.id;
  let n = 0;
  const mk = (id: string, category: string) =>
    f.photos.push({
      id,
      caseId: f.c.id,
      name: `finding-${id}.jpg`,
      category,
      order: f.photos.length,
      cover: false,
      w: n % 2 ? 1200 : 1600,
      h: n % 2 ? 1600 : 1200,
      blob: new Blob(['full'], { type: 'image/jpeg' }),
      thumb: new Blob(['thumb' + id], { type: 'image/jpeg' }),
      mime: 'image/jpeg',
      createdAt: 1,
    });
  let pp: PointPhotos | undefined;
  (o.plan ?? [2]).forEach((count, i) => {
    const point = points[i];
    if (!point) return;
    for (let k = 0; k < count; k++) {
      const id = `fp${n}`;
      mk(id, o.category === 'own' ? own : 'diagnosis');
      pp = addPointPhoto(pp, point.key, id, i === 0 && k === 0 ? o.tooth : undefined);
      if (o.shared && i === 0 && k === 0 && points[1]) pp = addPointPhoto(pp, points[1].key, id);
      n++;
    }
  });
  for (let i = 0; i < (o.loose ?? 0); i++) mk(`fl${i}`, 'diagnosis');
  if (pp) f.c.pointPhotos = pp;
  return f;
}
