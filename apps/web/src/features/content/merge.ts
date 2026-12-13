import { mergeTrees, toothOptionTreeSchema, withBuiltinsFilled, withNewDefaultTools, withToolOrder, type ContentColumn, type ContentDoc, type SpecialtyContent, type ToothOptionTree } from '@casecapture/shared';
import { chipKey, currentChipList } from '@/lib/chipAlias';
import { eqi } from '@/lib/text';
import { LEGACY_FIRST_BY_SPECIALTY } from '@/features/specialties/widgets/teeth/builtinLegacy';
import { BUILT_IN_ORDER, BUILT_IN_SPECIALTIES, type Specialty } from '@/features/specialties/catalog';
import { effectiveWidgets } from '@/features/specialties/widgets/clinicalConfig';
import { upgradeClinicalOrder } from '@/features/templates/diff';

/**
 * How the published content and the built-in content become the specialties the app uses.
 *  - A published document wins over the built-ins. With no document (first run, offline) the built-ins are used.
 *  - Only ENABLED specialties are offered for a new case, in the published order …
 *  - … but a case that already exists always opens: a disabled specialty still resolves from the document, and one
 *    that is missing from the document falls back to the built-in copy (then to "general").
 *  - The dentist's own templates (custom) sit on top of everything and are never touched.
 *  - Rolling out new tools: a published document records which tools its owner had seen when it was published (a document with no
 *    record has seen only the original twelve). A default tool of a BUILT-IN specialty that the document has never seen is added
 *    to that specialty here, so tools the app gains later reach dentists even though the owner published earlier. A tool the owner
 *    removed stays removed once a publish has recorded it as seen. Custom specialties are never touched.
 *  - A suggestion chip that was renamed (lib/chipAlias) shows its current wording, once, wherever the text came from.
 */

/** The published document as the app uses it: new default tools added to the built-in specialties (see above). One result per document object. */
const rolledOut = new WeakMap<ContentDoc, ContentDoc>();
export function effectiveDoc(doc: ContentDoc | null): ContentDoc | null {
  if (!doc) return null;
  const hit = rolledOut.get(doc);
  if (hit) return hit;
  // new default tools first, then the default order of tools (a change of order reaches a document that has not been stamped with it yet)
  const next = withToolOrder(withNewDefaultTools(doc).doc);
  rolledOut.set(doc, next);
  return next;
}


/**
 * The standard tooth-chart option tree: the tree built into the app with the owner's published tree on top (a published option replaces
 * the built-in one with the same id, a new one is added, a retired one is hidden; the owner's order wins). A document without
 * `toothOptions`, or one whose tree does not read, gives the built-in tree unchanged.
 *
 * The built-in tree is handed in (`builtin`) instead of imported here: it is a big table that only the tooth-chart tools need, and this
 * file is part of the first download. One result per document object (and per built-in tree), so a screen can compare trees by identity.
 */
const standardTrees = new WeakMap<ContentDoc, { builtin: ToothOptionTree; tree: ToothOptionTree }>();
export function standardToothTree(doc: ContentDoc | null | undefined, builtin: ToothOptionTree): ToothOptionTree {
  const raw = doc?.toothOptions;
  if (!doc || !raw) return builtin;
  const hit = standardTrees.get(doc);
  if (hit && hit.builtin === builtin) return hit.tree;
  // A document that reached the device passed the strict check already; a copy that does not (damaged on the device) is not used.
  const checked = toothOptionTreeSchema.safeParse(raw);
  // a document published before the app gained new built-in options still decides the owner's order, and its untouched "shown first" lists give way to the current ones (see withBuiltinsFilled)
  const tree = checked.success ? mergeTrees(builtin, withBuiltinsFilled(checked.data, builtin, LEGACY_FIRST_BY_SPECIALTY)) : builtin;
  standardTrees.set(doc, { builtin, tree });
  return tree;
}

const converted = new WeakMap<SpecialtyContent, Specialty>();

/**
 * The presets of a problem column that name a normal state (a finding, not a problem). A document without the key on a BUILT-IN column gets the built-in list; an
 * explicit empty list is the owner's choice and stays empty. A word that is no longer one of the column's presets is ignored.
 */
/** The built-in "a finding, not a problem" chips of a column of a built-in specialty (matched by the column's name); none for any other. */
export function builtInNeutral(specialtyId: string, columnLabel: string): string[] {
  if (!columnLabel.trim()) return [];
  return [...(BUILT_IN_SPECIALTIES[specialtyId]?.problem.find((b) => eqi(b.label, columnLabel))?.neutral ?? [])];
}

function neutralOf(item: Pick<SpecialtyContent, 'id' | 'builtIn'>, col: ContentColumn): { neutral?: string[] } {
  let words: readonly string[] | undefined = col.neutral;
  if (words === undefined && item.builtIn) words = builtInNeutral(item.id, col.label);
  const offered = new Set(col.presets.map(chipKey));
  const kept = currentChipList((words ?? []).filter((w) => offered.has(chipKey(w))));
  return kept.length ? { neutral: kept } : {};
}

/** One specialty of the published content, in the shape the rest of the app already uses. */
export function specialtyFromContent(item: SpecialtyContent): Specialty {
  const hit = converted.get(item);
  if (hit) return hit;
  const sp: Specialty = {
    id: item.id,
    name: item.name.en,
    nameAr: item.name.ar,
    // Lucide icon key (the built-in copies still carry the old emoji; nothing draws either directly).
    icon: item.icon,
    desc: item.desc.en,
    descAr: item.desc.ar,
    titles: { ...item.titles },
    problem: item.problem.map((c) => ({ label: c.label, presets: currentChipList(c.presets), ...neutralOf(item, c) })),
    steps: item.steps.map((c) => ({ label: c.label, presets: currentChipList(c.presets) })),
    plan: item.plan.map((r) => ({ label: r.label, presets: currentChipList(r.presets), why: [...r.why] })),
    findings: currentChipList(item.findings),
    cc: currentChipList(item.cc),
    caseTypes: [...item.caseTypes],
    photoCats: item.photoCats.map((c) => ({ id: c.id, label: c.label, kind: c.kind })),
    shots: item.shots.map((s) => ({ label: s.label, cat: s.cat, icon: s.icon })),
    widgets: [...item.widgets],
    builtIn: item.builtIn,
  };
  converted.set(item, sp);
  return sp;
}

/**
 * A dentist's template with renamed chips shown in their current wording (and not twice). The stored template is never changed: only
 * what the app reads. The same template object is returned when nothing in it was renamed.
 */
const rewording = new WeakMap<Specialty, Specialty>();
export function withCurrentChips(sp: Specialty): Specialty {
  const hit = rewording.get(sp);
  if (hit) return hit;
  const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
  let changed = false;
  const chips = (list: string[]): string[] => {
    const next = currentChipList(list);
    if (same(list, next)) return list;
    changed = true;
    return next;
  };
  const result: Specialty = {
    ...sp,
    problem: sp.problem.map((c) => {
      // a copy of a built-in specialty saved before "a finding, not a problem" existed follows the built-in marks, the way the published content does
      const marks = c.neutral ?? (BUILT_IN_SPECIALTIES[sp.id] ? builtInNeutral(sp.id, c.label) : []);
      if (c.neutral === undefined && marks.length) changed = true;
      return { ...c, presets: chips(c.presets), ...(c.neutral !== undefined || marks.length ? { neutral: chips(marks) } : {}) };
    }),
    steps: sp.steps.map((c) => ({ ...c, presets: chips(c.presets) })),
    plan: sp.plan.map((r) => ({ ...r, presets: chips(r.presets) })),
    findings: chips(sp.findings),
    cc: chips(sp.cc),
  };
  // A change of the default order of two tools reaches a template that still follows the standard order (see upgradeClinicalOrder).
  const clinical = sp.clinical ? upgradeClinicalOrder(sp.clinical, sp.id) : undefined;
  if (clinical && clinical !== sp.clinical) {
    changed = true;
    result.clinical = clinical;
    result.widgets = effectiveWidgets(clinical);
  }
  const out = changed ? result : sp;
  rewording.set(sp, out);
  return out;
}

/** The standard version of a specialty: the owner's published content, else the built-in one (never the dentist's template). */
export function standardSpecialty(id: string, published: ContentDoc | null): Specialty | undefined {
  const item = effectiveDoc(published)?.specialties.items[id];
  return item ? specialtyFromContent(item) : BUILT_IN_SPECIALTIES[id];
}

/**
 * A dentist's customised copy of a standard specialty. They change the suggestion lists and the photo setup; everything
 * else (names, icon, section titles) keeps following the standard, so the owner can still correct those. The clinical tools follow the
 * standard list too, unless the dentist customised them (a template with a `clinical` section chooses its own tools and order).
 */
const overlaid = new WeakMap<Specialty, { std: Specialty; result: Specialty }>();
function overlayStandard(mine: Specialty, std: Specialty): Specialty {
  const hit = overlaid.get(mine);
  if (hit && hit.std === std) return hit.result;
  const result: Specialty = {
    ...mine,
    name: std.name,
    nameAr: std.nameAr,
    desc: std.desc,
    descAr: std.descAr,
    icon: std.icon,
    titles: std.titles,
    // A template with a clinical section chooses its own tools; without one it keeps following the standard list.
    widgets: mine.clinical ? effectiveWidgets(mine.clinical) : std.widgets,
    builtIn: std.builtIn,
  };
  overlaid.set(mine, { std, result });
  return result;
}

/**
 * Find one specialty by id, whatever its state. The dentist's template first, then the document, then the built-ins.
 * (The template for a standard specialty is saved under the SAME id, so every case already using it picks it up.)
 */
export function resolveSpecialty(id: string, published: ContentDoc | null, custom: readonly Specialty[]): Specialty {
  const doc = effectiveDoc(published);
  const own = custom.find((c) => c.id === id);
  const mine = own && withCurrentChips(own);
  if (mine) {
    // A copy made in "My specialty templates" (it remembers the standard version it came from) keeps following the standard for what
    // a dentist cannot edit. Any other template is used exactly as it is.
    const std = (mine as { baseVersion?: number }).baseVersion !== undefined ? standardSpecialty(id, published) : undefined;
    return std ? overlayStandard(mine, std) : mine;
  }
  const item = doc?.specialties.items[id];
  if (item) return specialtyFromContent(item);
  const builtIn = BUILT_IN_SPECIALTIES[id];
  if (builtIn) return builtIn;
  const general = doc?.specialties.items.general;
  return general ? specialtyFromContent(general) : BUILT_IN_SPECIALTIES.general;
}

/**
 * The specialties a dentist can pick for a NEW case: enabled ones in the published order (a customised one in its own place,
 * with the dentist's version), then their own extra templates. A standard specialty the owner switched off is not offered,
 * customised or not (cases that already use it still open). An own template the dentist hid or deleted is not offered either:
 * `resolveSpecialty` still finds it, so the cases that use it open exactly as before.
 */
export function listSpecialties(published: ContentDoc | null, custom: readonly Specialty[]): Specialty[] {
  const doc = effectiveDoc(published);
  const base = doc
    ? doc.specialties.order
        .map((id) => doc.specialties.items[id])
        .filter((s): s is SpecialtyContent => !!s && s.enabled)
        .map(specialtyFromContent)
    : BUILT_IN_ORDER.map((id) => BUILT_IN_SPECIALTIES[id]);
  const mine = new Map(custom.map((c) => [c.id, c]));
  const shown = base.map((s) => (mine.has(s.id) ? resolveSpecialty(s.id, published, custom) : s));
  const standardIds = new Set<string>([...Object.keys(BUILT_IN_SPECIALTIES), ...Object.keys(doc?.specialties.items ?? {})]);
  // Only templates that are NOT a customised standard specialty are added at the end (those were handled above or are switched off).
  return [...shown, ...custom.filter((c) => !standardIds.has(c.id) && !c.hidden && !c.deletedAt).map(withCurrentChips)];
}
