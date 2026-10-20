import type { CaseRecord, CaseVisit, PhotoPhase, PhotoRecord } from '@/domain/types';

/**
 * Start, during or final: where a photo sits in the treatment, and the visit of a "during" photo. Pure rules, no database and no clock of their own (the time is passed in),
 * so every one of them can be tested on its own.
 *
 * Clues, strongest first: the category the photo was put in (a "During treatment" or "Final result" category says it), the camera's date against the day the case began, the days
 * steps were ticked, the next visit and the finish. Photos with no clue are NOT guessed: they stay unplaced and the Photos step asks once (see `WhenBar`).
 * A visit is simply a day: photos taken (or added) on one day are one visit, whose id is `d:YYYY-MM-DD`, the same on every device of the dentist, so two devices that place photos of
 * one day agree without talking. A visit made by hand ("New visit...") has a random id and an entry in `CaseRecord.visits`, which also holds the name a visit was given.
 */

export const DAY_MS = 86_400_000;

const two = (n: number): string => String(n).padStart(2, '0');

/** The calendar day of a time on this device's clock, `YYYY-MM-DD`. */
export function dayKey(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

/** Midnight (this device's clock) at the start of a `YYYY-MM-DD` day, in ms. */
export function dayStart(key: string): number {
  const [y, m, d] = key.split('-').map(Number) as [number, number, number];
  return new Date(y, m - 1, d).getTime();
}

/** The day `n` days after (or before, when negative) a `YYYY-MM-DD` day. */
export function addDays(key: string, n: number): string {
  const [y, m, d] = key.split('-').map(Number) as [number, number, number];
  return dayKey(new Date(y, m - 1, d + n).getTime());
}

/** The automatic id of the visit of one day. */
export const visitIdOfDay = (key: string): string => `d:${key}`;
/** The day an automatic visit id stands for, or null for a visit made by hand. */
export const dayOfVisitId = (id: string): string | null => (/^d:\d{4}-\d{2}-\d{2}$/.test(id) ? id.slice(2) : null);

/** What the rules need to know about the case. */
export interface PlaceContext {
  /** The day the case began (`YYYY-MM-DD`). */
  startDay: string;
  /** The last day a step was ticked, once the whole treatment is done: photos on or after that day are final records. Null = no such day. */
  finalFrom: string | null;
  /** The treatment is over (the case is marked finished, or every step is ticked) but no tick day says when: the last day of the photos is the final records. */
  finished: boolean;
  /** The next visit (`YYYY-MM-DD`), or null. A photo of that day or later is a visit, never the start records. */
  nextVisit: string | null;
}

/** The days steps were ticked and the name of the first step ticked on each (from the journey's `done` marks). */
export interface TickDay {
  day: string;
  text: string;
}

interface JourneyBits {
  /** Every step is ticked or skipped (and there is at least one). */
  complete?: boolean;
}

/**
 * The context of a case. `journey.complete` comes from the journey view (the caller has the specialty); without it only the case's own status says it is finished.
 * The tick days come from the journey's marks (`at` of each done step).
 */
export function placeContextOf(c: Pick<CaseRecord, 'createdAt' | 'status' | 'journey'>, journey: JourneyBits = {}): PlaceContext {
  const ticks = Object.values(c.journey?.marks ?? {})
    .filter((m) => m && m.s === 'done' && typeof m.at === 'number')
    .map((m) => dayKey(m.at!))
    .sort();
  const finished = c.status === 'completed' || journey.complete === true;
  return {
    startDay: dayKey(c.createdAt),
    finalFrom: finished && ticks.length ? ticks[ticks.length - 1]! : null,
    finished,
    nextVisit: c.journey?.nextVisit && /^\d{4}-\d{2}-\d{2}$/.test(c.journey.nextVisit) ? c.journey.nextVisit : null,
  };
}

/** Where a photo sits. A 'd' place always names its visit. */
export type Place = { phase: 's' } | { phase: 'f' } | { phase: 'd'; visit: string };

export const placeOf = (p: Pick<PhotoRecord, 'phase' | 'visit' | 'takenAt' | 'createdAt'>): Place | null => {
  if (p.phase === 's') return { phase: 's' };
  if (p.phase === 'f') return { phase: 'f' };
  if (p.phase === 'd') return { phase: 'd', visit: visitIdOf(p) };
  return null;
};

/** The visit a photo belongs to: its own, else the visit of the day it was taken (or, without a date, added). */
export const visitIdOf = (p: Pick<PhotoRecord, 'visit' | 'takenAt' | 'createdAt'>): string => p.visit || visitIdOfDay(dayKey(p.takenAt ?? p.createdAt));

/** What the category of a photo says about its phase: during treatment, a treatment-step photo, a final result, a diagnosis photo. Anything else says nothing. */
export function phaseOfKind(kind: string | undefined): PhotoPhase | null {
  if (kind === 'during' || kind === 'steps') return 'd';
  if (kind === 'final') return 'f';
  if (kind === 'diagnosis') return 's';
  return null;
}

/** One photo of a batch that is being placed. `kind` is its category's kind. */
export interface BatchPhoto {
  id: string;
  takenAt: number | null;
  kind?: string;
}

/**
 * The rule that places the photos of a batch that is being added to a case. `existing` are the camera dates of the photos the case already holds (the first photos of a case are its
 * start records, whenever the case was made). `batchDates` are the camera dates of the whole batch (the first and last day of the batch matter to every photo in it). `now` is the time of adding
 * (the only date a category that says "during" can use when the camera gave none). The answer for a photo with no clue is null: it stays unplaced.
 */
export function placer(batchDates: ReadonlyArray<number | null>, existing: readonly number[], ctx: PlaceContext, now: number): (b: BatchPhoto) => Place | null {
  const dated = [...batchDates, ...existing].filter((x): x is number => typeof x === 'number');
  const firstDay = dated.length ? dayKey(Math.min(...dated)) : ctx.startDay;
  const lastDay = dated.length ? dayKey(Math.max(...dated)) : ctx.startDay;
  // The start of the treatment: when the case began, or earlier when its photos are older than the case; the first photos ever added to a case are its start whatever its own date says.
  const anchor = !existing.length ? firstDay : firstDay < ctx.startDay ? firstDay : ctx.startDay;
  const startUntil = addDays(anchor, 1);
  const finalFrom = ctx.finalFrom ?? (ctx.finished && lastDay > startUntil ? lastDay : null);
  return (b) => {
    const byKind = phaseOfKind(b.kind);
    if (byKind === 'f') return { phase: 'f' };
    if (b.takenAt === null) {
      if (byKind === 'd') return { phase: 'd', visit: visitIdOfDay(dayKey(now)) };
      if (byKind === 's') return { phase: 's' };
      return null; // no clue: unplaced
    }
    const day = dayKey(b.takenAt);
    if (finalFrom && day >= finalFrom) return { phase: 'f' };
    if (byKind === 'd' || day > startUntil || (ctx.nextVisit !== null && day >= ctx.nextVisit)) return { phase: 'd', visit: visitIdOfDay(day) };
    return { phase: 's' };
  };
}

/** `placer` for a whole batch at once: the photos that have a place, by id. */
export function placeBatch(batch: readonly BatchPhoto[], existing: readonly number[], ctx: PlaceContext, now: number): Map<string, Place> {
  const place = placer(batch.map((b) => b.takenAt), existing, ctx, now);
  const out = new Map<string, Place>();
  for (const b of batch) {
    const at = place(b);
    if (at) out.set(b.id, at);
  }
  return out;
}

/* ------------------------------ the album ------------------------------ */

/** One visit as the album shows it. */
export interface VisitInfo {
  id: string;
  /** The day of the visit, as midnight (ms). */
  date: number;
  /** The name the dentist gave it, or the step ticked that day; '' = just "Visit N". */
  label: string;
  /** Its number: the start records are visit 1, so the first "during" visit is 2. */
  n: number;
  count: number;
}

/** A photo that takes part in the phases: not a made before/after picture (it follows the two it is made of) and not one the dentist set aside. */
export const takesPart = (p: Pick<PhotoRecord, 'composite' | 'category'>): boolean => !p.composite && p.category !== 'unused';

/** The "during" visits of a case, in time order, each with its photos counted. `stepNames` maps a day (`YYYY-MM-DD`) to the step ticked that day (the default name of a visit). */
export function visitsOf(c: Pick<CaseRecord, 'visits'>, photos: readonly PhotoRecord[], stepNames?: ReadonlyMap<string, string>): VisitInfo[] {
  const own = new Map((c.visits ?? []).map((v) => [v.id, v]));
  const byId = new Map<string, PhotoRecord[]>();
  for (const p of photos) {
    if (!takesPart(p) || p.phase !== 'd') continue;
    const id = visitIdOf(p);
    byId.set(id, [...(byId.get(id) ?? []), p]);
  }
  const list = [...byId.entries()].map(([id, ps]) => {
    const v = own.get(id);
    const day = dayOfVisitId(id);
    const times = ps.map((p) => p.takenAt ?? p.createdAt);
    const date = v?.date ?? (day ? dayStart(day) : dayStart(dayKey(Math.min(...times))));
    return { id, date, label: v?.label || stepNames?.get(dayKey(date)) || '', count: ps.length };
  });
  list.sort((a, b) => a.date - b.date || (a.id < b.id ? -1 : 1));
  return list.map((v, i) => ({ ...v, n: i + 2 }));
}

/** A box of the "By visit" view. */
export interface AlbumBox {
  key: string;
  /** 's' start, 'd' a visit, 'f' final, 'u' not placed yet. */
  kind: 's' | 'd' | 'f' | 'u';
  visit?: VisitInfo;
  /** The day it stands for (ms), when its photos have a date. */
  date: number | null;
  photos: PhotoRecord[];
}

const byOrder = (a: PhotoRecord, b: PhotoRecord): number => a.order - b.order;

/** The boxes of the album in the order of the treatment: start, each visit in time order, final, and last the photos not placed yet. Empty boxes are left out. */
export function albumBoxes(c: Pick<CaseRecord, 'visits'>, photos: readonly PhotoRecord[], stepNames?: ReadonlyMap<string, string>): AlbumBox[] {
  const usable = photos.filter(takesPart);
  const dateOf = (ps: PhotoRecord[], pick: (xs: number[]) => number): number | null => {
    const ts = ps.map((p) => p.takenAt).filter((x): x is number => typeof x === 'number');
    return ts.length ? dayStart(dayKey(pick(ts))) : null;
  };
  const boxes: AlbumBox[] = [];
  const start = usable.filter((p) => p.phase === 's').sort(byOrder);
  if (start.length) boxes.push({ key: 's', kind: 's', date: dateOf(start, (xs) => Math.min(...xs)), photos: start });
  for (const v of visitsOf(c, photos, stepNames)) {
    boxes.push({ key: v.id, kind: 'd', visit: v, date: v.date, photos: usable.filter((p) => p.phase === 'd' && visitIdOf(p) === v.id).sort(byOrder) });
  }
  const final = usable.filter((p) => p.phase === 'f').sort(byOrder);
  if (final.length) boxes.push({ key: 'f', kind: 'f', date: dateOf(final, (xs) => Math.max(...xs)), photos: final });
  const loose = usable.filter((p) => !p.phase).sort(byOrder);
  if (loose.length) boxes.push({ key: 'u', kind: 'u', date: null, photos: loose });
  return boxes;
}

/** The photos that wait for an answer to "When were these taken?": not placed yet, taking part, and not already put off by the dentist (`later`). */
export function unplacedPhotos(photos: readonly PhotoRecord[], later: ReadonlySet<string> = new Set()): PhotoRecord[] {
  return photos.filter((p) => takesPart(p) && !p.phase && !later.has(p.id)).sort(byOrder);
}

/** A visit made by hand: a random id, no name (it is "Visit N"), dated the day of its first photo (else today). */
export function newVisit(id: string, takenAt: number | null | undefined, now: number): CaseVisit {
  return { id: `v:${id}`, label: '', date: dayStart(dayKey(takenAt ?? now)) };
}

/** The visits two copies of a case know, merged by id: the first copy's entry wins for an id both have (what is only in the other copy comes in). */
export function mergeVisits(a: readonly CaseVisit[] | undefined, b: readonly CaseVisit[] | undefined): CaseVisit[] | undefined {
  const out = [...(a ?? [])];
  const seen = new Set(out.map((v) => v.id));
  for (const v of b ?? []) if (!seen.has(v.id)) out.push({ ...v });
  return out.length ? out : undefined;
}

/** A `visits` value from a file or another device, read tolerantly: only well-formed entries stay, at most 60, one per id. */
export function parseVisits(raw: unknown): CaseVisit[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const seen = new Set<string>();
  const out: CaseVisit[] = [];
  for (const v of raw) {
    if (!v || typeof v !== 'object') continue;
    const { id, label, date } = v as Record<string, unknown>;
    if (typeof id !== 'string' || !id || id.length > 40 || seen.has(id) || typeof date !== 'number' || !Number.isFinite(date)) continue;
    seen.add(id);
    out.push({ id, label: typeof label === 'string' ? label.slice(0, 60) : '', date });
    if (out.length >= 60) break;
  }
  return out.length ? out : undefined;
}

/** A photo's `phase` / `visit` / `takenAt` from a file or another device, read tolerantly (anything unusable is dropped, the photo is then simply "not placed"). */
export function cleanPlaceFields(p: Record<string, unknown>): void {
  if (p.phase !== 's' && p.phase !== 'd' && p.phase !== 'f') delete p.phase;
  if (typeof p.visit !== 'string' || !p.visit || p.visit.length > 40 || p.phase !== 'd') delete p.visit;
  if (typeof p.takenAt !== 'number' || !Number.isFinite(p.takenAt)) delete p.takenAt;
}
