import type { CaseRecord, PhotoRecord } from '@/domain/types';
import { getSpecialty } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { deckPhotoCats, type Specialty } from '@/features/specialties/catalog';

/**
 * A made-up case for the export check: no patient, no database row, nothing charged. It is built in memory and handed to the same
 * `generateFiles` the real export uses, so the check proves the real path on this device. The pictures are drawn on a canvas right now.
 */

export interface SampleCase {
  c: CaseRecord;
  sp: Specialty;
  photos: PhotoRecord[];
}

const TEXT = {
  en: {
    name: 'Sample Patient',
    doctor: 'Dr. Sample',
    cc: 'This is a sample case used to check exports on this device',
    gender: 'Female',
    findings: ['Sample finding one', 'Sample finding two', 'Sample finding three'],
    note: 'Sample',
  },
  ar: {
    name: 'مريض تجريبي',
    doctor: 'د. تجريبي',
    cc: 'هذه حالة تجريبية للتأكد من التصدير على هذا الجهاز',
    gender: 'أنثى',
    findings: ['ملاحظة تجريبية أولى', 'ملاحظة تجريبية ثانية', 'ملاحظة تجريبية ثالثة'],
    note: 'تجريبي',
  },
} as const;

/** A tooth chart and a root-canal record: enough clinical data to make the clinical pages (and the chart picture) appear. */
function sampleWidgets(ids: readonly string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (ids.includes('teeth')) {
    out.teeth = {
      formatVersion: 1,
      system: 'FDI',
      dentition: 'permanent',
      teeth: { '16': { status: ['caries', 'crown'] }, '18': { status: ['missing'] }, '28': { status: ['missing'] }, '26': { status: ['rct'] }, '36': { status: ['other'], note: 'sample' } },
    };
  }
  if (ids.includes('canals')) {
    out.canals = {
      formatVersion: 1,
      teeth: [
        {
          id: 't1',
          tooth: ['16'],
          pulpal: 'necrosis',
          periapical: 'sap',
          rubberDam: 'yes',
          visits: 2,
          restoration: 'crown',
          canals: [
            { id: 'c1', name: 'MB1', wl: 20.5, maf: 25, taper: '06', system: 'ProTaper Gold', irrigation: ['naocl', 'edta'], obturation: 'warm', sealer: 'AH Plus' },
            { id: 'c2', name: 'DB', wl: 19, maf: 25, taper: '06' },
            { id: 'c3', name: 'P', wl: 8, maf: 30 },
          ],
        },
      ],
    };
  }
  if (ids.includes('medicalRisk')) out.medicalRisk = { formatVersion: 1, asa: 'II', conditions: ['diabetes'], allergies: 'None known' };
  return out;
}

/** A 1x1 grey PNG, used when this browser cannot draw on a canvas (the check then still builds the files). */
const TINY_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAHnOcQAAAAABJRU5ErkJggg==';

function tinyPng(): Blob {
  const bin = atob(TINY_PNG);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: 'image/png' });
}

/** One picture drawn on a canvas: a soft colour field with a big letter, so it is obviously not a patient. */
export async function drawSamplePicture(index: number, w: number, h: number): Promise<Blob> {
  try {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return tinyPng();
    const hues = [200, 160, 28, 280];
    const hue = hues[index % hues.length]!;
    ctx.fillStyle = `hsl(${hue} 55% 78%)`;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = `hsl(${hue} 50% 38%)`;
    ctx.beginPath();
    ctx.arc(w / 2, h / 2, Math.min(w, h) * 0.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = `bold ${Math.round(Math.min(w, h) * 0.3)}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(index + 1), w / 2, h / 2);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.8));
    return blob ?? tinyPng();
  } catch {
    return tinyPng();
  }
}

/** Build the sample case (and its pictures) in memory. */
export async function buildSample(lang: 'en' | 'ar', draw: typeof drawSamplePicture = drawSamplePicture): Promise<SampleCase> {
  const sp = getSpecialty('endo');
  const x = TEXT[lang];
  const c = blankCase(sp);
  c.id = 'export-check';
  c.output = { ...c.output, lang, formats: ['pptx', 'pdf', 'html'] };
  c.patient = { name: x.name, age: '30', dob: '', gender: x.gender, cc: x.cc, fileNo: 'CHECK' };
  c.doctor = x.doctor;
  c.findings = x.findings.map((text, i) => ({ text, flag: i === 1 }));
  sp.problem.forEach((col, i) => {
    c.problem[String(i)] = col.presets.slice(0, 2).map((text, k) => ({ text, hl: k === 0 }));
  });
  sp.steps.forEach((col, i) => {
    c.steps[String(i)] = col.presets.slice(0, 2).map((text) => ({ text, hl: false }));
  });
  c.plan.forEach((row, i) => {
    const preset = sp.plan[i]?.presets[0];
    if (preset) row.values = [preset];
  });
  c.notes = { include: true, rows: 6, date: true, wire: false, next: true };
  c.widgets = sampleWidgets(sp.widgets);

  const cats = deckPhotoCats(sp.photoCats);
  const photos: PhotoRecord[] = [];
  for (let i = 0; i < 4; i++) {
    const cat = cats[Math.min(i, cats.length - 1)];
    const landscape = i % 2 === 0;
    const w = landscape ? 480 : 360;
    const h = landscape ? 360 : 480;
    const blob = await draw(i, w, h);
    photos.push({
      id: `sample${i}`,
      caseId: c.id,
      name: `sample-${i + 1}.jpg`,
      category: cat?.id ?? 'unused',
      order: i,
      cover: i === 1,
      w,
      h,
      blob,
      thumb: blob,
      mime: blob.type || 'image/jpeg',
      createdAt: 1,
    });
  }
  c.heroId = photos[0]?.id ?? null;
  return { c, sp, photos };
}
