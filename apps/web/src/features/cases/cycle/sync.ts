/**
 * Writing the diagnosis FOR the dentist, and keeping it in step with his records. The records are the clinical tools' data (the tooth chart, the gum chart,
 * a ceph table...). What they imply is worked out in `autoDiagnosis.ts`; this file puts it into the two stores a dentist can also type into, WITHOUT changing
 * their shapes: a problem chip `{ text, hl }` in a column of `case.problem`, and a key finding `{ text, flag }` in `case.findings`.
 *
 * MEMORY. What was written for which record is remembered INSIDE the tool's own data, under an underscore key (like the plan chart's `_applied`):
 *
 *     widgets[toolId]._auto = { [itemId]: { problem?: { slot, text }, finding?: { text }, key?: 'on' | 'off', off?: true } }
 *
 *   itemId   the option id of a tooth-chart item ("caries.deep"), or the suggestion id of a tool item ("problem|diagnosis|stage iii...").
 *   problem  the chip this record wrote: the column slot and the exact text it put there.
 *   finding  the key finding this record wrote (exact text).
 *   key      the dentist's own word in this case: 'on' = he starred it (never dropped), 'off' = he took it out (never written again).
 *   off      he deleted or edited the problem chip: it is not written again while the record stays.
 *   An entry that is just `{}` means "seen, nothing written" (a chip he typed himself already said it, or the item has no column).
 *
 * RULES, applied on every change of a record, inside the SAME editor update as the record itself (so one Undo takes the record and its chips back together):
 *  - a new record writes its chip (never a second one when the dentist already typed the same words; the match ignores case);
 *  - when the teeth of a record change, ITS chip is rewritten; a chip the dentist edited by hand is left alone and forgotten;
 *  - when the record is gone, its chip goes with it (an unedited one); a chip he deleted stays deleted;
 *  - the key findings are the best few by `keyRules.ts` (at most 5 chosen by the rules), plus every item he starred.
 *
 * NOTHING is written by opening a case. A case that already holds records but no memory (an older case) is left alone until the dentist taps
 * "Write it from my records" (`writeFromRecords`); from then on it syncs like any other.
 */
import type { ToothOptionTree } from '@casecapture/shared';
import { isPlanStepWidget } from '@casecapture/shared';
import type { CaseRecord, Tag } from '@/domain/types';
import { getSpecialty, useEditor } from '@/app/stores';
import type { Specialty } from '@/features/specialties/catalog';
import { toolIdsForStep } from '@/features/specialties/widgets/effective';
import { toolOf } from '@/features/specialties/widgets/registry';
import type { Lang } from '@/features/specialties/widgets/schema';
import { treeFor } from '@/features/specialties/widgets/teeth/options.store';
import { eqi } from '@/lib/text';
import { TEETH_TOOL, deriveDiagnosis, diagnosisLang, type DiagnosisItem } from './autoDiagnosis';
import { pickAutoKeys, type KeyCandidate } from './keyRules';
import { getKeyTaught, loadKeyTaught, useKeyTaught, type KeyTaught } from './keyTaught';
import { keepAsProblemOnDraft } from './problemList';
import { forKeysOf, writeJourney } from '../journey';
import { writePointKinds } from '../pointKinds';
import { writePointPhotos } from '../pointPhotos';
import { writeProblemPlans } from '../problemPlans';
import { beforeMapOf, carryRowLinks, heirsOf, rowRefsOf } from '../rowLinks';
import type { RowRef } from '../toothRows';

/* ---------------------------------------------------------------- the memory */

export interface AutoEntry {
  problem?: { slot: string; text: string };
  finding?: { text: string };
  key?: 'on' | 'off';
  off?: true;
}
export type AutoMemory = Record<string, AutoEntry>;

const isRecord = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const MEMORY_MAX = 200;

/** The memory of one tool's data, read tolerantly (anything unexpected is ignored). */
export function readAuto(data: unknown): AutoMemory {
  const raw = isRecord(data) ? data._auto : undefined;
  const out: AutoMemory = {};
  if (!isRecord(raw)) return out;
  for (const [id, e] of Object.entries(raw).slice(0, MEMORY_MAX)) {
    if (id === '__proto__' || !isRecord(e)) continue;
    const entry: AutoEntry = {};
    if (isRecord(e.problem) && typeof e.problem.slot === 'string' && typeof e.problem.text === 'string') entry.problem = { slot: e.problem.slot, text: e.problem.text };
    if (isRecord(e.finding) && typeof e.finding.text === 'string') entry.finding = { text: e.finding.text };
    if (e.key === 'on' || e.key === 'off') entry.key = e.key;
    if (e.off === true) entry.off = true;
    out[id] = entry;
  }
  return out;
}

/** The tool's data with this memory (the memory key is left out when there is nothing to remember). Other keys are kept as they are. */
export function withAuto(data: unknown, memory: AutoMemory): Record<string, unknown> {
  const base = isRecord(data) ? { ...data } : {};
  delete base._auto;
  if (Object.keys(memory).length) base._auto = memory;
  return base;
}

/** `v` (what a tool's form handed over) with the memory the case already holds for that tool: only the sync ever changes it, a form must never lose it. */
export function carryAuto(previous: unknown, v: unknown): unknown {
  const memory = readAuto(previous);
  if (!isRecord(v)) return v;
  if (!Object.keys(memory).length) {
    if (!('_auto' in v)) return v;
    const { _auto: _drop, ...rest } = v;
    return rest;
  }
  return { ...v, _auto: memory };
}

/** Does any tool of the case hold a memory (the diagnosis was written for this case at least once)? */
export function hasAutoMemory(widgets: Record<string, unknown> | undefined): boolean {
  return Object.values(widgets ?? {}).some((v) => Object.keys(readAuto(v)).length > 0);
}

/* ---------------------------------------------------------------- the context */

export interface SyncContext {
  sp: Specialty;
  tree: ToothOptionTree;
  /** The language of the chips: the case's. */
  lang: Lang;
  taught: KeyTaught;
}

/** The context of the open editor: the specialty, the option tree, the case's language and what the dentist taught. */
export function contextOf(c: Pick<CaseRecord, 'specialty' | 'output' | 'widgets'>): SyncContext {
  return { sp: getSpecialty(c.specialty), tree: treeFor(c), lang: diagnosisLang(c), taught: getKeyTaught() };
}

/* ---------------------------------------------------------------- helpers over the draft */

const tagsOf = (d: CaseRecord, slot: string): Tag[] => (d.problem ??= {})[slot] ?? [];
const indexOfTag = (d: CaseRecord, slot: string, text: string): number => tagsOf(d, slot).findIndex((t) => t.text === text);
const hasTag = (d: CaseRecord, slot: string, text: string): boolean => tagsOf(d, slot).some((t) => eqi(t.text, text));
/** Does the column already say it, in the words of today or in the older words the app used for the same record ("Pocket · calculus: 16" before "Calculus: 16")? */
const hasItemTag = (d: CaseRecord, slot: string, it: Pick<DiagnosisItem, 'text' | 'legacy'>): boolean => [it.text, ...(it.legacy ?? [])].some((x) => hasTag(d, slot, x));

function loadMemories(d: CaseRecord): Map<string, AutoMemory> {
  const out = new Map<string, AutoMemory>();
  for (const [tool, data] of Object.entries(d.widgets ?? {})) {
    const m = readAuto(data);
    if (Object.keys(m).length) out.set(tool, m);
  }
  return out;
}

function saveMemories(d: CaseRecord, memories: Map<string, AutoMemory>): void {
  const widgets = { ...(d.widgets ?? {}) };
  for (const [tool, memory] of memories) {
    // a tool with nothing remembered and no data of its own is left exactly as it is (no empty record is invented)
    if (!isRecord(widgets[tool]) && !Object.keys(memory).length) continue;
    widgets[tool] = withAuto(widgets[tool], memory);
  }
  d.widgets = widgets;
}

/** The tools whose records were read this time: a memory of any other tool (not loaded, dropped by the template) is left alone. */
function evaluatedTools(d: CaseRecord, sp: Specialty): Set<string> {
  const ids = toolIdsForStep(sp, d.widgets ?? {}).filter((id) => !isPlanStepWidget(id) && !!toolOf(id));
  return new Set([TEETH_TOOL, ...ids]);
}

/* ---------------------------------------------------------------- the sync */

/**
 * Bring the problem list and the key findings of `d` (the editor's draft, inside an update) in step with the records. Returns how many chips it wrote, rewrote or
 * removed. Pure over the draft: it reads nothing but `d` and `ctx`.
 */
export function syncDiagnosis(d: CaseRecord, ctx: SyncContext, opts: { before?: readonly RowRef[] } = {}): number {
  const items = deriveDiagnosis(d, ctx.sp, ctx.tree, ctx.lang, { taught: ctx.taught });
  const memories = loadMemories(d);
  for (const it of items) if (!memories.has(it.tool)) memories.set(it.tool, {});
  let touched = carryMemory(d, items, memories, opts.before);
  const entryOf = (it: Pick<DiagnosisItem, 'tool' | 'id'>): AutoEntry => (memories.get(it.tool)![it.id] ??= {});
  const ref = (it: Pick<DiagnosisItem, 'tool' | 'id'>) => `${it.tool}|${it.id}`;

  // a chip the dentist deleted or edited since the last time is his now: hands off, and not written again while the record stays
  for (const it of items) {
    const e = entryOf(it);
    if (e.problem && indexOfTag(d, e.problem.slot, e.problem.text) < 0) {
      delete e.problem;
      e.off = true;
    }
    if (e.finding && !d.findings.some((f) => f.text === e.finding!.text)) {
      delete e.finding;
      e.key = 'off';
    }
  }

  // which items the rules make key: those the dentist has not decided by hand, the best few
  const candidates: KeyCandidate[] = items.filter((it) => !entryOf(it).key).map((it) => ({ ref: ref(it), rank: it.rank, order: it.order }));
  const autoKeys = pickAutoKeys(candidates);

  for (const it of items) {
    const e = entryOf(it);
    problemSide(d, it, e, () => touched++);
    keySide(d, it, e, e.key === 'on' || autoKeys.has(ref(it)), () => touched++);
  }

  // records that are gone: their unedited chips go with them
  const here = new Set(items.map(ref));
  const evaluated = evaluatedTools(d, ctx.sp);
  for (const [tool, memory] of memories) {
    if (!evaluated.has(tool)) continue;
    for (const [id, e] of Object.entries(memory)) {
      if (here.has(`${tool}|${id}`)) continue;
      if (e.problem) {
        const at = indexOfTag(d, e.problem.slot, e.problem.text);
        if (at >= 0) {
          d.problem[e.problem.slot] = tagsOf(d, e.problem.slot).filter((_, i) => i !== at);
          touched++;
        }
      }
      if (e.finding) {
        const at = d.findings.findIndex((f) => f.text === e.finding!.text);
        if (at >= 0) {
          d.findings = d.findings.filter((_, i) => i !== at);
          touched++;
        }
      }
      delete memory[id];
    }
  }
  saveMemories(d, memories);
  return touched;
}

/**
 * The tooth chart's rows changed (an option on two teeth that were ONE row is now two, a tooth joined a row, a row was split): what the dentist decided about the row that is gone is carried
 * to the rows that now hold its teeth, so his decisions are not lost with it. His word on the key finding ('on' = starred, 'off' = taken out) and "he took the chip out" go to each of them; the chip
 * the app wrote for it is replaced by the chips of the rows, in its place and still highlighted if he had highlighted it; a key finding he starred is replaced by the rows' key findings,
 * red as it was. A key finding that only the rules chose is left to the rules. Returns how many chips and key findings were rewritten.
 */
function carryMemory(d: CaseRecord, items: readonly DiagnosisItem[], memories: Map<string, AutoMemory>, before?: readonly RowRef[]): number {
  const memory = memories.get(TEETH_TOOL);
  if (!memory) return 0;
  const rows = rowRefsOf(items);
  const have = new Set(rows.map((r) => r.id));
  const beforeTeeth = beforeMapOf(before);
  let touched = 0;
  for (const [id, e] of Object.entries(memory)) {
    if (have.has(id)) continue;
    const heirs = heirsOf(id, rows, beforeTeeth)
      .map((r) => items.find((it) => it.tool === TEETH_TOOL && it.id === r.id))
      .filter((it): it is DiagnosisItem => !!it);
    if (!heirs.length) continue;
    for (const it of heirs) {
      const he = (memory[it.id] ??= {});
      if (e.key && !he.key) he.key = e.key;
    }
    // the chip it wrote: replaced in its place by the chips of its heirs (his deletion or edit of it goes to them as "hands off")
    const at = e.problem ? indexOfTag(d, e.problem.slot, e.problem.text) : -1;
    if (e.problem && at < 0) for (const it of heirs) (memory[it.id] ??= {}).off = true;
    if (e.off) for (const it of heirs) (memory[it.id] ??= {}).off = true;
    if (e.problem && at >= 0) {
      const old = tagsOf(d, e.problem.slot)[at]!;
      d.problem[e.problem.slot] = tagsOf(d, e.problem.slot).filter((_, i) => i !== at);
      let place = at;
      for (const it of heirs) {
        const he = memory[it.id]!;
        if (he.problem || he.off || !it.problem) continue;
        const list = tagsOf(d, it.problem.slot);
        const existing = list.find((t) => eqi(t.text, it.text) || (it.legacy ?? []).some((x) => eqi(t.text, x)));
        if (existing) {
          he.problem = { slot: it.problem.slot, text: existing.text };
          continue;
        }
        const chip: Tag = { text: it.text, hl: old.hl };
        if (it.problem.slot === e.problem.slot) {
          d.problem[it.problem.slot] = [...list.slice(0, place), chip, ...list.slice(place)];
          place++;
        } else d.problem[it.problem.slot] = [...list, chip];
        he.problem = { slot: it.problem.slot, text: it.text };
      }
      touched++;
    }
    // the key finding it wrote: his own star goes to the rows; one the rules chose is taken out here and the rules choose again
    const fi = e.finding ? d.findings.findIndex((f) => f.text === e.finding!.text) : -1;
    if (fi >= 0) {
      const old = d.findings[fi]!;
      d.findings = d.findings.filter((_, i) => i !== fi);
      if (e.key === 'on') {
        let place = fi;
        for (const it of heirs) {
          const he = memory[it.id]!;
          if (he.finding || he.key === 'off') continue;
          const twin = d.findings.find((f) => eqi(f.text, it.text));
          if (twin) {
            he.finding = { text: twin.text };
            continue;
          }
          d.findings = [...d.findings.slice(0, place), { text: it.text, flag: old.flag }, ...d.findings.slice(place)];
          place++;
          he.finding = { text: it.text };
        }
      }
      touched++;
    }
    delete memory[id];
  }
  return touched;
}

/** The problem chip of one item: written, rewritten, or left alone. */
function problemSide(d: CaseRecord, it: DiagnosisItem, e: AutoEntry, touch: () => void): void {
  const want = it.keyOnly ? undefined : it.problem;
  if (e.problem) {
    const at = indexOfTag(d, e.problem.slot, e.problem.text);
    if (at < 0) {
      // the dentist deleted or edited it: hands off, and it is not written again while the record stays
      delete e.problem;
      e.off = true;
      return;
    }
    if (!want) {
      delete e.problem; // the specialty has no such column any more: the chip stays, as his
      return;
    }
    if (want.slot === e.problem.slot && it.text === e.problem.text) return;
    const old = tagsOf(d, e.problem.slot)[at]!;
    d.problem[e.problem.slot] = tagsOf(d, e.problem.slot).filter((_, i) => i !== at);
    const existing = tagsOf(d, want.slot).find((t) => eqi(t.text, it.text) || (it.legacy ?? []).some((x) => eqi(t.text, x)));
    if (existing) {
      e.problem = { slot: want.slot, text: existing.text }; // already said that way: the old chip simply goes
    } else if (want.slot === e.problem.slot) {
      const list = tagsOf(d, want.slot);
      d.problem[want.slot] = [...list.slice(0, at), { text: it.text, hl: old.hl }, ...list.slice(at)];
      e.problem = { slot: want.slot, text: it.text };
    } else {
      d.problem[want.slot] = [...tagsOf(d, want.slot), { text: it.text, hl: old.hl }];
      e.problem = { slot: want.slot, text: it.text };
    }
    touch();
    return;
  }
  if (!want || e.off) return;
  if (hasItemTag(d, want.slot, it)) return; // typed by the dentist already (in today's words or the older ones): never doubled
  d.problem[want.slot] = [...tagsOf(d, want.slot), { text: it.text, hl: false }];
  e.problem = { slot: want.slot, text: it.text };
  touch();
}

/** The key finding of one item: written, rewritten, removed, or left alone. */
function keySide(d: CaseRecord, it: DiagnosisItem, e: AutoEntry, wanted: boolean, touch: () => void): void {
  if (e.finding) {
    const at = d.findings.findIndex((f) => f.text === e.finding!.text);
    if (at < 0) {
      // deleted or edited by hand
      delete e.finding;
      if (wanted) e.key = 'off';
      return;
    }
    if (!wanted) {
      d.findings = d.findings.filter((_, i) => i !== at);
      delete e.finding;
      touch();
      return;
    }
    if (it.text === e.finding.text) return;
    const old = d.findings[at]!;
    const twin = d.findings.findIndex((f, i) => i !== at && [it.text, ...(it.legacy ?? [])].some((x) => eqi(f.text, x)));
    // already said that way (by the dentist): the old one simply goes and the memory points at the one that stays
    const stays = twin >= 0 ? d.findings[twin]!.text : it.text;
    d.findings = twin >= 0 ? d.findings.filter((_, i) => i !== at) : d.findings.map((f, i) => (i === at ? { text: it.text, flag: old.flag } : f));
    e.finding = { text: stays };
    touch();
    return;
  }
  if (!wanted || e.key === 'off') return;
  if (d.findings.some((f) => [it.text, ...(it.legacy ?? [])].some((x) => eqi(f.text, x)))) return; // typed already (in today's words or the older ones)
  d.findings = [...d.findings, { text: it.text, flag: it.rank.flag }];
  e.finding = { text: it.text };
  touch();
}

/* ---------------------------------------------------------------- when to sync, and the actions */

/** Records exist but nothing was ever written for them (an older case): the dentist is offered "Write it from my records" instead of a silent rewrite. */
export function needsFirstWrite(c: CaseRecord, ctx: SyncContext = contextOf(c)): boolean {
  if (hasAutoMemory(c.widgets)) return false;
  return deriveDiagnosis(c, ctx.sp, ctx.tree, ctx.lang, { taught: ctx.taught }).length > 0;
}

/**
 * Called by the code that writes a tool's data, on the editor's draft AFTER the new data was put in (and with `before` = whether the case was ready to sync
 * BEFORE the change, from {@link readyToSync}). Nothing happens for a case that was waiting for its first write.
 */
export function syncDiagnosisNow(d: CaseRecord, ready: boolean, before?: readonly RowRef[]): number {
  if (!ready) return 0;
  void loadKeyTaught();
  return syncDiagnosis(d, contextOf(d), before ? { before } : {});
}

/** Ask this on the draft BEFORE writing a tool's data: false for an older case that holds records and no memory yet. */
export const readyToSync = (d: CaseRecord): boolean => !needsFirstWrite(d);

/**
 * Store a tool's new data on the editor's draft, and (with the connected flow on) bring the diagnosis in step with it: the ONE place every tool's form writes
 * through (the Clinical step, the gum chart's "tooth is missing"). The memory the case holds for the tool always survives the write. Must run inside
 * `useEditor.update`, so the data and its chips are one undo step.
 */
export function writeToolOnDraft(d: CaseRecord, toolId: string, next: unknown, cycle: boolean): void {
  const ready = cycle && readyToSync(d);
  // the tooth chart's rows before the change: what is linked to a row that goes (a tooth joins it, leaves it, the row splits) follows to the rows that hold its teeth
  const before = toolId === TEETH_TOOL && hasToothLinks(d) ? rowsOfDraft(d) : undefined;
  d.widgets = { ...(d.widgets ?? {}), [toolId]: carryAuto(d.widgets?.[toolId], next) };
  if (before) carryLinksOnDraft(d, before);
  syncDiagnosisNow(d, ready, before);
}

const hasToothLinks = (d: CaseRecord): boolean =>
  [...Object.keys(d.pointPhotos?.points ?? {}), ...Object.keys(d.pointKinds?.k ?? {}), ...Object.keys(d.problemPlans ?? {}), ...forKeysOf(d.journey)].some((k) => k.startsWith('i:teeth|'));

/** The tooth rows of the draft as the records imply them now. */
function rowsOfDraft(d: CaseRecord): RowRef[] {
  const ctx = contextOf(d);
  return rowRefsOf(deriveDiagnosis(d, ctx.sp, ctx.tree, ctx.lang, { taught: ctx.taught }));
}

/** The links stored under a row that is no longer there go to the rows of today (see rowLinks.ts), on the draft. Returns whether anything moved. */
export function carryLinksOnDraft(d: CaseRecord, before?: readonly RowRef[], at = Date.now()): boolean {
  const moved = carryRowLinks(d, rowsOfDraft(d), { at, ...(before ? { before } : {}) });
  if (!moved) return false;
  if (moved.pointPhotos) writePointPhotos(d, moved.pointPhotos);
  if (moved.pointKinds) writePointKinds(d, moved.pointKinds);
  if (moved.problemPlans) writeProblemPlans(d, moved.problemPlans);
  if (moved.journey) writeJourney(d, moved.journey);
  return true;
}

/** The dentist's "Write it from my records": the whole diagnosis, in ONE undo step. */
export function writeFromRecords(): void {
  void loadKeyTaught();
  useEditor.getState().update((d) => {
    syncDiagnosis(d, contextOf(d));
  });
}

/** Is there a key finding with these words? (The star of a problem chip is lit when there is.) */
export const isKeyText = (c: Pick<CaseRecord, 'findings'>, text: string): boolean => c.findings.some((f) => eqi(f.text, text));

/**
 * The star on a problem chip, on the draft. A chip the app wrote is tied to its record: starring it makes the key finding (red when the rules say severe),
 * remembers it as the dentist's own choice in this case and teaches the preference; un-starring takes it out and teaches the opposite. A chip he typed himself has
 * no record behind it: the star just adds or removes the finding with the same words.
 */
export function setKeyOnDraft(d: CaseRecord, slot: string, text: string, on: boolean, ctx: SyncContext): { taught?: [string, 'on' | 'off'] } {
  const memories = loadMemories(d);
  let found: { tool: string; id: string; e: AutoEntry } | undefined;
  for (const [tool, memory] of memories) {
    for (const [id, e] of Object.entries(memory)) {
      if (!found && e.problem && e.problem.slot === slot && e.problem.text === text) found = { tool, id, e };
    }
  }
  // a finding a tool wrote WITHOUT a problem chip has no slot: it is found by the words of its key finding
  if (!found) {
    for (const [tool, memory] of memories) {
      for (const [id, e] of Object.entries(memory)) {
        if (!found && !e.problem && e.finding && e.finding.text === text) found = { tool, id, e };
      }
    }
  }
  if (!found) {
    if (on) {
      if (!isKeyText(d, text)) d.findings = [...d.findings, { text, flag: false }];
    } else d.findings = d.findings.filter((f) => !eqi(f.text, text));
    return {};
  }
  const { e } = found;
  const item = deriveDiagnosis(d, ctx.sp, ctx.tree, ctx.lang, { taught: ctx.taught }).find((x) => x.tool === found!.tool && x.id === found!.id);
  if (on) {
    e.key = 'on';
    if (!d.findings.some((f) => eqi(f.text, text))) {
      d.findings = [...d.findings, { text, flag: item?.rank.flag ?? false }];
      e.finding = { text };
    }
  } else {
    e.key = 'off';
    const mine = e.finding?.text;
    d.findings = d.findings.filter((f) => (mine !== undefined ? f.text !== mine : true) && !eqi(f.text, text));
    delete e.finding;
  }
  saveMemories(d, memories);
  return item ? { taught: [item.teachKey, on ? 'on' : 'off'] } : {};
}

/** The star of a problem chip: one undo step, and the choice is taught for the next case. */
export function setKeyFinding(slot: string, text: string, on: boolean): void {
  void loadKeyTaught();
  let taught: [string, 'on' | 'off'] | undefined;
  useEditor.getState().update((d) => {
    const ctx = contextOf(d);
    // a key finding no chip says stays a problem when it stops being a key finding
    if (!on && !slot) keepAsProblemOnDraft(d, ctx.sp, text);
    taught = setKeyOnDraft(d, slot, text, on, ctx).taught;
  });
  if (taught) useKeyTaught.getState().teach(taught[0], taught[1]);
}

/**
 * Take a problem out of the diagnosis, on the draft: its chip in every column and its key finding go, and the records that wrote it are told the dentist does not want it
 * (the same `off` word the sync leaves when a chip is deleted by hand), so nothing writes it again while the record stays. A case that was never written (an older case
 * waiting for "Write it from my records") keeps its memory untouched: only the words go.
 */
export function removeProblemOnDraft(d: CaseRecord, text: string, ctx: SyncContext): void {
  if (!needsFirstWrite(d, ctx)) {
    const memories = loadMemories(d);
    const says = (x: string) => eqi(x, text);
    const forget = (e: AutoEntry) => {
      delete e.problem;
      delete e.finding;
      e.off = true;
      e.key = 'off';
    };
    for (const it of deriveDiagnosis(d, ctx.sp, ctx.tree, ctx.lang, { taught: ctx.taught })) {
      if (!says(it.text) && !(it.legacy ?? []).some(says)) continue;
      if (!memories.has(it.tool)) memories.set(it.tool, {});
      forget((memories.get(it.tool)![it.id] ??= {}));
    }
    // a record whose chip or key finding carries these words (written under older words, say)
    for (const memory of memories.values()) {
      for (const e of Object.values(memory)) if ((e.problem && says(e.problem.text)) || (e.finding && says(e.finding.text))) forget(e);
    }
    saveMemories(d, memories);
  }
  for (const slot of Object.keys(d.problem ?? {})) {
    const list = d.problem[slot] ?? [];
    if (list.some((t) => eqi(t.text, text))) d.problem[slot] = list.filter((t) => !eqi(t.text, text));
  }
  d.findings = d.findings.filter((f) => !eqi(f.text, text));
}
