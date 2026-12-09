import type { CaseRecord, OutputFormat, PhotoRecord } from '@/domain/types';
import type { Specialty } from '@/features/specialties/catalog';
import { safeFileName } from '@/lib/text';
import { isSample } from '@/features/sample/flag';
import i18n from '@/i18n';
import { FullPhotosError } from '@/features/drive/fullPhotos';
import { buildContext, type Branding } from './context';
import type { MadeWith } from './madeWith';
import { traceOp } from '@/features/diagnostics/criticalOps';
import { buildDeck } from './pptx/deck';
import { postprocessPptx } from './pptx/postprocess';
import { makeRecorder, renderPdfBytes } from './pdf/render';
import { buildInteractiveHtml } from './html';
import type { StoryFile } from './stories/makeStories';
import type { CreditMember } from '@/features/team/credit';

export interface GeneratedFile {
  format: OutputFormat;
  name: string;
  mime: string;
  data: Blob;
}

export interface GenerateOptions {
  formats: OutputFormat[];
  brand?: Partial<Branding>;
  watermark?: string | null;
  /** The owner's switch for the treatment journey (default on). Off = no journey slide or section, whatever the case holds. */
  journey?: boolean;
  /**
   * The people of a shared case, for the "Treatment team" credit. Missing = read the roster this device keeps for the case (a case this device leads; a
   * local read, never a network call, and never a failure); null = no credit.
   */
  team?: readonly CreditMember[] | null;
  /** The small "Made with CaseCapture" sign-up line at the end of every file. null / missing = none. */
  madeWith?: MadeWith | null;
  /** Also make the vertical story pictures (the social-stories style). Part of the same export: no extra credit, no server call. */
  stories?: boolean;
  onStep?: (step: OutputFormat | 'stories' | 'prepare') => void;
}

const MIME: Record<OutputFormat, string> = {
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  pdf: 'application/pdf',
  html: 'text/html',
};

const yieldToBrowser = () => new Promise<void>((r) => setTimeout(r));

function buildRecording(ctx: Awaited<ReturnType<typeof buildContext>>) {
  const rec = makeRecorder();
  buildDeck(ctx, rec);
  return rec;
}

export function baseFileName(c: CaseRecord) {
  // A sample's files say so in their names, whatever language the patient's made-up name is written in.
  if (isSample(c)) {
    const name = safeFileName(c.patient.name);
    const ascii = /^[A-Za-z0-9_-]+$/.test(name) ? name : 'Patient';
    return ascii.startsWith('Sample') ? `${ascii}_CaseCapture` : `Sample_${ascii}_CaseCapture`;
  }
  return `${safeFileName(c.patient.name || 'case')}_CaseCapture`;
}

/** The mark printed on every page of a sample's files: the made-up SAMPLE case can never pass for a real one. */
export const sampleMark = (lang: 'en' | 'ar'): string => i18n.t('sample.mark', { lng: lang });

/** Generate the requested files. Engines are imported lazily so they never weigh on first load. */
export async function generateFiles(c: CaseRecord, sp: Specialty, photos: PhotoRecord[], opts: GenerateOptions) {
  return traceOp('export.generate', async () => {
    // Never build a file from small previews: the caller must have completed the photos first (`ensureFullPhotos`).
    const incomplete = photos.filter((p) => p.pending).length;
    if (incomplete > 0) throw new FullPhotosError('failed', incomplete);
    opts.onStep?.('prepare');
    const team = opts.team !== undefined ? opts.team : c.team ? await (await import('@/features/team/creditRoster')).leadRoster(c).catch(() => null) : null;
    const ctx = await buildContext(c, sp, photos, { brand: opts.brand, watermark: isSample(c) ? sampleMark(c.output.lang) : opts.watermark, madeWith: opts.madeWith, journey: opts.journey, team });
    const base = baseFileName(c);
    const files: GeneratedFile[] = [];
    const errors: { format: OutputFormat | 'stories'; message: string }[] = [];
    let stories: StoryFile[] = [];

    for (const format of opts.formats) {
    opts.onStep?.(format);
    // Let the browser breathe (draw the progress text, free what the last format used) before the next heavy build.
    await yieldToBrowser();
    try {
      if (format === 'pptx') {
        const { default: PptxGenJS } = await import('pptxgenjs');
        const pptx = new PptxGenJS();
        pptx.defineLayout({ name: 'W', width: 13.333, height: 7.5 });
        pptx.layout = 'W';
        pptx.theme = { headFontFace: 'Calibri', bodyFontFace: 'Calibri' };
        pptx.title = `${c.patient.name || 'Case'} — ${sp.name}`;
        pptx.author = ctx.doctor || 'CaseCapture';
        if (c.output.lang === 'ar') pptx.rtlMode = true;
        buildDeck(ctx, pptx);
        // Each big buffer is wrapped in a Blob at once and its variable goes out of scope with the block, so the next format starts light.
        const built = await postprocessPptx((await pptx.write({ outputType: 'arraybuffer' })) as ArrayBuffer, c.output.transition);
        files.push({ format, name: `${base}.pptx`, mime: MIME.pptx, data: new Blob([built], { type: MIME.pptx }) });
      } else if (format === 'pdf') {
        const bytes = await renderPdfBytes(buildRecording(ctx));
        files.push({ format, name: `${base}.pdf`, mime: MIME.pdf, data: new Blob([bytes as BlobPart], { type: MIME.pdf }) });
      } else if (format === 'html') {
        files.push({ format, name: `${base}.html`, mime: MIME.html, data: new Blob([await buildInteractiveHtml(ctx)], { type: MIME.html }) });
      }
    } catch (e) {
      console.error(e);
      errors.push({ format, message: String((e as Error)?.message ?? e) });
    }
  }
  if (opts.stories && ctx.look?.stories) {
    opts.onStep?.('stories');
    await yieldToBrowser();
    try {
      const { makeStoryImages } = await import('./stories/makeStories');
      stories = await makeStoryImages(ctx, { baseName: base });
    } catch (e) {
      console.error(e);
      errors.push({ format: 'stories', message: String((e as Error)?.message ?? e) });
    }
  }
  return { files, errors, stories };
});
}

/**
 * A plain download of a file made elsewhere in the app (the backup file). The address lives a minute so a slow device is never cut off;
 * exported case files go through `features/export/deliver.ts` instead.
 */
export function downloadBlob(data: Blob, name: string) {
  const url = URL.createObjectURL(data);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Save several files into one folder the user picks (desktop Chromium), else individual downloads. */
export async function saveAllToFolder(files: { name: string; data: Blob }[]): Promise<boolean> {
  const picker = (window as unknown as { showDirectoryPicker?: (o: object) => Promise<FileSystemDirectoryHandle> }).showDirectoryPicker;
  if (!picker) return false;
  const dir = await picker({ mode: 'readwrite' });
  for (const f of files) {
    const fh = await dir.getFileHandle(f.name, { create: true });
    const w = await fh.createWritable();
    await w.write(f.data);
    await w.close();
  }
  return true;
}
