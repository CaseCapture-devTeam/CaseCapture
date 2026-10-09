/** Fixtures for the export verification tests: real (tiny) pictures, an Arabic and an English case, ready-made contexts. Never imported by app code. */
import { deflateSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildPreviewContext, type DeckContext } from '../context';
import { findingPhotoCase, fixtureCase, fullestCase, journeyCase, sampleTeam, stepPhotoCase, type Fixture, type FindingPhotoFixtureOptions, type JourneyFixtureOptions, type StepPhotoFixtureOptions } from '../preview/fixtures';
import type { ArabicFontFile } from '../pdf/render';

const crcTable = (() => {
  const t: number[] = [];
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
const crc32 = (buf: Uint8Array) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
function chunk(type: string, data: Uint8Array): Buffer {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'latin1');
  Buffer.from(data).copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

/** A solid-colour PNG of the given size as a data URL (a real, decodable picture). */
export function pngDataUrl(w: number, h: number, rgb: [number, number, number] = [60, 120, 180]): string {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // truecolour
  const row = Buffer.alloc(1 + w * 3);
  for (let x = 0; x < w; x++) row.set(rgb, 1 + x * 3);
  const raw = Buffer.concat(Array.from({ length: h }, () => row));
  const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
  return 'data:image/png;base64,' + png.toString('base64');
}

/** Reads the Arabic fonts from public/fonts, as the browser would fetch them (tests run from apps/web). */
export async function loadFontFromDisk(file: ArabicFontFile): Promise<Uint8Array> {
  return new Uint8Array(readFileSync(resolve(process.cwd(), 'public/fonts', file)));
}

export interface DeckFixture extends Fixture {
  ctx: DeckContext;
}

export interface FixtureOptions {
  lang: 'en' | 'ar';
  specialty?: string;
  /** An Arabic patient, clinic and doctor in an otherwise English deck. */
  arabicNames?: boolean;
  /** Fill every clinical tool of the specialty as far as it goes (the widest values), not just the believable ones. */
  fullest?: boolean;
  /** Start the treatment journey of the case (see `journeyCase`): its own phases, some steps done with dates, a skipped one, a stage from another specialty. */
  journey?: Omit<JourneyFixtureOptions, 'lang'>;
  /** Put pictures on the steps of a started journey (see `stepPhotoCase`); it starts the journey too. */
  stepPhotos?: Omit<StepPhotoFixtureOptions, 'lang'>;
  /** Link pictures to the findings of the diagnosis (see `findingPhotoCase`): the findings of the case and its photos are those of that fixture. */
  findingPhotos?: Omit<FindingPhotoFixtureOptions, 'lang'>;
  /** A shared case with this many dentists (the lead included; see `sampleTeam`): the context carries the "Treatment team" credit. Needs `journey` for the stages they edit. */
  team?: number;
  /** Change the case before the context is built (doctor, age...). */
  mutate?: (f: Fixture) => void;
  /** Change the finished context (brand, watermark...). */
  mutateCtx?: (ctx: DeckContext) => void;
  /** Width ÷ height of the clinic logo (the default is a wide one). */
  logoRatio?: number;
}

/** A believable case with real pictures in every photo slot, a clinic logo and the two-tone wordmark: what the export engines get. */
export function deckFixture(o: FixtureOptions): DeckFixture {
  const sp = o.specialty ?? 'ortho';
  const f = o.fullest ? fullestCase(sp, fixtureCase(sp).sp.widgets, o.lang) : fixtureCase(sp, { lang: o.lang, notesRows: 8 });
  if (o.arabicNames) {
    f.c.patient = { ...f.c.patient, name: 'أحمد محمد علي', cc: 'My front teeth stick out' };
    f.c.doctor = 'د. سارة';
  }
  if (o.journey) {
    const j = journeyCase(sp, { ...o.journey, lang: o.lang });
    f.sp = j.sp;
    f.c.steps = j.c.steps;
    f.c.journey = j.c.journey;
  }
  if (o.stepPhotos) {
    const j = stepPhotoCase(sp, { ...o.stepPhotos, lang: o.lang });
    f.sp = j.sp;
    f.c.steps = j.c.steps;
    f.c.journey = j.c.journey;
    f.photos.push(...j.photos.filter((p) => p.id.startsWith('sp') || p.id.startsWith('loose')));
  }
  if (o.findingPhotos) {
    const j = findingPhotoCase(sp, { ...o.findingPhotos, lang: o.lang });
    f.c.findings = j.c.findings;
    if (j.c.pointPhotos) f.c.pointPhotos = j.c.pointPhotos;
    f.photos.push(...j.photos.filter((p) => p.id.startsWith('fp') || p.id.startsWith('fl')));
  }
  o.mutate?.(f);
  // the web page shows a before/after slider when the case has a pair
  if (f.photos.length > 1) {
    f.c.beforeIds = [f.photos[0].id];
    f.c.afterIds = [f.photos[1].id];
  }
  const ctx = buildPreviewContext(f.c, f.sp, f.photos, o.team ? { team: sampleTeam(o.team, { lang: o.lang }) } : {});
  ctx.photos = ctx.photos.map((p, i) => ({ ...p, dataUrl: pngDataUrl(p.w / 100, p.h / 100, [40 + i * 30, 110, 170 - i * 20]) }));
  ctx.stepBucket = ctx.stepBucket.map((p) => ctx.photos.find((q) => q.id === p.id)!);
  const ratio = o.logoRatio ?? 4;
  ctx.brand = { doctor: ctx.doctor, clinic: o.lang === 'ar' || o.arabicNames ? 'عيادة الابتسامة' : 'Smile Clinic', logoDataUrl: pngDataUrl(Math.round(40 * ratio), 40, [200, 80, 80]), palette: null };
  ctx.assets = { cap: pngDataUrl(121, 34), capCard: pngDataUrl(121, 34, [255, 255, 255]) };
  ctx.watermark = o.lang === 'ar' ? 'جرّبت كيس كابتشر' : 'CaseCapture trial';
  o.mutateCtx?.(ctx);
  return { ...f, ctx };
}
