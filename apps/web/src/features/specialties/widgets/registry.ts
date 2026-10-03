/**
 * The registry of clinical tools: every file `tools/<id>.tool.ts` registers itself by exporting `tool`; nothing else needs editing
 * (the catalogue line in `packages/shared/src/content.ts` is the one other place a new tool is named, and a test fails if the two
 * disagree). Everything else (schemas, slide definitions, editors, the review document) is derived from here.
 *
 * This module holds data and pure functions only: no React, no UI. Forms are loaded on demand through `tool.editor`.
 */
import type { CaseRecord } from '@/domain/types';
import { patientInfoOf, type InputType, type ReadContext } from './context';
import type { InputRef } from './inputs';
import { interpret, type Field, type Reading, type WidgetSchema } from './schema';
import type { ClinicalTool } from './tool';

// One module per tool, found by file name. The sort keeps the order stable (it never changes what a tool does).
const found = import.meta.glob<ClinicalTool>('./tools/*.tool.ts', { eager: true, import: 'tool' });

export const TOOLS: readonly ClinicalTool[] = Object.entries(found)
  .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  .map(([, tool]) => tool);

/** Tools by id. No prototype, so an id like "constructor" is simply unknown. */
export const TOOL_BY_ID: Readonly<Record<string, ClinicalTool>> = Object.assign(Object.create(null) as Record<string, ClinicalTool>, Object.fromEntries(TOOLS.map((t) => [t.id, t])));

export const toolOf = (id: string): ClinicalTool | undefined => TOOL_BY_ID[id];

/** Ids of every registered tool. */
export const TOOL_IDS: readonly string[] = TOOLS.map((t) => t.id);

/* ---------------------------------------------------------------- reading a whole case */

/**
 * What a reading needs besides the tool's own data: the patient's sex and age (for norms) and a way to read a value of ANOTHER tool of
 * the same case (for typed inputs). One context serves a whole case; other tools are read once and kept. A tool that (directly or
 * through others) reads itself gets "missing", never a loop.
 */
export function readContextFor(c: Pick<CaseRecord, 'patient'> & Partial<Pick<CaseRecord, 'widgets'>>, now?: Date): ReadContext {
  const widgets = c.widgets ?? {};
  const readings = new Map<string, Reading>();
  const busy = new Set<string>();
  const ctx: ReadContext = {
    patient: patientInfoOf(c.patient, now),
    external: (toolId, key) => {
      const tool = toolOf(toolId);
      if (!tool || busy.has(toolId)) return undefined;
      const data = widgets[toolId];
      const given = tool.provides?.[key];
      if (given) return given.read(data);
      if (!tool.schema) return undefined;
      busy.add(toolId);
      try {
        let reading = readings.get(toolId);
        if (!reading) {
          reading = interpret(tool.schema, data, ctx);
          readings.set(toolId, reading);
        }
        const r = reading.fields[key];
        return r?.filled ? r.value : undefined;
      } finally {
        busy.delete(toolId);
      }
    },
  };
  return ctx;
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
      const refs = f.kind === 'number' || f.kind === 'computed' || f.kind === 'proposal' ? Object.values(f.inputs ?? {}) : [];
      for (const ref of refs) if (ref.tool) out.push({ field: prefix + f.key, ref: ref as InputRef & { tool: string } });
      if (f.kind === 'repeat') walk(f.fields, `${prefix}${f.key}.`);
    }
  };
  walk(schema.sections.flatMap((s) => [...s.fields]), '');
  return out;
}
