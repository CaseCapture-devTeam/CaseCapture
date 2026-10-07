import {
  CONTENT_SPECIALTY_ID_RE,
  newSpecialtyContent,
  type ContentAccess,
  type ContentDiffSummary,
  type ContentDoc,
  type ExportAccessKind,
  type ExportDefaults,
  type SpecialtyContent,
} from '@casecapture/shared';
import { moveItem } from './chips';

/**
 * Pure edits of a content document (every function returns a new document and never changes its input), plus the small
 * questions the screens ask about it. The editor store applies these; the tests call them directly.
 */

/** Specialties in the order dentists see them; any that the order list forgot come last (so nothing is ever hidden). */
export function orderedSpecialties(doc: Pick<ContentDoc, 'specialties'>): SpecialtyContent[] {
  const { order, items } = doc.specialties;
  const listed = order.map((id) => items[id]).filter((s): s is SpecialtyContent => !!s);
  const rest = Object.values(items).filter((s) => !order.includes(s.id));
  return [...listed, ...rest];
}

export const enabledCount = (doc: Pick<ContentDoc, 'specialties'>): number => Object.values(doc.specialties.items).filter((s) => s.enabled).length;

/** The last enabled specialty cannot be switched off or deleted (the app needs at least one to offer). */
export const isLastEnabled = (doc: Pick<ContentDoc, 'specialties'>, id: string): boolean => {
  const sp = doc.specialties.items[id];
  return !!sp && sp.enabled && enabledCount(doc) <= 1;
};

export function updateSpecialty(doc: ContentDoc, id: string, fn: (sp: SpecialtyContent) => SpecialtyContent): ContentDoc {
  const sp = doc.specialties.items[id];
  if (!sp) return doc;
  const next = fn(sp);
  if (next === sp) return doc;
  return { ...doc, specialties: { ...doc.specialties, items: { ...doc.specialties.items, [id]: next } } };
}

export function moveSpecialty(doc: ContentDoc, id: string, dir: -1 | 1): ContentDoc {
  // Work on the complete visible order (so a specialty the order forgot is not lost by a move).
  const full = orderedSpecialties(doc).map((s) => s.id);
  const from = full.indexOf(id);
  if (from < 0) return doc;
  return { ...doc, specialties: { ...doc.specialties, order: moveItem(full, from, dir) } };
}

export function addSpecialty(doc: ContentDoc, sp: SpecialtyContent): ContentDoc {
  if (sp.id in doc.specialties.items) return doc;
  const order = orderedSpecialties(doc).map((s) => s.id);
  return { ...doc, specialties: { order: [...order, sp.id], items: { ...doc.specialties.items, [sp.id]: sp } } };
}

/** Delete a specialty the owner added. Built-in ones cannot be deleted (only switched off). */
export function removeSpecialty(doc: ContentDoc, id: string): ContentDoc {
  const sp = doc.specialties.items[id];
  if (!sp || sp.builtIn) return doc;
  const items = { ...doc.specialties.items };
  delete items[id];
  return { ...doc, specialties: { order: doc.specialties.order.filter((x) => x !== id), items } };
}

export const setAccess = (doc: ContentDoc, kind: ExportAccessKind, id: string, access: ContentAccess): ContentDoc => ({
  ...doc,
  exportAccess: { ...doc.exportAccess, [kind]: { ...doc.exportAccess[kind], [id]: access } },
});

export const setDefaults = (doc: ContentDoc, patch: Partial<ExportDefaults>): ContentDoc => ({ ...doc, exportDefaults: { ...doc.exportDefaults, ...patch } });

/* ------------------------------ new specialty ------------------------------ */

/** "Cleft & craniofacial" → "cleft-craniofacial": a first suggestion for the id from the English name. */
export function slugify(name: string): string {
  const s = name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return /^[a-z]/.test(s) ? s : s ? `s-${s}`.slice(0, 40) : '';
}

export type SpecialtyIdProblem = 'invalid' | 'taken' | null;

export function checkSpecialtyId(doc: Pick<ContentDoc, 'specialties'>, id: string): SpecialtyIdProblem {
  if (!CONTENT_SPECIALTY_ID_RE.test(id)) return 'invalid';
  return id in doc.specialties.items ? 'taken' : null;
}

/** A new, switched-off specialty with the names typed in the dialog (the rest comes from `newSpecialtyContent`). */
export function buildNewSpecialty(id: string, nameEn: string, nameAr: string): SpecialtyContent {
  const base = newSpecialtyContent(id);
  return { ...base, name: { en: nameEn.trim() || base.name.en, ar: nameAr.trim() || base.name.ar } };
}

/* ------------------------------ counts and summaries ------------------------------ */

/** Every suggestion chip a specialty carries (problem, phases, plan options and reasons, findings, complaints). */
export function countChips(sp: SpecialtyContent): number {
  return (
    sp.problem.reduce((n, c) => n + c.presets.length, 0) +
    sp.steps.reduce((n, c) => n + c.presets.length, 0) +
    sp.plan.reduce((n, r) => n + r.presets.length + r.why.length, 0) +
    sp.findings.length +
    sp.cc.length
  );
}

export interface DiffLine {
  kind: 'added' | 'removed' | 'changed' | 'order' | 'access' | 'defaults' | 'toothChart';
  /** Specialty ids for the first three kinds. */
  ids: string[];
}

/** The lines of the plain-language "what will change" list (only what actually changed). */
export function diffLines(d: ContentDiffSummary): DiffLine[] {
  const lines: DiffLine[] = [];
  if (d.added.length) lines.push({ kind: 'added', ids: d.added });
  if (d.removed.length) lines.push({ kind: 'removed', ids: d.removed });
  if (d.changed.length) lines.push({ kind: 'changed', ids: d.changed });
  if (d.orderChanged) lines.push({ kind: 'order', ids: [] });
  if (d.accessChanged) lines.push({ kind: 'access', ids: [] });
  if (d.defaultsChanged) lines.push({ kind: 'defaults', ids: [] });
  if (d.toothOptionsChanged) lines.push({ kind: 'toothChart', ids: [] });
  return lines;
}

/** The name of a specialty id in either document (falls back to the id). */
export function specialtyName(docs: readonly (Pick<ContentDoc, 'specialties'> | null | undefined)[], id: string, lang: string): string {
  for (const d of docs) {
    const sp = d?.specialties.items[id];
    if (sp) return (lang === 'ar' ? sp.name.ar : sp.name.en) || sp.name.en;
  }
  return id;
}
