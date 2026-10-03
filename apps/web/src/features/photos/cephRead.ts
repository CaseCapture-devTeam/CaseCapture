/**
 * Read the printed measurements of a ceph tracing / analysis report on the device. Nothing is saved or uploaded.
 *
 * A budgeted pipeline over the reader core (features/reader):
 *   Pass 0  PDF text layer, no engine at all: exact, `verified: 'exact-text'`.
 *   Pass A  survey: the whole picture at about 1600 px, layout 'sparse': tilt, text size, where the table is.
 *   Pass B  the table only, straightened and enlarged so the text is a good size for the engine, layout 'sparse'
 *           (the engine's automatic page analysis is unstable on tables), parsed by the positional table model.
 *   Pass D  "value sheet": every value cell cut out and put on one sheet, one per line, read with digits only; each number is
 *           compared with what the table read (`reconcile`): agreement = `verified: 'two-reads'`, a difference = both kept, unticked.
 *   Pass C  only when values are still unverified: the table again with a local black-and-white threshold, as a second opinion.
 * Normally 3 to 4 engine passes, never more than 6, at most 45 seconds, cancellable (AbortSignal). The stop rule: every found
 * label has a verified value, or the budget is spent. The picture's pixels stay in the opened document for the strips the review shows.
 */
import { getEngine, EngineError, type Engine } from '../reader/engine';
import { estimateSkew, xHeight } from '../reader/layout';
import { openDocument, closeDocument } from '../reader/open';
import { unmapWord, clampRect, type RasterSource, type Rect, type RenderedImage } from '../reader/raster';
import type { DocPage, ReadDoc, Word } from '../reader/types';
import type { PreprocessOptions } from './ocrImage';
import { CEPH_KEYS, finish, mergeCephParses, type CephBox, type CephParse, type CephReading, type CephReadStats } from './cephParse';
import { crossCheckAnb, parsePageWords, reconcile, signRisky, withSignDoubt, type PageParse, type Probe } from './ceph/page';
import { parseNumberToken } from './ceph/numbers';
import type { CephProgress, CephReader, CephReadOptions, CephSurvey } from './ceph/types';

export type { CephReader, CephReadOptions, CephSurvey, CephProgress, CephStep } from './ceph/types';

export class CephReadCancelled extends Error {
  constructor() {
    super('cancelled');
    this.name = 'CephReadCancelled';
  }
}

/** Limits of one read. */
export const BUDGET = { passes: 4, hardCap: 6, ms: 45_000 } as const;

/** Tuned on the fixtures (scripts/ocr/cephAccuracy.ocr.test.ts). */
export const TUNING = {
  /** Width the survey picture is aimed at (px). */
  surveyWidth: 1600,
  /** Median word height the table is enlarged to for the table reading (px). */
  tableWordHeight: 34,
  /** Height of a cell on the value sheet (px). */
  sheetCellHeight: 44,
  tableLayout: 'sparse' as 'sparse' | 'block',
  sheetLayout: 'block' as 'sparse' | 'block' | 'line',
  prep: { invert: 'auto', contrast: true } as PreprocessOptions,
};

export interface CephReaderDeps {
  engine?: Engine;
  open?: (file: Blob, name?: string) => Promise<ReadDoc>;
  /** Replace the clock (tests). */
  now?: () => number;
  /** Replace the budget (tests). */
  budget?: Partial<{ passes: number; hardCap: number; ms: number }>;
  /** Largest picture handed to the engine, in pixels. Default 8 million (5 million on devices with 4 GB of memory or less). */
  maxPixels?: number;
}

const deviceMaxPixels = (): number => {
  const mem = typeof navigator !== 'undefined' ? (navigator as Navigator & { deviceMemory?: number }).deviceMemory : undefined;
  return mem !== undefined && mem <= 4 ? 5_000_000 : 8_000_000;
};

const toRect = (b: CephBox | Rect): Rect => ({ x: b.x, y: b.y, w: b.w, h: b.h });

interface SurveyData {
  skew: number;
  /** Median word height (source px) of the words found in the table (or anywhere). */
  wordHeight: number;
  /** Table box in source px (padded), or null. */
  box: CephBox | null;
  /** Was there any text at all. */
  words: number;
  inverted: boolean;
  /** Measurements the survey saw a value for: when the table pass misses one, a second opinion is worth a pass. */
  keys: string[];
}

/** One reader. `defaultCephReader` below is the one the app uses; tests and the accuracy harness build their own with an engine. */
export function createCephReader(deps: CephReaderDeps = {}): CephReader {
  const budget = { ...BUDGET, ...deps.budget };
  const surveys = new WeakMap<RasterSource, Promise<SurveyData>>();
  const now = deps.now ?? (() => Date.now());
  const engineOf = () => deps.engine ?? getEngine();
  const maxPixels = deps.maxPixels ?? deviceMaxPixels();

  /** One engine reading of a part of a picture; boxes come back in source pixels. */
  async function readRegion(
    raster: RasterSource,
    o: { rect?: Rect; scale: number; rotateDeg: number; layout: 'sparse' | 'block'; prep?: PreprocessOptions; signal?: AbortSignal; timeoutMs: number },
  ): Promise<{ words: Word[]; rendered: RenderedImage; ms: number }> {
    const rendered = await raster.render({ rect: o.rect, scale: o.scale, rotateDeg: o.rotateDeg, prep: o.prep, maxPixels });
    const r = await engineOf().recognize('eng', rendered.image, { layout: o.layout, signal: o.signal, timeoutMs: o.timeoutMs });
    return { words: r.words.map((w) => unmapWord(rendered, w)), rendered, ms: r.ms };
  }

  async function surveyPage(page: DocPage, o: { signal?: AbortSignal; timeoutMs: number }, ctl?: Ctl): Promise<SurveyData> {
    const raster = page.raster!;
    const cached = surveys.get(raster);
    if (cached) return cached;
    const run = (async (): Promise<SurveyData> => {
      const scale = Math.max(0.5, Math.min(3, TUNING.surveyWidth / Math.max(raster.width, raster.height)));
      const { words, rendered, ms } = await readRegion(raster, { scale, rotateDeg: 0, layout: 'sparse', prep: TUNING.prep, signal: o.signal, timeoutMs: o.timeoutMs });
      if (ctl) {
        ctl.passes++;
        ctl.ms += ms;
      }
      const skew = estimateSkew(words);
      const parsed = words.length ? parsePageWords({ words, source: 'ocr', width: raster.width, height: raster.height }) : null;
      const tb = parsed?.box ?? null;
      const inTable = tb ? words.filter((w) => w.y1 >= tb.y0 && w.y0 <= tb.y1 && w.x1 >= tb.x0 && w.x0 <= tb.x1) : words;
      const wordHeight = xHeight(inTable) || xHeight(words) || 0;
      const padBy = Math.max(6, 1.6 * wordHeight);
      const box: CephBox | null = tb
        ? ((): CephBox => {
            const r = clampRect({ x: tb.x0 - padBy, y: tb.y0 - padBy, w: tb.x1 - tb.x0 + 2 * padBy, h: tb.y1 - tb.y0 + 2 * padBy }, raster.width, raster.height);
            return r;
          })()
        : null;
      return { skew, wordHeight, box, words: words.length, inverted: !!rendered.inverted, keys: parsed ? parsed.readings.map((r) => r.key) : [] };
    })();
    surveys.set(raster, run);
    run.catch(() => surveys.delete(raster));
    return run;
  }

  const deskewDeg = (skew: number) => (Math.abs(skew) >= 0.4 && Math.abs(skew) <= 10 ? -skew : 0);

  /** The numbers of the value sheet's lines (null where a line has no number). */
  async function readSheet(raster: RasterSource, probes: Probe[], inverted: boolean, o: { signal?: AbortSignal; timeoutMs: number }): Promise<(number | null)[] | null> {
    if (!raster.sheet || !probes.length) return null;
    const rects = probes.map((p) => {
      const padX = Math.max(4, 0.6 * p.rect.h);
      const padY = Math.max(3, 0.3 * p.rect.h);
      return { x: p.rect.x - padX, y: p.rect.y - padY, w: p.rect.w + 2 * padX, h: p.rect.h + 2 * padY };
    });
    const sheet = await raster.sheet(rects, { cellHeight: TUNING.sheetCellHeight, prep: { invert: inverted, contrast: true }, maxPixels: 6_000_000 });
    const r = await engineOf().recognize('eng', sheet.image, { layout: TUNING.sheetLayout, whitelist: '0123456789.-+', signal: o.signal, timeoutMs: o.timeoutMs });
    return sheet.lines.map((line) => {
      const inLine = r.words.filter((w) => (w.y0 + w.y1) / 2 >= line.y0 && (w.y0 + w.y1) / 2 < line.y1).sort((a, b) => a.x0 - b.x0);
      if (!inLine.length) return null;
      const text = inLine.map((w) => w.text).join('').replace(/^[.]+|[.]+$/g, '');
      const m = /[-+]?\d+(?:\.\d+)?/.exec(text);
      const tok = m ? parseNumberToken(m[0]) : null;
      return tok ? tok.value : null;
    });
  }

  async function readPicturePage(page: DocPage, pageIndex: number, opts: CephReadOptions, ctl: Ctl): Promise<{ readings: CephReading[]; box: CephBox | null; skew: number }> {
    const raster = page.raster!;
    ctl.progress({ step: 'survey' });
    const sv = await surveyPage(page, ctl.engineOpts(), ctl);
    ctl.check();

    const userRect = opts.rect ? clampRect(toRect(opts.rect), raster.width, raster.height) : null;
    const region: Rect | undefined = userRect ?? (sv.box ? toRect(sv.box) : undefined);
    const wordHeight = sv.wordHeight || 0;
    const scale = wordHeight > 0 ? Math.max(0.7, Math.min(3.5, TUNING.tableWordHeight / wordHeight)) : Math.max(1, Math.min(3, 2400 / (region?.w ?? raster.width)));
    const rotate = deskewDeg(sv.skew);

    ctl.progress({ step: 'table' });
    const b = await readRegion(raster, { rect: region, scale, rotateDeg: rotate, layout: TUNING.tableLayout, prep: TUNING.prep, ...ctl.engineOpts() });
    ctl.passes++;
    ctl.ms += b.ms;
    ctl.check();
    const parse: PageParse = parsePageWords({ words: b.words, source: 'ocr', width: raster.width, height: raster.height });
    let readings = crossCheckAnb(parse.readings);

    // value sheet
    const needsSheet = parse.probes.length > 0 && ctl.canRun();
    if (needsSheet) {
      ctl.progress({ step: 'sheet' });
      try {
        const second = await readSheet(raster, parse.probes, !!b.rendered.inverted, ctl.engineOpts());
        ctl.passes++;
        if (second) readings = reconcile(readings, parse.probes, second);
      } catch (e) {
        if (ctl.isCancel(e)) throw e;
        // a failed second opinion leaves the values unverified; they are never ticked, so nothing wrong can slip in
      }
      ctl.check();
    }

    // a second opinion of the whole table when values are still unverified
    const unverified = () => readings.some((r) => r.verified === 'none' && !r.flags.includes('reread-mismatch')) || sv.keys.some((k) => !readings.some((r) => r.key === k));
    if (unverified() && ctl.canRun()) {
      ctl.progress({ step: 'second' });
      try {
        const c = await readRegion(raster, { rect: region, scale, rotateDeg: rotate, layout: TUNING.tableLayout, prep: { ...TUNING.prep, binarize: 'adaptive' }, ...ctl.engineOpts() });
        ctl.passes++;
        ctl.ms += c.ms;
        const other = parsePageWords({ words: c.words, source: 'ocr', width: raster.width, height: raster.height });
        readings = confirmWith(readings, other.readings);
      } catch (e) {
        if (ctl.isCancel(e)) throw e;
      }
    }
    ctl.check();
    return { readings: readings.map((r) => ({ ...r, page: pageIndex })), box: sv.box ?? boxOf(parse.box), skew: sv.skew };
  }

  return {
    open: (file, name) => (deps.open ? deps.open(file, name) : openDocument(file, name)),
    close: closeDocument,

    async survey(doc, options = {}): Promise<CephSurvey> {
      const page = doc.pages.find((p) => p.raster);
      if (!page) return { box: null, skew: 0 };
      const ctl = makeCtl(options.signal, options.onProgress, budget, now);
      ctl.progress({ step: 'survey' });
      try {
        const sv = await surveyPage(page, ctl.engineOpts(), ctl);
        return { box: sv.box, skew: sv.skew };
      } catch (e) {
        if (ctl.isCancel(e)) throw new CephReadCancelled();
        throw e;
      }
    },

    async read(doc, options = {}): Promise<CephParse> {
      const ctl = makeCtl(options.signal, options.onProgress, budget, now);
      let all: CephReading[] = [];
      let tableBox: CephBox | null = null;
      let skew = 0;
      let textLayer = false;
      try {
        for (let i = 0; i < doc.pages.length; i++) {
          const page = doc.pages[i];
          if (page.source === 'pdf-text' || !page.raster) {
            // Pass 0: a real text layer (or plain text): exact, no engine
            const p = parsePageWords(page, { exact: true });
            all.push(...p.readings.map((r) => ({ ...r, page: i })));
            textLayer = true;
            tableBox ??= boxOf(p.box);
            continue;
          }
          if (i > 0 && !ctl.canRun()) break;
          const r = await readPicturePage(page, i, options, ctl);
          all.push(...r.readings);
          tableBox ??= r.box;
          skew ||= r.skew;
          // stop rule: every found label has a verified value
          if (all.length && all.every((x) => x.verified !== 'none')) break;
        }
      } catch (e) {
        if (ctl.isCancel(e)) throw new CephReadCancelled();
        if (e instanceof EngineError && e.code === 'timeout' && all.length) {
          // out of time with something in hand: give what there is (unverified values stay unticked)
        } else throw e;
      }
      all = crossCheckAnb(all);
      const parse = finish(all);
      const stats: CephReadStats = { passes: ctl.passes, ms: ctl.ms, tableBox, skew, textLayer };
      return mergeCephParses(options.previous, { ...parse, stats });
    },
  };

}

function boxOf(b: { x0: number; y0: number; x1: number; y1: number } | null): CephBox | null {
  return b ? { x: b.x0, y: b.y0, w: b.x1 - b.x0, h: b.y1 - b.y0 } : null;
}

/**
 * Agreement of a second, differently prepared reading of the whole table: a value both readings have is verified by two reads;
 * where they differ both stay, the reading is flagged and never ticked.
 */
export function confirmWith(readings: CephReading[], other: CephReading[]): CephReading[] {
  // a measurement only the second opinion found is added, unverified (never ticked)
  const extra = other.filter((o) => !readings.some((r) => r.key === o.key)).map((o) => ({ ...o, verified: 'none' as const }));
  const confirmed = readings.map((r): CephReading => {
    if (r.verified !== 'none') return r;
    const o = other.find((x) => x.key === r.key);
    if (!o) return r;
    if (Math.abs(o.value - r.value) < 0.05) {
      if (signRisky(r)) return withSignDoubt(r);
      const c = Math.min(100, Math.max(r.confidence, 80) + 4);
      return { ...r, verified: 'two-reads' as const, confidence: c, level: c >= 70 ? ('high' as const) : ('medium' as const) };
    }
    if (r.flags.includes('reread-mismatch')) return r;
    return { ...r, flags: [...r.flags, 'reread-mismatch'], alternatives: [o.value, ...(r.alternatives ?? [])].filter((v, k, a) => Math.abs(v - r.value) >= 0.05 && a.indexOf(v) === k).slice(0, 2), confidence: Math.min(r.confidence, 45), level: 'low' as const };
  });
  return [...confirmed, ...extra];
}

// ---- budget, time and cancellation -------------------------------------------------------------------------------------------

interface Ctl {
  passes: number;
  ms: number;
  progress(p: Pick<CephProgress, 'step'>): void;
  /** Throws CephReadCancelled when the signal aborted. */
  check(): void;
  /** Another engine pass fits in the budget (count and time). */
  canRun(): boolean;
  engineOpts(): { signal?: AbortSignal; timeoutMs: number };
  isCancel(e: unknown): boolean;
}

function makeCtl(signal: AbortSignal | undefined, onProgress: ((p: CephProgress) => void) | undefined, budget: { passes: number; hardCap: number; ms: number }, now: () => number): Ctl {
  const start = now();
  const ctl: Ctl = {
    passes: 0,
    ms: 0,
    progress: (p) => onProgress?.({ ...p, pass: Math.min(ctl.passes + 1, budget.hardCap), total: budget.passes }),
    check: () => {
      if (signal?.aborted) throw new CephReadCancelled();
    },
    canRun: () => ctl.passes < Math.min(budget.passes, budget.hardCap) && budget.ms - (now() - start) > 4_000,
    engineOpts: () => ({ signal, timeoutMs: Math.max(5_000, Math.min(20_000, budget.ms - (now() - start))) }),
    isCancel: (e) => e instanceof CephReadCancelled || !!signal?.aborted || (e instanceof EngineError && e.code === 'aborted'),
  };
  return ctl;
}

export const defaultCephReader: CephReader = createCephReader();
export { CEPH_KEYS };
