import { CONTENT_LIMITS, TOOL_ORDER_REVISIONS } from '@casecapture/shared';
import type { Column, PhotoCategory, PlanRowSpec, ShotSpec } from '@/features/specialties/catalog';
import { eqi } from '@/lib/text';
import { effectiveWidgets, type ClinicalConfig } from '@/features/specialties/widgets/clinicalConfig';
import { slotOf } from './identity';
import type { NextSlots, SectionKey, Sections } from './types';

/**
 * What the owner changed in a standard specialty, and how to bring the NEW items into a dentist's customised copy without
 * touching anything the dentist did. All functions are pure.
 *
 * Three versions take part: `base` (the standard when the template was made or last brought up to date), `mine` (the
 * dentist's template) and `current` (the standard now). What the owner changed is `base` -> `current`; the dentist's own
 * edits are `base` -> `mine`.
 *
 * `base` columns carry `slot` = the slot of the dentist's column they correspond to (-1 = the dentist has no such column),
 * and `base` plan rows carry `key` = the key of the dentist's row (NO_ROW = none). A base made when the template was
 * created has neither: its columns correspond by position and its rows by name, exactly like the template's own start.
 */

export const NO_SLOT = -1;
export const NO_ROW = '\u0000';

const has = (list: readonly string[], v: string): boolean => list.some((x) => eqi(x, v));

export interface ListChange {
  section: SectionKey | 'clinical';
  /** The column, phase or plan row the items belong to (empty for the flat lists). */
  group?: string;
  /** Inside a plan row: its options or its reasons. */
  field?: 'presets' | 'why';
  added: string[];
  removed: string[];
  /** The whole column / row is new, or is gone. */
  groupAdded?: boolean;
  groupRemoved?: boolean;
}

const diffList = (from: readonly string[], to: readonly string[]) => ({ added: to.filter((v) => !has(from, v)), removed: from.filter((v) => !has(to, v)) });
const nonEmpty = (c: Pick<ListChange, 'added' | 'removed' | 'groupAdded' | 'groupRemoved'>) => c.added.length > 0 || c.removed.length > 0 || !!c.groupAdded || !!c.groupRemoved;

/** What differs between two sets of sections, per list (columns and rows are matched by name). Empty = nothing changed. */
export function diffSections(from: Sections, to: Sections): ListChange[] {
  const out: ListChange[] = [];
  const push = (c: ListChange) => {
    if (nonEmpty(c)) out.push(c);
  };

  for (const section of ['problem', 'steps'] as const) {
    for (const t of to[section]) {
      const f = from[section].find((x) => eqi(x.label, t.label));
      if (!f) push({ section, group: t.label, added: [...t.presets], removed: [], groupAdded: true });
      else push({ section, group: t.label, ...diffList(f.presets, t.presets) });
    }
    for (const f of from[section]) {
      if (!to[section].some((x) => eqi(x.label, f.label))) push({ section, group: f.label, added: [], removed: [...f.presets], groupRemoved: true });
    }
  }

  for (const t of to.plan) {
    const f = from.plan.find((x) => eqi(x.label, t.label));
    if (!f) {
      push({ section: 'plan', group: t.label, field: 'presets', added: [...t.presets], removed: [], groupAdded: true });
      if ((t.why ?? []).length) push({ section: 'plan', group: t.label, field: 'why', added: [...(t.why ?? [])], removed: [] });
    } else {
      push({ section: 'plan', group: t.label, field: 'presets', ...diffList(f.presets, t.presets) });
      push({ section: 'plan', group: t.label, field: 'why', ...diffList(f.why ?? [], t.why ?? []) });
    }
  }
  for (const f of from.plan) {
    if (!to.plan.some((x) => eqi(x.label, f.label))) push({ section: 'plan', group: f.label, field: 'presets', added: [], removed: [...f.presets], groupRemoved: true });
  }

  for (const section of ['findings', 'cc', 'caseTypes'] as const) push({ section, ...diffList(from[section], to[section]) });

  // Photo categories are matched by id (that is what photos and shots point at), shown by their label.
  const addedCats = to.photoCats.filter((c) => !from.photoCats.some((x) => x.id === c.id));
  const removedCats = from.photoCats.filter((c) => !to.photoCats.some((x) => x.id === c.id));
  push({ section: 'photoCats', added: addedCats.map((c) => c.label), removed: removedCats.map((c) => c.label) });
  const shotLabels = (s: readonly ShotSpec[]) => s.map((x) => x.label);
  push({ section: 'shots', ...diffList(shotLabels(from.shots), shotLabels(to.shots)) });
  return out;
}

export const hasChanges = (changes: readonly ListChange[]): boolean => changes.length > 0;

/** How many items the owner added (what "Add the new items to mine" can bring). */
export const addedCount = (changes: readonly ListChange[]): number => changes.reduce((n, c) => n + c.added.length, 0);

/* ------------------------------ adding the new items ------------------------------ */

const LIMIT = {
  problem: CONTENT_LIMITS.problemColumns.max,
  steps: CONTENT_LIMITS.stepColumns.max,
  plan: CONTENT_LIMITS.planRows.max,
  photoCats: CONTENT_LIMITS.photoCats.max,
  shots: CONTENT_LIMITS.shots.max,
  caseTypes: CONTENT_LIMITS.caseTypes.max,
  chips: CONTENT_LIMITS.listItems,
};

/**
 * The base to compare against: the saved snapshot or - for a template from before snapshots - a best guess: the template's own
 * lists, with each column / row carrying the NAME the standard has for it now (a column by its slot = its original position,
 * a row by the name it first had). So only what is genuinely missing from the dentist's lists counts as new.
 */
export function effectiveBase(base: Sections | undefined, mine: Sections, current?: Sections): Sections {
  if (base) return base;
  const cols = (section: 'problem' | 'steps'): Column[] =>
    mine[section].map((c, i) => {
      const slot = slotOf(c, i);
      return { ...c, presets: [...c.presets], label: current?.[section][slot]?.label ?? c.label, slot };
    });
  return {
    ...mine,
    problem: cols('problem'),
    steps: cols('steps'),
    plan: mine.plan.map((r) => ({ ...r, presets: [...r.presets], why: [...(r.why ?? [])], label: r.key ?? r.label })),
  };
}

const baseSlot = (cols: readonly Column[], c: Column): number => c.slot ?? cols.indexOf(c);
const baseKey = (r: PlanRowSpec): string => r.key ?? r.label;

export interface MergeResult {
  sections: Sections;
  nextSlot: NextSlots;
  /** How many items were added to the dentist's copy. */
  added: number;
  /** The snapshot to remember now: the current standard, tied to the dentist's columns and rows. */
  base: Sections;
}

const copySections = (sp: Sections): Sections => ({
  problem: sp.problem.map((c) => ({ ...c, presets: [...c.presets] })),
  steps: sp.steps.map((c) => ({ ...c, presets: [...c.presets] })),
  plan: sp.plan.map((r) => ({ ...r, presets: [...r.presets], why: [...(r.why ?? [])] })),
  findings: [...sp.findings],
  cc: [...sp.cc],
  caseTypes: [...sp.caseTypes],
  photoCats: sp.photoCats.map((c) => ({ ...c })),
  shots: sp.shots.map((s) => ({ ...s })),
});

/**
 * Append what the owner added since `base` to the dentist's copy. Nothing the dentist did is touched: no item is removed,
 * renamed or reordered, an item the dentist deleted is not brought back (it is not new), and a column the dentist removed
 * stays removed. A brand-new column or row is added at the end.
 */
export function addNewItems(mine: Sections, nextSlot: NextSlots, base: Sections | undefined, current: Sections): MergeResult {
  const b = effectiveBase(base, mine, current);
  const next = { ...nextSlot };
  let added = 0;
  const out = copySections(mine);

  // Chips the owner added to a list: append the ones that are new to the owner and not already there.
  const appendNew = (target: string[], fromBase: readonly string[], now: readonly string[], max: number) => {
    for (const v of now) {
      if (has(fromBase, v) || has(target, v) || target.length >= max) continue;
      target.push(v);
      added++;
    }
  };

  for (const section of ['problem', 'steps'] as const) {
    const cols = out[section];
    for (const c of current[section]) {
      const bc = b[section].find((x) => eqi(x.label, c.label));
      if (bc) {
        const slot = baseSlot(b[section], bc);
        const mc = cols.find((m, i) => slotOf(m, i) === slot);
        if (mc) appendNew(mc.presets, bc.presets, c.presets, LIMIT.chips);
      } else if (!cols.some((m) => eqi(m.label, c.label)) && cols.length < LIMIT[section]) {
        cols.push({ label: c.label, presets: [...c.presets], slot: next[section]++ });
        added += 1 + c.presets.length;
      }
    }
  }

  for (const r of current.plan) {
    const br = b.plan.find((x) => eqi(x.label, r.label));
    if (br) {
      const key = baseKey(br);
      const mr = out.plan.find((m) => eqi(baseKey(m), key));
      if (mr) {
        appendNew(mr.presets, br.presets, r.presets, LIMIT.chips);
        mr.why ??= [];
        appendNew(mr.why, br.why ?? [], r.why ?? [], LIMIT.chips);
      }
    } else if (!out.plan.some((m) => eqi(m.label, r.label)) && out.plan.length < LIMIT.plan) {
      out.plan.push({ label: r.label, presets: [...r.presets], why: [...(r.why ?? [])], key: r.label });
      added += 1 + r.presets.length + (r.why ?? []).length;
    }
  }

  appendNew(out.findings, b.findings, current.findings, LIMIT.chips);
  appendNew(out.cc, b.cc, current.cc, LIMIT.chips);
  appendNew(out.caseTypes, b.caseTypes, current.caseTypes, LIMIT.caseTypes);

  for (const c of current.photoCats) {
    if (b.photoCats.some((x) => x.id === c.id) || out.photoCats.some((x) => x.id === c.id) || out.photoCats.length >= LIMIT.photoCats) continue;
    out.photoCats.push({ ...c });
    added++;
  }
  for (const s of current.shots) {
    if (b.shots.some((x) => eqi(x.label, s.label)) || out.shots.some((x) => eqi(x.label, s.label)) || out.shots.length >= LIMIT.shots) continue;
    // A shot needs its category: only when the dentist's copy has it.
    if (!out.photoCats.some((c) => c.id === s.cat)) continue;
    out.shots.push({ ...s });
    added++;
  }

  return { sections: out, nextSlot: next, added, base: rebase(base, out, current) };
}

/**
 * The current standard as the new snapshot, with each of its columns tied to the dentist's column of the same origin
 * (`slot`, or NO_SLOT) and each row to the dentist's row (`key`, or NO_ROW).
 */
export function rebase(oldBase: Sections | undefined, mine: Sections, current: Sections): Sections {
  const old = effectiveBase(oldBase, mine, current);
  const cols = (section: 'problem' | 'steps'): Column[] =>
    current[section].map((c) => {
      const bc = old[section].find((x) => eqi(x.label, c.label));
      let slot = bc ? baseSlot(old[section], bc) : NO_SLOT;
      if (!bc) {
        const i = mine[section].findIndex((m) => eqi(m.label, c.label));
        if (i >= 0) slot = slotOf(mine[section][i]!, i);
      }
      return { label: c.label, presets: [...c.presets], slot };
    });
  const plan: PlanRowSpec[] = current.plan.map((r) => {
    const br = old.plan.find((x) => eqi(x.label, r.label));
    let key = br ? baseKey(br) : NO_ROW;
    if (!br) {
      const m = mine.plan.find((x) => eqi(x.label, r.label));
      if (m) key = baseKey(m);
    }
    return { label: r.label, presets: [...r.presets], why: [...(r.why ?? [])], key };
  });
  return {
    problem: cols('problem'),
    steps: cols('steps'),
    plan,
    findings: [...current.findings],
    cc: [...current.cc],
    caseTypes: [...current.caseTypes],
    photoCats: current.photoCats.map((c: PhotoCategory) => ({ ...c })),
    shots: current.shots.map((s: ShotSpec) => ({ ...s })),
  };
}

/* ------------------------------ the clinical tools ------------------------------ */

/**
 * What the owner changed in a specialty's standard tool list since the dentist's clinical section was started or last brought up to
 * date. A tool is NEW only when the owner added it (it is not in `baseTools`) and the dentist has not already listed it themselves
 * (on or off: a tool the dentist switched off is a choice, not something new). Tools are named by id; the screen gives them names.
 */
export function diffClinical(clinical: ClinicalConfig | undefined, stdWidgets: readonly string[]): ListChange[] {
  if (!clinical) return [];
  const added = stdWidgets.filter((id) => !clinical.baseTools.includes(id) && !clinical.tools.some((t) => t.id === id));
  const removed = clinical.baseTools.filter((id) => !stdWidgets.includes(id));
  return added.length || removed.length ? [{ section: 'clinical', added, removed }] : [];
}

/** Append the tools the owner added to the dentist's list (switched on, at the end). The dentist's own choices are never touched. */
export function addNewTools(clinical: ClinicalConfig, stdWidgets: readonly string[]): { clinical: ClinicalConfig; added: number } {
  const fresh = diffClinical(clinical, stdWidgets).flatMap((c) => c.added);
  const tools = [...clinical.tools, ...fresh.map((id) => ({ id, on: true }))];
  return { clinical: { ...clinical, tools, baseTools: [...stdWidgets] }, added: fresh.length };
}

/** [Keep mine]: the new standard list is now the one the dentist's section is based on. */
export const rebaseClinical = (clinical: ClinicalConfig, stdWidgets: readonly string[]): ClinicalConfig => ({ ...clinical, baseTools: [...stdWidgets] });

/* ------------------------------ a changed default order of tools ------------------------------ */

const swapped = <T,>(list: readonly T[], a: number, b: number): T[] => {
  const out = [...list];
  out[a] = list[b]!;
  out[b] = list[a]!;
  return out;
};

/**
 * Bring a dentist's clinical section up to a changed DEFAULT order of two tools (see `TOOL_ORDER_REVISIONS`: the cephalogram now comes before the
 * orthodontic analysis). The section remembers the standard order it was started from (`baseTools`). When that still has the old pair order:
 *  - and the dentist's switched-on standard tools still stand in exactly that standard order (they never reordered), the two tools swap
 *    places in the dentist's list too, so a template that simply followed the standard now follows the new one;
 *  - otherwise the dentist's own order is left alone and only the remembered standard order moves on.
 * Either way the remembered order is the new one afterwards, so this happens once. Nothing else is touched. The same section is returned
 * when there is nothing to do. Pure; applied where a template becomes a specialty, and stored by the template's next save.
 */
export function upgradeClinicalOrder(clinical: ClinicalConfig, specialtyId: string): ClinicalConfig {
  let next = clinical;
  for (const step of TOOL_ORDER_REVISIONS) {
    if (step.specialty !== specialtyId) continue;
    const base = next.baseTools;
    const at = base.indexOf(step.before);
    if (at < 0 || base[at + 1] !== step.tool) continue; // the remembered standard already has the new order (or never had the pair)
    const on = effectiveWidgets(next);
    const standardOn = base.filter((id) => on.includes(id));
    const mine = on.filter((id) => base.includes(id));
    const untouched = standardOn.length === mine.length && standardOn.every((id, i) => id === mine[i]);
    const a = next.tools.findIndex((t) => t.id === step.before);
    const b = next.tools.findIndex((t) => t.id === step.tool);
    next = { ...next, baseTools: swapped(base, at, at + 1), ...(untouched && a >= 0 && b >= 0 ? { tools: swapped(next.tools, a, b) } : {}) };
  }
  return next;
}
