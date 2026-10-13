import { describe, expect, it } from 'vitest';
import { CONTENT_LIMITS, KNOWN_WIDGET_IDS, PLAN_STEP_WIDGET_IDS, WIDGET_CATALOGUE, isPlanStepWidget } from '@casecapture/shared';
import { BUILT_IN_SPECIALTIES } from '@/features/specialties/catalog';
import baseline from './schemaKeys.baseline.json';
import { WIDGET_DEFS } from './defs';
import { preloadEditors, widgetEditor } from './editors';
import { CLINICAL_NORMS, CONFIRM_LIST, NORM_TOOLS } from './norms';
import { TOOLS, TOOL_BY_ID, TOOL_IDS, crossToolInputs, providedType, toolOf } from './registry';
import { WIDGET_SCHEMAS } from './schemas';
import type { Field, L10n, WidgetSchema } from './schema';
import { additiveViolations, schemaShape, type SchemaShape } from './schemaKeys';
import { isTranslatable } from './tools/chipsKit.testkit';

const filled = (l: L10n | undefined) => !!l && l.en.trim().length > 0 && l.ar.trim().length > 0;

/** Every piece of wording of a schema that a dentist reads, with a name for the failure message. */
function wording(schema: WidgetSchema): [string, L10n | undefined][] {
  const out: [string, L10n | undefined][] = [
    [`${schema.id} title`, schema.title],
    [`${schema.id} slideTitle`, schema.slideTitle],
  ];
  for (const s of schema.sets ?? []) out.push([`${schema.id} set ${s.id}`, s.label]);
  const walk = (fields: readonly Field[], path: string) => {
    for (const f of fields) {
      out.push([`${path}${f.key} label`, f.label]);
      if (f.kind === 'select' || f.kind === 'proposal') for (const o of f.options) out.push([`${path}${f.key}.${o.value}`, o.label]);
      if (f.kind === 'score') for (const i of f.items) out.push([`${path}${f.key}.${i.key}`, i.label]);
      if (f.kind === 'number' || f.kind === 'computed' || f.kind === 'score') for (const b of f.bands ?? []) out.push([`${path}${f.key} band`, b.label]);
      if (f.kind === 'repeat') {
        out.push([`${path}${f.key} item`, f.itemLabel]);
        walk(f.fields, `${path}${f.key}.`);
      }
    }
  };
  for (const s of schema.sections) {
    out.push([`${schema.id} section ${s.id}`, s.title]);
    walk(s.fields, `${schema.id}.`);
  }
  return out;
}

describe('the registry of clinical tools', () => {
  it('has one tool per id and no id twice', () => {
    expect(new Set(TOOL_IDS).size).toBe(TOOLS.length);
    expect(TOOLS.length).toBeGreaterThanOrEqual(12);
    for (const t of TOOLS) expect(t.id, t.id).toMatch(/^[A-Za-z][A-Za-z0-9_-]{0,40}$/); // the shape the content schema accepts
    // an id like "constructor" is simply unknown
    expect(toolOf('constructor')).toBeUndefined();
    expect(WIDGET_DEFS.constructor).toBeUndefined();
    expect(WIDGET_SCHEMAS.constructor).toBeUndefined();
  });

  it('every tool of the catalogue is registered, and every registered tool is in the catalogue', () => {
    const catalogue = [...KNOWN_WIDGET_IDS].sort();
    expect([...TOOL_IDS].sort(), 'catalogue (packages/shared/src/content.ts WIDGET_CATALOGUE) and tools/*.tool.ts disagree').toEqual(catalogue);
    expect(WIDGET_CATALOGUE.map((w) => w.id)).toEqual(KNOWN_WIDGET_IDS);
    expect(KNOWN_WIDGET_IDS.length).toBeLessThanOrEqual(CONTENT_LIMITS.widgets.max);
  });

  it('where a tool lives (Clinical step or Treatment plan step) is the same in the catalogue and in the tool', () => {
    for (const t of TOOLS) {
      const entry = WIDGET_CATALOGUE.find((w) => w.id === t.id) as { step?: 'plan' } | undefined;
      expect(t.placement, `${t.id}: tool.placement must equal the catalogue's step`).toBe(entry?.step);
      expect(isPlanStepWidget(t.id)).toBe(t.placement === 'plan');
    }
    expect(PLAN_STEP_WIDGET_IDS).toEqual(['teethPlan']);
    expect(isPlanStepWidget('teeth')).toBe(false);
    expect(isPlanStepWidget('nonsense')).toBe(false);
  });

  it('every catalogue entry has English and Arabic name and help', () => {
    for (const w of WIDGET_CATALOGUE) {
      expect(filled(w.name), `${w.id} name`).toBe(true);
      expect(filled(w.help), `${w.id} help`).toBe(true);
    }
  });

  it('no Arabic wording of a schema is a copy of the English (abbreviations, numbers and names may stand as they are)', () => {
    const copies: string[] = [];
    for (const t of TOOLS) if (t.schema) for (const [name, l] of wording(t.schema)) if (l && isTranslatable(l.en) && l.ar.trim() === l.en.trim()) copies.push(`${name}: ${l.en}`);
    expect(copies).toEqual([]);
  });

  it('every tool has English and Arabic labels, a slide configuration and a form', async () => {
    for (const t of TOOLS) {
      expect(t.def.id, t.id).toBe(t.id);
      expect(filled(t.def.name), `${t.id} name`).toBe(true);
      expect(filled(t.def.slideTitle), `${t.id} slide title`).toBe(true);
      expect(typeof t.def.isFilled, `${t.id} isFilled`).toBe('function');
      expect(!!(t.def.toTable || t.def.pages), `${t.id} has no table or pages for the slides`).toBe(true);
      expect(WIDGET_DEFS[t.id], t.id).toBe(t.def);
      expect(typeof t.editor, `${t.id} editor`).toBe('function');
      if (t.schema) {
        expect(t.schema.id, t.id).toBe(t.id);
        expect(t.def.slideTitle, t.id).toBe(t.schema.slideTitle);
        expect(WIDGET_SCHEMAS[t.id], t.id).toBe(t.schema);
        expect(typeof t.def.toTable, `${t.id} toTable`).toBe('function');
        for (const [name, l] of wording(t.schema)) expect(filled(l), `${name}: English and Arabic wording`).toBe(true);
      }
    }
    // every form can be loaded
    await preloadEditors();
    for (const id of TOOL_IDS) expect(widgetEditor(id), id).toBeTruthy();
    expect(widgetEditor('nonsense')).toBeUndefined();
  }, 120_000); // cold-loads every editor: slow under load, so the time limit is generous (the assertions are unchanged)

  it('every tool a built-in specialty lists is registered', () => {
    for (const sp of Object.values(BUILT_IN_SPECIALTIES)) for (const id of sp.widgets) expect(toolOf(id), `${sp.id} lists ${id}`).toBeTruthy();
  });

  it('a schema is well formed: unique keys, unique options, sets over keys that exist', () => {
    for (const t of TOOLS) {
      if (!t.schema) continue;
      const checkFields = (fields: readonly Field[], where: string) => {
        const keys = fields.map((f) => f.key);
        expect(new Set(keys).size, `${where}: duplicate field keys`).toBe(keys.length);
        for (const f of fields) {
          if (f.kind === 'select' || f.kind === 'proposal') expect(new Set(f.options.map((o) => o.value)).size, `${where}.${f.key}: duplicate option values`).toBe(f.options.length);
          if (f.kind === 'repeat') checkFields(f.fields, `${where}.${f.key}`);
        }
      };
      const top = t.schema.sections.flatMap((s) => [...s.fields]);
      checkFields(top, t.id);
      expect(t.schema.version, t.id).toBeGreaterThanOrEqual(1);
      const sets = t.schema.sets ?? [];
      expect(new Set(sets.map((s) => s.id)).size, `${t.id}: duplicate set ids`).toBe(sets.length);
      for (const s of sets) for (const k of s.fields) expect(top.some((f) => f.key === k), `${t.id} set ${s.id} names unknown field ${k}`).toBe(true);
      for (const id of t.schema.defaultSets ?? []) expect(sets.some((s) => s.id === id), `${t.id}: default set ${id}`).toBe(true);
      if (sets.length) expect(t.schema.defaultSets?.length ?? 1, `${t.id}: at least one default set`).toBeGreaterThan(0);
    }
  });
});

describe('typed dependencies between tools', () => {
  it('every declared dependency points at a tool and a value that exists, of the type it says', () => {
    for (const t of TOOLS) {
      if (!t.schema) continue;
      for (const { field, ref } of crossToolInputs(t.schema)) {
        const target = toolOf(ref.tool);
        expect(target, `${t.id}.${field} reads unknown tool ${ref.tool}`).toBeTruthy();
        const type = providedType(target!, ref.key);
        expect(type, `${t.id}.${field} reads ${ref.tool}.${ref.key}, which does not exist`).toBeTruthy();
        // a `band` is the graded reading of a number field of the other tool
        expect(type, `${t.id}.${field} reads ${ref.tool}.${ref.key} as ${ref.type}`).toBe(ref.type === 'band' ? 'number' : ref.type);
      }
    }
  });

  it('every tool another tool reads is on every built-in specialty that lists the reader, or the reader has a typed fallback for it', () => {
    const problems: string[] = [];
    for (const sp of Object.values(BUILT_IN_SPECIALTIES)) {
      for (const id of sp.widgets) {
        const reader = toolOf(id);
        if (!reader?.schema) continue;
        for (const { field, ref } of crossToolInputs(reader.schema)) {
          if (sp.widgets.includes(ref.tool)) continue;
          if (ref.optional) continue; // the calculation runs without it
          const own = reader.schema.sections.flatMap((s) => [...s.fields]).find((f) => f.key === ref.fallback);
          if (!ref.fallback || own?.kind !== 'number') problems.push(`${sp.id}: ${id}.${field} reads ${ref.tool}.${ref.key}, but ${sp.id} does not list ${ref.tool} and ${id} has no typed fallback for it`);
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it('a typed fallback is a number field of the reader, of the type the input declares', () => {
    for (const t of TOOLS) {
      if (!t.schema) continue;
      for (const { field, ref } of crossToolInputs(t.schema)) {
        if (!ref.fallback) continue;
        const own = t.schema.sections.flatMap((s) => [...s.fields]).find((f) => f.key === ref.fallback);
        expect(own, `${t.id}.${field}: fallback ${ref.fallback} is not a field`).toBeTruthy();
        expect(providedType(t, ref.fallback), `${t.id}.${field}`).toBe(ref.type);
      }
    }
  });

  it('a choice that fills itself from another tool reads it optionally (without the tool it is an ordinary empty choice) and carries no chips of its own', () => {
    let derived = 0;
    for (const t of TOOLS) {
      if (!t.schema) continue;
      for (const f of t.schema.sections.flatMap((s) => [...s.fields])) {
        if (f.kind !== 'select' || !f.derive) continue;
        derived++;
        expect(f.multi, `${t.id}.${f.key}: a derived choice is a single choice`).toBeFalsy();
        expect(toolOf(f.derive.from.tool), `${t.id}.${f.key} derives from unknown tool ${f.derive.from.tool}`).toBeTruthy();
        for (const [name, ref] of Object.entries(f.derive.inputs)) {
          if (ref.tool) expect(ref.optional, `${t.id}.${f.key}: input ${name} of another tool must be optional`).toBe(true);
          if (ref.tool) expect(crossToolInputs(t.schema).some((x) => x.field === f.key && x.ref === ref), `${t.id}.${f.key}: ${name} is not listed as a cross-tool input (its tool would not be loaded)`).toBe(true);
        }
        // the chips stay the source tool's: otherwise the diagnosis would say the same words twice
        for (const o of f.options) expect(o.suggest ?? [], `${t.id}.${f.key}.${o.value}`).toEqual([]);
      }
    }
    expect(derived).toBeGreaterThanOrEqual(0);
  });

  it('there is no loop: a tool never depends on itself through other tools', () => {
    const edges = new Map<string, Set<string>>();
    for (const t of TOOLS) edges.set(t.id, new Set(t.schema ? crossToolInputs(t.schema).map((x) => x.ref.tool) : []));
    const visit = (id: string, path: string[]) => {
      expect(path.includes(id), `dependency loop: ${[...path, id].join(' → ')}`).toBe(false);
      for (const next of edges.get(id) ?? []) visit(next, [...path, id]);
    };
    for (const id of edges.keys()) visit(id, []);
  });

  it('the tooth chart offers itself to other tools as a chart', () => {
    expect(providedType(toolOf('teeth')!, 'chart')).toBe('toothChart');
    expect(providedType(toolOf('ceph')!, 'anb')).toBe('number');
    expect(providedType(toolOf('orthoAnalysis')!, 'molarR')).toBe('choice');
    expect(providedType(toolOf('ceph')!, 'nonsense')).toBeUndefined();
  });
});

describe('keys of shipped tools never move', () => {
  const shipped = baseline as unknown as Record<string, SchemaShape>;

  it('the baseline lists every schema tool that was shipped', () => {
    expect(Object.keys(shipped).sort()).toEqual(['canals', 'ceph', 'implantSite', 'medicalRisk', 'orthoAnalysis', 'pedoRisk', 'shade', 'sleepScreen', 'smileDesign', 'tmdExam']);
  });

  it('(run with UPDATE_SCHEMA_BASELINE=1 after shipping a tool to rewrite the baseline file)', async () => {
    if (!process.env.UPDATE_SCHEMA_BASELINE) return;
    const { writeFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const next = Object.fromEntries(Object.keys(shipped).map((id) => [id, schemaShape(toolOf(id)!.schema!)]));
    writeFileSync(join(__dirname, 'schemaKeys.baseline.json'), `${JSON.stringify(next, null, 2)}\n`);
  });

  it('each shipped tool still has every key, kind, option, score item, entry range, legacyKey and analysis set it had (it may only have more)', () => {
    for (const [id, before] of Object.entries(shipped)) {
      const tool = toolOf(id);
      expect(tool?.schema, `${id} is gone`).toBeTruthy();
      expect(additiveViolations(before, schemaShape(tool!.schema!)), id).toEqual([]);
    }
  });

  it('a new key or option is fine; it only needs adding to schemaKeys.baseline.json once it has shipped, so it can never be renamed away', () => {
    expect(additiveViolations({ version: 1, fields: { a: { kind: 'number' } } }, { version: 1, fields: { a: { kind: 'number' }, b: { kind: 'text' } } })).toEqual([]);
  });
});

describe('the review document is gathered from the tools', () => {
  it('every row and every question names a registered tool that has norms', () => {
    const withNorms = new Set(NORM_TOOLS.map((t) => t.id));
    for (const r of CLINICAL_NORMS) expect(withNorms.has(r.widget), `${r.widget}.${r.key}`).toBe(true);
    for (const c of CONFIRM_LIST) expect(withNorms.has(c.widget), c.item).toBe(true);
    expect(NORM_TOOLS.map((t) => t.id)).toEqual(
      [
        'ceph', 'orthoAnalysis', 'caseComplexity', 'alignerPlan', 'canals', 'perioChart', 'bpeScreen', 'cariesRecord', 'cariesRisk', 'shade',
        'prosthoDiagnosis', 'abutmentEval', 'implantSite', 'implantRisk', 'implantSurgery', 'thirdMolar', 'lesion', 'softTissueScreen',
        'oralLesion', 'medicalRisk', 'pedoRisk', 'pedoTrauma', 'pedoPulp', 'smileDesign', 'faceAnalysis', 'tmdExam', 'sleepScreen',
      ],
    );
  });

  it('the tool objects are the registry’s own', () => {
    for (const t of TOOLS) expect(TOOL_BY_ID[t.id]).toBe(t);
  });
});
