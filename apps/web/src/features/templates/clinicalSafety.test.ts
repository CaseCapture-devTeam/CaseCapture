import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BUILT_IN_SPECIALTIES } from '@/features/specialties/catalog';
import { getSpecialty, useSpecialties } from '@/app/stores';
import { useContent } from '@/features/content/store';
import { resolveSpecialty } from '@/features/content/merge';
import { closeUserDb, db, deleteUserDb, openUserDb, type CustomTemplate } from '@/storage/db';
import { importBackup, exportBackup, mergeLibraryData } from '@/storage/backup';
import { mergeTemplate } from '@/storage/merge';
import {
  OWN_FIELD_LIMIT,
  effectiveWidgets,
  parseClinical,
  sanitizeClinicalRow,
  startClinical,
  type ClinicalConfig,
  type OwnField,
} from '@/features/specialties/widgets/clinicalConfig';
import { applySettings } from '@/features/specialties/widgets/customSchema';
import { effectiveTool, toolHasData } from '@/features/specialties/widgets/effective';
import { interpret, parseWidgetData } from '@/features/specialties/widgets/schema';
import { WIDGET_SCHEMAS } from '@/features/specialties/widgets/registry';
import { diffClinical } from './diff';
import { setHidden, setToolOn, validateClinical, setFieldEdit, setNorm, setBandLimits } from './clinicalOps';
import { buildTemplateRow, standardUpdateFor, startDraft, addNewItemsToMine, keepMine } from './repo';
import { createTemplateSession } from './session';

vi.mock('@/features/sync/caseEvents', () => ({ trackFeature: vi.fn(async () => undefined), trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackStatusChanged: vi.fn(), trackClinicalWidget: vi.fn() }));

const ORTHO = BUILT_IN_SPECIALTIES.ortho!.widgets;
const ceph = WIDGET_SCHEMAS.ceph!;
const own = (id: string, extra: Partial<OwnField> = {}): OwnField => ({ id, kind: 'text', label: 'Remark', ...extra });

let userId: string;
let n = 0;
beforeEach(async () => {
  userId = `tpl-safety-${++n}`;
  await openUserDb(userId);
  useContent.setState({ doc: null, ready: true });
  useSpecialties.setState({ custom: [] });
});
afterEach(async () => {
  closeUserDb();
  await deleteUserDb(userId);
});

const row = (over: Partial<CustomTemplate> & Record<string, unknown> = {}): CustomTemplate => ({ ...BUILT_IN_SPECIALTIES.ortho!, id: 'ortho', baseId: 'ortho', updatedAt: 10, baseVersion: 0, ...over }) as CustomTemplate;

describe('parseClinical reads anything that was stored', () => {
  it('what is not a section, or has no list of tools, is nothing (the template then follows the standard)', () => {
    for (const x of [undefined, null, 5, 'x', [], {}, { v: 1 }, { v: 1, tools: null }, { v: 1, tools: 'ceph' }, { v: 1, tools: {} }, { v: 2, tools: [] }, { tools: [] }]) {
      expect(parseClinical(x), JSON.stringify(x)).toBeUndefined();
    }
    expect(parseClinical({ v: 1, tools: [] })).toEqual({ v: 1, tools: [], baseTools: [] });
  });

  it('a malformed tool is dropped on its own; the rest of the section survives', () => {
    const c = parseClinical({
      v: 1,
      baseTools: ['teeth', 5, null, 'teeth'],
      tools: [null, 5, 'ceph', {}, { id: 7 }, { id: 'bad id!' }, { id: 'ceph', on: 'yes' }, { id: 'ceph', on: true }, { id: 'shade', on: true, export: false }, { id: '__proto__', on: true }],
    })!;
    expect(c.baseTools).toEqual(['teeth']);
    expect(c.tools).toEqual([{ id: 'ceph', on: false }, { id: 'shade', on: true, export: false }]); // the first of a repeated id wins; "yes" is not on
  });

  it('settings of the wrong shape are dropped one by one', () => {
    const c = parseClinical({
      v: 1,
      tools: [
        {
          id: 'ceph',
          on: true,
          sets: 5,
          hide: [1, 'sna', '', 'sna', null],
          edits: { sna: { norm: { mean: 'x', sd: 2 }, bands: 7 }, snb: { norm: { mean: 80, sd: 2 }, bands: { 'gt:6': { gt: 'q' }, a: { gt: 7, bogus: 1 }, b: 'x' } }, __proto__: { norm: { mean: 1, sd: 1 } }, bad: 5 },
          own: 'nope',
        },
        { id: 'shade', on: true, sets: ['a', 3, 'a'], edits: null, own: null },
      ],
    })!;
    expect(c.tools[0]).toEqual({ id: 'ceph', on: true, hide: ['sna'], edits: { snb: { norm: { mean: 80, sd: 2 }, bands: { a: { gt: 7 } } } } });
    expect(c.tools[1]).toEqual({ id: 'shade', on: true, sets: ['a'] });
  });

  it('own fields: only cf_ ids that are unique, at most ten in use, labels as strings, options that are lists', () => {
    const many = Array.from({ length: 14 }, (_, i) => own(`cf_x${i}`));
    const c = parseClinical({
      v: 1,
      tools: [
        {
          id: 'ceph',
          on: true,
          own: [
            own('sna'), // would take over a built-in key
            own('formatVersion'),
            own('cf_'),
            own('cf_UPPER'),
            own(`cf_${'a'.repeat(17)}`),
            own('cf_ok'),
            own('cf_ok', { label: 'twice' }),
            { id: 'cf_num', kind: 'number', label: 5, unit: 7 },
            { id: 'cf_obj', kind: 'text', label: { a: 1 } },
            { id: 'cf_choice', kind: 'choice', label: 'Habit', options: 'thumb' },
            { id: 'cf_choice2', kind: 'choice', label: 'Habit 2', options: [null, 3, { id: 'bad id', label: 'x' }, { id: 'o1', label: 'Thumb' }, { id: 'o1', label: 'again' }, { id: 'o2', label: 9, retired: true }] },
            { id: 'cf_kind', kind: 'formula', label: 'x' },
            null,
            'cf_str',
            ...many,
          ],
        },
      ],
    })!;
    const list = c.tools[0]!.own!;
    expect(list.map((o) => o.id).slice(0, 5)).toEqual(['cf_ok', 'cf_num', 'cf_obj', 'cf_choice', 'cf_choice2']);
    expect(list.filter((o) => !o.retired)).toHaveLength(OWN_FIELD_LIMIT);
    expect(new Set(list.map((o) => o.id)).size).toBe(list.length);
    expect(list.find((o) => o.id === 'cf_ok')!.label).toBe('Remark');
    expect(list.find((o) => o.id === 'cf_num')).toEqual({ id: 'cf_num', kind: 'number', label: '5' });
    expect(list.find((o) => o.id === 'cf_obj')!.label).toBe('');
    expect(list.find((o) => o.id === 'cf_choice')!.options).toEqual([]);
    expect(list.find((o) => o.id === 'cf_choice2')!.options).toEqual([{ id: 'o1', label: 'Thumb' }, { id: 'o2', label: '9', retired: true }]);
    expect(list.some((o) => ['sna', 'formatVersion', 'cf_', 'cf_UPPER', 'cf_kind', 'cf_str'].includes(o.id))).toBe(false);
  });

  it('retired fields are kept beyond the ten in use (they are out of the way) up to a safe total', () => {
    const c = parseClinical({ v: 1, tools: [{ id: 'ceph', on: true, own: [...Array.from({ length: 10 }, (_, i) => own(`cf_a${i}`)), ...Array.from({ length: 60 }, (_, i) => own(`cf_r${i}`, { retired: true }))] }] })!;
    expect(c.tools[0]!.own!.filter((o) => !o.retired)).toHaveLength(10);
    expect(c.tools[0]!.own!.length).toBe(40);
  });

  it('a section read back from its own output is the same (parsing is stable)', () => {
    const good: ClinicalConfig = {
      v: 1,
      baseTools: ORTHO,
      tools: [{ id: 'ceph', on: true, sets: ['downs'], hide: ['sna'], edits: { snb: { norm: { mean: 81, sd: 2 } } }, own: [own('cf_a', { retired: true }), { id: 'cf_c', kind: 'choice', label: 'H', options: [{ id: 'o1', label: 'A' }, { id: 'o2', label: 'B', retired: true }] }] }],
    };
    expect(parseClinical(structuredClone(good))).toEqual(good);
  });
});

describe('nothing a stored section says can crash the app or take over a key', () => {
  const hostile = [
    { v: 1 },
    { v: 1, tools: null },
    { v: 1, tools: [null] },
    { v: 1, tools: [{ id: 'ceph', on: true, sets: 5, own: [{ id: 'sna', kind: 'text', label: 'x' }], edits: 5 }] },
    { v: 1, tools: [{ id: 'ceph', on: true, own: [{ id: 'cf_a', kind: 'choice', label: 1, options: 'x' }] }] },
  ];

  it('resolveSpecialty and effectiveTool survive every shape', () => {
    for (const clinical of hostile) {
      const r = row({ clinical } as never);
      const sp = resolveSpecialty('ortho', null, [sanitizeClinicalRow(r)]);
      expect(Array.isArray(sp.widgets)).toBe(true);
      expect(() => effectiveTool(sp, 'ceph')).not.toThrow();
      expect(() => toolHasData(sp, 'ceph', { sna: 80 })).not.toThrow();
    }
  });

  it('even without being read first, a hijacking own field never becomes a field of its own and the data is not corrupted', () => {
    const r = applySettings(ceph, { id: 'ceph', on: true, own: [{ id: 'sna', kind: 'text', label: 'Hijack' }, { id: 'snb', kind: 'number', label: 'x' }, { id: 'cf_ok', kind: 'text', label: 'Fine' }] });
    const keys = r.full.sections.flatMap((s) => s.fields.map((f) => f.key));
    expect(keys.filter((k) => k === 'sna')).toHaveLength(1);
    expect(r.own.map((f) => f.key)).toEqual(['cf_ok']);
    const data = parseWidgetData(r.full, { sna: 84, snb: 80, cf_ok: 'x' });
    expect(data.sna).toBe(84);
    expect(interpret(r.full, { sna: 87 }).fields.sna!.status).toBe('high'); // still the numeric SNA with its norm
  });

  it('the editor opens a template whose section is malformed, and saving something else does not lose the unreadable section', async () => {
    const bad = { v: 3, tools: [{ id: 'ceph', on: true, future: { x: 1 } }] };
    await db.templates.put(row({ clinical: bad, findings: ['A'] } as never));
    const start = await startDraft('ortho');
    expect(start!.draft.clinical).toBeUndefined();
    const s = createTemplateSession({ delay: 5, now: () => 20, track: () => undefined });
    await s.getState().open('ortho');
    s.getState().edit((d) => ({ ...d, findings: [...d.findings, 'B'] }));
    await s.getState().close();
    const saved = (await db.templates.get('ortho'))!;
    expect(saved.findings).toEqual(['A', 'B']);
    expect(saved.clinical).toEqual(bad); // a section a newer version of the app wrote stays
  });

  it('every way templates come in reads the section: the database, a .ccbackup file and the Drive library file', async () => {
    const bad = row({ clinical: { v: 1, tools: [{ id: 'ceph', on: true, own: [{ id: 'sna', kind: 'text', label: 'x' }, { id: 'cf_ok', kind: 'text', label: 'ok' }] }] } } as never);
    // the database
    await db.templates.put(bad);
    await useSpecialties.getState().load();
    expect(useSpecialties.getState().custom[0]!.clinical!.tools[0]!.own!.map((o) => o.id)).toEqual(['cf_ok']);
    // the library file
    await db.templates.clear();
    await mergeLibraryData({ learned: [], pairs: [], corrections: [], kv: [], templates: [bad] });
    expect((await db.templates.get('ortho'))!.clinical!.tools[0]!.own!.map((o) => o.id)).toEqual(['cf_ok']);
    // a malformed section is not stored at all
    await db.templates.clear();
    await mergeLibraryData({ learned: [], pairs: [], corrections: [], kv: [], templates: [row({ clinical: { v: 1, tools: null } } as never)] });
    expect('clinical' in (await db.templates.get('ortho'))!).toBe(false);
    // a .ccbackup file
    await db.templates.put(bad);
    const file = await exportBackup();
    await db.templates.clear();
    await importBackup(file);
    expect((await db.templates.get('ortho'))!.clinical!.tools[0]!.own!.map((o) => o.id)).toEqual(['cf_ok']);
  });
});

describe('a newer row without a clinical section never wipes the section out', () => {
  const clin = (extra: Partial<ClinicalConfig> = {}): ClinicalConfig => ({ ...setToolOn(startClinical(ORTHO), 'ceph', false), ...extra });

  it('in both directions: the newer row without a section keeps the other one’s; the newer section wins whichever row carries it', () => {
    const withSection = row({ updatedAt: 10, clinical: clin(), clinicalAt: 10, widgets: effectiveWidgets(clin()) });
    const newerPlain = row({ updatedAt: 99, findings: ['From the other device'] }); // a device that does not know the section
    // on this device the section row, from the file the newer plain row
    const a = mergeTemplate(withSection, newerPlain)!;
    expect(a.findings).toEqual(['From the other device']);
    expect(a.clinical).toEqual(withSection.clinical);
    expect(a.clinicalAt).toBe(10);
    expect(a.widgets).toEqual(['teeth', 'orthoAnalysis', 'caseComplexity', 'teethPlan']);
    // on this device the plain row, from the file the older section row
    const b = mergeTemplate(newerPlain, withSection)!;
    expect(b.findings).toEqual(['From the other device']);
    expect(b.clinical).toEqual(withSection.clinical);
    // a row that has a section and is older keeps losing the lists it does not own, but not the section
    expect(mergeTemplate(row({ updatedAt: 5, clinical: clin(), clinicalAt: 5 }), newerPlain)!.clinical).toBeDefined();
  });

  it('the newer clinical change wins (the older row, with the newer clinical stamp, still brings its section)', () => {
    const older = row({ updatedAt: 10, clinical: clin(), clinicalAt: 50, findings: ['older lists'] });
    const newer = row({ updatedAt: 99, clinical: setHidden(clin(), 'ceph', 'sna', true), clinicalAt: 40, findings: ['newer lists'] });
    const m = mergeTemplate(newer, older)!;
    expect(m.findings).toEqual(['newer lists']);
    expect(m.clinical).toEqual(older.clinical);
    expect(m.clinicalAt).toBe(50);
    expect(mergeTemplate(older, newer)!.clinical).toEqual(older.clinical);
  });

  it('a deliberate reset (a stamp without a section) does win, and an unreadable section never counts as one', () => {
    const had = row({ updatedAt: 10, clinical: clin(), clinicalAt: 10 });
    const reset = row({ updatedAt: 20, clinicalAt: 30 });
    expect('clinical' in mergeTemplate(had, reset)!).toBe(false);
    expect(mergeTemplate(had, reset)!.clinicalAt).toBe(30);
    // the section row is newer than the reset: it wins
    expect(mergeTemplate(row({ updatedAt: 10, clinicalAt: 5 }), row({ updatedAt: 1, clinical: clin(), clinicalAt: 9 }))!.clinical).toBeDefined();
    // an unreadable section carries no stamp that could delete a good one
    const broken = row({ updatedAt: 99, clinical: { v: 1, tools: null }, clinicalAt: 500 } as never);
    expect(mergeTemplate(had, broken)!.clinical).toEqual(had.clinical);
  });

  it('rows from before the stamp: a section without a stamp counts as the oldest section, and nothing changes when nothing differs', () => {
    const legacy = row({ updatedAt: 10, clinical: clin(), widgets: effectiveWidgets(clin()) });
    expect(mergeTemplate(legacy, row({ updatedAt: 5 }))).toBeNull();
    expect(mergeTemplate(legacy, row({ updatedAt: 99, clinical: clin(), clinicalAt: 1 }))!.clinicalAt).toBe(1);
    expect(mergeTemplate(undefined, row({ clinical: { v: 1, tools: null } } as never))!.clinical).toBeUndefined();
  });

  it('through the stores: a library merge from a device without the section keeps it, and saving here stamps the section', async () => {
    const s = createTemplateSession({ delay: 5, now: () => 1000, track: () => undefined });
    await s.getState().open('ortho');
    s.getState().edit((d) => ({ ...d, clinical: setToolOn(startClinical(ORTHO), 'ceph', false) }));
    await s.getState().close();
    const mine = (await db.templates.get('ortho'))!;
    expect(mine.clinicalAt).toBe(1000);
    await mergeLibraryData({ learned: [], pairs: [], corrections: [], kv: [], templates: [row({ updatedAt: 5000, findings: ['theirs'] })] });
    const after = (await db.templates.get('ortho'))!;
    expect(after.findings).toEqual(['theirs']);
    expect(after.clinical).toEqual(mine.clinical);
    expect(after.widgets).toEqual(['teeth', 'orthoAnalysis', 'caseComplexity', 'teethPlan']);
  });

  it('saving a template carries over what the row held that this editor does not know, and a reset is stamped', async () => {
    const existing = row({ updatedAt: 5, clinical: clin(), clinicalAt: 7, futureSection: { a: 1 } } as never);
    const std = BUILT_IN_SPECIALTIES.ortho!;
    const { toDraft } = await import('./convert');
    const draft = toDraft({ ...std, ...sanitizeClinicalRow(existing) });
    const kept = buildTemplateRow({ id: 'ortho', draft, std, existing, nextSlot: { problem: 4, steps: 5 }, version: 0, now: 100 }) as unknown as Record<string, unknown>;
    expect(kept.futureSection).toEqual({ a: 1 });
    expect(kept.clinicalAt).toBe(7); // untouched: not re-stamped
    expect(kept.clinical).toEqual(existing.clinical);
    const reset = buildTemplateRow({ id: 'ortho', draft: { ...draft, clinical: undefined }, std, existing, nextSlot: { problem: 4, steps: 5 }, version: 0, now: 100 }) as unknown as Record<string, unknown>;
    expect('clinical' in reset).toBe(false);
    expect(reset.clinicalAt).toBe(100);
    expect(reset.futureSection).toEqual({ a: 1 });
  });
});

describe('tools the app itself rolls out reach a customised tool list (no published version needed)', () => {
  it('the banner offers a new built-in tool although the content version did not move', async () => {
    // a template whose section was made before `caseComplexity` was one of ortho's standard tools
    const baseTools = ORTHO.filter((x) => x !== 'caseComplexity' && x !== 'teethPlan');
    const clinical: ClinicalConfig = { v: 1, baseTools, tools: baseTools.map((id) => ({ id, on: true })) };
    const tpl = row({ clinical, baseVersion: 0, widgets: baseTools });
    const std = getSpecialty('ortho'); // built-in content: version 0
    expect(useContent.getState().doc).toBeNull();
    const up = standardUpdateFor(sanitizeClinicalRow(tpl), BUILT_IN_SPECIALTIES.ortho!, 0)!;
    expect(up.changes).toEqual([{ section: 'clinical', added: ['caseComplexity', 'teethPlan'], removed: [] }]);
    expect(up.newItems).toBe(2);
    expect(std.id).toBe('ortho');
    // and "add the new items" brings it in
    await db.templates.put(tpl);
    expect(await addNewItemsToMine('ortho')).toBe(2);
    expect((await db.templates.get('ortho'))!.widgets).toEqual(ORTHO);
    expect(standardUpdateFor((await db.templates.get('ortho'))!, BUILT_IN_SPECIALTIES.ortho!, 0)).toBeNull();
    // a template without a section, or a section that is up to date, has nothing to say
    expect(standardUpdateFor(row(), BUILT_IN_SPECIALTIES.ortho!, 0)).toBeNull();
    expect(diffClinical(startClinical(ORTHO), ORTHO)).toEqual([]);
  });

  it('the planning tooth chart is never added silently to a customised tool list: the banner names it, and the dentist decides', async () => {
    // a section made before the planning chart existed (its standard list had every ortho tool but that one)
    const baseTools = ORTHO.filter((x) => x !== 'teethPlan');
    const clinical: ClinicalConfig = { v: 1, baseTools, tools: baseTools.map((id) => ({ id, on: true })) };
    const tpl = row({ clinical, baseVersion: 0, widgets: baseTools });
    // what the dentist's own specialty offers in a case: exactly their list, without the chart
    expect(effectiveWidgets(clinical)).not.toContain('teethPlan');
    expect(tpl.widgets).not.toContain('teethPlan');
    const up = standardUpdateFor(sanitizeClinicalRow(tpl), BUILT_IN_SPECIALTIES.ortho!, 0)!;
    expect(up.changes).toEqual([{ section: 'clinical', added: ['teethPlan'], removed: [] }]); // the banner lists it (named from the catalogue)
    expect(up.newItems).toBe(1);
    // "Keep mine": the list stays as it is and the chart is not offered again
    await db.templates.put(tpl);
    expect(await keepMine('ortho')).toBe(true);
    expect((await db.templates.get('ortho'))!.widgets).not.toContain('teethPlan');
    expect(standardUpdateFor((await db.templates.get('ortho'))!, BUILT_IN_SPECIALTIES.ortho!, 0)).toBeNull();
  });

  it('the list changes still wait for a published version; the tool list does not', () => {
    const tpl = row({ clinical: startClinical(ORTHO), baseVersion: 3 });
    const grown = { ...BUILT_IN_SPECIALTIES.ortho!, widgets: [...ORTHO, 'tmdExam'], findings: ['A new finding'] };
    const up = standardUpdateFor(sanitizeClinicalRow(tpl), grown, 3)!; // same version: lists unchanged, the tool is offered
    expect(up.changes.map((c) => c.section)).toEqual(['clinical']);
    expect(standardUpdateFor(sanitizeClinicalRow(tpl), grown, 4)!.changes.map((c) => c.section)).toEqual(expect.arrayContaining(['findings', 'clinical']));
  });
});

describe('checks on edited norms and limits', () => {
  const schemaOf = (id: string) => WIDGET_SCHEMAS[id];
  const check = (c: ClinicalConfig) => validateClinical(c, schemaOf);
  const base = () => startClinical(ORTHO);

  it('a norm outside the field’s allowed range is refused (SNA 500 ± 1)', () => {
    expect(check(setNorm(base(), 'ceph', 'sna', { mean: 500, sd: 1 })).map((i) => i.code)).toEqual(['outOfRange']);
    expect(check(setNorm(base(), 'ceph', 'sna', { mean: -3, sd: 1 })).map((i) => i.code)).toEqual(['outOfRange']);
    expect(check(setNorm(base(), 'ceph', 'sna', { mean: 84, sd: 2 }))).toEqual([]);
  });

  it('more digits than the field shows are refused (the panel rounds them itself)', () => {
    expect(check(setNorm(base(), 'ceph', 'sna', { mean: 84.123, sd: 2 })).map((i) => i.code)).toEqual(['precision']);
    expect(check(setNorm(base(), 'ceph', 'sna', { mean: 84.1, sd: 2 }))).toEqual([]);
  });

  it('a limit outside the field’s range is refused', () => {
    expect(check(setBandLimits(base(), 'orthoAnalysis', 'overjet', 'gt:9', { gt: 500 })).map((i) => i.code)).toEqual(['outOfRange']);
  });

  it('limits that swap their order are refused: overjet "more than 6" cannot go above "more than 9"', () => {
    const swapped = setBandLimits(base(), 'orthoAnalysis', 'overjet', 'gt:6', { gt: 10 });
    expect(check(swapped).map((i) => [i.path, i.code])).toContainEqual(['clinical.orthoAnalysis.field.overjet', 'order']);
    expect(check(setBandLimits(base(), 'orthoAnalysis', 'overjet', 'gt:6', { gt: 7 }))).toEqual([]);
  });

  it('a limit that is the edge of the normal range must move with it (the panel does it; a hand-made edit that does not is refused)', () => {
    const lone = setNorm(base(), 'orthoAnalysis', 'overjet', { low: 1, high: 4 });
    expect(check(lone).map((i) => [i.path, i.code])).toContainEqual(['clinical.orthoAnalysis.norm.overjet', 'mismatch']);
    const both = setFieldEdit(base(), 'orthoAnalysis', 'overjet', { norm: { low: 1, high: 4 }, bands: { 'gte:1|lte:3.5': { lte: 4 }, 'gt:3.5': { gt: 4 } } });
    expect(check(both)).toEqual([]);
  });

  it('a flag band that no value can reach any more is refused', () => {
    // markedly increased overjet is flagged: with its limit at 9 and "severely" at 9 it is shadowed by the band before it
    const shadowed = setBandLimits(base(), 'orthoAnalysis', 'overjet', 'gt:6', { gt: 9 });
    expect(check(shadowed).map((i) => i.code)).toContain('unreachable');
    // the same for the spread: no, a norm never hides a flag band
    expect(check(setNorm(base(), 'ceph', 'fma', { mean: 25, sd: 4 }))).toEqual([]);
  });

  it('a section that breaks a rule is not saved, and the session says so', async () => {
    const s = createTemplateSession({ delay: 5, now: () => 1000, track: () => undefined });
    await s.getState().open('ortho');
    s.getState().edit((d) => ({ ...d, clinical: setNorm(startClinical(ORTHO), 'ceph', 'sna', { mean: 500, sd: 1 }) }));
    expect(s.getState().clinicalIssues.map((i) => i.code)).toEqual(['outOfRange']);
    expect(s.getState().save).toBe('invalid');
    expect(await s.getState().flush()).toBe(false);
    expect(await db.templates.get('ortho')).toBeUndefined();
    await s.getState().close();
  });
});
