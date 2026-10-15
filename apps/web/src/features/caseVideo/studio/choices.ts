import type { CaseVideoStudio } from '@/domain/types';
import { parseCaseVideoStudio } from '../model';

/**
 * The studio's choices as the studio holds them (always complete) and the small pure steps that change them. The case keeps them as `CaseVideoStudio` (only what
 * differs from the defaults, tolerant when read back); `choicesOf` and `studioOf` are the two ways across. No browser, no storyboard: the ids are the ones
 * `outline()` hands out, and an id that no longer exists in the film is simply ignored when the film is made.
 */

export type Edits = NonNullable<CaseVideoStudio['edits']>;

export interface StudioChoices {
  format: NonNullable<CaseVideoStudio['format']>;
  style: NonNullable<CaseVideoStudio['style']>;
  length: NonNullable<CaseVideoStudio['length']>;
  mood: NonNullable<CaseVideoStudio['mood']>;
  /** "Made with CaseCapture" on the closing card. On unless the dentist switched it off (which costs a case, once per case). */
  brandLine: boolean;
  /** The animated dentist and patient open and close the film. Off unless the dentist switches it on. */
  characters: boolean;
  edits: Edits;
}

export const DEFAULT_CHOICES: StudioChoices = { format: 'story', style: 'clean', length: 'short', mood: 'calm', brandLine: true, characters: false, edits: {} };

/** The choices a case remembers, filled in with the defaults. A damaged or missing memory is the defaults. */
export function choicesOf(raw: unknown): StudioChoices {
  const s = parseCaseVideoStudio(raw);
  return {
    format: s?.format ?? DEFAULT_CHOICES.format,
    style: s?.style ?? DEFAULT_CHOICES.style,
    length: s?.length ?? DEFAULT_CHOICES.length,
    mood: s?.mood ?? DEFAULT_CHOICES.mood,
    brandLine: s?.brandLine ?? true,
    characters: s?.characters ?? false,
    edits: s?.edits ? structuredClone(s.edits) : {},
  };
}

/** What the case keeps: the choices and when they were made. */
export function studioOf(c: StudioChoices, at: number): CaseVideoStudio {
  const out: CaseVideoStudio = { at, format: c.format, style: c.style, length: c.length, mood: c.mood, brandLine: c.brandLine };
  if (c.characters) out.characters = true;
  const e = pruneEdits(c.edits);
  if (e) out.edits = e;
  return out;
}

/** The choices are the same (the memory needs no new save). */
export const sameChoices = (a: StudioChoices, b: StudioChoices): boolean => JSON.stringify(studioOf(a, 0)) === JSON.stringify(studioOf(b, 0));

function pruneEdits(e: Edits): Edits | undefined {
  const out: Edits = {};
  if (e.off?.length) out.off = [...e.off];
  if (e.on?.length) out.on = [...e.on];
  if (e.text && Object.keys(e.text).length) out.text = { ...e.text };
  if (e.photoOrder && Object.keys(e.photoOrder).length) out.photoOrder = { ...e.photoOrder };
  if (e.cover !== undefined) out.cover = e.cover;
  if (e.wipe && (e.wipe.before || e.wipe.after)) out.wipe = { ...e.wipe };
  return Object.keys(out).length ? out : undefined;
}

const without = (list: readonly string[] | undefined, id: string): string[] => (list ?? []).filter((x) => x !== id);

/** Switch a scene, a line, a row or a picture on or off. An id is never in both lists. */
export function setFlag(e: Edits, id: string, on: boolean): Edits {
  return on ? { ...e, off: without(e.off, id), on: [...without(e.on, id), id] } : { ...e, on: without(e.on, id), off: [...without(e.off, id), id] };
}

/** The dentist's own words for a line or a row; null puts the original words back. */
export function setText(e: Edits, id: string, text: string | null): Edits {
  const next = { ...(e.text ?? {}) };
  if (text === null) delete next[id];
  else next[id] = text;
  return { ...e, text: next };
}

/** The pictures of a scene or a row in a new order (the ids of the pictures, all of them). */
export function setPhotoOrder(e: Edits, ownerId: string, order: readonly string[]): Edits {
  return { ...e, photoOrder: { ...(e.photoOrder ?? {}), [ownerId]: [...order] } };
}

/** The cover of the opening: a case photo, or null for none. */
export function setCover(e: Edits, photoId: string | null): Edits {
  return { ...e, cover: photoId };
}

/** One side of the before / after reveal. */
export function setWipe(e: Edits, side: 'before' | 'after', photoId: string): Edits {
  return { ...e, wipe: { ...(e.wipe ?? {}), [side]: photoId } };
}

/** Everything the dentist changed in the lines and pictures (the shape, the look, the music and the length stay). */
export const clearEdits = (): Edits => ({});

/** How many things the dentist changed (shown beside "Start again"). */
export function editCount(e: Edits): number {
  return (e.off?.length ?? 0) + (e.on?.length ?? 0) + Object.keys(e.text ?? {}).length + Object.keys(e.photoOrder ?? {}).length + (e.cover !== undefined ? 1 : 0) + (e.wipe?.before ? 1 : 0) + (e.wipe?.after ? 1 : 0);
}
