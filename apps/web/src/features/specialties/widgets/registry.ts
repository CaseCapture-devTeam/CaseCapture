/**
 * The registry of clinical tools: every file `tools/<id>.tool.ts` registers itself by exporting `tool`; nothing else needs editing
 * (the catalogue line in `packages/shared/src/content.ts` is the one other place a new tool is named, and a test fails if the two
 * disagree). Everything else (schemas, slide definitions, editors, the review document) is derived from here.
 *
 * This module holds data and pure functions only: no React, no UI. Forms are loaded on demand through `tool.editor`.
 */
import type { CaseRecord } from '@/domain/types';
import { patientInfoOf, type BandReading, type InputType, type ReadContext } from './context';
import type { InputRef } from './inputs';
import { interpret, type Field, type FieldResult, type Reading, type WidgetSchema } from './schema';
import type { ClinicalTool, StaleProposal, WidgetDef } from './tool';

// One module per tool, found by file name and loaded ON DEMAND: a case only pays for its own specialty's tools (see `ensureTools`).
// A tool's id is its file name (a test checks this).
const loaders = import.meta.glob<ClinicalTool>('./tools/*.tool.{ts,tsx}', { import: 'tool' });
const idOfPath = (path: string): string => path.replace(/^.*\/([^/]+)\.tool\.tsx?$/, '$1');
const LOADER_BY_ID = new Map(Object.entries(loaders).map(([path, load]) => [idOfPath(path), load] as const));
const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** Ids of every tool of the app, known without loading any of them. */
export const TOOL_IDS: readonly string[] = [...LOADER_BY_ID.keys()].sort();

/**
 * The tools loaded so far, by id (no prototype, so an id like "constructor" is simply unknown), with their definitions and schemas.
 * They fill up as `ensureTools` loads tools; the synchronous readers (`toolOf`, `WIDGET_DEFS`, `widgetHasData`…) see whatever is
 * loaded, and a tool that is not loaded reads as unknown. So every entry point that works on a case awaits `ensureCaseTools` first
 * (the editor when it opens a case, the exports, the preview).
 */
export const TOOL_BY_ID: Record<string, ClinicalTool> = Object.create(null) as Record<string, ClinicalTool>;
export const WIDGET_DEFS: Record<string, WidgetDef> = Object.create(null) as Record<string, WidgetDef>;
export const WIDGET_SCHEMAS: Record<string, WidgetSchema> = Object.create(null) as Record<string, WidgetSchema>;
/** The loaded tools in id order: always the same array object, so an importer sees the current list. */
export const TOOLS: ClinicalTool[] = [];

export const toolOf = (id: string): ClinicalTool | undefined => TOOL_BY_ID[id];

function register(tool: ClinicalTool) {
  if (TOOL_BY_ID[tool.id]) return;
  TOOL_BY_ID[tool.id] = tool;
  WIDGET_DEFS[tool.id] = tool.def;
  if (tool.schema) WIDGET_SCHEMAS[tool.id] = tool.schema;
  TOOLS.push(tool);
  TOOLS.sort(byId);
}

const loading = new Map<string, Promise<ClinicalTool | undefined>>();
function loadOne(id: string): Promise<ClinicalTool | undefined> {
  const have = TOOL_BY_ID[id];
  if (have) return Promise.resolve(have);
  const load = LOADER_BY_ID.get(id);
  if (!load) return Promise.resolve(undefined);
  let p = loading.get(id);
  if (!p) {
    p = load().then(
      (tool) => {
        register(tool);
        return tool;
      },
      (e: unknown) => {
        loading.delete(id); // a failed load (offline) may be tried again
        throw e;
      },
    );
    loading.set(id, p);
  }
  return p;
}

/**
 * Load these tools, and the tools their calculations read (typed inputs), so the synchronous readers know them. Unknown ids are
 * ignored. Safe to call again and again: a loaded tool costs nothing.
 */
export async function ensureTools(ids: Iterable<string>): Promise<void> {
  const seen = new Set<string>();
  let wave = [...ids].filter((id) => LOADER_BY_ID.has(id));
  while (wave.length) {
    const fresh = [...new Set(wave)].filter((id) => !seen.has(id));
    fresh.forEach((id) => seen.add(id));
    const tools = await Promise.all(fresh.map(loadOne));
    wave = tools.flatMap((t) => (t?.schema ? crossToolInputs(t.schema).map((x) => x.ref.tool) : [])).filter((id) => LOADER_BY_ID.has(id) && !seen.has(id));
  }
}

/** The tools a case needs: its specialty's, and every tool it holds data for (a case keeps the data of a tool its specialty dropped). */
export const caseToolIds = (c: Partial<Pick<CaseRecord, 'widgets'>>, specialtyWidgets: readonly string[]): string[] => [...new Set([...specialtyWidgets, ...Object.keys(c.widgets ?? {})])];

/** Load every tool a case needs (see {@link ensureTools}). */
export const ensureCaseTools = (c: Partial<Pick<CaseRecord, 'widgets'>>, specialtyWidgets: readonly string[]): Promise<void> => ensureTools(caseToolIds(c, specialtyWidgets));

/** Are all these tools loaded already? Lets a synchronous caller skip waiting. */
export const toolsLoaded = (ids: Iterable<string>): boolean => [...ids].every((id) => !LOADER_BY_ID.has(id) || !!TOOL_BY_ID[id]);

/** Load every tool (the review document, tests). */
export const ensureAllTools = (): Promise<void> => ensureTools(TOOL_IDS);

// Tests read tools synchronously without a case to open, so a test run loads them all up front. The test of the lazy loading itself
// turns this off with `globalThis.__LAZY_TOOLS__ = true` before it imports this file. (`MODE` is a build-time constant: the line
// is gone from the production bundle.)
if (import.meta.env.MODE === 'test' && !(globalThis as { __LAZY_TOOLS__?: boolean }).__LAZY_TOOLS__) await ensureAllTools();

/* ---------------------------------------------------------------- reading a whole case */

/**
 * What a reading needs besides the tool's own data: the patient's sex and age (for norms) and a way to read a value of ANOTHER tool of
 * the same case (for typed inputs). One context serves a whole case; other tools are read once and kept. A tool that (directly or
 * through others) reads itself gets "missing", never a loop.
 */
export function readContextFor(
  c: Pick<CaseRecord, 'patient'> & Partial<Pick<CaseRecord, 'widgets'>>,
  now?: Date,
  /**
   * The schema of a tool as the specialty's template shapes it (edited norms, hidden fields). Left out, the built-in schema is read. A caller that
   * knows the specialty passes it (see `readContextForSpecialty` in effective.ts), so what one tool reads from another follows the same norms as the
   * form of the tool it comes from.
   */
  schemaOf?: (toolId: string) => WidgetSchema | undefined,
): ReadContext {
  const widgets = c.widgets ?? {};
  const readings = new Map<string, Reading>();
  const busy = new Set<string>();
  /** The reading of another tool (once per tool), or undefined for an unknown tool, a tool without a schema, or a loop. */
  const readingOf = (toolId: string): Reading | undefined => {
    const tool = toolOf(toolId);
    const schema = tool?.schema && (schemaOf?.(toolId) ?? tool.schema);
    if (!schema || busy.has(toolId)) return undefined;
    busy.add(toolId);
    try {
      let reading = readings.get(toolId);
      if (!reading) {
        reading = interpret(schema, widgets[toolId], ctx);
        readings.set(toolId, reading);
      }
      return reading;
    } finally {
      busy.delete(toolId);
    }
  };
  const ctx: ReadContext = {
    patient: patientInfoOf(c.patient, now),
    external: (toolId, key) => {
      const tool = toolOf(toolId);
      if (!tool || busy.has(toolId)) return undefined;
      const given = tool.provides?.[key];
      if (given) return given.read(widgets[toolId]);
      const r = readingOf(toolId)?.fields[key];
      return r?.filled ? r.value : undefined;
    },
    externalBand: (toolId, key) => bandOf(readingOf(toolId)?.fields[key]),
  };
  return ctx;
}

/**
 * The graded reading of a number field: its value, which side of its norm it falls on, and the wording of its band. `undefined` when it is
 * not a number, has no value, or has no norm for this patient (an adult-only value of a child): then it is not graded and nothing is said.
 */
export function bandOf(r: FieldResult | undefined): BandReading | undefined {
  if (!r?.filled || typeof r.value !== 'number' || !r.normText) return undefined;
  return { value: r.value, at: r.direction ?? 'normal', label: r.interpretation, abbr: r.abbr, display: r.display };
}

/** A confirmed suggestion of a case that no longer matches what the app suggests, with the tool it belongs to. */
export interface StaleConfirmation extends StaleProposal {
  tool: string;
}

/**
 * The accepted suggestions of this case that are out of date (the records behind them changed since the dentist accepted), across the
 * tools of its specialty. Needs the case's tools loaded (see ensureCaseTools). Reads only; nothing is changed.
 */
export function staleConfirmations(c: Pick<CaseRecord, 'patient'> & Partial<Pick<CaseRecord, 'widgets'>>, specialtyWidgets: readonly string[]): StaleConfirmation[] {
  const widgets = c.widgets ?? {};
  const rc = readContextFor(c);
  return specialtyWidgets.flatMap((id) => {
    const tool = toolOf(id);
    const data = widgets[id];
    if (!tool?.stale || data === undefined) return [];
    try {
      return tool.stale(data, { c, rc } as never).map((s) => ({ ...s, tool: id }));
    } catch {
      return []; // a reading that cannot be made is not a warning
    }
  });
}

/* ---------------------------------------------------------------- what a tool offers / needs (for checks and the Settings tab) */

/** The type of value a tool hands over under `key`: what it declares in `provides`, else what its schema field is. */
export function providedType(tool: ClinicalTool, key: string): InputType | undefined {
  const given = tool.provides?.[key];
  if (given) return given.type;
  const f = tool.schema?.sections.flatMap((s) => [...s.fields]).find((x) => x.key === key);
  if (!f) return undefined;
  switch (f.kind) {
    case 'number':
    case 'computed':
    case 'score':
      return 'number';
    case 'select':
      return f.multi ? 'multi' : 'choice';
    case 'proposal':
      return 'choice';
    case 'text':
    case 'date':
    case 'time':
      return 'text';
    case 'toothPicker':
      return 'teeth';
    case 'repeat':
      return undefined;
  }
}

/** Every input another tool is asked for by this tool's schema (calculations, bands and proposals, also inside repeat groups). */
export function crossToolInputs(schema: WidgetSchema): { field: string; ref: InputRef & { tool: string } }[] {
  const out: { field: string; ref: InputRef & { tool: string } }[] = [];
  const walk = (fields: readonly Field[], prefix: string) => {
    for (const f of fields) {
      const refs = f.kind === 'number' || f.kind === 'computed' || f.kind === 'proposal' ? [...Object.values(f.inputs ?? {}), ...(f.kind === 'number' && f.derive ? [f.derive.input] : [])] : f.kind === 'select' && f.derive ? Object.values(f.derive.inputs) : [];
      for (const ref of refs) if (ref.tool) out.push({ field: prefix + f.key, ref: ref as InputRef & { tool: string } });
      if (f.kind === 'repeat') walk(f.fields, `${prefix}${f.key}.`);
    }
  };
  walk(schema.sections.flatMap((s) => [...s.fields]), '');
  return out;
}
