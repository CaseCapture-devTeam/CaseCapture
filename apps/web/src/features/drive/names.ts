import type { CaseDisplay } from './provider';

/**
 * Names in the dentist's Google Drive. Pure functions (no Drive, no database): the patient's folder, the pictures inside it and the
 * exported files all get their readable names from here, so a rename on the device and the tidy-up of an old Drive agree.
 *
 * Every name the app applies is also written on the file as a short tag (`nameTag`) of the name it applied. A name the dentist
 * changes by hand is left alone until the thing it names (the patient, the picture's place or kind) changes, i.e. until the tag
 * of the name WE would apply differs from the tag we last applied.
 */

/** Characters Drive names are better without, and control characters: each becomes a space. */
const UNSAFE = '\\/:*?"<>|';
export const tidyName = (s: string, max: number): string => {
  const cleaned = [...s]
    .map((ch) => (ch.codePointAt(0)! < 32 || UNSAFE.includes(ch) ? ' ' : ch))
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
  // Counted in characters (code points), never in UTF-16 units: an emoji or a rare letter is not cut in half.
  return [...cleaned].slice(0, max).join('').trim();
};

/** A short tag of a name (FNV-1a), small enough for an `appProperties` value (limited to 124 BYTES per key and value). Exact: "ali" and "Ali" differ, so a change of letter case is a rename. */
export function nameTag(name: string): string {
  let h = 0x811c9dc5;
  for (const ch of name.trim()) {
    h ^= ch.codePointAt(0)!;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/** A specialty id as written on its folder (a long custom id is shortened to a tag so the property stays small: the limit is in BYTES). */
export const specialtyTag = (id: string): string => {
  const bytes = new TextEncoder().encode(id).length;
  return bytes <= 60 ? id : `h${nameTag(id)}${bytes}`;
};

/** The case folder's name (and the exported files' base name): the patient's name, tidied; "Unnamed case a1b2c3" when there is none yet. */
export function caseFolderBase(c: { id: string; patient: { name?: string | null } }): string {
  const name = tidyName(c.patient.name ?? '', 80);
  return name || `Unnamed case ${c.id.slice(0, 6)}`;
}

/** "Ali Hassan" + "pptx" -> "Ali Hassan.pptx". */
export const exportFileName = (base: string, ext: string): string => `${base}.${ext.replace(/^\./, '')}`;

/** The extension of a file name without the dot ("Ali_CaseCapture.pptx" -> "pptx"), or the fallback. */
export function extensionOf(fileName: string, fallback: string): string {
  const dot = fileName.lastIndexOf('.');
  const ext = dot > 0 ? fileName.slice(dot + 1) : '';
  return /^[A-Za-z0-9]{1,8}$/.test(ext) ? ext.toLowerCase() : fallback;
}

/** "Name" -> "Name (2)", "Name (3)"…: a stable suffix for two cases with the same name in one specialty folder. */
export const suffixed = (base: string, n: number): string => (n <= 1 ? base : `${base} (${n})`);

/** Is this the old plain "machine" name a file had before the readable names ("<photo id>.jpg")? */
export const looksMachineNamed = (fileName: string, photoId: string): boolean => fileName === photoId || fileName.startsWith(`${photoId}.`);

/* ------------------------------ pictures ------------------------------ */

export interface PhotoNameSource {
  id: string;
  name: string;
  category: string;
  order: number;
  createdAt?: number;
  composite?: unknown;
}

/** Names a camera or phone gives ("IMG_1234.JPG", "DSC00042", "PXL_2026…", "Screenshot 2026…"), a bare number, or a hex id: not worth keeping. */
const CAMERA = /^(img|dsc|dscn|dscf|pxl|mvimg|photo|image|pic|picture|screenshot|screen ?shot|scan|snap|wp|cam|capture|p|vid)[^\p{L}\p{N}]*\d/iu;

/** The photo's own file name, when it says something ("Smile before.jpg"); null for camera-style names. */
export function meaningfulOwnName(fileName: string): string | null {
  const dot = fileName.lastIndexOf('.');
  const base = tidyName(dot > 0 ? fileName.slice(0, dot) : fileName, 60);
  const letters = [...base].filter((ch) => /\p{L}/u.test(ch)).length;
  if (letters < 3) return null;
  if (CAMERA.test(base) || /^[0-9a-f-]{8,}$/i.test(base)) return null;
  const digits = [...base].filter((ch) => /\p{N}/u.test(ch)).length;
  if (digits > letters) return null;
  return base;
}

/** A category id the specialty no longer lists, made readable ("weird_cat" -> "Weird cat"). */
const prettyId = (id: string): string => {
  const t = tidyName(id.replace(/[_-]+/g, ' '), 40);
  return t ? t[0]!.toUpperCase() + t.slice(1) : '';
};

/**
 * "01 Frontal smile": a 2-digit position, then a readable label (the photo's own name when it means something, else its category's
 * label; a before/after picture says so). A second picture with the same label gets " 2", a third " 3"… Returns photo id -> name
 * (no extension).
 */
export function photoFileNames(photos: readonly PhotoNameSource[], categoryLabels: ReadonlyMap<string, string> | Record<string, string>): Map<string, string> {
  const labelOf = (id: string): string | undefined => (categoryLabels instanceof Map ? categoryLabels.get(id) : (categoryLabels as Record<string, string>)[id]);
  const sorted = [...photos].sort((a, b) => a.order - b.order || (a.createdAt ?? 0) - (b.createdAt ?? 0) || (a.id < b.id ? -1 : 1));
  const seen = new Map<string, number>();
  const out = new Map<string, string>();
  sorted.forEach((p, i) => {
    const raw = p.composite ? 'Before and after' : (meaningfulOwnName(p.name) ?? tidyName(labelOf(p.category) ?? '', 60)) || prettyId(p.category) || 'Photo';
    const label = tidyName(raw, 60) || 'Photo';
    const key = label.toLowerCase();
    const n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    out.set(p.id, `${String(i + 1).padStart(2, '0')} ${n > 1 ? `${label} ${n}` : label}`);
  });
  return out;
}

/* ------------------------------ what the provider is told about a case ------------------------------ */

/** Plain data for `CaseDisplay.photoNames` (a record, so it can travel anywhere). */
export const photoNamesRecord = (m: Map<string, string>): Record<string, string> => Object.fromEntries(m);

export type { CaseDisplay };
