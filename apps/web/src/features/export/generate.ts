import type { CaseRecord, OutputFormat, PhotoRecord } from '@/domain/types';
import type { Specialty } from '@/features/specialties/catalog';
import { safeFileName } from '@/lib/text';
import { FullPhotosError } from '@/features/drive/fullPhotos';
import { buildContext, type Branding } from './context';
import { buildDeck } from './pptx/deck';
import { postprocessPptx } from './pptx/postprocess';
import { makeRecorder, renderPdfBytes } from './pdf/render';
import { buildInteractiveHtml } from './html';
import type { StoryFile } from './stories/makeStories';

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
  /** Also make the vertical story pictures (the social-stories style). Part of the same export: no extra credit, no server call. */
  stories?: boolean;
  onStep?: (step: OutputFormat | 'stories' | 'prepare') => void;
}

const MIME: Record<OutputFormat, string> = {
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  pdf: 'application/pdf',
  html: 'text/html',
};

export function baseFileName(c: CaseRecord) {
  return `${safeFileName(c.patient.name || 'case')}_CaseCapture`;
}

/** Generate the requested files. Engines are imported lazily so they never weigh on first load. */
export async function generateFiles(c: CaseRecord, sp: Specialty, photos: PhotoRecord[], opts: GenerateOptions) {
  // Never build a file from small previews: the caller must have completed the photos first (`ensureFullPhotos`).
  const incomplete = photos.filter((p) => p.pending).length;
  if (incomplete > 0) throw new FullPhotosError('failed', incomplete);
  opts.onStep?.('prepare');
  const ctx = await buildContext(c, sp, photos, { brand: opts.brand, watermark: opts.watermark });
  const base = baseFileName(c);
  const files: GeneratedFile[] = [];
  const errors: { format: OutputFormat | 'stories'; message: string }[] = [];
  let stories: StoryFile[] = [];

  for (const format of opts.formats) {
    opts.onStep?.(format);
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
        let buf = (await pptx.write({ outputType: 'arraybuffer' })) as ArrayBuffer;
        buf = await postprocessPptx(buf, c.output.transition);
        files.push({ format, name: `${base}.pptx`, mime: MIME.pptx, data: new Blob([buf], { type: MIME.pptx }) });
      } else if (format === 'pdf') {
        const rec = makeRecorder();
        buildDeck(ctx, rec);
        const bytes = await renderPdfBytes(rec);
        files.push({ format, name: `${base}.pdf`, mime: MIME.pdf, data: new Blob([bytes as BlobPart], { type: MIME.pdf }) });
      } else if (format === 'html') {
        const html = await buildInteractiveHtml(ctx);
        files.push({ format, name: `${base}.html`, mime: MIME.html, data: new Blob([html], { type: MIME.html }) });
      }
    } catch (e) {
      console.error(e);
      errors.push({ format, message: String((e as Error)?.message ?? e) });
    }
  }
  if (opts.stories && ctx.look?.stories) {
    opts.onStep?.('stories');
    try {
      const { makeStoryImages } = await import('./stories/makeStories');
      stories = await makeStoryImages(ctx, { baseName: base });
    } catch (e) {
      console.error(e);
      errors.push({ format: 'stories', message: String((e as Error)?.message ?? e) });
    }
  }
  return { files, errors, stories };
}

export function downloadBlob(data: Blob, name: string) {
  const url = URL.createObjectURL(data);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/** Share through the native sheet where supported (phones/tablets), else download. */
export async function shareOrDownload(f: GeneratedFile): Promise<'shared' | 'downloaded' | 'cancelled'> {
  try {
    const file = new File([f.data], f.name, { type: f.mime });
    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file], title: f.name });
      return 'shared';
    }
  } catch (e) {
    if ((e as Error)?.name === 'AbortError') return 'cancelled';
  }
  downloadBlob(f.data, f.name);
  return 'downloaded';
}

/**
 * Share several files at once through the native sheet where supported (phones/tablets: one "share" with all the pictures),
 * else download them one after the other.
 */
export async function shareOrDownloadMany(files: { name: string; mime: string; data: Blob }[]): Promise<'shared' | 'downloaded' | 'cancelled'> {
  try {
    const list = files.map((f) => new File([f.data], f.name, { type: f.mime }));
    if (list.length && navigator.canShare?.({ files: list })) {
      await navigator.share({ files: list });
      return 'shared';
    }
  } catch (e) {
    if ((e as Error)?.name === 'AbortError') return 'cancelled';
  }
  files.forEach((f, i) => setTimeout(() => downloadBlob(f.data, f.name), i * 350));
  return 'downloaded';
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
