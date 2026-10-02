/** Test fixtures: a believable filled-in case for any built-in specialty (never imported by app code). */
import { justifyKey, type CaseRecord, type PhotoRecord } from '@/domain/types';
import { getSpecialty } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { deckPhotoCats, type Specialty } from '@/features/specialties/catalog';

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
  if (ids.includes('tmdExam')) out.tmdExam = { formatVersion: 1, maxOpening: 32, assisted: 36, pattern: 'defR', soundR: 'click', muscleFamiliar: ['masseterR'], pain: 6, parafunction: ['bruxism'] };
  if (ids.includes('sleepScreen')) out.sleepScreen = { formatVersion: 1, stopbang: { snoring: true, tired: true, observed: true, pressure: true, male: true }, ess: 14, mallampati: 'III', height: 175, weight: 112, neck: 43, ahi: 22 };
  if (ids.includes('canals')) {
    out.canals = {
      formatVersion: 1,
      teeth: [
        { id: 't1', tooth: ['16'], pulpal: 'necrosis', periapical: 'sap', rubberDam: 'yes', visits: 2, restoration: 'crown', canals: [{ id: 'c1', name: 'MB1', wl: 20.5, maf: 25, taper: '06', system: 'ProTaper Gold', irrigation: ['naocl', 'edta'], obturation: 'warm', sealer: 'AH Plus' }, { id: 'c2', name: 'DB', wl: 19, maf: 25, taper: '06' }, { id: 'c3', name: 'P', wl: 8, maf: 30 }] },
      ],
    };
  }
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
