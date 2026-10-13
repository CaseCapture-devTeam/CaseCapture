import { CONTENT_ICONS, newSpecialtyContent } from '@casecapture/shared';
import type { Specialty } from '@/features/specialties/catalog';
import { db, type CustomTemplate } from '@/storage/db';
import { useSpecialties, getSpecialty } from '@/app/stores';
import { uid } from '@/lib/text';
import { useContent } from '@/features/content/store';
import { noteLibraryChange } from '@/features/library/changes';
import { specialtyFromContent, standardSpecialty } from '@/features/content/merge';
import { TEMPLATE_TOMBSTONE_MS } from '@/features/library/payload';
import { addNewItems, addNewTools, addedCount, diffClinical, diffSections, effectiveBase, hasChanges, rebase, rebaseClinical, upgradeClinicalOrder, type ListChange } from './diff';
import { OWN_NAME_MAX, fromDraft, initialNextSlots, normalizeDraft, toDraft, type DraftSpecialty } from './convert';
import { effectiveWidgets, parseClinical, sanitizeClinicalRow } from '@/features/specialties/widgets/clinicalConfig';
import { isOwnTemplateId, OWN_ID_RE } from './links';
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
  /** The dentist's OWN template (no standard behind it): its name and icon are saved too, and it remembers no standard version. */
  own?: boolean;
}): CustomTemplate {
  const { id, draft, std, existing, nextSlot, version, now, own } = args;
  const fresh = fromDraft(draft, std, { identity: own });
  // Whatever the row held that this editor does not know about (a section a newer version of the app added) is carried over, never dropped.
  const carried: Record<string, unknown> = { ...(existing ?? {}) };
  // The clinical section is its own thing: it is replaced only when it really changed, and its change is stamped, so a merge with another
  // device can tell "changed here" from "never touched here" (and a deliberate reset from a row that simply has no section).
  const changed = JSON.stringify(parseClinical(existing?.clinical) ?? null) !== JSON.stringify(fresh.clinical ?? null);
  if (changed) {
    delete carried.clinical;
    carried.clinicalAt = now;
  }
  const row: CustomTemplate = {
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
  if (own) {
    // An own template follows no standard: it carries no version and no snapshot (resolveSpecialty then uses the row exactly as it is).
    delete row.baseVersion;
    delete row.baseSnapshot;
    row.builtIn = false;
  }
  return row;
}

/* ------------------------------ the dentist's OWN templates (made from scratch) ------------------------------ */

export { OWN_ID_RE, isOwnTemplateId };
/** How many own templates a dentist can keep (the library file holds at most 200 templates of every kind). */
export const OWN_TEMPLATE_MAX = 40;

/** An own template that is still there (not deleted). */
export const isLiveOwn = (row: Pick<CustomTemplate, 'id' | 'deletedAt'> | undefined): boolean => !!row && isOwnTemplateId(row.id) && !row.deletedAt;

/** The specialty with its tool order brought up to a changed default order, when its clinical section still follows the old standard (see upgradeClinicalOrder). */
function withUpgradedOrder<T extends Specialty>(sp: T): T {
  if (!sp.clinical) return sp;
  const clinical = upgradeClinicalOrder(sp.clinical, sp.id);
  return clinical === sp.clinical ? sp : { ...sp, clinical, widgets: effectiveWidgets(clinical) };
}

/** The fields of a specialty and nothing else (a template row also carries bookkeeping: base version, snapshot, slots ...). */
function plainSpecialty(sp: Specialty): Specialty {
  return {
    id: sp.id,
    name: sp.name,
    nameAr: sp.nameAr,
    icon: sp.icon,
    desc: sp.desc,
    descAr: sp.descAr,
    titles: { ...sp.titles },
    problem: sp.problem.map((c) => ({ ...c, presets: [...c.presets] })),
    steps: sp.steps.map((c) => ({ ...c, presets: [...c.presets] })),
    plan: sp.plan.map((r) => ({ ...r, presets: [...r.presets], why: [...(r.why ?? [])] })),
    findings: [...sp.findings],
    cc: [...sp.cc],
    caseTypes: [...sp.caseTypes],
    photoCats: sp.photoCats.map((c) => ({ ...c })),
    shots: sp.shots.map((s) => ({ ...s })),
    widgets: [...sp.widgets],
    builtIn: false,
    ...(sp.clinical ? { clinical: structuredClone(sp.clinical) } : {}),
  };
}

/** What "Start from" can begin with: nothing (a blank template) or any specialty the dentist can use, in the dentist's own version of it. */
export const BLANK_START = 'blank';

export type OwnTemplateInput = { name: string; nameAr?: string; icon: string; startFrom: string };
export class OwnTemplateError extends Error {
  constructor(readonly code: 'name_required' | 'name_too_long' | 'limit') {
    super(code);
  }
}

const tidy = (s: string): string => s.replace(/\s+/g, ' ').trim();

/** The live own templates on this device. */
export async function liveOwnTemplates(): Promise<CustomTemplate[]> {
  return (await db.templates.toArray()).filter(isLiveOwn);
}

/**
 * Make a new template from scratch: a name, an icon and a starting point whose editable sections (problem list, steps, plan, findings,
 * complaints, case types, photo categories, shots) and clinical tools are copied. The row has its own id, no standard version behind it, and
 * is used exactly as it is. Throws OwnTemplateError for an empty or too long name or when the dentist already has OWN_TEMPLATE_MAX.
 */
export async function createOwnTemplate(input: OwnTemplateInput, now: number = Date.now()): Promise<CustomTemplate> {
  const name = tidy(input.name);
  const nameAr = tidy(input.nameAr ?? '');
  if (!name) throw new OwnTemplateError('name_required');
  if ([...name].length > OWN_NAME_MAX || [...nameAr].length > OWN_NAME_MAX) throw new OwnTemplateError('name_too_long');
  if ((await liveOwnTemplates()).length >= OWN_TEMPLATE_MAX) throw new OwnTemplateError('limit');

  const source = plainSpecialty(input.startFrom === BLANK_START ? specialtyFromContent(newSpecialtyContent('blank')) : getSpecialty(input.startFrom));
  const id = `t_${uid(12)}`;
  const icon = (CONTENT_ICONS as readonly string[]).includes(input.icon) ? input.icon : 'stethoscope';
  const start = normalizeDraft(toDraft(source), initialNextSlots(source));
  const draft: DraftSpecialty = { ...start.draft, id, name: { en: name, ar: nameAr }, desc: { en: '', ar: '' }, icon: icon as DraftSpecialty['icon'] };
  const own = fromDraft(draft, { ...source, id }, { identity: true });
  // A copied clinical section is kept as it is (fromDraft drops one that equals the standard tools, which here are the source's own).
  const row: CustomTemplate = {
    ...own,
    ...(source.clinical ? { clinical: source.clinical, widgets: effectiveWidgets(source.clinical), clinicalAt: now } : {}),
    id,
    baseId: id,
    builtIn: false,
    updatedAt: now,
    nextSlot: start.next,
  };
  await db.templates.put(row);
  await dropOldTombstones(now);
  await refreshSpecialties();
  noteLibraryChange('template');
  return row;
}

/** The row of an own template deleted long ago has told every device: forget it. */
async function dropOldTombstones(now: number): Promise<void> {
  const old = (await db.templates.toArray()).filter((t) => typeof t.deletedAt === 'number' && now - t.deletedAt > TEMPLATE_TOMBSTONE_MS).map((t) => t.id);
  if (old.length) await db.templates.bulkDelete(old);
}

/** How many cases on this device use a specialty (trashed ones too: restoring one must still find its template). */
export async function casesUsing(specialtyId: string): Promise<number> {
  return db.cases.where('specialty').equals(specialtyId).count();
}

/**
 * Delete an own template. Allowed only when no case on this device uses it (otherwise: false, and the dentist is offered "Hide"). The row is
 * not removed but kept as a tombstone (`deletedAt`, a newer `updatedAt`) so the deletion reaches the dentist's other devices through the library
 * file and a device that still has the template cannot bring it back. Resolves with the row as it was, for Undo.
 */
export async function deleteOwnTemplate(id: string, now: number = Date.now()): Promise<{ ok: true; row: CustomTemplate } | { ok: false; reason: 'in_use' | 'missing'; cases?: number }> {
  const row = await db.templates.get(id);
  if (!row || !isLiveOwn(row)) return { ok: false, reason: 'missing' };
  const cases = await casesUsing(id);
  if (cases > 0) return { ok: false, reason: 'in_use', cases };
  await db.templates.put({ ...row, deletedAt: now, updatedAt: Math.max(now, row.updatedAt + 1) });
  await refreshSpecialties();
  noteLibraryChange('template');
  return { ok: true, row };
}

/** Undo of a delete: the template comes back (with a newer change time, so the other devices take it back too). */
export async function undeleteOwnTemplate(row: CustomTemplate, now: number = Date.now()): Promise<void> {
  const { deletedAt: _gone, ...rest } = row;
  await writeTemplate({ ...rest, updatedAt: Math.max(now, ((await db.templates.get(row.id))?.updatedAt ?? 0) + 1) });
}

/** Take an own template off the New case list (or put it back). It keeps opening the cases that use it. */
export async function setTemplateHidden(id: string, hidden: boolean, now: number = Date.now()): Promise<boolean> {
  const row = await db.templates.get(id);
  if (!row || !isLiveOwn(row)) return false;
  const { hidden: _h, ...rest } = row;
  await writeTemplate({ ...rest, ...(hidden ? { hidden: true } : {}), updatedAt: Math.max(now, row.updatedAt + 1) });
  return true;
}

/**
 * Where editing starts for a specialty: the dentist's copy if there is one, else the standard. For a dentist's OWN template (own) there is no
 * standard: its saved row is the starting point, and std is that row without its bookkeeping (it supplies what the dentist cannot edit).
 * A deleted own template, or an id that is neither, gives null.
 */
export async function startDraft(id: string): Promise<{ draft: DraftSpecialty; std: Specialty; existing: CustomTemplate | undefined; nextSlot: NextSlots; own: boolean } | null> {
  const existing = await db.templates.get(id); // as stored: a section this version cannot read is carried over, not lost
  const standard = currentStandard(id);
  if (!standard) {
    if (!existing || !isLiveOwn(existing)) return null;
    const row = sanitizeClinicalRow(existing);
    const { clinical: _c, ...std } = plainSpecialty(row);
    const { draft, next } = normalizeDraft(toDraft(row), existing.nextSlot ?? initialNextSlots(row));
    // No Arabic name was given when it is the same as the name: the field is then left empty (and the name is shown in both languages).
    const ownDraft: DraftSpecialty = { ...draft, name: { en: row.name, ar: row.nameAr === row.name ? '' : row.nameAr }, desc: { en: row.desc, ar: row.descAr === row.desc ? '' : row.descAr } };
    return { draft: ownDraft, std, existing, nextSlot: next, own: true };
  }
  const source: Specialty = existing ? withUpgradedOrder(sanitizeClinicalRow(existing)) : standard;
  const { draft, next } = normalizeDraft(toDraft(source), existing?.nextSlot ?? initialNextSlots(source));
  return { draft, std: standard, existing, nextSlot: next, own: false };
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
