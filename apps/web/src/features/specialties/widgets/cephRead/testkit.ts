/** Builders for the review dialog's tests (never imported by app code): readings, parses, opened documents and a fake reader. */
import { vi } from 'vitest';
import { CEPH_KEYS, type CephBox, type CephKey, type CephParse, type CephReading } from '@/features/photos/cephParse';
import type { CephProgress, CephReadOptions, CephReader, CephSurvey } from '@/features/photos/ceph/types';
import type { RasterSource } from '@/features/reader/raster';
import type { DocPage, ReadDoc } from '@/features/reader/types';
import { fieldOf } from './review';

/** A reading that passes the pre-tick rule unless `over` says otherwise (double-checked, exact name, no flags). */
export function reading(key: CephKey, value: number, over: Partial<CephReading> = {}): CephReading {
  const f = fieldOf(key)!;
  return {
    key,
    value,
    unit: (f.unit ?? '°') as CephReading['unit'],
    confidence: 95,
    level: 'high',
    flags: [],
    source: `${f.abbr ?? key}  ${value}`,
    verified: 'two-reads',
    labelMatch: 'exact',
    ...over,
  };
}

export function parseOf(readings: CephReading[], over: Partial<CephParse> = {}): CephParse {
  const sorted = CEPH_KEYS.map((k) => readings.find((r) => r.key === k)).filter((r): r is CephReading => !!r);
  return { readings: sorted, found: sorted.length + (over.derivedAnb !== undefined ? 1 : 0), total: CEPH_KEYS.length, ...over };
}

export const ROW_BOX: CephBox = { x: 20, y: 40, w: 300, h: 24 };

export interface FakeRaster extends RasterSource {
  strip: ReturnType<typeof vi.fn> & RasterSource['strip'];
  close: ReturnType<typeof vi.fn> & RasterSource['close'];
}

export function fakeRaster(width = 800, height = 600, fail = false): FakeRaster {
  return {
    width,
    height,
    render: vi.fn(async () => {
      throw new Error('not used');
    }),
    strip: vi.fn(async () => {
      if (fail) throw new Error('no strip');
      return new Blob(['jpeg'], { type: 'image/jpeg' });
    }),
    close: vi.fn(),
  } as unknown as FakeRaster;
}

/** An opened picture (one page with a raster) or PDF (text pages without one). */
export function fakeDoc(kind: 'image' | 'pdf' = 'image', raster: RasterSource | null = kind === 'image' ? fakeRaster() : null): ReadDoc {
  const page: DocPage = { width: 800, height: 600, words: [], source: kind === 'pdf' ? 'pdf-text' : 'ocr', ...(raster ? { raster } : {}) };
  return { kind, pages: [page] };
}

export interface FakeReaderOptions {
  /** What `open` returns for each file, in order; default: one picture. */
  docs?: ReadDoc[];
  survey?: CephSurvey;
  /** What `read` returns on each call (the last one repeats); or a function. */
  parses?: CephParse[];
  read?: CephReader['read'];
  open?: CephReader['open'];
  survey_?: CephReader['survey'];
  progress?: CephProgress;
}

export interface FakeReader {
  reader: CephReader;
  open: ReturnType<typeof vi.fn>;
  survey: ReturnType<typeof vi.fn>;
  read: ReturnType<typeof vi.fn>;
  close: ReturnType<typeof vi.fn>;
  opened: ReadDoc[];
}

export function fakeReader(o: FakeReaderOptions = {}): FakeReader {
  const opened: ReadDoc[] = [];
  const docs = o.docs ?? [fakeDoc('image')];
  let reads = 0;
  const open = vi.fn(
    o.open ??
      (async () => {
        const doc = docs[Math.min(opened.length, docs.length - 1)];
        opened.push(doc);
        return doc;
      }),
  );
  const survey = vi.fn(o.survey_ ?? (async () => o.survey ?? { box: null, skew: 0 }));
  const read = vi.fn(
    o.read ??
      (async (_doc: ReadDoc, opts?: CephReadOptions) => {
        if (o.progress) opts?.onProgress?.(o.progress);
        const list = o.parses ?? [parseOf([])];
        return list[Math.min(reads++, list.length - 1)];
      }),
  );
  const close = vi.fn();
  return { reader: { open, survey, read, close } as CephReader, open, survey, read, close, opened };
}
