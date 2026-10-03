import { describe, expect, it } from 'vitest';
import type { Specialty } from '@/features/specialties/catalog';
import { CUSTOM_NORM_SET, OWN_KEY_PREFIX, startClinical, type ClinicalConfig, type ToolSetting } from './clinicalConfig';
import { applySettings, editableFields, editedNorm, hideableFields, staleEdits } from './customSchema';
import { effectiveSchema, effectiveTool, normsEditedFor, removedWithData, stampFor, toolHasData, toolIdsForExport, toolIdsForStep } from './effective';
import { TOOLS, WIDGET_SCHEMAS } from './registry';
import { activeSetIds, interpret, parseWidgetData, toTable, type NumberField } from './schema';
import { skeletalClassProposal } from './tools/ceph.tool';
import { widgetPages, widgetSlides } from './slides';
import type { DeckContext } from '@/features/export/context';

const ceph = WIDGET_SCHEMAS.ceph!;
const ortho = WIDGET_SCHEMAS.orthoAnalysis!;

const cfg = (tools: ToolSetting[], base: string[] = tools.map((t) => t.id)): ClinicalConfig => ({ v: 1, tools, baseTools: base });
const sp = (clinical: ClinicalConfig | undefined, widgets = clinical ? clinical.tools.filter((t) => t.on).map((t) => t.id) : ['ceph', 'orthoAnalysis']): Pick<Specialty, 'widgets' | 'clinical'> => ({ widgets, ...(clinical ? { clinical } : {}) });
const ctxFor = (s: Pick<Specialty, 'widgets' | 'clinical'>, widgets: Record<string, unknown>, lang: 'en' | 'ar' = 'en'): DeckContext => ({ c: { widgets, patient: {}, output: { lang }, slides: { hidden: [], titles: {} } }, sp: s }) as unknown as DeckContext;
const fieldKeys = (s: { sections: readonly { fields: readonly { key: string }[] }[] }) => s.sections.flatMap((x) => x.fields.map((f) => f.key));

describe('a template without settings changes nothing', () => {
  it('returns the shared tool and the specialty list as they are', () => {
    const plain = sp(undefined);
    expect(effectiveTool(plain, 'ceph')).toBe(TOOLS.find((t) => t.id === 'ceph'));
    expect(effectiveSchema(plain, ceph)).toBe(ceph);
    expect(toolIdsForExport(plain, { shade: { teeth: ['11'] } })).toEqual(['ceph', 'orthoAnalysis']);
    expect(removedWithData(plain, { shade: { system: 'classical' } })).toEqual([]);
    // a section that only switches tools on and off adds no settings: the tool is still the shared one
    const onOff = sp(cfg([{ id: 'ceph', on: true }]));
    expect(effectiveTool(onOff, 'ceph')).toBe(TOOLS.find((t) => t.id === 'ceph'));
    expect(normsEditedFor(onOff, 'ceph')).toBe(false);
  });
});

describe('analysis sets on by default', () => {
  const s = sp(cfg([{ id: 'ceph', on: true, sets: ['mcnamara', 'tweed'] }]));
  const schema = effectiveSchema(s, ceph);

  it('a new case starts with the template sets; the shared schema is untouched', () => {
    expect(activeSetIds(ceph, {})).toEqual(['steiner', 'tweed', 'extras']);
    expect(activeSetIds(schema, {})).toEqual(['mcnamara', 'tweed']);
    expect(ceph.defaultSets).toEqual(['steiner', 'tweed', 'extras']);
    expect(schema).not.toBe(ceph);
    expect(schema.sets).toBe(ceph.sets);
  });

  it('a record that already holds values keeps the standard default, and a case can still choose its own', () => {
    const legacy = parseWidgetData(schema, { sna: 82 });
    expect(activeSetIds(schema, legacy)).toEqual(['steiner', 'tweed', 'extras']);
    expect(activeSetIds(schema, { _sets: ['downs'] })).toEqual(['downs']);
  });

  it('the first change stamps the sets in use, so a later change of the default never re-words the case', () => {
    const stamped = stampFor(s, 'ceph', { formatVersion: 1, sna: 82 }, undefined) as { _sets?: string[] };
    expect(stamped._sets).toEqual(['mcnamara', 'tweed']);
    // a record entered before the template changed keeps the standard default when it is edited
    const old = stampFor(s, 'ceph', { formatVersion: 1, sna: 82, snb: 80 }, { formatVersion: 1, sna: 82 }) as { _sets?: string[] };
    expect(old._sets).toEqual(['steiner', 'tweed', 'extras']);
    // a stored choice is never overwritten
    expect((stampFor(s, 'ceph', { formatVersion: 1, _sets: ['downs'] }, {}) as { _sets?: string[] })._sets).toEqual(['downs']);
  });

  it('a set id the tool does not have, or an empty choice, is ignored', () => {
    expect(effectiveSchema(sp(cfg([{ id: 'ceph', on: true, sets: ['nonsense'] }])), ceph)).toBe(ceph);
    expect(activeSetIds(effectiveSchema(sp(cfg([{ id: 'ceph', on: true, sets: ['nonsense', 'downs'] }])), ceph), {})).toEqual(['downs']);
  });
});

describe('edited norms', () => {
  const edited = cfg([{ id: 'ceph', on: true, edits: { sna: { norm: { mean: 86, sd: 2 } } } }, { id: 'orthoAnalysis', on: true, edits: { overjet: { bands: { 'gt:6': { gt: 7 }, 'gt:3.5': { gt: 5 } } } } }]);
  const s = sp(edited);

  it('the norm and the bands that follow it move together; the allowed entry range never does', () => {
    const mine = effectiveSchema(s, ceph);
    const f = (sc: typeof ceph) => sc.sections.flatMap((x) => [...x.fields]).find((x) => x.key === 'sna') as unknown as { norm: unknown; min: number; max: number };
    expect(f(mine).norm).toEqual({ mean: 86, sd: 2 });
    expect(f(mine).min).toBe(f(ceph).min);
    expect(f(mine).max).toBe(f(ceph).max);
    expect(f(ceph).norm).toEqual({ mean: 82, sd: 2 });

    const std = interpret(ceph, { sna: 87 }).fields.sna!;
    const own = interpret(mine, { sna: 87 }).fields.sna!;
    expect(std.status).toBe('high');
    expect(std.interpretation?.en).toMatch(/Protrusive/);
    expect(own.status).toBe('normal');
    expect(own.interpretation).toBeUndefined();
    expect(own.normText).toBe('86 ± 2°');
    // the reading says which norms were used
    expect(interpret(mine, { sna: 87 }).normSet).toBe(CUSTOM_NORM_SET);
    expect(interpret(ceph, { sna: 87 }).normSet).toBe('standard');
  });

  it('a band with fixed limits is edited as its own limits, and its wording is written again from the limit in force', () => {
    const field = (sc: typeof ortho) => sc.sections.flatMap((x) => [...x.fields]).find((x) => x.key === 'overjet') as unknown as { bands: { when?: object; label: { en: string; ar: string } }[] };
    const base = field(ortho);
    const oj = field(effectiveSchema(s, ortho));
    const at = (list: typeof base.bands, limits: object) => list.find((x) => JSON.stringify(x.when) === JSON.stringify(limits))!;
    expect(at(base.bands, { gt: 6 }).label.en).toBe('Markedly increased overjet (more than 6 mm)');
    expect(at(oj.bands, { gt: 7 }).label.en).toBe('Markedly increased overjet (more than 7 mm)');
    expect(at(oj.bands, { gt: 7 }).label.ar).toContain('7');
    expect(at(oj.bands, { gt: 7 }).label.ar).not.toContain('6');
    expect(at(oj.bands, { gt: 5 }).label.en).toBe('Increased overjet');
    // 0 is a definition (reverse overjet): the band is not touched
    expect(oj.bands[0]!.when).toEqual({ lt: 0 });
    // no label of the edited field states the old number any more
    for (const band of oj.bands) expect(band.label.en + band.label.ar).not.toMatch(/more than 6\b|أكثر من 6\b/);
    // 6.5 mm was "markedly increased" with the standard limits and is only "increased" with the dentist's
    expect(interpret(ortho, { overjet: 6.5 }).fields.overjet!.interpretation?.en).toBe('Markedly increased overjet (more than 6 mm)');
    expect(interpret(effectiveSchema(s, ortho), { overjet: 6.5 }).fields.overjet!.interpretation?.en).toBe('Increased overjet');
    expect(interpret(effectiveSchema(s, ortho), { overjet: 7.5 }).fields.overjet!.interpretation?.en).toBe('Markedly increased overjet (more than 7 mm)');
  });

  it('an older edit keyed by the position of the band in the list still applies, once, to that band', () => {
    const old = sp(cfg([{ id: 'orthoAnalysis', on: true, edits: { overjet: { bands: { '4': { gt: 5 } } } } }]));
    const oj = effectiveSchema(old, ortho).sections.flatMap((x) => [...x.fields]).find((x) => x.key === 'overjet') as unknown as { bands: { when?: object }[] };
    expect(oj.bands[4]!.when).toEqual({ gt: 5 });
    // a position that is another kind of band no longer matches: ignored, and named as stale
    const wrong = sp(cfg([{ id: 'orthoAnalysis', on: true, edits: { overjet: { bands: { '0': { gt: 5 } } } } }]));
    expect(applySettings(ortho, wrong.clinical!.tools[0]!).normsEdited).toBe(false);
    expect(staleEdits(ortho, wrong.clinical!.tools[0]!)).toEqual([{ field: 'overjet', band: '0' }]);
    expect(staleEdits(ortho, old.clinical!.tools[0]!)).toEqual([]);
  });

  it('a norm that the wording of a band states is written again from the norm in force', () => {
    const jar = sp(cfg([{ id: 'ceph', on: true, edits: { jarabakRatio: { norm: { low: 60, high: 67 } } } }]));
    const f = (sc: typeof ceph) => sc.sections.flatMap((x) => [...x.fields]).find((x) => x.key === 'jarabakRatio') as unknown as { bands: { label: { en: string; ar: string } }[]; norm: unknown };
    expect(f(ceph).bands[0]!.label.en).toBe('Horizontal growth tendency (ratio above 65 %)');
    const mine = f(effectiveSchema(jar, ceph));
    expect(mine.norm).toEqual({ low: 60, high: 67 });
    expect(mine.bands[0]!.label.en).toBe('Horizontal growth tendency (ratio above 67 %)');
    expect(mine.bands[0]!.label.ar).toContain('67');
    expect(mine.bands[1]!.label.en).toBe('Vertical growth tendency (ratio below 60 %)');
  });

  it('what a rule of the tool reads keeps its standard norm: an edit of it is ignored, so no wording contradicts it', () => {
    const anb = sp(cfg([{ id: 'ceph', on: true, edits: { anb: { norm: { mean: 3, sd: 2 } }, wits: { norm: { mean: 1, sd: 2 } } } }]));
    const r = applySettings(ceph, anb.clinical!.tools[0]!);
    expect(r.normsEdited).toBe(false);
    expect(r.plain).toBe(ceph);
    const f = editableFields(ceph).find((x) => x.key === 'anb')!;
    expect(f.normLocked).toBe('rule');
    expect(staleEdits(ceph, anb.clinical!.tools[0]!).map((x) => x.field).sort()).toEqual(['anb', 'wits']);
    // the proposal's reason still says what it says: it is the standard, and nothing edited contradicts it
    expect(skeletalClassProposal({ anb: 3 })!.reason.en).toContain('Class I is 0° to 4°');
  });

  it('is edited exactly once, per template revision, and never touches the shared schema', () => {
    const a = effectiveTool(s, 'ceph');
    expect(effectiveTool(s, 'ceph')).toBe(a);
    // the same settings read again from the database (new objects) build nothing twice; changed settings are a new revision
    expect(effectiveTool(sp(structuredClone(edited)), 'ceph')).toBe(a);
    const changed = structuredClone(edited);
    changed.tools[0]!.edits!.sna = { norm: { mean: 85, sd: 2 } };
    expect(effectiveTool(sp(changed), 'ceph')).not.toBe(a);
    expect(WIDGET_SCHEMAS.ceph).toBe(ceph);
    expect(ceph.normSet).toBeUndefined();
    expect(normsEditedFor(s, 'ceph')).toBe(true);
  });

  it('removing the edit ("Reset to standard") reads as the standard again', () => {
    const reset = sp(cfg([{ id: 'ceph', on: true }]));
    expect(effectiveSchema(reset, ceph)).toBe(ceph);
    expect(interpret(effectiveSchema(reset, ceph), { sna: 87 }).fields.sna!.status).toBe('high');
  });

  it('an edit that equals the standard is no edit: no copy, no stamp, no note', () => {
    const same = applySettings(ceph, { id: 'ceph', on: true, edits: { sna: { norm: { mean: 82, sd: 2 } } } });
    expect(same.normsEdited).toBe(false);
    expect(same.plain).toBe(ceph);
    expect(same.full).toBe(ceph);
    const f = ceph.sections.flatMap((x) => [...x.fields]).find((x) => x.key === 'sna') as NumberField;
    expect(editedNorm(f, { norm: { mean: 82, sd: 2 } })).toBe(f.norm);
    expect(editedNorm(f, { norm: { mean: 82.0000000001, sd: 2 } })).toBe(f.norm);
    const sameBand = applySettings(ortho, { id: 'orthoAnalysis', on: true, edits: { overjet: { bands: { 'gt:6': { gt: 6 } } } } });
    expect(sameBand.normsEdited).toBe(false);
    expect(sameBand.plain).toBe(ortho);
    const quiet = sp(cfg([{ id: 'ceph', on: true, edits: { sna: { norm: { mean: 82, sd: 2 } } }, hide: ['facialAxis'] }]));
    expect(normsEditedFor(quiet, 'ceph')).toBe(false);
    expect((stampFor(quiet, 'ceph', { formatVersion: 1, sna: 80 }, {}) as { _normSet?: string })._normSet).toBeUndefined();
    const pages = widgetPages(ctxFor(quiet, { ceph: { sna: 87, snb: 80 } }), 'ceph');
    expect(pages.length).toBeGreaterThan(0);
    expect(pages.every((p) => !p.note)).toBe(true);
  });

  it('an edit that does not fit the field, is not a number or names a field that is not there is no edit either', () => {
    const wrongShape = applySettings(ceph, { id: 'ceph', on: true, edits: { sna: { norm: { low: 1, high: 2 } } } });
    expect(wrongShape.normsEdited).toBe(false);
    expect(wrongShape.plain).toBe(ceph);
    const nan = applySettings(ceph, { id: 'ceph', on: true, edits: { sna: { norm: { mean: Number.NaN, sd: 2 } } } });
    expect(nan.normsEdited).toBe(false);
    const gone = applySettings(ceph, { id: 'ceph', on: true, edits: { nothere: { norm: { mean: 1, sd: 1 } } } });
    expect(gone.normsEdited).toBe(false);
    expect(staleEdits(ceph, { id: 'ceph', on: true, edits: { nothere: { norm: { mean: 1, sd: 1 } } } })).toEqual([{ field: 'nothere' }]);
  });

  it('the Settings tab is offered the fields that have a norm or fixed band limits (and not an age/sex table as editable)', () => {
    const list = editableFields(ceph);
    const sna = list.find((x) => x.key === 'sna')!;
    expect(sna.norm).toEqual({ mean: 82, sd: 2 });
    expect(sna.tableNorm).toBe(false);
    expect(sna.bands).toEqual([]); // its bands follow the norm
    const withTable = list.find((x) => x.tableNorm);
    expect(withTable).toBeDefined();
    expect(withTable!.norm).toBeUndefined();
    expect(list.find((x) => x.key === 'anb')!.normLocked).toBe('rule');
    const oj = editableFields(ortho).find((x) => x.key === 'overjet')!;
    expect(oj.bands.map((b) => b.id)).toEqual(['gte:0|lt:1', 'gt:9', 'gt:6', 'gt:3.5', 'gte:1|lte:3.5']);
    expect(oj.bands.find((b) => b.id === 'gte:0|lt:1')!.editable).toEqual(['lt']); // the 0 is a definition
    expect(oj.fixedBands.map((b) => [b.id, b.reason])).toEqual([['lt:0', 'zero']]);
  });

  it('exports carry the "Norms: customised by the dentist" line only when norms were edited (English and Arabic)', () => {
    const data = { sna: 87, snb: 80 };
    const withEdit = effectiveTool(s, 'ceph')!;
    const en = widgetPages(ctxFor(s, { ceph: data }), 'ceph');
    expect(en.length).toBeGreaterThan(0);
    expect(en.every((p) => p.note?.includes('Norms: customised by the dentist'))).toBe(true);
    const ar = widgetPages(ctxFor(s, { ceph: data }, 'ar'), 'ceph');
    expect(ar[0]!.note).toContain('المعدلات: عدّلها الطبيب');
    expect(withEdit.def.isFilled(data)).toBe(true);

    // nothing edited (only a hidden field): no line
    const quiet = sp(cfg([{ id: 'ceph', on: true, hide: ['facialAxis'] }]));
    const quietPages = widgetPages(ctxFor(quiet, { ceph: data }), 'ceph');
    expect(quietPages.length).toBeGreaterThan(0);
    expect(quietPages.every((p) => !p.note)).toBe(true);
    // a tool without a table of pages gets the line as the last row
    const onlyOrtho = sp(edited);
    const t = effectiveTool(onlyOrtho, 'orthoAnalysis')!.def.toTable!({ overjet: 7 }, { c: { output: { lang: 'en' } } as never });
    expect(JSON.stringify(t.rows.at(-1))).toContain('Norms: customised by the dentist');
    const std = TOOLS.find((x) => x.id === 'orthoAnalysis')!.def.toTable!({ overjet: 7 }, { c: { output: { lang: 'en' } } as never });
    expect(JSON.stringify(std.rows)).not.toContain('customised');
  });

  it('stamps the case with the norm set while the norms are edited, and takes the stamp off when they are not', () => {
    expect((stampFor(s, 'ceph', { formatVersion: 1, sna: 80 }, {}) as { _normSet?: string })._normSet).toBe(CUSTOM_NORM_SET);
    const standard = sp(cfg([{ id: 'ceph', on: true }]));
    expect((stampFor(standard, 'ceph', { formatVersion: 1, sna: 80, _normSet: 'custom' }, {}) as { _normSet?: string })._normSet).toBeUndefined();
    // another norm set name is not ours to remove
    expect((stampFor(standard, 'ceph', { formatVersion: 1, _normSet: 'egypt-2026' }, {}) as { _normSet?: string })._normSet).toBe('egypt-2026');
    // a data object that is not a schema tool's passes through
    expect(stampFor(s, 'teeth', { a: 1 }, undefined)).toEqual({ a: 1 });
  });
});

describe('hidden fields (display only, for new input)', () => {
  const s = sp(cfg([{ id: 'ceph', on: true, hide: ['sna', 'facialAxis'] }]));
  const mine = effectiveSchema(s, ceph);

  it('the field stays in the schema; it is hidden while the case holds no value for it', () => {
    expect(fieldKeys(mine)).toEqual(fieldKeys(ceph));
    const r = interpret(mine, { snb: 79 });
    expect(r.fields.sna!.hidden).toBe(true);
    expect(r.fields.snb!.hidden).toBeFalsy();
    expect(JSON.stringify(toTable(mine, { snb: 79 }, 'en').rows)).not.toContain('SNA');
  });

  it('a hidden field that already holds a value in the case is still shown and exported', () => {
    const r = interpret(mine, { sna: 84, snb: 79 });
    expect(r.fields.sna!.hidden).toBeFalsy();
    expect(r.fields.sna!.filled).toBe(true);
    expect(JSON.stringify(toTable(mine, { sna: 84, snb: 79 }, 'en').rows)).toContain('SNA');
    // the value is neither lost nor re-flagged when the record is read and saved again
    expect(parseWidgetData(mine, { sna: 84 }).sna).toBe(84);
  });

  it('a tool the standard hides ("hidden but kept") is not offered for hiding', () => {
    expect(hideableFields(ceph).length).toBeGreaterThan(30);
  });
});

describe('own fields', () => {
  const own = [
    { id: `${OWN_KEY_PREFIX}aaaa1111`, kind: 'number' as const, label: 'Bite force', unit: 'N' },
    { id: `${OWN_KEY_PREFIX}bbbb2222`, kind: 'choice' as const, label: 'Habit', options: [{ id: 'o_1', label: 'Thumb' }, { id: 'o_2', label: 'Dummy' }] },
    { id: `${OWN_KEY_PREFIX}cccc3333`, kind: 'text' as const, label: 'Remark' },
  ];
  const s = sp(cfg([{ id: 'shade', on: true, own }, { id: 'implantSite', on: true, own: [own[2]!] }]));

  it('are a section of their own after the tool’s fields, under the reserved prefix, labelled as typed in both languages', () => {
    const mine = effectiveSchema(s, WIDGET_SCHEMAS.shade!);
    const last = mine.sections.at(-1)!;
    expect(last.fields.map((f) => f.key)).toEqual(own.map((o) => o.id));
    expect(last.fields.every((f) => f.key.startsWith(OWN_KEY_PREFIX))).toBe(true);
    expect(last.fields.map((f) => f.label)).toEqual([{ en: 'Bite force', ar: 'Bite force' }, { en: 'Habit', ar: 'Habit' }, { en: 'Remark', ar: 'Remark' }]);
    expect(mine.sections.slice(0, -1)).toEqual(WIDGET_SCHEMAS.shade!.sections);
    expect(WIDGET_SCHEMAS.shade!.sections.at(-1)!.id).not.toBe(last.id);
  });

  it('no built-in field of any tool uses the reserved prefix (so a future built-in key can never collide)', () => {
    for (const [id, schema] of Object.entries(WIDGET_SCHEMAS)) {
      const walk = (fields: readonly { key: string; kind: string; fields?: readonly unknown[] }[]) => {
        for (const f of fields) {
          expect(f.key.startsWith(OWN_KEY_PREFIX), `${id}.${f.key}`).toBe(false);
          if (f.kind === 'repeat') walk(f.fields as never);
        }
      };
      walk(schema.sections.flatMap((x) => [...x.fields]));
    }
  });

  it('keep their values (a number outside the allowed range or a choice that is gone is kept aside, never lost)', () => {
    const mine = effectiveSchema(s, WIDGET_SCHEMAS.shade!);
    const data = parseWidgetData(mine, { [own[0]!.id]: '42,5', [own[1]!.id]: 'o_2', [own[2]!.id]: 'tight', [`${OWN_KEY_PREFIX}zzzz9999`]: 'removed field' });
    expect(data[own[0]!.id]).toBe(42.5);
    expect(data[own[1]!.id]).toBe('o_2');
    expect(data[`${OWN_KEY_PREFIX}zzzz9999`]).toBe('removed field'); // a removed own field's value survives as an unknown key
    expect(parseWidgetData(mine, { [own[1]!.id]: 'o_9' })._flagged).toEqual({ [own[1]!.id]: 'o_9' });
  });

  it('go into the export rows, in English and Arabic, with the unit', () => {
    const data = { [own[0]!.id]: 42.5, [own[1]!.id]: 'o_2', [own[2]!.id]: 'tight' };
    const t = effectiveTool(s, 'shade')!.def.toTable!(data, { c: { output: { lang: 'en' } } as never });
    const flat = JSON.stringify(t.rows);
    expect(flat).toContain('Bite force');
    expect(flat).toContain('42.5 N');
    expect(flat).toContain('Dummy');
    expect(flat).toContain('tight');
    const ar = effectiveTool(s, 'shade')!.def.toTable!(data, { c: { output: { lang: 'ar' } } as never });
    expect(JSON.stringify(ar.head)).toContain('القياس');
    expect(JSON.stringify(ar.rows)).toContain('Bite force'); // shown as typed
    expect(JSON.stringify(ar.rows)).toContain('42.5 N');
  });

  it('a tool that has its own slide builder gets an extra page for them', () => {
    const site = { id: 's1', tooth: '36', boneWidth: 7, boneHeight: 11 };
    const ctx = { c: { output: { lang: 'en' } } as never };
    // only an own value: one page, the own fields
    const alone = effectiveTool(s, 'implantSite')!.def.pages!({ [own[2]!.id]: 'note on the site' }, ctx);
    expect(alone.map((p) => p.suffix)).toEqual(['My fields']);
    expect(JSON.stringify(alone[0]!.table.rows)).toContain('note on the site');
    // a real site and an own value: the site's slide, then the own fields; the standard builder shows no own field at all
    const data = { sites: [site], [own[2]!.id]: 'note on the site' };
    const std = TOOLS.find((x) => x.id === 'implantSite')!.def.pages!(data, ctx);
    const mine = effectiveTool(s, 'implantSite')!.def.pages!(data, ctx);
    expect(std.length).toBeGreaterThan(0);
    expect(JSON.stringify(std)).not.toContain('Remark');
    expect(mine.length).toBe(std.length + 1);
    expect(mine.at(-1)!.suffix).toBe('My fields');
    expect(JSON.stringify(mine.slice(0, -1))).not.toContain('note on the site');
  });

  it('a case that holds only own-field values still counts as filled, and an empty one does not', () => {
    expect(toolHasData(s, 'shade', { [own[2]!.id]: 'x' })).toBe(true);
    expect(toolHasData(s, 'shade', {})).toBe(false);
    expect(toolHasData(sp(undefined), 'shade', { [own[2]!.id]: 'x' })).toBe(false);
  });

  it('offer no suggestion chips and are never read by another tool', () => {
    const mine = effectiveSchema(s, WIDGET_SCHEMAS.shade!);
    const r = interpret(mine, { [own[1]!.id]: 'o_1' });
    expect(r.fields[own[1]!.id]!.suggest).toEqual([]);
    expect(r.fields[own[2]!.id]!.suggest).toEqual([]);
  });
});

describe('a tool removed from the template', () => {
  const s = sp(cfg([{ id: 'ceph', on: true }, { id: 'shade', on: false, own: [{ id: `${OWN_KEY_PREFIX}dddd4444`, kind: 'text', label: 'Remark' }] }], ['ceph', 'shade']), ['ceph']);

  it('is still shown and exported for a case that holds data for it, and only then', () => {
    const widgets = { ceph: { sna: 83 }, shade: { system: 'classical' }, medicalRisk: {} };
    expect(removedWithData(s, widgets)).toEqual(['shade']);
    expect(toolIdsForStep(s, widgets)).toEqual(['ceph', 'shade']);
    expect(toolIdsForExport(s, widgets)).toEqual(['ceph', 'shade']);
    expect(toolIdsForExport(s, { ceph: { sna: 83 } })).toEqual(['ceph']);
    expect(widgetSlides(ctxFor(s, widgets)).map((w) => w.id)).toEqual(['ceph', 'shade']);
    expect(widgetSlides(ctxFor(s, { ceph: { sna: 83 } })).map((w) => w.id)).toEqual(['ceph']);
  });

  it('keeps the settings of the removed tool (its own fields still read)', () => {
    expect(toolHasData(s, 'shade', { [`${OWN_KEY_PREFIX}dddd4444`]: 'x' })).toBe(true);
  });

  it('"Include in exports: off" keeps a tool out of the exports, in the step it still shows', () => {
    const off = sp(cfg([{ id: 'ceph', on: true, export: false }, { id: 'orthoAnalysis', on: true }]));
    const widgets = { ceph: { sna: 83 }, orthoAnalysis: { overjet: 4 } };
    expect(toolIdsForStep(off, widgets)).toEqual(['ceph', 'orthoAnalysis']);
    expect(toolIdsForExport(off, widgets)).toEqual(['orthoAnalysis']);
    expect(widgetSlides(ctxFor(off, widgets)).map((w) => w.id)).toEqual(['orthoAnalysis']);
  });
});

describe('startClinical', () => {
  it('starts from the standard tools, all on, nothing changed', () => {
    expect(startClinical(['a', 'b'])).toEqual({ v: 1, tools: [{ id: 'a', on: true }, { id: 'b', on: true }], baseTools: ['a', 'b'] });
  });
});
