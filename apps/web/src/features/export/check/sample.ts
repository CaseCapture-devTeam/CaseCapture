import type { CaseRecord, OutputSettings, PhotoRecord } from '@/domain/types';
import { getSpecialty } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { deckPhotoCats, type Specialty } from '@/features/specialties/catalog';
import { ARRANGES, BGFX, ISTYLES, MOTIONS } from '@/features/export/styles';
import { isStyleId } from '@/features/export/looks/exportStyles';
import { addStage, addStepPhoto, cycleMark, markKey, setAddedSteps, setOwner } from '@/features/cases/journey';
import { addPointPhoto, pointKeyOfChip } from '@/features/cases/pointPhotos';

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

/** The look of the sample's web page: only these settings can be picked, and only from the app's own catalogues. */
export type SampleLook = Partial<Pick<OutputSettings, 'motion' | 'style' | 'istyle' | 'arrange' | 'bgfx'>> & {
  /** Also pick a before picture and an after picture, so the web page gets its before / after slider. */
  beforeAfter?: boolean;
  /** Also start the treatment journey (some steps done with dates, one skipped, a stage from another specialty with an owner), so the journey slide and section are made. */
  journey?: boolean;
  /** Also put pictures on two steps (a before / after pair and a during picture), so the step-photo slide and the page's step pictures are made. */
  stepPhotos?: boolean;
  /** Also link three pictures to two of the findings, so the "Findings in pictures" slide and the page's section are made. */
  findingPhotos?: boolean;
};

/**
 * Reads an optional look from the address (`/export-check?motion=slides&istyle=ivory`), so the automatic browser tests can build the
 * web page in every mode and style with the real export code. Anything that is not a known name is ignored; with no query the sample
 * is exactly what it always was.
 */
export function sampleLookFromQuery(search: string): SampleLook {
  const q = new URLSearchParams(search);
  const pick = (key: string, known: Record<string, unknown>) => {
    const v = q.get(key);
    return v && Object.prototype.hasOwnProperty.call(known, v) ? v : undefined;
  };
  const look: SampleLook = {};
  const motion = pick('motion', MOTIONS);
  if (motion) look.motion = motion;
  const istyle = pick('istyle', ISTYLES);
  if (istyle) look.istyle = istyle;
  const arrange = pick('arrange', ARRANGES);
  if (arrange) look.arrange = arrange;
  const bgfx = pick('bgfx', BGFX);
  if (bgfx) look.bgfx = bgfx;
  const style = q.get('style');
  if (isStyleId(style)) look.style = style;
  if (q.get('ba') === '1') look.beforeAfter = true;
  if (q.get('journey') === '1') look.journey = true;
  if (q.get('stepphotos') === '1') look.stepPhotos = true;
  if (q.get('findingphotos') === '1') look.findingPhotos = true;
  return look;
}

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

/** A journey under way: the first phase done (dated), the second part done and one step skipped (the way an older version saved it: a tap no longer makes one, but the exports still show it), and a stage from another specialty with its owner. */
function sampleJourney(c: CaseRecord, sp: Specialty, lang: 'en' | 'ar'): CaseRecord['journey'] {
  const day = (d: number) => new Date(2026, 9, d, 12).getTime();
  const ar = lang === 'ar';
  let j: CaseRecord['journey'];
  const first = c.steps['0'] ?? [];
  first.forEach((t, k) => (j = cycleMark(j, 'p:0', t.text, day(5 + k))));
  const second = c.steps['1'] ?? [];
  if (second[0]) j = cycleMark(j, 'p:1', second[0].text, day(12));
  if (second[1]) j = { ...(j ?? { v: 1 }), marks: { ...(j?.marks ?? {}), [markKey('p:1', second[1].text)]: { s: 'skipped' } } };
  const other = ar ? 'مرحلة التقويم' : 'Orthodontic stage';
  j = addStage(j, { id: sp.id === 'ortho' ? 'perio' : 'ortho', name: other }, { title: other, newId: () => 'sample' });
  const steps = (ar ? ['تركيب الجهاز', 'ضبط الأسلاك'] : ['Fit the braces', 'Adjust the wires']).map((text) => ({ text, hl: false }));
  j = setAddedSteps(j, 'x:sample', steps);
  j = setOwner(j, 'x:sample', ar ? 'د. تجريبي' : 'Dr. Sample');
  j = cycleMark(j, 'x:sample', steps[0]!.text, day(20));
  return j;
}

/** Build the sample case (and its pictures) in memory. */
export async function buildSample(lang: 'en' | 'ar', draw: typeof drawSamplePicture = drawSamplePicture, look: SampleLook = {}): Promise<SampleCase> {
  const sp = getSpecialty('endo');
  const x = TEXT[lang];
  const c = blankCase(sp);
  c.id = 'export-check';
  const { beforeAfter, journey, stepPhotos, findingPhotos, ...outputLook } = look;
  c.output = { ...c.output, ...outputLook, lang, formats: ['pptx', 'pdf', 'html'] };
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
  if (journey) c.journey = sampleJourney(c, sp, lang);
  if (stepPhotos) {
    const first = c.steps['0']?.[0]?.text;
    const second = c.steps['0']?.[1]?.text ?? first;
    if (first && second) {
      for (const [k, role, text] of [[0, 'before', first], [1, 'after', first], [2, 'during', second]] as const) {
        const blob = await draw(photos.length, 480, 360);
        photos.push({ id: `samplestep${k}`, caseId: c.id, name: `step-${k + 1}.jpg`, category: 'steps', order: photos.length, cover: false, w: 480, h: 360, blob, thumb: blob, mime: blob.type || 'image/jpeg', createdAt: 1 });
        c.journey = addStepPhoto(c.journey, 'p:0', text, `samplestep${k}`, role);
      }
    }
  }
  if (findingPhotos) {
    // two pictures on the second finding (a key one), one on the first: all in the "Diagnosis photos" bucket, taken from the finding
    for (const [k, text] of [[0, x.findings[1]], [1, x.findings[1]], [2, x.findings[0]]] as const) {
      const blob = await draw(photos.length, 480, 360);
      photos.push({ id: `samplefind${k}`, caseId: c.id, name: `finding-${k + 1}.jpg`, category: 'diagnosis', order: photos.length, cover: false, w: 480, h: 360, blob, thumb: blob, mime: blob.type || 'image/jpeg', createdAt: 1 });
      c.pointPhotos = addPointPhoto(c.pointPhotos, pointKeyOfChip(text), `samplefind${k}`);
    }
  }
  if (beforeAfter && photos.length >= 3) {
    c.beforeIds = [photos[1]!.id];
    c.afterIds = [photos[2]!.id];
  }
  return { c, sp, photos };
}
