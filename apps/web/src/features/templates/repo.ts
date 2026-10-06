import type { Specialty } from '@/features/specialties/catalog';
import { db, type CustomTemplate } from '@/storage/db';
import { useSpecialties } from '@/app/stores';
import { useContent } from '@/features/content/store';
import { noteLibraryChange } from '@/features/library/changes';
import { standardSpecialty } from '@/features/content/merge';
import { addNewItems, addNewTools, addedCount, diffClinical, diffSections, effectiveBase, hasChanges, rebase, rebaseClinical, type ListChange } from './diff';
import { fromDraft, initialNextSlots, normalizeDraft, toDraft, type DraftSpecialty } from './convert';
import { effectiveWidgets, parseClinical, sanitizeClinicalRow } from '@/features/specialties/widgets/clinicalConfig';
import { sectionsOf, type NextSlots, type Sections } from './types';

/**
 * Reading and writing the dentist's own templates (`db.templates`). Every write also refreshes `useSpecialties`, so every
 * open screen (the new-case picker, the case editor, the export) sees the change at once.
 */

/** The version of the standard content a template is made from: the published version number, 0 = the built-in content. */
export const currentStandardVersion = (): number => useContent.getState().doc?.version ?? 0;

/** The standard version of a specialty (never the dentist's copy). */
export const currentStandard = (id: string): Specialty | undefined => standardSpecialty(id, useContent.getState().doc);

export async function refreshSpecialties(): Promise<void> {
  await useSpecialties.getState().load();
}

/** The dentist's copy, with its clinical section read through parseClinical (a section that is not one is dropped). */
export const getTemplate = async (id: string): Promise<CustomTemplate | undefined> => {
  const row = await db.templates.get(id);
  return row && sanitizeClinicalRow(row);
};

/** The row to save for a draft: the dentist's edits on top of the standard, remembering what it was made from. */
export function buildTemplateRow(args: {
  id: string;
  draft: DraftSpecialty;
  std: Specialty;
  existing?: CustomTemplate;
  nextSlot: NextSlots;
  version: number;
  now: number;
}): CustomTemplate {
  const { id, draft, std, existing, nextSlot, version, now } = args;
  const fresh = fromDraft(draft, std);
  // Whatever the row held that this editor does not know about (a section a newer version of the app added) is carried over, never dropped.
  const carried: Record<string, unknown> = { ...(existing ?? {}) };
  // The clinical section is its own thing: it is replaced only when it really changed, and its change is stamped, so a merge with another
  // device can tell "changed here" from "never touched here" (and a deliberate reset from a row that simply has no section).
  const changed = JSON.stringify(parseClinical(existing?.clinical) ?? null) !== JSON.stringify(fresh.clinical ?? null);
  if (changed) {
    delete carried.clinical;
    carried.clinicalAt = now;
  }
  return {
    ...(carried as Partial<CustomTemplate>),
    ...fresh,
    ...(!changed && existing && 'clinical' in existing ? { clinical: existing.clinical } : {}),
    id,
    baseId: id,
    updatedAt: now,
    // Kept from the first time it was customised (a later save does not make the template "newer than the standard").
    baseVersion: existing ? existing.baseVersion : version,
    baseSnapshot: existing ? existing.baseSnapshot : sectionsOf(std),
    nextSlot,
  };
}

/** Where editing starts for a specialty: the dentist's copy if there is one, else the standard. */
export async function startDraft(id: string): Promise<{ draft: DraftSpecialty; std: Specialty; existing: CustomTemplate | undefined; nextSlot: NextSlots } | null> {
  const std = currentStandard(id);
  if (!std) return null;
  const existing = await db.templates.get(id); // as stored: a section this version cannot read is carried over, not lost
  const source: Specialty = existing ? sanitizeClinicalRow(existing) : std;
  const { draft, next } = normalizeDraft(toDraft(source), existing?.nextSlot ?? initialNextSlots(source));
  return { draft, std, existing, nextSlot: next };
}

export async function writeTemplate(row: CustomTemplate): Promise<void> {
  await db.templates.put(row);
  await refreshSpecialties();
  noteLibraryChange('template');
}

/** "Reset to standard": delete the dentist's copy. Resolves with the deleted row so the toast can offer Undo. */
export async function resetTemplate(id: string): Promise<CustomTemplate | undefined> {
  const row = await db.templates.get(id);
  if (!row) return undefined;
  await db.templates.delete(id);
  await refreshSpecialties();
  noteLibraryChange('template');
  return row;
}

/** Undo of a reset: put the row back exactly as it was. */
export async function restoreTemplate(row: CustomTemplate): Promise<void> {
  await writeTemplate(row);
}

/* ------------------------------ the owner published newer content ------------------------------ */

export interface StandardUpdate {
  /** What the owner changed since the dentist's copy was made or last brought up to date. */
  changes: ListChange[];
  /** True when there is no saved snapshot (an older copy): only the "added" side is reliable. */
  approximate: boolean;
  /** How many new items "Add the new items to mine" can bring. */
  newItems: number;
  version: number;
}

const sectionsOfTemplate = (t: Specialty): Sections => sectionsOf(t);

/**
 * Has the owner changed this specialty since the dentist customised it? null = no (same version, an older copy without a
 * version, a newer version that did not touch this specialty, or the standard is not available).
 */
export function standardUpdateFor(tpl: CustomTemplate | undefined, std: Specialty | undefined, version: number): StandardUpdate | null {
  if (!tpl || !std) return null;
  // The tool list is checked whatever the version number says: the app rolls out new tools of its own without a published version (the
  // built-in content is version 0), and those reach a customised tool list here too.
  const clinical = diffClinical(tpl.clinical, std.widgets);
  const owner = tpl.baseVersion !== undefined && version > tpl.baseVersion;
  const mine = sectionsOfTemplate(tpl);
  const now = sectionsOf(std);
  const base = effectiveBase(tpl.baseSnapshot, mine, now);
  const lists = owner ? diffSections(base, now).filter((c) => (tpl.baseSnapshot ? true : c.added.length > 0)) : [];
  const changes = [...lists, ...clinical];
  if (!hasChanges(changes)) return null;
  return { changes, approximate: !tpl.baseSnapshot, newItems: addedCount(changes), version };
}

/** [Keep mine]: remember the new standard as the one this copy is based on (the dentist's edits are untouched). */
export async function keepMine(id: string): Promise<boolean> {
  const tpl = await getTemplate(id);
  const std = currentStandard(id);
  if (!tpl || !std) return false;
  const next: CustomTemplate = {
    ...tpl,
    baseVersion: currentStandardVersion(),
    baseSnapshot: rebase(tpl.baseSnapshot, sectionsOfTemplate(tpl), sectionsOf(std)),
    ...(tpl.clinical ? { clinical: rebaseClinical(tpl.clinical, std.widgets), clinicalAt: Date.now() } : {}),
    updatedAt: Date.now(),
  };
  await writeTemplate(next);
  return true;
}

/** [Add the new items to mine]: append what the owner added (nothing of the dentist's own changes is touched), then keep mine. */
export async function addNewItemsToMine(id: string): Promise<number> {
  const tpl = await getTemplate(id);
  const std = currentStandard(id);
  if (!tpl || !std) return 0;
  const merged = addNewItems(sectionsOfTemplate(tpl), tpl.nextSlot ?? initialNextSlots(tpl), tpl.baseSnapshot, sectionsOf(std));
  // New tools the owner added reach a customised tool list too: appended, switched on, nothing of the dentist's is touched.
  const tools = tpl.clinical ? addNewTools(tpl.clinical, std.widgets) : undefined;
  const next: CustomTemplate = {
    ...tpl,
    ...merged.sections,
    ...(tools ? { clinical: tools.clinical, clinicalAt: Date.now(), widgets: effectiveWidgets(tools.clinical) } : {}),
    nextSlot: merged.nextSlot,
    baseVersion: currentStandardVersion(),
    baseSnapshot: merged.base,
    updatedAt: Date.now(),
  };
  await writeTemplate(next);
  return merged.added + (tools?.added ?? 0);
}
