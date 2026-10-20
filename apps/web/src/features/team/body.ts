import { TEAM_CASE_ID_RE, TEAM_PHOTOS_MAX } from '@casecapture/shared';
import type { CaseJourney, CaseRecord, CaseStatus, Finding, NotesConfig, Patient, PhotoKind, PlanRow, PointKinds, PointPhotos, ProblemPlans, Tag } from '@/domain/types';
import { liveProblemPlans } from '@/features/cases/problemPlans';
import { pointKeyOfChip } from '@/features/cases/pointPhotos';
import { isEmptyJourney, parseJourney } from '@/features/cases/journey';
import { DEFAULT_OUTPUT } from '@/features/cases/repo';
import { sha256Hex } from '@/features/patientPage/sha256';
import type { Column, PhotoCategory, PlanRowSpec, ShotSpec, Specialty } from '@/features/specialties/catalog';
import { CLINICAL_VERSION, parseClinical, type FieldEdit, type LimitEdit } from '@/features/specialties/widgets/clinicalConfig';
import { chipKey } from '@/lib/chipAlias';
import { readPointPhotos, sharedPointPhotos, type PointWords } from './pointLinks';

/**
 * The shared copy of a case ("the body"): what the lead's device encrypts and publishes, and what a colleague's device reads back.
 *
 * Two rules decide everything in this file:
 *  1. WRITING is an ALLOW-LIST. `toSharedBody` copies the fields named here and nothing else, so a field added to `CaseRecord` tomorrow (or a key a
 *     newer app wrote) can never leak into a shared copy by accident. Never copied: the patient page and its key, the charge memories, the anonymous
 *     ids, Drive bookkeeping, tags, export settings, slides, references, the local case id, the photos' file names.
 *     The patient's name, age, date of birth and file number go in ONLY when the lead switched "Show the patient's name and details" on.
 *     The photos of the diagnosis points go in as links from the WORDS of a key finding or problem chip to manifest photos only (pointLinks.ts).
 *     The lead's own normal ranges go in as numbers and band ids only (`normRanges`), for the tools of the case, so a colleague reads the tools with the same norms.
 *  2. READING is tolerant and clamping (`parseSharedBody`): on a colleague's device the decrypted body is UNTRUSTED input (any member holds the key,
 *     and an older or newer app may have made it). Every field is checked, every text and list is cut to a sane size, every picture is forced to a
 *     plain JPEG entry, and what it cannot read it drops instead of throwing.
 *
 * Pure: no storage, no network, no clock.
 */

export const SHARED_BODY_VERSION = 1;

/** One picture of the manifest. `id` is opaque (made from the key, never the local id or the file name). */
export interface BodyPhoto {
  id: string;
  /** The id of the encrypted picture on the server (16 URL-safe characters). */
  blobId: string;
  w: number;
  h: number;
  /** The lead's photo category id (the specialty snapshot says what it means). */
  category: string;
  /** A small preview as a data URL; '' when there was no room for one. */
  thumb: string;
  cover?: true;
  /** What the picture looked like when it was uploaded (size and pixels): a change means a new upload. Lead-side bookkeeping only. */
  sig?: string;
}

/** What of the case's content is shared. */
export interface BodyContent {
  specialty: string;
  status: CaseStatus;
  casetype: string;
  doctor: string;
  patient: { gender: string; cc: string } & Partial<Pick<Patient, 'name' | 'age' | 'dob' | 'fileNo'>>;
  findings: Finding[];
  problem: Record<string, Tag[]>;
  steps: Record<string, Tag[]>;
  journey?: CaseJourney;
  /**
   * The photos of the diagnosis points: `c:<words>` of a key finding or problem chip to the manifest photos (opaque ids) on it. Only when something is linked.
   * Older apps never write it and ignore it. See pointLinks.ts.
   */
  pointPhotos?: PointPhotos;
  /**
   * The words of the diagnosis points that are FINDINGS, not problems (a straight profile, a normal reading), as the lead's Diagnose list shows them: his flips and the app's guess,
   * already decided on his device. Words only, like the other clinical words in the body; a colleague draws the same split from them. Only when there is one; older apps never write it
   * and ignore it, and a copy without it shows every point as a problem (as those apps do).
   */
  findingWords?: string[];
  /** The treatments the lead chose for problems that are not tied to a tooth (`ProblemPlans`): problem words and plan words only. Only when there is one; older apps ignore it. */
  problemPlans?: ProblemPlans;
  plan: PlanRow[];
  justify: Record<string, string>;
  notes: NotesConfig;
  widgets: Record<string, unknown>;
  heroId: string | null;
  beforeIds: string[];
  afterIds: string[];
}

/** The lead's specialty as it was when published (a colleague's own template may differ): labels, columns, plan rows, photo categories, widget list. No learned data. */
export type SpecialtySnapshot = Pick<
  Specialty,
  'id' | 'name' | 'nameAr' | 'icon' | 'desc' | 'descAr' | 'titles' | 'problem' | 'steps' | 'plan' | 'findings' | 'cc' | 'caseTypes' | 'photoCats' | 'shots' | 'widgets'
>;

/**
 * The lead's own normal ranges for the clinical tools of the case: tool id, then field key, then the edit the lead's template holds (a norm `mean ± sd` or
 * `low to high`, and new limits of a band). NUMBERS AND BAND IDS ONLY: no label, no own field, no sets, nothing a dentist typed, nothing about the patient.
 * Only the tools of the case (its template's tools and the tools the case holds data for) and only tools that have an edit. A colleague's screen and files
 * read the tools through these, so they say the same words ("Normal", "High") as the lead's. Without it (an older lead app) the standard norms apply.
 */
export type SharedNorms = Record<string, Record<string, FieldEdit>>;

export interface SharedBody {
  v: number;
  /** The patient's name and details are in `content.patient`. */
  showPatient: boolean;
  /** The highest journal entry `seq` the lead's device had absorbed into this body. A tick or photo entry at or below it is already in the body. */
  foldedSeq: number;
  /** The lead's local case `updatedAt` when this body was made (a second lead device compares it to know who is ahead). */
  caseUpdatedAt: number;
  content: BodyContent;
  specialty: SpecialtySnapshot;
  /** The lead's own normal ranges for the case's tools (see {@link SharedNorms}). Only when the lead edited any; older apps never write it and ignore it. */
  normRanges?: SharedNorms;
  photos: BodyPhoto[];
}

/* ------------------------------ limits ------------------------------ */

const TEXT_MAX = 400;
const LONG_TEXT_MAX = 2_000;
const NAME_MAX = 200;
const TAGS_MAX = 80;
const ROWS_MAX = 60;
const VALUES_MAX = 80;
const FINDINGS_MAX = 80;
const JUSTIFY_MAX = 600;
const WIDGET_JSON_MAX = 300_000;
const WIDGETS_MAX = 60;
const THUMB_MAX_CHARS = 40_000;
const PIXELS_MAX = 20_000;
const SNAPSHOT_LIST_MAX = 60;
const NORMS_TOOLS_MAX = 40;
const NORMS_FIELDS_MAX = 60;
const NORMS_BANDS_MAX = 12;
const NORM_ABS_MAX = 1_000_000;
const NORM_KEY_RE = /^[A-Za-z0-9_.-]{1,60}$/;
const NORM_BAND_RE = /^[A-Za-z0-9:|.+-]{1,60}$/;
const PHOTO_KINDS: readonly PhotoKind[] = ['face', 'intra', 'opg', 'ceph', 'rad', 'during', 'final', 'profile', 'steps', 'diagnosis', 'unused'];
const STATUSES: readonly CaseStatus[] = ['draft', 'active', 'completed', 'archived'];
const ICONS: ReadonlySet<string> = new Set(['face-front', 'face-profile', 'face-smile', 'face-34', 'intra-front', 'intra-right', 'intra-left', 'occ-upper', 'occ-lower', 'xray-pano', 'xray-ceph', 'xray-pa', 'xray-cbct', 'tooth']);
/** Only a plain data URL of a JPEG (or PNG/WEBP the browser made) is accepted as a preview: never an address, never script. */
const THUMB_RE = /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/;
/** Whether a value is an acceptable small preview (also what a card shows as its cover): a plain image data URL of a sane size. */
export const isThumbUrl = (v: unknown): v is string => typeof v === 'string' && v.length <= THUMB_MAX_CHARS && THUMB_RE.test(v);

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.slice(0, max) : '');
const bool = (v: unknown): boolean => v === true;
const num = (v: unknown, fallback = 0): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : fallback);

/* ------------------------------ writing ------------------------------ */

/** The photo's opaque id in a shared copy: 12 hex characters made from the case key and the local id (stable for one case, meaningless to anybody else). */
export const opaquePhotoId = (salt: string, localId: string): string => sha256Hex(`${salt}|${localId}`).slice(0, 12);

/** One picture the lead's device put (or kept) on the server, ready for the manifest. `localId` is the id inside the lead's case: it is never written. */
export interface BodyPhotoInput {
  localId: string;
  blobId: string;
  w: number;
  h: number;
  category: string;
  cover: boolean;
  thumb: string;
  sig?: string;
}

export interface BodyOptions {
  showPatient: boolean;
  foldedSeq: number;
  caseUpdatedAt: number;
  /** Makes the opaque photo ids: the case key's text (it never leaves the encrypted body, only hashed into the ids). */
  salt: string;
  /** The words of each diagnosis point of the lead's case (`lead/pointWords.ts`). Without it no photo link is shared. */
  pointWords?: PointWords;
  /** The words of the lead's findings (`lead/pointWords.ts findingWordsOf`). Without it the copy says none are. */
  findingWords?: readonly string[];
}

/** The most findings a copy names, and the most characters of one (cut like the other words of the body). */
const FINDING_WORDS_MAX = 120;

/** The finding words of a list: trimmed, once each (by `chipKey`), cut to size. */
function cleanFindingWords(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const w of raw) {
    if (out.length >= FINDING_WORDS_MAX) break;
    if (typeof w !== 'string') continue;
    const text = w.trim().slice(0, TEXT_MAX);
    if (!text || seen.has(chipKey(text))) continue;
    seen.add(chipKey(text));
    out.push(text);
  }
  return out;
}

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

const tags = (list: readonly Tag[] | undefined): Tag[] => (list ?? []).filter((t) => typeof t?.text === 'string').map((t) => ({ text: t.text, hl: !!t.hl }));
const tagMap = (m: Record<string, Tag[]> | undefined): Record<string, Tag[]> => Object.fromEntries(Object.entries(m ?? {}).map(([k, v]) => [k, tags(v)]));

/** The snapshot fields of a specialty (and nothing else: no `clinical`, no `builtIn`, nothing a newer app added). */
export function pickSnapshot(sp: SpecialtySnapshot): SpecialtySnapshot {
  const { id, name, nameAr, icon, desc, descAr, titles, problem, steps, plan, findings, cc, caseTypes, photoCats, shots, widgets } = sp;
  return { id, name, nameAr, icon, desc, descAr, titles, problem, steps, plan, findings, cc, caseTypes, photoCats, shots, widgets };
}

/**
 * The snapshot as a `Specialty` the screens and the export read. It is never a built-in, so it never stands in for a real template. When the lead's copy carries his
 * normal ranges they come with it as the specialty's clinical section (the norms and nothing else), so every reading of a tool for this case follows them.
 */
export const specialtyOf = (body: Pick<SharedBody, 'specialty'> & Partial<Pick<SharedBody, 'normRanges'>>): Specialty => {
  const sp: Specialty = { ...body.specialty, builtIn: false };
  const tools = Object.entries(body.normRanges ?? {}).map(([id, edits]) => ({ id, on: true, edits }));
  return tools.length ? { ...sp, clinical: { v: CLINICAL_VERSION, tools, baseTools: [] } } : sp;
};

/* ------------------------------ the lead's normal ranges ------------------------------ */

const finiteNorm = (n: number): boolean => Number.isFinite(n) && Math.abs(n) <= NORM_ABS_MAX;
const limitsFit = (l: LimitEdit): boolean => Object.values(l).every((v) => typeof v === 'number' && finiteNorm(v));

/**
 * Normal ranges read from anything (what the lead's template holds, or a body from the server): only the tools in `allowed`, only usable edits, sized and clamped.
 * The shape of each edit is read through the template's own checker (`parseClinical`), then cut to sane sizes and numbers. Never throws; undefined when nothing is left.
 * Both the writer and the reader use this, so what is published and what is read back are the same.
 */
export function cleanNorms(raw: unknown, allowed: ReadonlySet<string>): SharedNorms | undefined {
  try {
    if (!isObj(raw)) return undefined;
    const pre: unknown[] = [];
    for (const [id, fields] of Object.entries(raw)) {
      if (pre.length >= NORMS_TOOLS_MAX) break;
      if (!allowed.has(id) || !isObj(fields)) continue;
      const edits: Record<string, unknown> = {};
      for (const [key, edit] of Object.entries(fields)) {
        if (Object.keys(edits).length >= NORMS_FIELDS_MAX) break;
        if (key === '__proto__' || !NORM_KEY_RE.test(key) || !isObj(edit)) continue;
        const bands: Record<string, unknown> = {};
        if (isObj(edit.bands)) {
          for (const [b, l] of Object.entries(edit.bands)) {
            if (Object.keys(bands).length >= NORMS_BANDS_MAX) break;
            if (NORM_BAND_RE.test(b)) bands[b] = l;
          }
        }
        edits[key] = { norm: edit.norm, bands };
      }
      pre.push({ id, on: true, edits });
    }
    const cfg = parseClinical({ v: CLINICAL_VERSION, tools: pre });
    const out: SharedNorms = {};
    for (const t of cfg?.tools ?? []) {
      const fields: Record<string, FieldEdit> = {};
      for (const [key, e] of Object.entries(t.edits ?? {})) {
        const n = e.norm;
        const normOk = !!n && ('mean' in n ? finiteNorm(n.mean) && finiteNorm(n.sd) && n.sd > 0 : finiteNorm(n.low) && finiteNorm(n.high) && n.low < n.high);
        const bands = Object.fromEntries(Object.entries(e.bands ?? {}).filter(([, l]) => limitsFit(l)));
        const hasBands = Object.keys(bands).length > 0;
        if (normOk || hasBands) fields[key] = { ...(normOk && n ? { norm: n } : {}), ...(hasBands ? { bands } : {}) };
      }
      if (Object.keys(fields).length) out[t.id] = fields;
    }
    return Object.keys(out).length ? out : undefined;
  } catch {
    return undefined;
  }
}

/** The tools a case's norms may be about: its template's tools and the tools it holds data for. */
const caseToolSet = (widgets: readonly string[], data: Record<string, unknown> | undefined): Set<string> => new Set([...widgets, ...Object.keys(data ?? {})]);

/** The lead's normal ranges for this case's tools (from his template's clinical section). Edits only, never the template's other settings. */
export function sharedNormsOf(sp: Pick<Specialty, 'widgets' | 'clinical'>, widgets: Record<string, unknown> | undefined): SharedNorms | undefined {
  if (!sp.clinical) return undefined;
  const raw: Record<string, unknown> = {};
  for (const t of sp.clinical.tools) if (t.edits) raw[t.id] = t.edits;
  return cleanNorms(raw, caseToolSet(sp.widgets, widgets));
}

/** The specialty snapshot: only the named fields. */
export function snapshotSpecialty(sp: Specialty): SpecialtySnapshot {
  return clone({
    id: sp.id,
    name: sp.name,
    nameAr: sp.nameAr,
    icon: sp.icon,
    desc: sp.desc,
    descAr: sp.descAr,
    titles: sp.titles,
    problem: sp.problem.map((c) => ({ label: c.label, presets: c.presets, ...(c.slot !== undefined ? { slot: c.slot } : {}) })),
    steps: sp.steps.map((c) => ({ label: c.label, presets: c.presets, ...(c.slot !== undefined ? { slot: c.slot } : {}) })),
    plan: sp.plan.map((r) => ({ label: r.label, presets: r.presets, ...(r.why ? { why: r.why } : {}), ...(r.key ? { key: r.key } : {}) })),
    findings: sp.findings,
    cc: sp.cc,
    caseTypes: sp.caseTypes,
    photoCats: sp.photoCats.map((p) => ({ id: p.id, label: p.label, kind: p.kind })),
    shots: sp.shots.map((s) => ({ label: s.label, cat: s.cat, icon: s.icon })),
    widgets: sp.widgets,
  });
}

/**
 * The shared copy of a case. `photos` are the pictures that are on the server, in the order to show them; `heroId` / `beforeIds` / `afterIds` and the
 * journey's photo links are rewritten to the opaque ids, and a link to a picture that is not in the manifest is dropped.
 */
export function toSharedBody(c: CaseRecord, sp: Specialty, photos: readonly BodyPhotoInput[], opts: BodyOptions): SharedBody {
  const manifest: BodyPhoto[] = photos.slice(0, TEAM_PHOTOS_MAX).map((p) => ({
    id: opaquePhotoId(opts.salt, p.localId),
    blobId: p.blobId,
    w: p.w,
    h: p.h,
    category: p.category,
    thumb: p.thumb,
    ...(p.cover ? { cover: true as const } : {}),
    ...(p.sig ? { sig: p.sig } : {}),
  }));
  const idOf = new Map(photos.slice(0, TEAM_PHOTOS_MAX).map((p) => [p.localId, opaquePhotoId(opts.salt, p.localId)]));
  const mapIds = (ids: readonly string[]) => ids.map((id) => idOf.get(id)).filter((x): x is string => !!x);

  let journey = parseJourney(c.journey);
  if (journey) {
    journey = clone(journey);
    // Whether a colleague was notified is the lead's own business.
    if (journey.stages) {
      for (const s of Object.values(journey.stages)) if (s.specialist) delete s.specialist.notifiedAt;
    }
    if (journey.photos) {
      const next: NonNullable<CaseJourney['photos']> = {};
      for (const [k, list] of Object.entries(journey.photos)) {
        const kept = list.map((x) => ({ id: idOf.get(x.id), r: x.r })).filter((x): x is { id: string; r: 'b' | 'd' | 'a' } => !!x.id);
        if (kept.length) next[k] = kept;
      }
      if (Object.keys(next).length) journey.photos = next;
      else delete journey.photos;
    }
    // The memory of an un-tick is for this dentist's own devices: a shared copy does not carry it.
    if (journey.cleared) {
      delete journey.cleared;
      if (isEmptyJourney(journey)) journey = undefined;
    }
  }

  const patient: BodyContent['patient'] = { gender: str(c.patient?.gender, 60), cc: str(c.patient?.cc, LONG_TEXT_MAX) };
  if (opts.showPatient) {
    patient.name = str(c.patient?.name, NAME_MAX);
    patient.age = str(c.patient?.age, 60);
    patient.dob = str(c.patient?.dob, 60);
    patient.fileNo = str(c.patient?.fileNo, 120);
  }

  const hero = c.heroId ? idOf.get(c.heroId) : undefined;
  const content: BodyContent = {
    specialty: c.specialty,
    status: c.status,
    casetype: c.casetype,
    doctor: c.doctor,
    patient,
    findings: (c.findings ?? []).map((f) => ({ text: f.text, flag: !!f.flag })),
    problem: tagMap(c.problem),
    steps: tagMap(c.steps),
    ...(journey ? { journey } : {}),
    plan: (c.plan ?? []).map((r) => ({ id: r.id, label: r.label, values: [...r.values] })),
    justify: { ...(c.justify ?? {}) },
    notes: { include: !!c.notes?.include, rows: c.notes?.rows ?? 12, date: !!c.notes?.date, wire: !!c.notes?.wire, next: !!c.notes?.next },
    widgets: clone(c.widgets ?? {}),
    heroId: hero ?? null,
    beforeIds: mapIds(c.beforeIds ?? []),
    afterIds: mapIds(c.afterIds ?? []),
  };
  const bodyWords = new Set<string>();
  for (const f of content.findings) if (f.text.trim()) bodyWords.add(chipKey(f.text));
  for (const list of Object.values(content.problem)) for (const tag of list) if (tag.text.trim()) bodyWords.add(chipKey(tag.text));
  const pointPhotos = sharedPointPhotos(c.pointPhotos, opts.pointWords, idOf, bodyWords);
  if (pointPhotos) content.pointPhotos = pointPhotos;
  const findingWords = cleanFindingWords(opts.findingWords);
  if (findingWords.length) content.findingWords = findingWords;
  const problemPlans = liveProblemPlans(c.problemPlans, true);
  if (problemPlans) content.problemPlans = structuredClone(problemPlans);
  const norms = sharedNormsOf(sp, c.widgets);
  return {
    v: SHARED_BODY_VERSION,
    showPatient: opts.showPatient,
    foldedSeq: opts.foldedSeq,
    caseUpdatedAt: opts.caseUpdatedAt,
    content,
    specialty: snapshotSpecialty(sp),
    ...(norms ? { normRanges: norms } : {}),
    photos: manifest,
  };
}

/* ------------------------------ fingerprint ------------------------------ */

function stable(x: unknown): string {
  return JSON.stringify(x, (_k, v: unknown) => (isObj(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : v));
}

/**
 * A fingerprint of what the shared copy SAYS: the same for the same content, whatever order keys were written in. Without `foldedSeq` and `caseUpdatedAt`
 * (they move with every pass and every edit but are not content), and without the previews (a browser may draw the same picture slightly differently).
 */
export function bodyHash(body: SharedBody): string {
  return sha256Hex(
    stable({
      v: body.v,
      showPatient: body.showPatient,
      content: body.content,
      specialty: pickSnapshot(body.specialty),
      normRanges: body.normRanges,
      photos: body.photos.map((p) => ({ ...p, thumb: undefined })),
    }),
  );
}

/* ------------------------------ reading ------------------------------ */

function readTags(raw: unknown): Tag[] {
  if (!Array.isArray(raw)) return [];
  const out: Tag[] = [];
  for (const t of raw) {
    if (out.length >= TAGS_MAX) break;
    if (isObj(t) && typeof t.text === 'string' && t.text.trim()) out.push({ text: t.text.slice(0, TEXT_MAX), hl: t.hl === true });
  }
  return out;
}

function readTagMap(raw: unknown): Record<string, Tag[]> {
  const out: Record<string, Tag[]> = {};
  if (!isObj(raw)) return out;
  for (const [k, v] of Object.entries(raw)) {
    if (Object.keys(out).length >= 20) break;
    if (/^\d{1,2}$/.test(k)) out[k] = readTags(v);
  }
  return out;
}

function readTexts(raw: unknown, max: number, each: number): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((x): x is string => typeof x === 'string')
    .slice(0, max)
    .map((x) => x.slice(0, each));
}

function readPlan(raw: unknown): PlanRow[] {
  if (!Array.isArray(raw)) return [];
  const out: PlanRow[] = [];
  const seen = new Set<string>();
  for (const r of raw) {
    if (out.length >= ROWS_MAX) break;
    if (!isObj(r) || typeof r.id !== 'string' || !r.id || r.id.length > 40 || seen.has(r.id)) continue;
    seen.add(r.id);
    out.push({ id: r.id, label: str(r.label, TEXT_MAX), values: readTexts(r.values, VALUES_MAX, TEXT_MAX) });
  }
  return out;
}

function readWidgets(raw: unknown): Record<string, unknown> {
  if (!isObj(raw)) return {};
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (Object.keys(out).length >= WIDGETS_MAX) break;
    if (!/^[A-Za-z0-9_.-]{1,60}$/.test(k) || !isObj(v)) continue;
    try {
      if (JSON.stringify(v).length <= WIDGET_JSON_MAX) out[k] = JSON.parse(JSON.stringify(v)) as unknown;
    } catch {
      /* not plain data: dropped */
    }
  }
  return out;
}

function readColumns(raw: unknown): Column[] {
  if (!Array.isArray(raw)) return [];
  const out: Column[] = [];
  for (const c of raw) {
    if (out.length >= 12) break;
    if (!isObj(c)) continue;
    out.push({ label: str(c.label, TEXT_MAX), presets: readTexts(c.presets, 200, TEXT_MAX), ...(typeof c.slot === 'number' && Number.isInteger(c.slot) && c.slot >= 0 && c.slot < 50 ? { slot: c.slot } : {}) });
  }
  return out;
}

function readPlanSpecs(raw: unknown): PlanRowSpec[] {
  if (!Array.isArray(raw)) return [];
  const out: PlanRowSpec[] = [];
  for (const r of raw) {
    if (out.length >= ROWS_MAX) break;
    if (!isObj(r)) continue;
    const why = Array.isArray(r.why) ? readTexts(r.why, 200, TEXT_MAX) : undefined;
    out.push({ label: str(r.label, TEXT_MAX), presets: readTexts(r.presets, 200, TEXT_MAX), ...(why ? { why } : {}), ...(typeof r.key === 'string' && r.key ? { key: r.key.slice(0, 80) } : {}) });
  }
  return out;
}

/** The specialty snapshot as a `Specialty` the screens and the export can use. Missing pieces become empty lists; it is never a built-in, so it never replaces a real template. */
export function readSnapshot(raw: unknown, fallbackId: string): Specialty {
  const s = isObj(raw) ? raw : {};
  const titles = isObj(s.titles) ? s.titles : {};
  const photoCats: PhotoCategory[] = [];
  if (Array.isArray(s.photoCats)) {
    for (const p of s.photoCats) {
      if (photoCats.length >= SNAPSHOT_LIST_MAX) break;
      if (isObj(p) && typeof p.id === 'string' && p.id && p.id.length <= 60 && typeof p.kind === 'string' && PHOTO_KINDS.includes(p.kind as PhotoKind)) {
        photoCats.push({ id: p.id, label: str(p.label, TEXT_MAX), kind: p.kind as PhotoKind });
      }
    }
  }
  const shots: ShotSpec[] = [];
  if (Array.isArray(s.shots)) {
    for (const p of s.shots) {
      if (shots.length >= SNAPSHOT_LIST_MAX) break;
      if (isObj(p) && typeof p.icon === 'string' && ICONS.has(p.icon)) shots.push({ label: str(p.label, TEXT_MAX), cat: str(p.cat, 60), icon: p.icon as ShotSpec['icon'] });
    }
  }
  return {
    id: str(s.id, 60) || fallbackId,
    name: str(s.name, NAME_MAX) || fallbackId,
    nameAr: str(s.nameAr, NAME_MAX),
    icon: str(s.icon, 8),
    desc: str(s.desc, TEXT_MAX),
    descAr: str(s.descAr, TEXT_MAX),
    titles: { problem: str(titles.problem, TEXT_MAX), steps: str(titles.steps, TEXT_MAX), plan: str(titles.plan, TEXT_MAX) },
    problem: readColumns(s.problem),
    steps: readColumns(s.steps),
    plan: readPlanSpecs(s.plan),
    findings: readTexts(s.findings, 200, TEXT_MAX),
    cc: readTexts(s.cc, 200, TEXT_MAX),
    caseTypes: readTexts(s.caseTypes, 100, TEXT_MAX),
    photoCats,
    shots,
    // Widget ids only: the clinical tools themselves are this app's own code, never something a shared copy supplies.
    widgets: readTexts(s.widgets, 40, 60).filter((x) => /^[A-Za-z0-9_-]+$/.test(x)),
    builtIn: false,
  };
}

function readPhotos(raw: unknown): BodyPhoto[] {
  if (!Array.isArray(raw)) return [];
  const out: BodyPhoto[] = [];
  const seen = new Set<string>();
  for (const p of raw) {
    if (out.length >= TEAM_PHOTOS_MAX) break;
    if (!isObj(p) || typeof p.id !== 'string' || !/^[A-Za-z0-9_-]{1,12}$/.test(p.id) || seen.has(p.id)) continue;
    if (typeof p.blobId !== 'string' || !TEAM_CASE_ID_RE.test(p.blobId)) continue;
    const w = p.w;
    const h = p.h;
    if (typeof w !== 'number' || typeof h !== 'number' || !Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1 || w > PIXELS_MAX || h > PIXELS_MAX) continue;
    seen.add(p.id);
    const thumb = isThumbUrl(p.thumb) ? p.thumb : '';
    out.push({ id: p.id, blobId: p.blobId, w, h, category: str(p.category, 60) || 'unused', thumb, ...(p.cover === true ? { cover: true as const } : {}), ...(typeof p.sig === 'string' ? { sig: p.sig.slice(0, 80) } : {}) });
  }
  return out;
}

/**
 * The shared copy read from anywhere (a downloaded body, the on-device cache): the usable parts, clamped and checked, or null when it is not a body at all
 * (not an object, no `v`, no content). Never throws.
 */
export function parseSharedBody(raw: unknown): SharedBody | null {
  try {
    if (!isObj(raw) || typeof raw.v !== 'number' || raw.v < 1 || !isObj(raw.content)) return null;
    const c = raw.content;
    const specialtyId = str(c.specialty, 60);
    if (!specialtyId) return null;
    const photos = readPhotos(raw.photos);
    const ids = new Set(photos.map((p) => p.id));
    const onlyOurs = (list: unknown) => readTexts(list, 40, 12).filter((x) => ids.has(x));

    let journey = parseJourney(c.journey);
    if (journey?.photos) {
      const next: NonNullable<CaseJourney['photos']> = {};
      for (const [k, list] of Object.entries(journey.photos)) {
        const kept = list.filter((x) => ids.has(x.id));
        if (kept.length) next[k] = kept;
      }
      journey = { ...journey };
      if (Object.keys(next).length) journey.photos = next;
      else delete journey.photos;
    }
    if (journey) {
      // `notifiedAt` is the lead's own bookkeeping: never trusted from a body.
      journey = clone(journey);
      for (const s of Object.values(journey.stages ?? {})) if (s.specialist) delete s.specialist.notifiedAt;
    }

    const rawPatient = isObj(c.patient) ? c.patient : {};
    const showPatient = bool(raw.showPatient);
    const patient: BodyContent['patient'] = { gender: str(rawPatient.gender, 60), cc: str(rawPatient.cc, LONG_TEXT_MAX) };
    // A body that says the patient is hidden shows none of the identity fields, whatever else it holds.
    if (showPatient) {
      patient.name = str(rawPatient.name, NAME_MAX);
      patient.age = str(rawPatient.age, 60);
      patient.dob = str(rawPatient.dob, 60);
      patient.fileNo = str(rawPatient.fileNo, 120);
    }
    const justify: Record<string, string> = {};
    if (isObj(c.justify)) {
      for (const [k, v] of Object.entries(c.justify)) {
        if (Object.keys(justify).length >= 400) break;
        if (typeof v === 'string' && k.length <= 300) justify[k] = v.slice(0, JUSTIFY_MAX);
      }
    }
    const notes = isObj(c.notes) ? c.notes : {};
    const findings: Finding[] = [];
    if (Array.isArray(c.findings)) {
      for (const f of c.findings) {
        if (findings.length >= FINDINGS_MAX) break;
        if (isObj(f) && typeof f.text === 'string' && f.text.trim()) findings.push({ text: f.text.slice(0, TEXT_MAX), flag: f.flag === true });
      }
    }
    const heroRaw = typeof c.heroId === 'string' && ids.has(c.heroId) ? c.heroId : null;
    const pointPhotos = readPointPhotos(c.pointPhotos, ids);
    const findingWords = cleanFindingWords(c.findingWords);
    const problemPlans = liveProblemPlans(c.problemPlans, true);
    const content: BodyContent = {
      specialty: specialtyId,
      status: STATUSES.includes(c.status as CaseStatus) ? (c.status as CaseStatus) : 'active',
      casetype: str(c.casetype, TEXT_MAX),
      doctor: str(c.doctor, NAME_MAX),
      patient,
      findings,
      problem: readTagMap(c.problem),
      steps: readTagMap(c.steps),
      ...(journey ? { journey } : {}),
      ...(pointPhotos ? { pointPhotos } : {}),
      ...(findingWords.length ? { findingWords } : {}),
      ...(problemPlans ? { problemPlans } : {}),
      plan: readPlan(c.plan),
      justify,
      notes: { include: bool(notes.include), rows: Math.min(40, Math.max(1, Math.round(num(notes.rows, 12)))), date: bool(notes.date), wire: bool(notes.wire), next: bool(notes.next) },
      widgets: readWidgets(c.widgets),
      heroId: heroRaw,
      beforeIds: onlyOurs(c.beforeIds),
      afterIds: onlyOurs(c.afterIds),
    };
    const specialty = pickSnapshot(readSnapshot(raw.specialty, specialtyId));
    // The lead's normal ranges: only for the tools this copy knows (its template's tools and the tools it holds data for), checked and clamped; a broken one is dropped.
    const norms = cleanNorms(raw.normRanges, caseToolSet(specialty.widgets, content.widgets));
    return {
      v: raw.v,
      showPatient,
      foldedSeq: Math.floor(num(raw.foldedSeq)),
      caseUpdatedAt: Math.floor(num(raw.caseUpdatedAt)),
      content,
      specialty,
      ...(norms ? { normRanges: norms } : {}),
      photos,
    };
  } catch {
    return null;
  }
}

/* ------------------------------ as a case ------------------------------ */

/**
 * The lead's finding-or-problem result as the choices of a case (by words), so everything that reads a case (the member's own export) draws the same split: a chip or key finding
 * the lead's copy names as a finding is one, every other is a problem. Undefined when the copy has no chip or finding at all.
 */
function sharedKinds(c: BodyContent): PointKinds | undefined {
  const finding = new Set((c.findingWords ?? []).map(chipKey));
  const k: PointKinds['k'] = {};
  const words = [...c.findings.map((f) => f.text), ...Object.values(c.problem).flatMap((list) => list.map((t) => t.text))].filter((w) => w.trim());
  for (const w of words) {
    const key = pointKeyOfChip(w);
    if (!(key in k)) k[key] = finding.has(chipKey(w)) ? 'f' : 'p';
  }
  // (a finding named only by its words, such as a tooth item the lead marked as a finding, is a choice too)
  for (const w of c.findingWords ?? []) k[pointKeyOfChip(w)] = 'f';
  return Object.keys(k).length ? { v: 1, k } : undefined;
}

/**
 * The shared copy as the `CaseRecord` the screens and the export read. It is NOT a case of this device: its id is `team:<teamCaseId>` and it is never saved.
 * The lead's output / slide settings are not in it (the member's own settings apply); the times are the body's own.
 */
export function caseFromBody(body: SharedBody, teamCaseId: string): CaseRecord {
  const c = body.content;
  const patient: Patient = { name: c.patient.name ?? '', age: c.patient.age ?? '', dob: c.patient.dob ?? '', gender: c.patient.gender, cc: c.patient.cc, fileNo: c.patient.fileNo ?? '' };
  return {
    id: `team:${teamCaseId}`,
    specialty: c.specialty,
    status: c.status,
    patient,
    doctor: c.doctor,
    casetype: c.casetype,
    findings: c.findings.map((f) => ({ ...f })),
    problem: structuredClone(c.problem),
    steps: structuredClone(c.steps),
    ...(c.journey ? { journey: structuredClone(c.journey) } : {}),
    ...(sharedKinds(c) ? { pointKinds: sharedKinds(c)! } : {}),
    ...(c.problemPlans ? { problemPlans: structuredClone(c.problemPlans) } : {}),
    plan: c.plan.map((r) => ({ ...r, values: [...r.values] })),
    justify: { ...c.justify },
    notes: { ...c.notes },
    widgets: structuredClone(c.widgets),
    heroId: c.heroId,
    beforeIds: [...c.beforeIds],
    afterIds: [...c.afterIds],
    output: { ...DEFAULT_OUTPUT },
    slides: { order: [], hidden: [], titles: {} },
    tags: [],
    createdAt: body.caseUpdatedAt,
    updatedAt: body.caseUpdatedAt,
    deletedAt: null,
    exportedAt: null,
  };
}
