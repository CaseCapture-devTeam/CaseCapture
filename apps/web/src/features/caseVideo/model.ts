import type { CaseVideoCharge, CaseVideoStudio } from '@/domain/types';

/**
 * What a case remembers about its VIDEO charge (the film made on the device costs one case, once per case; the dentist's first video is free). Only that it was
 * paid, never money. Tolerant like every reader of a case from a backup or another device: it never throws, and nothing readable is "no memory", which is safe
 * (the server answers "already charged"). The same shape is used for the charge for removing the CaseCapture line (`videoCleanCharge`).
 */
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isTime = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;

export function parseCaseVideoCharge(raw: unknown): CaseVideoCharge | undefined {
  if (!isObj(raw) || !isTime(raw.chargedAt)) return undefined;
  return { chargedAt: raw.chargedAt };
}

/** Two copies of the memory: it is never lost, and the later confirmation wins. */
export function mergeVideoCharge(existing: CaseVideoCharge | undefined, incoming: CaseVideoCharge | undefined): CaseVideoCharge | undefined {
  if (!incoming?.chargedAt) return existing?.chargedAt ? existing : incoming;
  if (!existing?.chargedAt) return incoming;
  return incoming.chargedAt >= existing.chargedAt ? incoming : existing;
}

// ----------------------------------------------------------------------------------------------------------------- the studio's choices

/** The words of each choice (kept here as plain lists so this file stays light: the case merge and the backup reader import it). */
export const STUDIO_FORMATS = ['story', 'square', 'wide'] as const;
export const STUDIO_STYLES = ['clean', 'bold', 'elegant', 'warm', 'words', 'journey', 'phone', 'documentary'] as const;
export const STUDIO_LENGTHS = ['short', 'full', 'story'] as const;
export const STUDIO_MOODS = ['calm', 'uplifting', 'cinematic', 'energetic', 'none'] as const;

/** Limits that keep a damaged or hostile value small: a case never carries more than this for its video. */
export const STUDIO_MAX_IDS = 1200;
export const STUDIO_MAX_TEXTS = 150;
export const STUDIO_ID_MAX = 80;
export const STUDIO_TEXT_MAX = 160;

const pick = <T extends string>(list: readonly T[], v: unknown): T | undefined => (typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T) : undefined);
const isId = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= STUDIO_ID_MAX;
const idList = (v: unknown): string[] | undefined => {
  if (!Array.isArray(v)) return undefined;
  const out = [...new Set(v.filter(isId))].slice(0, STUDIO_MAX_IDS);
  return out.length ? out : undefined;
};

/** The studio's edits as stored, read tolerantly: anything that is not the right shape is dropped, and what is kept is bounded. */
function parseEdits(raw: unknown): CaseVideoStudio['edits'] | undefined {
  if (!isObj(raw)) return undefined;
  const out: NonNullable<CaseVideoStudio['edits']> = {};
  const off = idList(raw.off);
  const on = idList(raw.on);
  if (off) out.off = off;
  if (on) out.on = on;
  if (isObj(raw.text)) {
    const text: Record<string, string> = {};
    for (const [k, v] of Object.entries(raw.text).slice(0, STUDIO_MAX_TEXTS)) {
      if (isId(k) && typeof v === 'string' && v.trim()) text[k] = v.replace(/\s+/g, ' ').trim().slice(0, STUDIO_TEXT_MAX);
    }
    if (Object.keys(text).length) out.text = text;
  }
  if (isObj(raw.photoOrder)) {
    const order: Record<string, string[]> = {};
    for (const [k, v] of Object.entries(raw.photoOrder).slice(0, STUDIO_MAX_TEXTS)) {
      const list = idList(v);
      if (isId(k) && list) order[k] = list;
    }
    if (Object.keys(order).length) out.photoOrder = order;
  }
  if (raw.cover === null) out.cover = null;
  else if (isId(raw.cover)) out.cover = raw.cover;
  if (isObj(raw.wipe)) {
    const wipe: { before?: string; after?: string } = {};
    if (isId(raw.wipe.before)) wipe.before = raw.wipe.before;
    if (isId(raw.wipe.after)) wipe.after = raw.wipe.after;
    if (wipe.before || wipe.after) out.wipe = wipe;
  }
  return Object.keys(out).length ? out : undefined;
}

/**
 * What the case remembers about its video studio choices. Tolerant like every reader of a case from a backup or another device: it never throws, a value it cannot
 * read is dropped on its own, and nothing readable is "no memory" (the studio then starts from its defaults).
 */
export function parseCaseVideoStudio(raw: unknown): CaseVideoStudio | undefined {
  if (!isObj(raw) || !isTime(raw.at)) return undefined;
  const out: CaseVideoStudio = { at: raw.at };
  const format = pick(STUDIO_FORMATS, raw.format);
  const style = pick(STUDIO_STYLES, raw.style);
  const length = pick(STUDIO_LENGTHS, raw.length);
  const mood = pick(STUDIO_MOODS, raw.mood);
  if (format) out.format = format;
  if (style) out.style = style;
  if (length) out.length = length;
  if (mood) out.mood = mood;
  if (typeof raw.brandLine === 'boolean') out.brandLine = raw.brandLine;
  if (typeof raw.characters === 'boolean') out.characters = raw.characters;
  const edits = parseEdits(raw.edits);
  if (edits) out.edits = edits;
  return out;
}

/** Two copies of the choices (two devices): the one changed later wins whole, and on a tie the incoming one. */
export function mergeVideoStudio(existing: CaseVideoStudio | undefined, incoming: CaseVideoStudio | undefined): CaseVideoStudio | undefined {
  if (!incoming) return existing;
  if (!existing) return incoming;
  return incoming.at >= existing.at ? incoming : existing;
}
