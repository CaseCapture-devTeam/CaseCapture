/**
 * Read the patient's details (name, age, date of birth, sex, file number) from anything that carries them: an X-ray with text burned
 * in, a patient card or screenshot, a PDF, a DICOM file, or pasted text. Everything runs on the device; nothing is sent anywhere.
 *
 * Sources are read in the order of how much they can be trusted:
 *   1. DICOM tags      exact, instant (the picture itself is not read)
 *   2. PDF text layer  exact characters with positions
 *   3. pasted text     exact characters
 *   4. pictures        read by the text reader (OCR): the UN-EDITED picture, region by region
 * and the reading stops as soon as a name and a date of birth or an age are known with good confidence.
 *
 * What the words mean is decided by position (`reader/kv.ts`: label and value in any arrangement) and by shape (`./overlay`: the
 * unlabelled stamps of X-ray machines); `./ocrParse` judges each value. The result carries, per field, the value, how sure we are,
 * where it came from, flags the dentist should hear about, other readings, and the strip of the picture it was read from.
 *
 * Nothing here writes to a case: the review dialog shows the result and the dentist chooses what to fill.
 */
import type { PhotoRecord } from '@/domain/types';
import { EngineError, getEngine, type Engine } from '../reader/engine';
import { extractKeyValues, hasArabic, labelDistance } from '../reader/kv';
import { closeDocument, openDocument, pageFromPlainText } from '../reader/open';
import { clampRect, createBrowserRaster, type RasterSource, type Rect } from '../reader/raster';
import { recognizeRaster } from '../reader/read';
import type { DicomPatientTags, DocPage, ReadDoc, Word } from '../reader/types';
import { canvasToBlob, loadImage, regionRect, renderRegion, type OcrRegion, type RenderOptions } from './ocrImage';
import {
  PATIENT_FIELDS,
  PATIENT_LABEL_SPECS,
  ageFromDob,
  ageYearsOf,
  cleanName,
  learnDateOrder,
  parsePatientCandidates,
  patientValidators,
  type DateOrder,
  type ParseOptions,
  type PatientField,
} from './ocrParse';
import { readOverlay } from './overlay';
import { beginBusy } from '@/app/busy';

export type { PatientField } from './ocrParse';

// ---- shapes -----------------------------------------------------------------------------------------------------------------

export type PatientSourceKind = 'dicom' | 'pdf' | 'text' | 'picture';
export type PatientFlag = 'ambiguous-date' | 'derived' | 'unlabelled' | 'conflict' | 'two-digit-year';

export interface FieldAlternative {
  value: string;
  confidence: number;
}

export interface FieldReading {
  field: PatientField;
  value: string;
  /** 0-100. */
  confidence: number;
  source: PatientSourceKind;
  flags: PatientFlag[];
  /** The value stood next to a label (or came from a file's own tags): it was not guessed from its shape. */
  labelled: boolean;
  /** Other readings (a date read the other way round, another name on the page), best first. */
  alternatives: FieldAlternative[];
  /** Pictures only: where it was read. `index` counts the picture sources of the call; `rect` is in picture pixels. */
  where?: { index: number; rect: Rect; strip?: Blob };
}

export interface PatientReadStats {
  passes: number;
  ms: number;
  perPicture: { index: number; passes: number; ms: number }[];
  /** The Arabic data was wanted but could not be loaded (offline): English only. */
  arabicUnavailable: boolean;
  timedOut: boolean;
}

export interface PatientReadResult {
  fields: Partial<Record<PatientField, FieldReading>>;
  stats: PatientReadStats;
}

export type ReadSource =
  /** A picture of the case. Pass the UN-EDITED copy (`orig ?? blob`, see {@link photoSource}). */
  | { kind: 'photo'; blob: Blob; id?: string; name?: string }
  /** A file the dentist chose: a picture, a PDF, a DICOM file or a text file (told apart by its first bytes). */
  | { kind: 'file'; file: Blob; name?: string }
  | { kind: 'text'; text: string };

/** A case photo as a source: the picture as it was before any editing (a crop could have cut the header off). */
export const photoSource = (p: Pick<PhotoRecord, 'id' | 'name' | 'blob' | 'orig'>): ReadSource => ({ kind: 'photo', blob: p.orig ?? p.blob, id: p.id, name: p.name });

export type PatientReadStep = 'opening' | 'loading' | 'reading' | 'arabic' | 'finishing';
export interface PatientReadStatus {
  step: PatientReadStep;
  /** reading: which picture (1-based) of how many. */
  picture?: number;
  of?: number;
}

export type PatientReadErrorCode = 'aborted' | 'timeout' | 'engine' | 'unreadable';
export class PatientReadError extends Error {
  readonly code: PatientReadErrorCode;
  constructor(code: PatientReadErrorCode, options?: { cause?: unknown }) {
    super(code);
    this.name = 'PatientReadError';
    this.code = code;
    if (options?.cause !== undefined) (this as { cause?: unknown }).cause = options.cause;
  }
}

export interface ReadDeps {
  engine: Engine;
  open(file: Blob, name?: string): Promise<ReadDoc>;
  createRaster(blob: Blob): Promise<RasterSource>;
}

export interface ReadPatientOptions {
  /** The app language: Arabic users get the Arabic reader from the first pass. */
  lang?: string;
  signal?: AbortSignal;
  /** "Today" (tests pin it). */
  now?: Date;
  /** How ambiguous dates are read when the page does not say. Default day first (the clinic's habit). */
  dayFirst?: boolean;
  /** Time limit of the whole reading, ms. Default 40 000. */
  timeoutMs?: number;
  /** Most reading passes spent on one picture. Default 5. */
  maxPassesPerPicture?: number;
  /** Most reading passes in all. Default 14. */
  maxPasses?: number;
  onStatus?: (s: PatientReadStatus) => void;
  deps?: Partial<ReadDeps>;
  /** One line per reading pass (diagnostics for the accuracy tests; never shown to the dentist). */
  trace?: (line: string) => void;
  /** How the pixels are turned black-and-white before reading (tests and tuning). Default: see `PLAN`. */
  binarize?: false | 'adaptive' | 'otsu';
}

export const LIMITS = { perPicture: 5, overall: 14, timeoutMs: 40_000 } as const;

/** From this confidence a labelled, unflagged value may be filled with one tap; below it the dentist has to tick it. */
export const CONFIDENT = 72;
/** Enough to stop reading: a name and a date of birth or an age that were read at least this well. */
export const GOOD_ENOUGH = 62;
/** A reading from a picture below this is noise, not a candidate: it is not offered at all. */
const MIN_SHOWN = 30;

/** The rule the review dialog uses to tick a row for the dentist (the row also has to be empty in the case). */
export const isPreTickable = (f: FieldReading): boolean => f.labelled && f.confidence >= CONFIDENT && f.flags.length === 0;

// ---- candidates -------------------------------------------------------------------------------------------------------------

interface Cand {
  field: PatientField;
  value: string;
  confidence: number;
  source: PatientSourceKind;
  flags: PatientFlag[];
  labelled: boolean;
  alt?: string[];
  /** One reading of one region of one source: the same value read in two passes counts twice. */
  obs: string;
  pic?: { index: number; rect: Rect };
}

const RANK: Record<PatientSourceKind, number> = { dicom: 0, pdf: 1, text: 2, picture: 3 };
const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n * 10) / 10));
const norm = (v: string) => v.toLowerCase().replace(/\s+/g, ' ').trim();
const script = (v: string) => (hasArabic(v) ? 'ar' : 'latin');

function similar(a: string, b: string): boolean {
  if (a === b) return true;
  const n = Math.max(a.length, b.length);
  if (n < 6) return false;
  return labelDistance(a, b) <= (n >= 12 ? 2 : 1);
}

const JUNK_NAMES = /^(?:anonymous|anon|unknown|patient|test|testing|none|n\/a|na|no name|noname|\^+|0+)$/i;

function isoToDob(iso: string | undefined): string | null {
  const m = iso ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso) : null;
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
}

function candsFromDicom(tags: DicomPatientTags): Cand[] {
  const out: Cand[] = [];
  const add = (field: PatientField, value: string | null | undefined, extra: Partial<Cand> = {}) => {
    if (value) out.push({ field, value, confidence: 100, source: 'dicom', flags: [], labelled: true, obs: 'dicom', ...extra });
  };
  const raw = (tags.nameRaw ?? tags.name ?? '').split('=')[0].trim();
  if (raw && !JUNK_NAMES.test(raw.replace(/\^/g, ' ').trim())) add('name', cleanName(raw, { labelled: true }));
  add('dob', isoToDob(tags.birthDate));
  if (tags.sex === 'M') add('gender', 'Male');
  else if (tags.sex === 'F') add('gender', 'Female');
  if (typeof tags.ageYears === 'number' && tags.age) add('age', `${tags.ageYears} Y`);
  if (tags.id && !JUNK_NAMES.test(tags.id.trim())) add('fileNo', tags.id.trim());
  return out;
}

const unionRect = (boxes: { x0: number; y0: number; x1: number; y1: number }[], width: number, height: number, h: number): Rect => {
  const x0 = Math.min(...boxes.map((b) => b.x0));
  const y0 = Math.min(...boxes.map((b) => b.y0));
  const x1 = Math.max(...boxes.map((b) => b.x1));
  const y1 = Math.max(...boxes.map((b) => b.y1));
  const m = Math.max(12, 0.9 * h);
  return clampRect({ x: x0 - m, y: y0 - m, w: x1 - x0 + 2 * m, h: y1 - y0 + 2 * m }, width, height);
};

function medianHeight(words: Word[]): number {
  const hs = words.filter((w) => /[\p{L}\p{N}]/u.test(w.text)).map((w) => w.y1 - w.y0).filter((x) => x > 0).sort((a, b) => a - b);
  return hs.length ? hs[Math.floor(hs.length / 2)] : 0;
}

interface PageInfo {
  words: Word[];
  width: number;
  height: number;
}

interface State {
  dateOrder: DateOrder | null;
  dateOrderClash: boolean;
  parse: Pick<ParseOptions, 'dayFirst' | 'now'>;
}

/** Candidates of one page of positioned words (label + value by position, plus the unlabelled stamps). */
function candsFromWords(page: PageInfo, source: PatientSourceKind, obs: string, st: State, index?: number): Cand[] {
  const words = page.words;
  if (!words.length) return [];
  const learned = learnDateOrder(words.map((w) => w.text).join(' '));
  if (learned) {
    if (st.dateOrder && st.dateOrder !== learned) st.dateOrderClash = true;
    else if (!st.dateOrder) st.dateOrder = learned;
  }
  const popts: ParseOptions = { ...st.parse, ...(st.dateOrder && !st.dateOrderClash ? { dateOrder: st.dateOrder } : {}) };
  const h = medianHeight(words) || 20;
  const rectOf = (boxes: { x0: number; y0: number; x1: number; y1: number }[]) => (index === undefined ? undefined : { index, rect: unionRect(boxes, page.width, page.height, h) });
  const out: Cand[] = [];
  const kv = extractKeyValues(words, { labels: PATIENT_LABEL_SPECS, validators: patientValidators(popts) });
  for (const field of PATIENT_FIELDS) {
    for (const c of kv.byField[field] ?? []) {
      const pic = rectOf([c.box, c.labelBox]);
      out.push({
        field,
        value: c.value,
        confidence: clamp(c.score),
        source,
        flags: c.flags as PatientFlag[],
        labelled: true,
        ...(c.alt ? { alt: c.alt } : {}),
        obs,
        ...(pic ? { pic } : {}),
      });
    }
  }
  for (const o of readOverlay(words, popts)) {
    const pic = rectOf([o.box]);
    out.push({
      field: o.field,
      value: o.value,
      confidence: clamp(o.confidence),
      source,
      flags: [...new Set(o.flags)] as PatientFlag[],
      labelled: false,
      ...(o.alt ? { alt: o.alt } : {}),
      obs,
      ...(pic ? { pic } : {}),
    });
  }
  return out;
}

/** Pasted text: positions from a grid (so the same geometry code works), plus the line parser for free-form lines. */
function candsFromText(text: string, source: PatientSourceKind, obs: string, st: State): Cand[] {
  const page = pageFromPlainText(text);
  const out = candsFromWords(page, source, obs, st);
  for (const c of parsePatientCandidates(text, { ...st.parse, ...(st.dateOrder ? { dateOrder: st.dateOrder } : {}) })) {
    if (c.flags.includes('unlabelled')) continue; // the stamp reader already looked at those
    out.push({ field: c.field, value: c.value, confidence: clamp(c.confidence), source, flags: c.flags as PatientFlag[], labelled: true, ...(c.alt ? { alt: c.alt } : {}), obs: `${obs}:lines` });
  }
  return out;
}

// ---- merging ----------------------------------------------------------------------------------------------------------------

interface Group {
  cands: Cand[];
  top: Cand;
  score: number;
}

function groupsOf(list: Cand[]): Group[] {
  const groups: Group[] = [];
  for (const c of [...list].sort((a, b) => b.confidence - a.confidence)) {
    const v = norm(c.value);
    const g = groups.find((x) => similar(norm(x.top.value), v));
    if (g) g.cands.push(c);
    else groups.push({ cands: [c], top: c, score: c.confidence });
  }
  for (const g of groups) {
    const observations = new Set(g.cands.map((c) => c.obs)).size;
    g.score = clamp(Math.min(100, g.top.confidence + 6 * (observations - 1)));
  }
  return groups.sort((a, b) => RANK[a.top.source] - RANK[b.top.source] || b.score - a.score || a.top.flags.length - b.top.flags.length);
}

function finalize(cands: Cand[], st: State, now: Date): Partial<Record<PatientField, FieldReading>> {
  // an ambiguous date is re-read the way the pages show their dates, when they showed one
  const order = st.dateOrderClash ? null : st.dateOrder;
  const habit: DateOrder = (st.parse.dayFirst ?? true) ? 'dmy' : 'mdy';
  const fixed = cands.map((c) => {
    if (c.field !== 'dob' || !c.flags.includes('ambiguous-date') || !order) return c;
    const swapIt = order !== habit && c.alt?.length;
    return { ...c, value: swapIt ? c.alt![0] : c.value, alt: swapIt ? [c.value] : undefined, confidence: clamp(c.confidence / 0.6 * 0.92), flags: c.flags.filter((f) => f !== 'ambiguous-date') };
  });

  const fields: Partial<Record<PatientField, FieldReading>> = {};
  for (const field of PATIENT_FIELDS) {
    let list = fixed.filter((c) => c.field === field && (c.source !== 'picture' || c.confidence >= MIN_SHOWN));
    if (list.some((c) => c.labelled)) list = list.filter((c) => c.labelled); // a guess never competes with a labelled value
    if (!list.length) continue;
    const groups = groupsOf(list);
    const best = groups[0];
    const flags = new Set<PatientFlag>(best.top.flags);
    for (const c of best.cands) if (c.flags.includes('conflict')) flags.add('conflict');
    // a second, different value read about as well: the page says two things
    const rival = groups.slice(1).find((g) => g.top.labelled && best.top.labelled && g.score >= 55 && g.score >= best.score - 12 && script(g.top.value) === script(best.top.value));
    if (rival) flags.add('conflict');
    if (groups.some((g) => g !== best && g.top.source !== best.top.source && g.top.labelled && g.score >= CONFIDENT && best.score >= CONFIDENT && norm(g.top.value) !== norm(best.top.value))) flags.add('conflict');
    const alternatives: FieldAlternative[] = groups
      .slice(1)
      .map((g) => ({ value: g.top.value, confidence: g.score }))
      .filter((a) => a.confidence >= 35);
    for (const a of best.top.alt ?? []) if (!alternatives.some((x) => norm(x.value) === norm(a))) alternatives.push({ value: a, confidence: clamp(best.score * 0.8) });
    const top = best.cands.find((c) => c.pic) ?? best.top;
    fields[field] = {
      field,
      value: best.top.value,
      confidence: best.score,
      source: best.top.source,
      flags: [...flags],
      labelled: best.top.labelled,
      alternatives: alternatives.slice(0, 3),
      ...(top.pic ? { where: { index: top.pic.index, rect: top.pic.rect } } : {}),
    };
  }

  // the age, when the page printed none, from the date of birth
  const dob = fields.dob;
  if (dob && !fields.age) {
    const age = ageFromDob(dob.value, now);
    if (age) {
      fields.age = {
        field: 'age',
        value: age,
        confidence: clamp(dob.confidence * 0.9),
        source: dob.source,
        flags: [...new Set<PatientFlag>(['derived', ...dob.flags.filter((f) => f !== 'conflict')])],
        labelled: dob.labelled,
        alternatives: [],
        ...(dob.where ? { where: dob.where } : {}),
      };
    }
  }
  // a printed age and a date of birth that cannot both be right (an older picture explains a printed age a year or two lower)
  if (dob && fields.age && !fields.age.flags.includes('derived')) {
    const printed = ageYearsOf(fields.age.value);
    const derived = ageYearsOf(ageFromDob(dob.value, now) ?? '');
    if (printed !== null && derived !== null && (printed > derived + 1 || derived - printed >= 3)) {
      for (const f of [fields.age, dob]) if (!f.flags.includes('conflict')) f.flags = [...f.flags, 'conflict'];
    }
  }
  return fields;
}

const hasName = (fields: Partial<Record<PatientField, FieldReading>>) => !!fields.name;
/** A date of birth or age that is read well enough to stop; a date that only could be read two ways counts when nothing else is wrong with it. */
const solid = (f: FieldReading | undefined): boolean =>
  !!f && !f.flags.includes('derived') && (f.confidence >= GOOD_ENOUGH || (f.flags.length === 1 && f.flags[0] === 'ambiguous-date' && f.confidence >= 45));
const goodEnough = (fields: Partial<Record<PatientField, FieldReading>>) => (fields.name?.confidence ?? 0) >= GOOD_ENOUGH && (solid(fields.dob) || solid(fields.age));

// ---- the reading ------------------------------------------------------------------------------------------------------------

interface PictureItem {
  index: number;
  open(): Promise<{ raster: RasterSource; close(): void }>;
}

/** Text height (px of the enlarged render) the reader does best at, and the range within which a reading is left as it is. */
const IDEAL_TEXT_PX = 32;
const TEXT_PX_MIN = 16;
const TEXT_PX_MAX = 64;
const MIN_TEXT_SRC_PX = 12;
/** Mean word confidence under which a reading is taken for the wrong script. */
const JUNK_CONF = 45;

function renderScale(rect: Rect, textHeight: number): number {
  if (textHeight > 0) return Math.min(4, Math.max(0.4, IDEAL_TEXT_PX / textHeight));
  return Math.min(3, Math.max(1, 2400 / Math.max(1, rect.w)));
}

/** Read a patient's details from pictures and papers (can take up to 40 seconds): counted as a long job, see app/busy. */
export async function readPatient(sources: readonly ReadSource[], options: ReadPatientOptions = {}): Promise<PatientReadResult> {
  const endBusy = beginBusy('reader');
  try {
    return await readPatientNow(sources, options);
  } finally {
    endBusy();
  }
}

async function readPatientNow(sources: readonly ReadSource[], options: ReadPatientOptions): Promise<PatientReadResult> {
  const t0 = Date.now();
  const now = options.now ?? new Date();
  const limits = { perPicture: options.maxPassesPerPicture ?? LIMITS.perPicture, overall: options.maxPasses ?? LIMITS.overall, timeoutMs: options.timeoutMs ?? LIMITS.timeoutMs };
  const deps: ReadDeps = { engine: options.deps?.engine ?? getEngine(), open: options.deps?.open ?? openDocument, createRaster: options.deps?.createRaster ?? createBrowserRaster };
  const status = (s: PatientReadStatus) => options.onStatus?.(s);
  const st: State = { dateOrder: null, dateOrderClash: false, parse: { dayFirst: options.dayFirst, now } };

  // one signal for the dentist's Cancel and for our own time limit
  const ctl = new AbortController();
  let timedOut = false;
  const onAbort = () => ctl.abort();
  if (options.signal?.aborted) throw new PatientReadError('aborted');
  options.signal?.addEventListener('abort', onAbort);
  const timer = setTimeout(() => {
    timedOut = true;
    ctl.abort();
  }, limits.timeoutMs);
  const stopped = () => ctl.signal.aborted;
  const guard = () => {
    if (options.signal?.aborted) throw new PatientReadError('aborted');
    if (timedOut) throw new PatientReadError('timeout');
  };

  const cands: Cand[] = [];
  const docs: ReadDoc[] = [];
  const stats: PatientReadStats = { passes: 0, ms: 0, perPicture: [], arabicUnavailable: false, timedOut: false };
  const pictures: PictureItem[] = [];
  const openRasters = new Map<number, RasterSource>();
  const current = () => finalize(cands, st, now);
  let opened = 0;
  let failedToOpen = 0;

  try {
    status({ step: 'opening' });
    // ---- 1-3. everything that is not a picture ----
    const dicoms: DicomPatientTags[] = [];
    const pdfPages: { page: DocPage; obs: string }[] = [];
    const texts: { text: string; obs: string; source: PatientSourceKind }[] = [];
    let pictureIndex = 0;
    for (const [i, s] of sources.entries()) {
      guard();
      if (s.kind === 'text') {
        texts.push({ text: s.text, obs: `text${i}`, source: 'text' });
        opened++;
      } else if (s.kind === 'photo') {
        const index = pictureIndex++;
        pictures.push({
          index,
          open: async () => {
            const raster = await deps.createRaster(s.blob);
            return { raster, close: () => raster.close() };
          },
        });
        opened++;
      } else {
        let doc: ReadDoc;
        try {
          doc = await deps.open(s.file, s.name);
        } catch (e) {
          failedToOpen++;
          console.warn('could not open a file to read patient details from', e);
          continue;
        }
        docs.push(doc);
        opened++;
        if (doc.kind === 'dicom') {
          if (doc.tags) dicoms.push(doc.tags);
        } else if (doc.kind === 'text') {
          for (const p of doc.pages) texts.push({ text: textOfPage(p), obs: `file${i}`, source: 'text' });
        } else {
          doc.pages.forEach((p, k) => {
            if (p.source === 'pdf-text') pdfPages.push({ page: p, obs: `pdf${i}:${k}` });
            else if (p.raster) {
              const raster = p.raster;
              const index = pictureIndex++;
              pictures.push({ index, open: async () => ({ raster, close: () => undefined }) }); // closed with its document
            }
          });
        }
      }
    }
    if (!opened) throw new PatientReadError('unreadable');

    dicoms.forEach((t, i) => cands.push(...candsFromDicom(t).map((c) => ({ ...c, obs: `dicom${i}` }))));
    for (const p of pdfPages) cands.push(...candsFromWords(p.page, 'pdf', p.obs, st));
    for (const t of texts) if (t.text.trim()) cands.push(...candsFromText(t.text, t.source, t.obs, st));

    let fields = current();
    const arabicHinted = options.lang === 'ar' || cands.some((c) => hasArabic(c.value));
    let done = goodEnough(fields);

    // ---- 4. pictures ----
    if (!done && pictures.length) {
      const share = Math.max(2, Math.min(limits.perPicture, Math.floor(limits.overall / pictures.length)));
      let arabicOk: boolean | null = null;
      const ensureArabic = async (): Promise<boolean> => {
        if (arabicOk !== null) return arabicOk;
        status({ step: 'arabic' });
        try {
          await deps.engine.warm('eng+ara', ctl.signal);
          arabicOk = true;
        } catch (e) {
          if (ctl.signal.aborted) throw e;
          arabicOk = false;
          stats.arabicUnavailable = true;
        }
        return arabicOk;
      };
      let engineFailures = 0;
      let engineOk = 0;
      let engineError: unknown;

      for (const pic of pictures) {
        if (done || stopped()) break;
        const picStart = Date.now();
        let used = 0;
        let item: { raster: RasterSource; close(): void };
        try {
          item = await pic.open();
        } catch (e) {
          console.warn('could not open a picture to read patient details from', e);
          failedToOpen++;
          continue;
        }
        openRasters.set(pic.index, item.raster);
        const { raster } = item;
        let textH = 0;
        let lastMeanConf = 100;
        let lastRead: { region: OcrRegion; bin: false | 'adaptive' } | null = null;
        let lastWords = 0;
        // Arabic from the first pass: the app is Arabic, or a file / text / earlier picture of this reading already showed Arabic letters
        let useAra = arabicHinted || cands.some((c) => hasArabic(c.value)) ? await ensureArabic() : false;

        /** The size of the text in the enlarged render the engine saw, px (the engine reads best around IDEAL_TEXT_PX). */
        const tryRead = async (region: OcrRegion, how: { opposite?: boolean; bin?: false | 'adaptive'; scale?: number }): Promise<{ n: number; textPx: number } | null> => {
          if (used >= Math.min(share, limits.perPicture) || stats.passes >= limits.overall || stopped()) return null;
          used++;
          stats.passes++;
          const opposite = how.opposite ?? false;
          const bin = how.bin ?? options.binarize ?? false;
          status({ step: engineOk ? 'reading' : 'loading', picture: pic.index + 1, of: pictures.length });
          const rect = regionRect(region, raster.width, raster.height);
          const scale = how.scale ?? renderScale(rect, textH);
          try {
            const r = await recognizeRaster(raster, {
              engine: deps.engine,
              langs: useAra ? 'eng+ara' : 'eng',
              layout: 'sparse',
              rect,
              scale,
              prep: { invert: opposite ? 'opposite' : 'auto', binarize: bin },
              deskew: region === 'full' ? 'auto' : false,
              signal: ctl.signal,
              timeoutMs: Math.max(3000, Math.min(20_000, limits.timeoutMs - (Date.now() - t0))),
            });
            engineOk++;
            status({ step: 'reading', picture: pic.index + 1, of: pictures.length });
            const sure = r.words.filter((w) => w.conf >= 60);
            const seen = medianHeight(sure.length >= 2 ? sure : r.words);
            // text smaller than a dozen pixels is noise (a texture read as letters), not a measure of the text
            const plausible = seen >= MIN_TEXT_SRC_PX;
            if (plausible) textH = seen;
            cands.push(...candsFromWords({ words: r.words, width: raster.width, height: raster.height }, 'picture', `pic${pic.index}:${region}:${opposite ? 'o' : 'a'}:${bin || 'p'}:${useAra ? 'ara' : 'eng'}`, st, pic.index));
            lastMeanConf = r.words.length ? r.words.reduce((t, w) => t + w.conf, 0) / r.words.length : 100;
            lastWords = r.words.length;
            options.trace?.(`pic${pic.index} ${region}${opposite ? ' opposite' : ''}${bin ? ' ' + bin : ''} x${scale.toFixed(2)} ${useAra ? 'eng+ara' : 'eng'}: ${r.words.length} words, mean conf ${Math.round(lastMeanConf)}, text ${Math.round(seen * scale)} px, ${Math.round(r.ms)} ms${r.deskewed ? ', straightened' : ''}`);
            return { n: r.words.length, textPx: r.words.length >= 3 && plausible && lastMeanConf >= 50 ? seen * scale : 0 };
          } catch (e) {
            if (e instanceof EngineError && e.code === 'aborted') return null;
            if (stopped()) return null;
            engineFailures++;
            engineError = e;
            return { n: 0, textPx: 0 };
          }
        };

        /** One reading of a region; when the text came out far too big or too small for the reader and the answer is not good yet, once more at the right size. */
        const pass = async (region: OcrRegion, how: { opposite?: boolean; bin?: false | 'adaptive' } = {}): Promise<number | null> => {
          const first = await tryRead(region, how);
          if (!first) return null;
          lastRead = { region, bin: how.bin ?? false };
          let n = first.n;
          if (first.textPx && (first.textPx > TEXT_PX_MAX || first.textPx < TEXT_PX_MIN) && !goodEnough(current())) {
            const again = await tryRead(region, { ...how, scale: renderScale(regionRect(region, raster.width, raster.height), textH) });
            if (again) n = Math.max(n, again.n);
          }
          return n;
        };

        try {
          let maxYield = 0;
          let bestConf = 0;
          const check = () => {
            fields = current();
            if (goodEnough(fields)) done = true;
            return done;
          };
          // the plain reading of the three places stamps and cards put their text
          for (const region of ['top', 'bottom', 'full'] as const) {
            const n = await pass(region);
            if (n === null) break;
            maxYield = Math.max(maxYield, n);
            if (lastWords >= 4) bestConf = Math.max(bestConf, lastMeanConf);
            if (check() || (engineFailures >= 2 && !engineOk)) break;
          }
          const more = () => !done && !stopped() && engineOk;
          // Words came out but all of them badly: that is how a script the English reader does not know looks (Arabic): the Arabic
          // reader goes first.
          const arabicPasses = async () => {
            if (!(await ensureArabic())) return;
            useAra = true;
            for (const region of ['top', 'full'] as const) {
              if ((await pass(region)) === null) break;
              if (check()) break;
            }
          };
          if (more() && !useAra && maxYield >= 4 && bestConf < JUNK_CONF) await arabicPasses();
          // Not enough yet. (Almost) nothing came out: the light-on-dark / dark-on-light decision may have been wrong. Something
          // came out but it is not understood: the picture may have uneven light (bands, shading, text on bone), which a local
          // black-and-white threshold copes with.
          if (more()) {
            if ((await pass(maxYield < 6 ? 'top' : 'full', maxYield < 6 ? { opposite: true } : { bin: 'adaptive' })) !== null) check();
          }
          // no name yet: the Arabic reader
          if (more() && !hasName(current()) && !useAra) await arabicPasses();
          // and, still without a name, the corners (the text enlarged more)
          if (more() && !hasName(current())) {
            for (const region of ['corner-tl', 'corner-tr', 'corner-bl', 'corner-br'] as const) {
              if ((await pass(region)) === null) break;
              if (check() || hasName(fields)) break;
            }
          }
          // Good enough to stop, but the date of birth or the sex is still missing and the picture has passes left: one more look at the
          // same place with a local black-and-white threshold, which reads text on uneven backgrounds (text over bone, bands, shading).
          const have = current();
          const again = lastRead as { region: OcrRegion; bin: false | 'adaptive' } | null;
          if (done && !stopped() && engineOk && (!have.dob || !have.gender) && again && !again.bin) await pass(again.region, { bin: 'adaptive' });
        } finally {
          stats.perPicture.push({ index: pic.index, passes: used, ms: Date.now() - picStart });
          // the pixels stay until the strips are cut (below)
        }
        if (engineFailures >= 2 && !engineOk) throw new PatientReadError('engine', { cause: engineError });
      }
      if (engineFailures && !engineOk && !Object.keys(current()).length) {
        throw new PatientReadError(engineError instanceof EngineError && engineError.code === 'timeout' ? 'timeout' : 'engine', { cause: engineError });
      }
    }

    // ---- the result ----
    status({ step: 'finishing' });
    const result = current();
    if (timedOut) stats.timedOut = true;
    if (options.signal?.aborted) throw new PatientReadError('aborted');
    if (timedOut && !Object.keys(result).length) throw new PatientReadError('timeout');
    if (!Object.keys(result).length && failedToOpen && failedToOpen >= opened) throw new PatientReadError('unreadable');
    for (const f of Object.values(result)) {
      const where = f.where;
      const raster = where ? openRasters.get(where.index) : undefined;
      if (where && raster) {
        try {
          where.strip = await raster.strip(where.rect, 640);
        } catch {
          // a strip is a convenience: the value stands without it
        }
      }
    }
    stats.ms = Date.now() - t0;
    return { fields: result, stats };
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', onAbort);
    for (const r of openRasters.values()) {
      try {
        r.close();
      } catch {
        // closing twice (a document's own pages) is harmless
      }
    }
    for (const d of docs) closeDocument(d);
  }
}

/** The text of a plain-text page, spaces and all (the grid it was laid out on is 10 px per character and 24 px per line). */
function textOfPage(p: DocPage): string {
  const rows = new Map<number, Word[]>();
  for (const w of p.words) rows.set(Math.round(w.y0 / 24), [...(rows.get(Math.round(w.y0 / 24)) ?? []), w]);
  return [...rows.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, ws]) => {
      let line = '';
      for (const w of ws.sort((x, y) => x.x0 - y.x0)) {
        const col = Math.round(w.x0 / 10);
        line = line.padEnd(col, ' ') + w.text;
      }
      return line;
    })
    .join('\n');
}

// ---- kept for the cephalometric reader ------------------------------------------------------------------------------------

/**
 * One opened picture that can produce prepared crops (the canvas work lives behind this so tests can fake it). Not used by the
 * patient reader any more (it reads through `reader/read`); the cephalometric reader still opens its pictures this way until it
 * moves to the shared reader core.
 */
export interface RegionRenderer {
  render(region: OcrRegion, opts: RenderOptions): Promise<{ blob: Blob; inverted: boolean }>;
  close(): void;
}

/** Decode a photo once and crop/prepare regions of it on demand. */
export async function openImage(blob: Blob): Promise<RegionRenderer> {
  const img = await loadImage(blob);
  return {
    async render(region, opts) {
      const { canvas, inverted } = renderRegion(img, region, opts);
      return { blob: await canvasToBlob(canvas), inverted };
    },
    close: () => img.close(),
  };
}
