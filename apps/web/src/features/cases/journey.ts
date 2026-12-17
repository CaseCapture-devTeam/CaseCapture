import { isRealTime } from '@casecapture/shared';
import type { CaseJourney, CaseRecord, StageSettings, StageSpecialist, Tag } from '@/domain/types';
import type { Specialty } from '@/features/specialties/catalog';
import { compareFdi, isValidFdi } from '@/features/specialties/widgets/teeth/numbering';
import { slotKey } from '@/features/templates/identity';
import { chipKey } from '@/lib/chipAlias';
import { uid } from '@/lib/text';

/**
 * The treatment journey, as pure functions: no React, no storage, no clock of its own (the mutators that stamp a date take `now`).
 *
 * The data lives in two places on purpose. The chips of the case's OWN phases stay in `c.steps` (an older app version on a second
 * device keeps working, and a whole-record merge never loses them); `c.journey` only adds stage settings, step status and the stages the
 * dentist added from another specialty. A case without `journey` is "every step planned".
 *
 * Cases reach the app through six doors with no upgrade hook (editor open, snapshot restore, Drive restore, Drive conflict snapshot,
 * backup import, duplicate), so EVERYTHING reads through `deriveJourney`, which also tolerates a damaged or hand-edited journey.
 * The slide, PDF and web-page exports read the same function: they need nothing else.
 */

export type StepStatus = 'planned' | 'done' | 'skipped';

/** What a step photo shows: the situation before the step, while it was done, or after it. */
export type StepPhotoRole = 'before' | 'during' | 'after';
/** A photo linked to a step. */
export interface StepPhotoRef {
  id: string;
  role: StepPhotoRole;
}

export interface StepView {
  /** `chipKey(text)`: how the step is identified in `marks` (case-insensitive, a renamed chip's old wording counts as the new one). */
  key: string;
  text: string;
  hl: boolean;
  status: StepStatus;
  /** When it was done (ms), for a done step that has a date; otherwise null. */
  doneAt: number | null;
  /** The photos linked to this step (only photos that still exist, when the caller said which do), in the order they were added. */
  photos: StepPhotoRef[];
  /** The teeth this step is about (FDI numbers, in chart order). */
  teeth: string[];
  /** The problems the dentist said this step is for (point keys, or `['*']` for the whole treatment; `[]` = "Not now"). Only present when he said something; what the plan already says is read by `stepProblems` (cycle/stepLinks.ts). */
  forKeys?: string[];
  /** What care the dentist said follows this step (`journey.careKind`); absent = read from the step's words. */
  care?: CareChoice;
}

export type StageState = 'done' | 'current' | 'todo' | 'empty';

export interface StageView {
  /** `p:<slot>` for a phase of the case's specialty, `x:<id>` for a stage added from another specialty. */
  id: string;
  kind: 'phase' | 'added';
  /** What the stage is called: the dentist's own name for it in this case, else the template's phase label (or the title it was added with). */
  title: string;
  /** The dentist gave the stage a name of their own in this case (`title` is theirs, as typed). */
  renamed?: boolean;
  /** The specialty the stage belongs to (the case's own for a phase). */
  specialty: string;
  /** A stage the dentist wrote themself with "No suggestions": its step chips offer no presets. */
  noSuggest?: boolean;
  /** The person responsible, as typed; null = the dentist themself ("me"). */
  owner: string | null;
  /** A one-line note ('' = none). */
  note: string;
  steps: StepView[];
  /** Steps settled in this stage: done OR skipped (so `done === total` is exactly "the stage is done"). */
  done: number;
  total: number;
  /** Of the settled steps, how many were skipped. */
  skipped: number;
  /** Photos linked to the steps of this stage. */
  photoCount: number;
  /** Steps of this stage that name at least one tooth. */
  teethSteps: number;
  /**
   * `done`: it has steps and none is planned. `current`: the first stage that is not done and has steps. `todo`: any later one with steps.
   * `empty`: no steps (nothing to do yet).
   */
  state: StageState;
}

export interface JourneyView {
  /** In display order. Every phase of the specialty is here (even an empty one), then the added stages, unless `order` says otherwise. */
  stages: StageView[];
  /** The first planned step of the first unfinished stage, or null when nothing is left (or there is nothing yet). */
  next: { stageId: string; stageTitle: string; owner: string | null; text: string } | null;
  /** Stages done, and stages that have at least one step (an empty stage is nothing to finish, so it is not counted). */
  done: number;
  total: number;
  /** Steps settled (done or skipped), skipped ones on their own, and all steps. */
  stepsDone: number;
  stepsSkipped: number;
  stepsTotal: number;
  /** There is at least one step and none is planned. */
  complete: boolean;
  /** Any step has a status, or a stage was added. Library cards only show progress for a started journey. */
  started: boolean;
  /** Next visit, YYYY-MM-DD, or null. */
  nextVisit: string | null;
}

/**
 * The step names a stage offers as suggestions: a phase of the case's specialty gives that phase's presets, an added stage gives the presets of ITS
 * specialty (all of its phases), and a stage the dentist wrote with "No suggestions" gives none. `specialtyOf` resolves an added stage's specialty
 * (the app passes the one that knows the dentist's own templates).
 */
export function stagePresets(
  stage: Pick<StageView, 'id' | 'kind' | 'specialty' | 'noSuggest'>,
  sp: Pick<Specialty, 'steps'>,
  specialtyOf: (id: string) => Pick<Specialty, 'steps'>,
): string[] {
  if (stage.kind === 'added') return stage.noSuggest ? [] : [...new Set(specialtyOf(stage.specialty).steps.flatMap((col) => col.presets))];
  const slot = stage.id.slice(2);
  return sp.steps.find((col, i) => slotKey(col, i) === slot)?.presets ?? [];
}

export const OWNER_MAX = 60;
/** The most photos one step holds, and the longest id a photo link may carry (a photo id is 12 characters). */
export const STEP_PHOTOS_MAX = 40;
export const PHOTO_ID_MAX = 12;
/** The most teeth one step names (a full permanent dentition). */
export const STEP_TEETH_MAX = 32;
/** "The whole treatment": a step that is for no single problem. */
export const STEP_FOR_WHOLE = '*';
/** The most problems one step is for, and the longest problem key kept (the longest point key: `c:` + a typed chip's text). */
export const STEP_FOR_MAX = 12;
const FOR_KEY_MAX = 210;
export const NOTE_MAX = 140;
/** The longest name a stage may carry (a typed name for an added stage, or a rename of any stage). */
export const TITLE_MAX = 80;
/** The longest id / specialty code kept for a picked specialist (a server id is 36 characters). */
const SPECIALIST_ID_MAX = 64;
const SPECIALIST_SPECIALTY_MAX = 60;
/** The most phases one case can have removed (a template has far fewer columns). */
const HIDDEN_MAX = 12;
const DATE_RE =/^\d{4}-\d{2}-\d{2}$/;
/** The next visit as stored: a date, or a date and a time (`2026-11-17T16:30`). An old date-only value stays valid. */
const VISIT_RE = /^\d{4}-\d{2}-\d{2}(?:T([01]\d|2[0-3]):[0-5]\d)?$/;
/** The date part (`YYYY-MM-DD`) of a stored next visit, or null. */
export const visitDate = (v: string | null | undefined): string | null => (typeof v === 'string' && VISIT_RE.test(v) ? v.slice(0, 10) : null);
/** The time part (`HH:MM`) of a stored next visit, or null when it has none. */
export const visitTime = (v: string | null | undefined): string | null => (typeof v === 'string' && VISIT_RE.test(v) && v.length === 16 ? v.slice(11) : null);
/** A date and an optional time as one stored value; null when the date is not a date, and a time that is not `HH:MM` is left out. */
export const joinVisit = (date: string, time?: string | null): string | null => (DATE_RE.test(date) ? (time && /^([01]\d|2[0-3]):[0-5]\d$/.test(time) ? `${date}T${time}` : date) : null);

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

const ROLE_OF: Record<'b' | 'd' | 'a', StepPhotoRole> = { b: 'before', d: 'during', a: 'after' };
const CODE_OF: Record<StepPhotoRole, 'b' | 'd' | 'a'> = { before: 'b', during: 'd', after: 'a' };

/** Where a step's status is kept. */
export const markKey = (stageId: string, text: string): string => `${stageId}|${chipKey(text)}`;
export const phaseId = (slot: string): string => `p:${slot}`;

/* ------------------------------ reading ------------------------------ */

function parseTags(raw: unknown): Tag[] {
  if (!Array.isArray(raw)) return [];
  const out: Tag[] = [];
  for (const t of raw) if (isObj(t) && typeof t.text === 'string' && t.text.trim()) out.push({ text: t.text, hl: t.hl === true });
  return out;
}

/** A list of teeth read tolerantly: valid FDI numbers only, each once, in chart order, at most 32. Anything else is dropped. */
function cleanTeeth(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const set = new Set<string>();
  for (const x of raw) if (isValidFdi(x)) set.add(x);
  return [...set].sort(compareFdi).slice(0, STEP_TEETH_MAX);
}

/**
 * The problems a step is for, read tolerantly: point keys (`i:`, `c:` or `r:` plus something) each once, at most 12, or `['*']` for the whole treatment (which stands alone). An empty list is kept
 * on purpose: it is the dentist's "Not now". Anything that is not a list is `undefined` (no entry).
 */
function cleanFor(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const set = new Set<string>();
  for (const x of raw) {
    if (x === STEP_FOR_WHOLE) return [STEP_FOR_WHOLE];
    if (typeof x === 'string' && x.length > 2 && x.length <= FOR_KEY_MAX && (x.startsWith('i:') || x.startsWith('c:') || x.startsWith('r:'))) set.add(x);
  }
  return [...set].slice(0, STEP_FOR_MAX);
}

/** What the dentist can say the care after a step is: one of the aftercares, or none. */
export type CareChoice = NonNullable<CaseJourney['careKind']>[string];
export const CARE_CHOICES: readonly CareChoice[] = ['extraction', 'implant', 'rct', 'none'];
const isCareChoice = (v: unknown): v is CareChoice => typeof v === 'string' && (CARE_CHOICES as readonly string[]).includes(v);

/** A typed stage name: one line, trimmed, at most 80 characters; anything that is not text, or is empty, is ''. */
function cleanTitle(raw: unknown): string {
  return typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim().slice(0, TITLE_MAX).trim() : '';
}

/** A picked specialist read tolerantly: an id and a name are required, a specialty code is optional; anything else is dropped. */
function parseSpecialist(raw: unknown): StageSpecialist | undefined {
  if (!isObj(raw) || typeof raw.userId !== 'string' || typeof raw.name !== 'string') return undefined;
  const userId = raw.userId.trim();
  const name = raw.name.trim().slice(0, OWNER_MAX);
  if (!userId || userId.length > SPECIALIST_ID_MAX || !name) return undefined;
  const specialty = typeof raw.specialty === 'string' ? raw.specialty.trim() : '';
  // "Notified": a real moment only (a positive finite number); anything else is dropped, the button then simply reads "Notify".
  const notifiedAt = typeof raw.notifiedAt === 'number' && Number.isFinite(raw.notifiedAt) && raw.notifiedAt > 0 ? Math.floor(raw.notifiedAt) : 0;
  return { userId, name, ...(specialty && specialty.length <= SPECIALIST_SPECIALTY_MAX ? { specialty } : {}), ...(notifiedAt ? { notifiedAt } : {}) };
}

/** At most this many "un-ticked" memories are kept (the newest ones): they only matter until the devices have met, so the oldest can go. */
const CLEARED_MAX = 200;

/** The newest `CLEARED_MAX` entries of an "un-ticked" map. */
export function capCleared(cleared: Record<string, number>): Record<string, number> {
  const entries = Object.entries(cleared);
  if (entries.length <= CLEARED_MAX) return cleared;
  return Object.fromEntries(entries.sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, CLEARED_MAX));
}

/**
 * A journey read from anywhere (the editor, a backup file, Google Drive): what is usable is kept, anything damaged is dropped, and what
 * comes out is always a fresh, well-formed object. Not an object or a different version = no journey (undefined).
 */
export function parseJourney(raw: unknown): CaseJourney | undefined {
  if (!isObj(raw) || raw.v !== 1) return undefined;
  const out: CaseJourney = { v: 1 };
  if (Array.isArray(raw.order)) {
    const order = [...new Set(raw.order.filter((x): x is string => typeof x === 'string' && x !== ''))];
    if (order.length) out.order = order;
  }
  if (isObj(raw.stages)) {
    const stages: NonNullable<CaseJourney['stages']> = {};
    for (const [id, v] of Object.entries(raw.stages)) {
      if (!isObj(v)) continue;
      const specialist = parseSpecialist(v.specialist);
      // The printed name is always there for a picked specialist, even in a hand-edited file that lost it.
      const typed = typeof v.owner === 'string' ? v.owner.slice(0, OWNER_MAX) : '';
      const owner = typed.trim() ? typed : (specialist?.name ?? '');
      const note = typeof v.note === 'string' ? v.note.slice(0, NOTE_MAX) : '';
      const title = cleanTitle(v.title);
      if (owner.trim() || note.trim() || title) {
        stages[id] = { ...(owner.trim() ? { owner } : {}), ...(owner.trim() && specialist ? { specialist } : {}), ...(note.trim() ? { note } : {}), ...(title ? { title } : {}) };
      }
    }
    if (Object.keys(stages).length) out.stages = stages;
  }
  if (isObj(raw.marks)) {
    const marks: NonNullable<CaseJourney['marks']> = {};
    for (const [k, v] of Object.entries(raw.marks)) {
      if (!isObj(v) || (v.s !== 'done' && v.s !== 'skipped')) continue;
      marks[k] = v.s === 'done' && typeof v.at === 'number' && Number.isFinite(v.at) ? { s: 'done', at: v.at } : { s: v.s };
    }
    if (Object.keys(marks).length) out.marks = marks;
  }
  if (isObj(raw.cleared)) {
    const cleared: NonNullable<CaseJourney['cleared']> = {};
    for (const [k, v] of Object.entries(raw.cleared)) if (typeof v === 'number' && Number.isFinite(v) && v > 0) cleared[k] = v;
    const kept = capCleared(cleared);
    if (Object.keys(kept).length) out.cleared = kept;
  }
  if (isObj(raw.photos)) {
    const photos: NonNullable<CaseJourney['photos']> = {};
    const claimed = new Set<string>(); // a photo belongs to one step: the first link wins
    for (const [k, v] of Object.entries(raw.photos)) {
      if (!Array.isArray(v)) continue;
      const list: Array<{ id: string; r: 'b' | 'd' | 'a' }> = [];
      for (const x of v) {
        if (list.length >= STEP_PHOTOS_MAX) break;
        if (!isObj(x) || typeof x.id !== 'string' || !x.id || x.id.length > PHOTO_ID_MAX || claimed.has(x.id)) continue;
        claimed.add(x.id);
        list.push({ id: x.id, r: x.r === 'b' || x.r === 'a' ? x.r : 'd' });
      }
      if (list.length) photos[k] = list;
    }
    if (Object.keys(photos).length) out.photos = photos;
  }
  if (isObj(raw.teeth)) {
    const teeth: NonNullable<CaseJourney['teeth']> = {};
    for (const [k, v] of Object.entries(raw.teeth)) {
      const list = cleanTeeth(v);
      if (list.length) teeth[k] = list;
    }
    if (Object.keys(teeth).length) out.teeth = teeth;
  }
  if (isObj(raw.for)) {
    const links: NonNullable<CaseJourney['for']> = {};
    for (const [k, v] of Object.entries(raw.for)) {
      const list = cleanFor(v);
      if (list) links[k] = list;
    }
    if (Object.keys(links).length) out.for = links;
  }
  if (isObj(raw.careKind)) {
    const care: NonNullable<CaseJourney['careKind']> = {};
    for (const [k, v] of Object.entries(raw.careKind)) if (isCareChoice(v)) care[k] = v;
    if (Object.keys(care).length) out.careKind = care;
  }
  if (raw.showFor === true) out.showFor = true;
  if (Array.isArray(raw.added)) {
    const seen = new Set<string>();
    const added: NonNullable<CaseJourney['added']> = [];
    for (const a of raw.added) {
      if (!isObj(a) || typeof a.id !== 'string' || !a.id.startsWith('x:') || seen.has(a.id) || typeof a.specialty !== 'string' || !a.specialty) continue;
      seen.add(a.id);
      added.push({ id: a.id, specialty: a.specialty, title: typeof a.title === 'string' ? a.title : '', steps: parseTags(a.steps), ...(a.suggest === false ? { suggest: false as const } : {}) });
    }
    if (added.length) out.added = added;
  }
  if (Array.isArray(raw.hidden)) {
    const hidden = [...new Set(raw.hidden.filter((x): x is string => typeof x === 'string' && x.startsWith('p:') && x.length > 2))].slice(0, HIDDEN_MAX);
    if (hidden.length) out.hidden = hidden;
  }
  if (typeof raw.nextVisit === 'string' && VISIT_RE.test(raw.nextVisit)) out.nextVisit = raw.nextVisit;
  return out;
}

/** Nothing in it that a dentist typed or tapped (so the case keeps NO `journey`, and older exports do not go stale). */
export function isEmptyJourney(j: CaseJourney | undefined | null): boolean {
  if (!j) return true;
  return !(j.order?.length || (j.stages && Object.keys(j.stages).length) || (j.marks && Object.keys(j.marks).length) || (j.cleared && Object.keys(j.cleared).length) || (j.photos && Object.keys(j.photos).length) || (j.teeth && Object.keys(j.teeth).length) || (j.for && Object.keys(j.for).length) || (j.careKind && Object.keys(j.careKind).length) || j.showFor || j.added?.length || j.hidden?.length || j.nextVisit);
}

/** Set the journey on a case draft, or remove the field when it holds nothing. */
export function writeJourney(d: Pick<CaseRecord, 'journey'>, j: CaseJourney | undefined): void {
  if (isEmptyJourney(j)) delete d.journey;
  else d.journey = j;
}

/** What is typed for a stage, raw (the owner box needs the text exactly as typed, including a trailing space). */
/**
 * PROTOTYPE (simple steps): the case shows its steps as ONE flat list until the dentist groups them: a stage he named or added, or one that has an owner or a note.
 * Nothing is stored for this; it is read from what the journey already holds, so every device agrees.
 */
export const isGrouped = (v: { stages: readonly StageView[] }): boolean => v.stages.some((s) => s.renamed || s.kind === 'added' || !!s.owner || !!s.note);

export const stageSettings =(j: CaseJourney | undefined, id: string): { owner: string; note: string; specialist: StageSpecialist | null } => ({
  owner: j?.stages?.[id]?.owner ?? '',
  note: j?.stages?.[id]?.note ?? '',
  specialist: j?.stages?.[id]?.specialist ?? null,
});

interface RawStage {
  id: string;
  kind: 'phase' | 'added';
  title: string;
  specialty: string;
  tags: Tag[];
  noSuggest?: boolean;
}

/** The stages in their natural order: the specialty's phases, then phases the template lost but the case still has chips in, then added stages. */
function naturalStages(c: Pick<CaseRecord, 'steps' | 'specialty'>, sp: Pick<Specialty, 'steps'>, j: CaseJourney | undefined, untitled: (n: number) => string): RawStage[] {
  const out: RawStage[] = [];
  const known = new Set<string>();
  // Phases the dentist removed from this case: not stages here (any chips an older device still wrote stay in `steps`, unseen).
  const hidden = new Set(j?.hidden ?? []);
  sp.steps.forEach((col, i) => {
    const slot = slotKey(col, i);
    if (known.has(slot)) return;
    known.add(slot);
    if (hidden.has(phaseId(slot))) return;
    const tags = parseTags(c.steps?.[slot]);
    // A column without a name is not shown in the editor; it only counts when it holds chips.
    if (!col.label.trim() && !tags.length) return;
    out.push({ id: phaseId(slot), kind: 'phase', title: col.label.trim() || untitled(out.length + 1), specialty: c.specialty, tags });
  });
  // A phase the template no longer has but whose slot still holds chips: nothing the dentist wrote may disappear.
  const lost = Object.keys(c.steps ?? {})
    .filter((slot) => !known.has(slot) && !hidden.has(phaseId(slot)) && parseTags(c.steps[slot]).length)
    .sort((a, b) => (Number(a) - Number(b)) || a.localeCompare(b));
  for (const slot of lost) out.push({ id: phaseId(slot), kind: 'phase', title: untitled(out.length + 1), specialty: c.specialty, tags: parseTags(c.steps[slot]) });
  for (const a of j?.added ?? []) out.push({ id: a.id, kind: 'added', title: a.title.trim() || untitled(out.length + 1), specialty: a.specialty, tags: a.steps, ...(a.suggest === false ? { noSuggest: true } : {}) });
  return out;
}

export interface DeriveOptions {
  /**
   * The photos that exist and may be shown (ids). When given, a link to any other photo is skipped (the photo was deleted, or is in "Don't use").
   * Without it every link is kept as stored.
   */
  photoIds?: ReadonlySet<string>;
  /** The title of a stage that has none (a phase the template lost, a nameless column): `n` is its position. Default `#n`. */
  untitled?: (n: number) => string;
}

/**
 * Everything the screens and the exports need to know about a case's journey, from the case and its resolved specialty. Pure: the same
 * input always gives the same answer, a case without `journey` gives "every step planned", and a damaged journey is read as far as it
 * makes sense.
 */
export function deriveJourney(c: CaseRecord, sp: Pick<Specialty, 'steps'>, opts: DeriveOptions = {}): JourneyView {
  const j = parseJourney(c.journey);
  const untitled = opts.untitled ?? ((n: number) => `#${n}`);
  const raw = naturalStages(c, sp, j, untitled);
  const rank = new Map((j?.order ?? []).map((id, i) => [id, i]));
  // Stages named in `order` come first, in that order; the rest follow in their natural order (a stable sort keeps it).
  const natural = new Map(raw.map((s, i) => [s.id, i]));
  const sorted = [...raw].sort((a, b) => {
    const ra = rank.get(a.id);
    const rb = rank.get(b.id);
    if (ra !== undefined && rb !== undefined) return ra - rb;
    if (ra !== undefined) return -1;
    if (rb !== undefined) return 1;
    return natural.get(a.id)! - natural.get(b.id)!;
  });

  let currentSeen = false;
  let started = !!j?.added?.length;
  let next: JourneyView['next'] = null;
  const stages: StageView[] = sorted.map((s) => {
    const steps: StepView[] = s.tags.map((tag) => {
      const key = chipKey(tag.text);
      const mark = j?.marks?.[`${s.id}|${key}`];
      const status: StepStatus = mark?.s ?? 'planned';
      if (status !== 'planned') started = true;
      const photos = (j?.photos?.[`${s.id}|${key}`] ?? []).filter((x) => !opts.photoIds || opts.photoIds.has(x.id)).map((x) => ({ id: x.id, role: ROLE_OF[x.r] }));
      const teeth = j?.teeth?.[`${s.id}|${key}`] ?? [];
      const links = j?.for?.[`${s.id}|${key}`];
      const care = j?.careKind?.[`${s.id}|${key}`];
      return { key, text: tag.text, hl: tag.hl, status, doneAt: status === 'done' && typeof mark?.at === 'number' ? mark.at : null, photos, teeth: [...teeth], ...(links ? { forKeys: [...links] } : {}), ...(care ? { care } : {}) };
    });
    const skipped = steps.filter((x) => x.status === 'skipped').length;
    const done = steps.filter((x) => x.status !== 'planned').length;
    const settings = j?.stages?.[s.id];
    const owner = settings?.owner?.trim() || null;
    // The dentist's own name for the stage in this case wins; otherwise it is called what it always was.
    const own = cleanTitle(settings?.title);
    const title = own || s.title;
    let state: StageState = 'empty';
    if (steps.length) {
      if (done === steps.length) state = 'done';
      else if (!currentSeen) {
        state = 'current';
        currentSeen = true;
        const first = steps.find((x) => x.status === 'planned')!;
        next = { stageId: s.id, stageTitle: title, owner, text: first.text };
      } else state = 'todo';
    }
    const photoCount = steps.reduce((n, x) => n + x.photos.length, 0);
    const teethSteps = steps.filter((x) => x.teeth.length > 0).length;
    return { id: s.id, kind: s.kind, title, ...(own ? { renamed: true } : {}), specialty: s.specialty, ...(s.noSuggest ? { noSuggest: true } : {}), owner, note: settings?.note?.trim() ?? '', steps, done, total: steps.length, skipped, photoCount, teethSteps, state };
  });

  const withSteps = stages.filter((s) => s.total > 0);
  const stepsTotal = withSteps.reduce((n, s) => n + s.total, 0);
  const stepsDone = withSteps.reduce((n, s) => n + s.done, 0);
  return {
    stages,
    next,
    done: withSteps.filter((s) => s.state === 'done').length,
    total: withSteps.length,
    stepsDone,
    stepsSkipped: withSteps.reduce((n, s) => n + s.skipped, 0),
    stepsTotal,
    complete: stepsTotal > 0 && stepsDone === stepsTotal,
    started,
    nextVisit: j?.nextVisit ?? null,
  };
}

/** Where a step stands for someone reading the journey: done, the one being done now, or still to come. A skipped step is left out of the story (null). */
export type StepWhen = 'done' | 'now' | 'next';

/**
 * The patient's view of each step of a stage, in order: done, "now" (the first planned step of the current stage) or next; null for a skipped step.
 * The patient page and the story of each tooth both read it, so they always agree on which step is "now".
 */
export function stepWhen(stage: Pick<StageView, 'state' | 'steps'>): Array<StepWhen | null> {
  let nowGiven = false;
  return stage.steps.map((st) => {
    if (st.status === 'skipped') return null;
    if (st.status === 'done') return 'done';
    if (stage.state === 'current' && !nowGiven) {
      nowGiven = true;
      return 'now';
    }
    return 'next';
  });
}

/* ------------------------------ writing: every function returns a NEW journey ------------------------------ */

/** A copy that is safe to change (and always a well-formed v1 journey). */
function draft(j: CaseJourney | undefined): CaseJourney {
  return parseJourney(j) ?? { v: 1 };
}

/**
 * One tap on a step's tick: not done -> done (dated `now`); a second tap takes the tick off again. There is no "skipped" in between any more: a step that
 * will not be done is removed (the owner's rule). A step an older version left as skipped is still shown as skipped, and a tap brings it back to "not done".
 */
export function cycleMark(j: CaseJourney | undefined, stageId: string, text: string, now: number = Date.now()): CaseJourney {
  const key = markKey(stageId, text);
  const cur = draft(j).marks?.[key]?.s;
  return putMark(j, key, cur === undefined ? { s: 'done', at: now } : null, now);
}

/**
 * THE ONE PLACE a step's status is set or taken off in a real case, whoever did it (the dentist's own tap, the lead's tick through the team journal, a colleague's
 * tick the lead's device absorbs). A mark is set: any earlier un-tick of the step is forgotten (the new tick is newer). A mark is taken off (`null`): the un-tick
 * is remembered in `journey.cleared` at time `at`, so that a device which still holds the tick does not bring it back when the two copies meet.
 * `at` must be the same on every device for the same action (the entry's time for a team entry), so that absorbing it twice changes nothing.
 */
export function putMark(j: CaseJourney | undefined, key: string, mark: NonNullable<CaseJourney['marks']>[string] | null, at: number): CaseJourney {
  const d = draft(j);
  const marks = { ...(d.marks ?? {}) };
  const cleared = { ...(d.cleared ?? {}) };
  if (mark) {
    marks[key] = mark;
    delete cleared[key];
  } else {
    delete marks[key];
    cleared[key] = Math.max(at, 1);
  }
  if (Object.keys(marks).length) d.marks = marks;
  else delete d.marks;
  if (Object.keys(cleared).length) d.cleared = capCleared(cleared);
  else delete d.cleared;
  return d;
}

/** Change the date a step was done (only a done step has one). */
export function setDoneDate(j: CaseJourney | undefined, stageId: string, text: string, at: number): CaseJourney {
  const d = draft(j);
  const key = markKey(stageId, text);
  if (d.marks?.[key]?.s === 'done' && Number.isFinite(at)) d.marks = { ...d.marks, [key]: { s: 'done', at } };
  return d;
}

/** A step was renamed: its status (and date) now belongs to the new wording. If the new wording already has a status, that one stays. */
export function carryRename(j: CaseJourney | undefined, stageId: string, oldText: string, newText: string): CaseJourney {
  const d = draft(j);
  const from = markKey(stageId, oldText);
  const to = markKey(stageId, newText);
  if (from === to) return d;
  if (d.marks?.[from]) {
    const marks = { ...d.marks };
    if (!marks[to]) marks[to] = marks[from]!;
    delete marks[from];
    d.marks = marks;
  }
  // The photos of the step go with it; if the new wording already has photos, the old step's are added after them.
  if (d.photos?.[from]) {
    const photos = { ...d.photos };
    const merged = [...(photos[to] ?? []), ...photos[from]!].slice(0, STEP_PHOTOS_MAX);
    delete photos[from];
    photos[to] = merged;
    d.photos = photos;
  }
  // The teeth of the step go with it; when the new wording already names teeth, the old step's teeth are added to them.
  if (d.teeth?.[from]) {
    const teeth = { ...d.teeth };
    teeth[to] = cleanTeeth([...(teeth[to] ?? []), ...teeth[from]!]);
    delete teeth[from];
    d.teeth = teeth;
  }
  carryFor(d, from, to);
  carryCare(d, from, to);
  return d;
}

/** The care the dentist chose after a step follows it to its new key; a new key that already says something keeps its own. */
function carryCare(d: CaseJourney, from: string, to: string): void {
  if (!d.careKind?.[from]) return;
  const care = { ...d.careKind };
  if (!care[to]) care[to] = care[from]!;
  delete care[from];
  d.careKind = care;
}

/** The problems a step is for follow it to its new key; a new key that already says something keeps its own. */
function carryFor(d: CaseJourney, from: string, to: string): void {
  if (!d.for?.[from]) return;
  const links = { ...d.for };
  if (!links[to]) links[to] = links[from]!;
  delete links[from];
  d.for = links;
}

/**
 * A step moved to another stage (its wording may change when the new stage already has a step of that wording): its photos and teeth go with it. If the new key already
 * holds photos or teeth, the moved step's are added after them. The status mark (done with its date, or skipped) stays behind unless `withMark` is true: the callers that
 * only ever move an open step have nothing to carry, and one that moves a closed step too asks for it. A mark the new key somehow already has gives way to the moved step's.
 */
export function moveStepMarks(j: CaseJourney | undefined, fromStage: string, fromText: string, toStage: string, toText: string, withMark = false): CaseJourney {
  const d = draft(j);
  const from = markKey(fromStage, fromText);
  const to = markKey(toStage, toText);
  if (from === to) return d;
  if (withMark && d.marks?.[from]) {
    const marks = { ...d.marks };
    marks[to] = marks[from]!;
    delete marks[from];
    d.marks = marks;
  }
  if (d.photos?.[from]) {
    const photos = { ...d.photos };
    const merged = [...(photos[to] ?? []), ...photos[from]!].slice(0, STEP_PHOTOS_MAX);
    delete photos[from];
    photos[to] = merged;
    d.photos = photos;
  }
  if (d.teeth?.[from]) {
    const teeth = { ...d.teeth };
    teeth[to] = cleanTeeth([...(teeth[to] ?? []), ...teeth[from]!]);
    delete teeth[from];
    d.teeth = teeth;
  }
  carryFor(d, from, to);
  carryCare(d, from, to);
  return d;
}

/**
 * When a stage's chips changed from `prev` to `next` and exactly one chip was replaced by another, that is a rename (the new chip
 * takes over the old one's status). Anything else (a chip added, removed, or the order changed) is not.
 */
export function renamedChip(prev: readonly string[], next: readonly string[]): { from: string; to: string } | null {
  if (prev.length !== next.length) return null;
  const before = new Set(prev.map(chipKey));
  const after = new Set(next.map(chipKey));
  const gone = prev.filter((t) => !after.has(chipKey(t)));
  const fresh = next.filter((t) => !before.has(chipKey(t)));
  return gone.length === 1 && fresh.length === 1 ? { from: gone[0]!, to: fresh[0]! } : null;
}

/** The chip keys each stage holds right now, read the same way `deriveJourney` reads the stages (so a mark is kept exactly when its step shows). */
function liveSteps(c: Pick<CaseRecord, 'steps' | 'specialty'>, sp: Pick<Specialty, 'steps'>, j: CaseJourney | undefined): Map<string, Set<string>> {
  return new Map(naturalStages(c, sp, j, (n) => `#${n}`).map((s) => [s.id, new Set(s.tags.map((t) => chipKey(t.text)))]));
}

/** Drop the status of steps that are not there any more (a removed chip, a removed stage). Returns undefined when nothing is left. */
export function pruneMarks(c: Pick<CaseRecord, 'steps' | 'journey' | 'specialty'>, sp: Pick<Specialty, 'steps'>): CaseJourney | undefined {
  const j = parseJourney(c.journey);
  if (!j) return undefined;
  const live = liveSteps(c, sp, j);
  if (j.marks) {
    const marks: NonNullable<CaseJourney['marks']> = {};
    for (const [k, v] of Object.entries(j.marks)) {
      const cut = k.indexOf('|');
      if (cut > 0 && live.get(k.slice(0, cut))?.has(k.slice(cut + 1))) marks[k] = v;
    }
    if (Object.keys(marks).length) j.marks = marks;
    else delete j.marks;
  }
  if (j.cleared) {
    const cleared: NonNullable<CaseJourney['cleared']> = {};
    for (const [k, v] of Object.entries(j.cleared)) {
      const cut = k.indexOf('|');
      if (cut > 0 && live.get(k.slice(0, cut))?.has(k.slice(cut + 1))) cleared[k] = v;
    }
    if (Object.keys(cleared).length) j.cleared = cleared;
    else delete j.cleared;
  }
  if (j.photos) {
    const photos: NonNullable<CaseJourney['photos']> = {};
    for (const [k, v] of Object.entries(j.photos)) {
      const cut = k.indexOf('|');
      if (cut > 0 && live.get(k.slice(0, cut))?.has(k.slice(cut + 1))) photos[k] = v;
    }
    if (Object.keys(photos).length) j.photos = photos;
    else delete j.photos;
  }
  if (j.teeth) {
    const teeth: NonNullable<CaseJourney['teeth']> = {};
    for (const [k, v] of Object.entries(j.teeth)) {
      const cut = k.indexOf('|');
      if (cut > 0 && live.get(k.slice(0, cut))?.has(k.slice(cut + 1))) teeth[k] = v;
    }
    if (Object.keys(teeth).length) j.teeth = teeth;
    else delete j.teeth;
  }
  if (j.for) {
    const links: NonNullable<CaseJourney['for']> = {};
    for (const [k, v] of Object.entries(j.for)) {
      const cut = k.indexOf('|');
      if (cut > 0 && live.get(k.slice(0, cut))?.has(k.slice(cut + 1))) links[k] = v;
    }
    if (Object.keys(links).length) j.for = links;
    else delete j.for;
  }
  if (j.careKind) {
    const care: NonNullable<CaseJourney['careKind']> = {};
    for (const [k, v] of Object.entries(j.careKind)) {
      const cut = k.indexOf('|');
      if (cut > 0 && live.get(k.slice(0, cut))?.has(k.slice(cut + 1))) care[k] = v;
    }
    if (Object.keys(care).length) j.careKind = care;
    else delete j.careKind;
  }
  return isEmptyJourney(j) ? undefined : j;
}

export interface AddStageOptions {
  /** The stage title (default: the specialty's English name). The screen passes the name in the language the dentist uses. */
  title?: string;
  /** Used for the new id (tests). */
  newId?: () => string;
  /** `false` = the dentist wrote the stage themself with "No suggestions": its step chips offer no presets (the specialty is only a placeholder). */
  suggest?: boolean;
}

/**
 * Add a stage taken from another specialty, at the end. It starts with NO steps: that specialty's phase presets are only suggestions
 * the dentist taps in. `x:` + a random 12-character id can never equal a phase id (`p:<slot>`).
 */
export function addStage(j: CaseJourney | undefined, specialty: Pick<Specialty, 'id' | 'name'>, opts: AddStageOptions = {}): CaseJourney {
  const d = draft(j);
  const id = `x:${(opts.newId ?? (() => uid(12)))()}`;
  d.added = [...(d.added ?? []), { id, specialty: specialty.id, title: (opts.title ?? specialty.name).slice(0, TITLE_MAX), steps: [], ...(opts.suggest === false ? { suggest: false as const } : {}) }];
  return d;
}

/** The id of the stage added last (what the screen scrolls to after "Add stage"). */
export const lastAddedId = (j: CaseJourney | undefined): string | null => j?.added?.[j.added.length - 1]?.id ?? null;

/**
 * Remove a stage from THIS case, with its status, settings, photo links and teeth. A stage the dentist added is deleted outright; a phase of the
 * case's specialty is put on the `hidden` list (the template is not touched, and `restoreStage` brings it back). The caller clears the phase's
 * chips in `steps` in the same edit (this function only changes the journey).
 */
export function removeStage(j: CaseJourney | undefined, stageId: string): CaseJourney {
  const d = draft(j);
  if (d.added?.some((a) => a.id === stageId)) {
    d.added = d.added.filter((a) => a.id !== stageId);
    if (!d.added.length) delete d.added;
  } else if (stageId.startsWith('p:') && stageId.length > 2) {
    if (!d.hidden?.includes(stageId) && (d.hidden?.length ?? 0) < HIDDEN_MAX) d.hidden = [...(d.hidden ?? []), stageId];
  } else return d;
  if (d.order) {
    d.order = d.order.filter((x) => x !== stageId);
    if (!d.order.length) delete d.order;
  }
  if (d.stages?.[stageId]) {
    const { [stageId]: _gone, ...rest } = d.stages;
    if (Object.keys(rest).length) d.stages = rest;
    else delete d.stages;
  }
  if (d.marks) {
    const marks = Object.fromEntries(Object.entries(d.marks).filter(([k]) => !k.startsWith(`${stageId}|`)));
    if (Object.keys(marks).length) d.marks = marks;
    else delete d.marks;
  }
  if (d.photos) {
    const photos = Object.fromEntries(Object.entries(d.photos).filter(([k]) => !k.startsWith(`${stageId}|`)));
    if (Object.keys(photos).length) d.photos = photos;
    else delete d.photos;
  }
  if (d.teeth) {
    const teeth = Object.fromEntries(Object.entries(d.teeth).filter(([k]) => !k.startsWith(`${stageId}|`)));
    if (Object.keys(teeth).length) d.teeth = teeth;
    else delete d.teeth;
  }
  if (d.for) {
    const links = Object.fromEntries(Object.entries(d.for).filter(([k]) => !k.startsWith(`${stageId}|`)));
    if (Object.keys(links).length) d.for = links;
    else delete d.for;
  }
  if (d.careKind) {
    const care = Object.fromEntries(Object.entries(d.careKind).filter(([k]) => !k.startsWith(`${stageId}|`)));
    if (Object.keys(care).length) d.careKind = care;
    else delete d.careKind;
  }
  return d;
}

/** Bring a removed phase back into the case: it returns empty (its steps and status were taken out with it). Anything else changes nothing. */
export function restoreStage(j: CaseJourney | undefined, stageId: string): CaseJourney {
  const d = draft(j);
  if (!d.hidden?.includes(stageId)) return d;
  d.hidden = d.hidden.filter((x) => x !== stageId);
  if (!d.hidden.length) delete d.hidden;
  return d;
}

/** Bring back every removed phase whose slot is in `slots` (the slots a dentist just typed into). */
export function restoreSlots(j: CaseJourney | undefined, slots: Iterable<string>): CaseJourney | undefined {
  let d = j;
  for (const slot of slots) if (d?.hidden?.includes(phaseId(slot))) d = restoreStage(d, phaseId(slot));
  return d;
}

/**
 * The phases of the case's specialty the dentist removed from this case, by their standard (template) names, in the template's order: what
 * "Bring back a removed stage" offers. A removed phase the template no longer has cannot be offered (there is nothing to name it by).
 */
export function hiddenStages(c: Pick<CaseRecord, 'journey'>, sp: Pick<Specialty, 'steps'>, opts: Pick<DeriveOptions, 'untitled'> = {}): Array<{ id: string; title: string }> {
  const hidden = new Set(parseJourney(c.journey)?.hidden ?? []);
  if (!hidden.size) return [];
  const seen = new Set<string>();
  const out: Array<{ id: string; title: string }> = [];
  sp.steps.forEach((col, i) => {
    const slot = slotKey(col, i);
    const id = phaseId(slot);
    if (seen.has(id) || !hidden.has(id)) return;
    seen.add(id);
    out.push({ id, title: col.label.trim() || (opts.untitled ?? ((n: number) => `#${n}`))(i + 1) });
  });
  return out;
}

/** Move a stage one place earlier (-1) or later (1). `ids` is the order on screen now (`view.stages.map((s) => s.id)`); the result is the full `order`. */
export function moveStage(j: CaseJourney | undefined, ids: readonly string[], stageId: string, by: -1 | 1): CaseJourney {
  const d = draft(j);
  const at = ids.indexOf(stageId);
  const to = at + by;
  if (at < 0 || to < 0 || to >= ids.length) return d;
  const next = [...ids];
  next.splice(to, 0, next.splice(at, 1)[0]!);
  d.order = next;
  return d;
}

function setStage(j: CaseJourney | undefined, stageId: string, patch: { owner?: string; note?: string; title?: string; specialist?: StageSpecialist | null }): CaseJourney {
  const d = draft(j);
  const { specialist: patched, ...rest } = patch;
  const cur: StageSettings = { ...(d.stages?.[stageId] ?? {}), ...rest };
  if (patched === null) delete cur.specialist;
  else if (patched) cur.specialist = patched;
  const clean: StageSettings = {
    ...(cur.owner?.trim() ? { owner: cur.owner } : {}),
    // A picked specialist only counts together with the name that is printed.
    ...(cur.owner?.trim() && cur.specialist ? { specialist: cur.specialist } : {}),
    ...(cur.note?.trim() ? { note: cur.note } : {}),
    ...(cleanTitle(cur.title) ? { title: cleanTitle(cur.title) } : {}),
  };
  const stages = { ...(d.stages ?? {}) };
  if (Object.keys(clean).length) stages[stageId] = clean;
  else delete stages[stageId];
  if (Object.keys(stages).length) d.stages = stages;
  else delete d.stages;
  return d;
}

/**
 * Who does a stage, as typed text (empty = me). Kept as typed, at most 60 characters. Typing free text always ends a pick: the colleague chosen
 * from the platform (`specialist`) is removed, only the typed name stays.
 */
export const setOwner = (j: CaseJourney | undefined, stageId: string, owner: string): CaseJourney => setStage(j, stageId, { owner: owner.slice(0, OWNER_MAX), specialist: null });

/**
 * Pick a colleague on CaseCapture as the specialist of a stage: their name becomes the printed `owner` and the colleague is remembered next to it.
 * `null` clears the pick AND the printed name (the stage is the dentist's own again).
 */
export function setSpecialist(j: CaseJourney | undefined, stageId: string, picked: StageSpecialist | null): CaseJourney {
  if (!picked) return setStage(j, stageId, { owner: '', specialist: null });
  const specialist = parseSpecialist(picked);
  if (!specialist) return draft(j);
  // "Notified" belongs to ONE colleague: picking the same colleague again keeps it, picking anybody else starts without it.
  // What the caller passes is never trusted for it: only what the stage already holds for the same colleague.
  const before = j?.stages?.[stageId]?.specialist;
  delete specialist.notifiedAt;
  if (before?.userId === specialist.userId && before.notifiedAt) specialist.notifiedAt = before.notifiedAt;
  return setStage(j, stageId, { owner: specialist.name, specialist });
}

/** The colleague picked for a stage was told (bell notice) at `at`. Only counts while that very colleague is still the stage's specialist; otherwise nothing changes. */
export function markSpecialistNotified(j: CaseJourney | undefined, stageId: string, userId: string, at: number): CaseJourney {
  const current = j?.stages?.[stageId]?.specialist;
  if (!current || current.userId !== userId || !Number.isFinite(at) || at <= 0) return draft(j);
  return setStage(j, stageId, { specialist: { ...current, notifiedAt: Math.floor(at) } });
}
/**
 * The dentist's own name for a stage in this case (any stage: a phase of the specialty or an added one). One line, trimmed, at most 80 characters;
 * an empty text removes the name, and the stage is called what it always was.
 */
export const setStageTitle = (j: CaseJourney | undefined, stageId: string, title: string): CaseJourney => setStage(j, stageId, { title: cleanTitle(title) });

/** A one-line note on a stage, at most 140 characters. */
export const setNote = (j: CaseJourney | undefined, stageId: string, note: string): CaseJourney => setStage(j, stageId, { note: note.replace(/[\r\n]+/g, ' ').slice(0, NOTE_MAX) });

/** The next visit (`YYYY-MM-DD`, or `YYYY-MM-DDTHH:MM` with a time); null, an empty text or anything that is not a date clears it. */
export function setNextVisit(j: CaseJourney | undefined, date: string | null): CaseJourney {
  const d = draft(j);
  if (date && VISIT_RE.test(date)) d.nextVisit = date;
  else delete d.nextVisit;
  return d;
}

/** Replace the steps of an added stage. */
export function setAddedSteps(j: CaseJourney | undefined, stageId: string, steps: Tag[]): CaseJourney {
  const d = draft(j);
  d.added = d.added?.map((a) => (a.id === stageId ? { ...a, steps: steps.map((s) => ({ text: s.text, hl: !!s.hl })) } : a));
  return d;
}

/* ------------------------------ step photos ------------------------------ */

/** The photos linked to a step, as stored (`key` is `markKey(stageId, text)`). */
export const stepPhotosOf = (j: CaseJourney | undefined, key: string): StepPhotoRef[] => (parseJourney(j)?.photos?.[key] ?? []).map((x) => ({ id: x.id, role: ROLE_OF[x.r] }));

/** Replace the photos of one step. A photo belongs to one step: it leaves any other step it was linked to. At most 40 per step; no duplicates. */
export function setStepPhotos(j: CaseJourney | undefined, stageId: string, text: string, list: readonly StepPhotoRef[]): CaseJourney {
  const d = draft(j);
  const key = markKey(stageId, text);
  const seen = new Set<string>();
  const next: Array<{ id: string; r: 'b' | 'd' | 'a' }> = [];
  for (const x of list) {
    if (next.length >= STEP_PHOTOS_MAX) break;
    if (!x.id || x.id.length > PHOTO_ID_MAX || seen.has(x.id)) continue;
    seen.add(x.id);
    next.push({ id: x.id, r: CODE_OF[x.role] ?? 'd' });
  }
  const photos: NonNullable<CaseJourney['photos']> = {};
  for (const [k, v] of Object.entries(d.photos ?? {})) {
    if (k === key) continue;
    const kept = v.filter((x) => !seen.has(x.id));
    if (kept.length) photos[k] = kept;
  }
  if (next.length) photos[key] = next;
  if (Object.keys(photos).length) d.photos = photos;
  else delete d.photos;
  return d;
}

/** Link a photo to a step (it moves there if it was linked to another step; a photo already in the step only changes its role). */
export function addStepPhoto(j: CaseJourney | undefined, stageId: string, text: string, id: string, role: StepPhotoRole = 'during'): CaseJourney {
  const cur = stepPhotosOf(j, markKey(stageId, text));
  return setStepPhotos(j, stageId, text, [...cur.filter((x) => x.id !== id), { id, role }]);
}

/** Take a photo out of a step (the photo itself stays in the case). */
export function removeStepPhoto(j: CaseJourney | undefined, stageId: string, text: string, id: string): CaseJourney {
  return setStepPhotos(j, stageId, text, stepPhotosOf(j, markKey(stageId, text)).filter((x) => x.id !== id));
}

/** Change what a linked photo shows (before, during or after). Nothing happens when the photo is not in the step. */
export function setStepPhotoRole(j: CaseJourney | undefined, stageId: string, text: string, id: string, role: StepPhotoRole): CaseJourney {
  return setStepPhotos(j, stageId, text, stepPhotosOf(j, markKey(stageId, text)).map((x) => (x.id === id ? { id, role } : x)));
}

/** Take a photo off whatever step it is on (the step is not needed: a photo belongs to one step). */
export function unlinkPhoto(j: CaseJourney | undefined, id: string): CaseJourney {
  const d = draft(j);
  const photos: NonNullable<CaseJourney['photos']> = {};
  for (const [k, v] of Object.entries(d.photos ?? {})) {
    const kept = v.filter((x) => x.id !== id);
    if (kept.length) photos[k] = kept;
  }
  if (Object.keys(photos).length) d.photos = photos;
  else delete d.photos;
  return d;
}

/** Where a photo is linked now (the step's mark key and its role), or null. */
export function stepOfPhoto(j: CaseJourney | undefined, id: string): { key: string; role: StepPhotoRole } | null {
  for (const [key, list] of Object.entries(parseJourney(j)?.photos ?? {})) {
    const hit = list.find((x) => x.id === id);
    if (hit) return { key, role: ROLE_OF[hit.r] };
  }
  return null;
}

/**
 * The photos of the "Treatment-step photos" category that no step has claimed: what is left over in the case-wide bucket. `photos` is
 * every photo of the case (id and category).
 */
export function unlinkedBucketPhotos<T extends { id: string; category: string }>(c: Pick<CaseRecord, 'journey'>, photos: readonly T[]): T[] {
  const claimed = new Set(Object.values(parseJourney(c.journey)?.photos ?? {}).flatMap((v) => v.map((x) => x.id)));
  return photos.filter((p) => p.category === 'steps' && !claimed.has(p.id));
}

/** Does any step of the journey carry a photo? */
export const hasStepPhotos = (view: Pick<JourneyView, 'stages'>): boolean => view.stages.some((s) => s.photoCount > 0);

/* ------------------------------ teeth on steps ------------------------------ */

/** The teeth a step names, as stored (`key` is `markKey(stageId, text)`), in chart order. */
export const stepTeethOf = (j: CaseJourney | undefined, key: string): string[] => [...(parseJourney(j)?.teeth?.[key] ?? [])];

/**
 * Replace the teeth of one step. Only valid FDI numbers stay, each once, in chart order, at most 32; an empty list removes the entry. Teeth do not
 * move between steps: several steps may name the same tooth (that is the point: a tooth goes through several steps).
 */
export function setStepTeeth(j: CaseJourney | undefined, stageId: string, text: string, fdiList: readonly string[]): CaseJourney {
  const d = draft(j);
  const key = markKey(stageId, text);
  const list = cleanTeeth(fdiList);
  const teeth = { ...(d.teeth ?? {}) };
  if (list.length) teeth[key] = list;
  else delete teeth[key];
  if (Object.keys(teeth).length) d.teeth = teeth;
  else delete d.teeth;
  return d;
}

/** Does any step of the journey name a tooth? */
export const hasStepTeeth = (view: Pick<JourneyView, 'stages'>): boolean => view.stages.some((s) => s.teethSteps > 0);

/* ------------------------------ which problem a step is for ------------------------------ */

/** What the dentist said a step is for, as stored (`key` is `markKey(stageId, text)`): undefined = he said nothing, `[]` = "Not now". */
export const stepForOf = (j: CaseJourney | undefined, key: string): string[] | undefined => {
  const list = parseJourney(j)?.for?.[key];
  return list ? [...list] : undefined;
};

/**
 * Say which problems a step is for: point keys, or `['*']` for the whole treatment; `[]` is "Not now" (the step stays unlinked and is not asked about again); `null` takes what he said away
 * (the plan's own links, if any, read again). Keys are cleaned like on reading (each once, at most 12).
 */
export function setStepFor(j: CaseJourney | undefined, stageId: string, text: string, keys: readonly string[] | null): CaseJourney {
  const d = draft(j);
  const key = markKey(stageId, text);
  const links = { ...(d.for ?? {}) };
  const list = keys === null ? undefined : cleanFor(keys);
  if (list) links[key] = list;
  else delete links[key];
  if (Object.keys(links).length) d.for = links;
  else delete d.for;
  return d;
}

/** Add a problem to what a step is for (the whole treatment, if it was said, gives way to it). Nothing changes when the step already names it. */
export function addStepFor(j: CaseJourney | undefined, stageId: string, text: string, problem: string): CaseJourney {
  const cur = (stepForOf(j, markKey(stageId, text)) ?? []).filter((x) => x !== STEP_FOR_WHOLE);
  return setStepFor(j, stageId, text, cur.includes(problem) ? cur : [...cur, problem]);
}

/** "The whole treatment" is what a step is for. */
export const setStepForWhole = (j: CaseJourney | undefined, stageId: string, text: string): CaseJourney => setStepFor(j, stageId, text, [STEP_FOR_WHOLE]);

/** What the dentist said the care after a step is (`key` is `markKey(stageId, text)`): undefined = automatic (read from the step's words). */
export const stepCareOf = (j: CaseJourney | undefined, key: string): CareChoice | undefined => parseJourney(j)?.careKind?.[key];

/** Say what care follows a step (`null` = automatic again, which takes the entry away). */
export function setStepCare(j: CaseJourney | undefined, stageId: string, text: string, care: CareChoice | null): CaseJourney {
  const d = draft(j);
  const key = markKey(stageId, text);
  const all = { ...(d.careKind ?? {}) };
  if (care && isCareChoice(care)) all[key] = care;
  else delete all[key];
  if (Object.keys(all).length) d.careKind = all;
  else delete d.careKind;
  return d;
}

/** The switch "Show what each step is for" (the files and the patient page print it). Off removes the field. */
export function setShowFor(j: CaseJourney | undefined, on: boolean): CaseJourney {
  const d = draft(j);
  if (on) d.showFor = true;
  else delete d.showFor;
  return d;
}

/** Is "Show what each step is for" on? */
export const showsFor = (j: CaseJourney | undefined): boolean => parseJourney(j)?.showFor === true;

/** Every problem key some step names (the stored links, not the plan's own). */
export const forKeysOf = (j: CaseJourney | undefined): string[] => [...new Set(Object.values(parseJourney(j)?.for ?? {}).flat().filter((k) => k !== STEP_FOR_WHOLE))];

/**
 * A problem key that is no longer a row (its row split or joined) is replaced by the keys of the rows that hold its teeth, in every step that names it. `heirs` maps the old key to the new
 * keys. Returns the same journey object when nothing named an old key.
 */
export function replaceForKeys(j: CaseJourney | undefined, heirs: ReadonlyMap<string, readonly string[]>): CaseJourney | undefined {
  const d = parseJourney(j);
  if (!d?.for) return j;
  let changed = false;
  const links: NonNullable<CaseJourney['for']> = {};
  for (const [k, list] of Object.entries(d.for)) {
    if (!list.some((x) => heirs.has(x))) {
      links[k] = list;
      continue;
    }
    changed = true;
    links[k] = cleanFor(list.flatMap((x) => (heirs.has(x) ? [...heirs.get(x)!] : [x]))) ?? [];
  }
  if (!changed) return j;
  d.for = links;
  return d;
}

/* ------------------------------ the other doors ------------------------------ */

/**
 * "Change specialty": the case's own phases go (their chips are cleared by the caller), so the phase status and phase settings go too
 * (`p:` entries, and the display order). The stages the dentist ADDED belong to other specialties, not to the old one: they stay,
 * with their steps, status and owners, and so does the next visit.
 */
export function journeyForNewSpecialty(j: CaseJourney | undefined): CaseJourney | undefined {
  const d = parseJourney(j);
  if (!d) return undefined;
  const keep = (id: string) => !id.startsWith('p:');
  // The new specialty brings its own phases, which come first; the added stages keep their relative order (they are listed in `added`).
  delete d.order;
  // A phase removed from the old specialty is not a phase of the new one.
  delete d.hidden;
  if (d.stages) d.stages = Object.fromEntries(Object.entries(d.stages).filter(([id]) => keep(id)));
  if (d.stages && !Object.keys(d.stages).length) delete d.stages;
  if (d.marks) d.marks = Object.fromEntries(Object.entries(d.marks).filter(([k]) => keep(k)));
  if (d.marks && !Object.keys(d.marks).length) delete d.marks;
  if (d.photos) d.photos = Object.fromEntries(Object.entries(d.photos).filter(([k]) => keep(k)));
  if (d.photos && !Object.keys(d.photos).length) delete d.photos;
  if (d.teeth) d.teeth = Object.fromEntries(Object.entries(d.teeth).filter(([k]) => keep(k)));
  if (d.teeth && !Object.keys(d.teeth).length) delete d.teeth;
  if (d.for) d.for = Object.fromEntries(Object.entries(d.for).filter(([k]) => keep(k)));
  if (d.for && !Object.keys(d.for).length) delete d.for;
  if (d.careKind) d.careKind = Object.fromEntries(Object.entries(d.careKind).filter(([k]) => keep(k)));
  if (d.careKind && !Object.keys(d.careKind).length) delete d.careKind;
  return isEmptyJourney(d) ? undefined : d;
}

/**
 * A copy of a case (a plain duplicate or "use as template") is a NEW case: nothing has happened in it yet. It keeps the plan (the added
 * stages with their steps, the order, owners and notes), and loses what describes the real patient's progress: every status and date,
 * and the next visit. One rule for both doors, because the journey holds no patient identity (names and photos are handled by the copy).
 */
export function journeyForCopy(j: CaseJourney | undefined): CaseJourney | undefined {
  const d = parseJourney(j);
  if (!d) return undefined;
  delete d.marks;
  delete d.nextVisit;
  // The photo ids belong to the original case: a copy that copies the photos links its own ones again (`remapStepPhotos`); a template has none.
  delete d.photos;
  // The teeth of a step are kept: they are the clinical vocabulary of the step (which teeth it is about), and a copy keeps the tooth charts they point at
  // (the case's `widgets` are copied whole, for a template too). Only progress (status, dates) is the real patient's.
  // The colleague was told about the OLD case: in the copy the stage names the same colleague, who has not been told about this one.
  if (d.stages) for (const s of Object.values(d.stages)) if (s.specialist) delete s.specialist.notifiedAt;
  return isEmptyJourney(d) ? undefined : d;
}

/**
 * The step photo links of `src`, pointing at the copies of the photos (`idMap`: old id to new id), added to `j`. A link to a photo that was
 * not copied is dropped. Used by "Duplicate", which copies the photos with new ids; "Use as template" copies none and keeps no links.
 */
export function remapStepPhotos(j: CaseJourney | undefined, src: CaseJourney | undefined, idMap: ReadonlyMap<string, string>): CaseJourney | undefined {
  const photos = parseJourney(src)?.photos;
  if (!photos) return parseJourney(j);
  const d = draft(j);
  const out: NonNullable<CaseJourney['photos']> = {};
  for (const [k, v] of Object.entries(photos)) {
    const list = v.flatMap((x) => (idMap.has(x.id) ? [{ id: idMap.get(x.id)!, r: x.r }] : []));
    if (list.length) out[k] = list;
  }
  if (Object.keys(out).length) d.photos = out;
  else delete d.photos;
  return isEmptyJourney(d) ? undefined : d;
}

/* ------------------------------ dates ------------------------------ */

const pad = (n: number) => String(n).padStart(2, '0');
/** A moment as the YYYY-MM-DD an `<input type="date">` uses, in the device's own calendar day. */
export const toDateInput = (ms: number): string => {
  // A moment that is not real (0, NaN) gives an empty box, never 1970-01-01.
  if (!isRealTime(ms)) return '';
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
/** A YYYY-MM-DD as a moment (noon that day, so no time zone can move it to another day); null when it is not a real date. */
export function fromDateInput(s: string): number | null {
  const m = DATE_RE.test(s) ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(s) : null;
  if (!m) return null;
  const [y, mo, da] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const d = new Date(y, mo - 1, da, 12);
  return d.getFullYear() === y && d.getMonth() === mo - 1 && d.getDate() === da ? d.getTime() : null;
}

/** The case has steps in a stage the dentist ADDED (the phases' own chips are in `c.steps`). The editor's "steps" step counts as filled in with either. */
export function hasAddedSteps(c: Pick<CaseRecord, 'journey'>): boolean {
  return !!parseJourney(c.journey)?.added?.some((a) => a.steps.length > 0);
}
