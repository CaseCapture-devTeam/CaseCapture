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
