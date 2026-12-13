import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultContentDoc, type ContentDoc } from '@casecapture/shared';
import { BUILT_IN_SPECIALTIES } from '@/features/specialties/catalog';
import { useSpecialties, getSpecialty } from '@/app/stores';
import { useContent } from '@/features/content/store';
import { listSpecialties, resolveSpecialty, standardSpecialty } from '@/features/content/merge';
import { closeUserDb, db, deleteUserDb, openUserDb, type CustomTemplate } from '@/storage/db';
import { exportBackup, importBackup, mergeLibraryData, readLibraryData } from '@/storage/backup';
import { libraryBackupFile, parseLibraryBackup } from '@/features/drive/serialize';
import { effectiveWidgets, isStandardClinical, startClinical, OWN_FIELD_LIMIT, OWN_KEY_PREFIX, type ClinicalConfig } from '@/features/specialties/widgets/clinicalConfig';
import { interpret } from '@/features/specialties/widgets/schema';
import { readContextFor, WIDGET_SCHEMAS } from '@/features/specialties/widgets/registry';
import { fromDraft, toDraft } from './convert';
import {
  addOwnField,
  configOf,
  moveOwnField,
  moveTool,
  removeOwnField,
  resetField,
  resetNorms,
  resetToolList,
  setBandLimits,
  setDefaultSets,
  setFieldEdit,
  setExport,
  setHidden,
  setNorm,
  setToolOn,
  toolListDiffers,
  updateOwnField,
  validateClinical,
} from './clinicalOps';
import { addNewTools, diffClinical } from './diff';
import { addNewItemsToMine, keepMine, resetTemplate, restoreTemplate, standardUpdateFor } from './repo';
import { createTemplateSession } from './session';

const trackFeature = vi.fn(async (..._args: unknown[]) => undefined);
vi.mock('@/features/sync/caseEvents', () => ({
  trackFeature: (...a: unknown[]) => trackFeature(...a),
  trackCaseCreated: vi.fn(),
  trackCaseDeleted: vi.fn(),
  trackStatusChanged: vi.fn(),
  trackClinicalWidget: vi.fn(),
}));

const ORTHO = BUILT_IN_SPECIALTIES.ortho!.widgets; // teeth, orthoAnalysis, ceph, caseComplexity, teethPlan
const cfg0 = (): ClinicalConfig => startClinical(ORTHO);
/** The normal overjet 1 to 4 mm: the limits that are the edges of the normal range move with it (the Settings tab does this itself). */
const OJ_EDIT = { norm: { low: 1, high: 4 }, bands: { 'gte:1|lte:3.5': { lte: 4 }, 'gt:3.5': { gt: 4 } } };
const ojNorm = (c: ClinicalConfig): ClinicalConfig => setFieldEdit(c, 'orthoAnalysis', 'overjet', OJ_EDIT);

let userId: string;
let n = 0;
beforeEach(async () => {
  userId = `tpl-clinical-${++n}`;
  trackFeature.mockClear();
  await openUserDb(userId);
  useContent.setState({ doc: null, ready: true });
  useSpecialties.setState({ custom: [] });
});
afterEach(async () => {
  closeUserDb();
  await deleteUserDb(userId);
});

/** The editor session, driven the way the Settings tab drives it. */
async function edit(change: (cfg: ClinicalConfig) => ClinicalConfig, id = 'ortho') {
  const s = createTemplateSession({ delay: 10, now: () => 3_000_000, track: (sid) => void trackFeature('specialty_template', sid) });
  await s.getState().open(id);
  s.getState().edit((d) => ({ ...d, clinical: change(configOf(d.clinical, s.getState().std!.widgets)) }));
  await s.getState().close();
  await useSpecialties.getState().load();
  return (await db.templates.get(id)) as CustomTemplate | undefined;
}

describe('editing the list of tools', () => {
  it('switch a tool off and on, add one that is not standard, reorder, reset to standard', () => {
    let c = cfg0();
    expect(effectiveWidgets(c)).toEqual(ORTHO);
    c = setToolOn(c, 'orthoAnalysis', false);
    expect(effectiveWidgets(c)).toEqual(['teeth', 'ceph', 'caseComplexity', 'teethPlan']);
    expect(c.tools.find((x) => x.id === 'orthoAnalysis')).toBeUndefined(); // off and without settings: simply not listed
    c = setToolOn(c, 'shade', true); // not a standard tool of ortho
    expect(effectiveWidgets(c)).toEqual(['teeth', 'ceph', 'caseComplexity', 'teethPlan', 'shade']);
    c = moveTool(c, 'shade', -1);
    expect(effectiveWidgets(c)).toEqual(['teeth', 'ceph', 'caseComplexity', 'shade', 'teethPlan']);
    expect(moveTool(c, 'teeth', -1)).toBe(c); // already first
    expect(toolListDiffers(c, ORTHO)).toBe(true);
    c = resetToolList(c, ORTHO);
    expect(effectiveWidgets(c)).toEqual(ORTHO);
    expect(toolListDiffers(c, ORTHO)).toBe(false);
    expect(isStandardClinical(c, ORTHO)).toBe(true);
  });

  it('an off tool keeps its settings, so switching it back on brings them back; "reset" keeps the settings of the tools it keeps', () => {
    let c = setHidden(cfg0(), 'ceph', 'sna', true);
    c = setToolOn(c, 'ceph', false);
    expect(c.tools.find((x) => x.id === 'ceph')).toMatchObject({ on: false, hide: ['sna'] });
    c = setToolOn(c, 'ceph', true);
    expect(c.tools.at(-1)).toMatchObject({ id: 'ceph', on: true, hide: ['sna'] });
    const reset = resetToolList(c, ORTHO);
    expect(effectiveWidgets(reset)).toEqual(ORTHO);
    expect(reset.tools.find((x) => x.id === 'ceph')!.hide).toEqual(['sna']);
    expect(isStandardClinical(reset, ORTHO)).toBe(false); // a setting remains
  });

  it('per-tool settings: exports, default sets, hidden fields; empties are tidied away', () => {
    let c = setExport(cfg0(), 'ceph', false);
    expect(c.tools.find((x) => x.id === 'ceph')!.export).toBe(false);
    c = setExport(c, 'ceph', true);
    expect('export' in c.tools.find((x) => x.id === 'ceph')!).toBe(false);
    c = setDefaultSets(c, 'ceph', ['downs']);
    expect(c.tools.find((x) => x.id === 'ceph')!.sets).toEqual(['downs']);
    c = setDefaultSets(c, 'ceph', []);
    c = setHidden(setHidden(c, 'ceph', 'sna', true), 'ceph', 'sna', false);
    expect(isStandardClinical(c, ORTHO)).toBe(true);
  });

  it('norms: edit, band limits, reset per field and per tool', () => {
    let c = setNorm(cfg0(), 'ceph', 'sna', { mean: 84, sd: 2 });
    c = setNorm(c, 'ceph', 'snb', { mean: 81, sd: 2 });
    c = setBandLimits(c, 'orthoAnalysis', 'overjet', 'gt:3.5', { gt: 5 });
    expect(c.tools.find((x) => x.id === 'ceph')!.edits).toEqual({ sna: { norm: { mean: 84, sd: 2 } }, snb: { norm: { mean: 81, sd: 2 } } });
    expect(c.tools.find((x) => x.id === 'orthoAnalysis')!.edits).toEqual({ overjet: { bands: { 'gt:3.5': { gt: 5 } } } });
    c = resetField(c, 'ceph', 'sna');
    expect(c.tools.find((x) => x.id === 'ceph')!.edits).toEqual({ snb: { norm: { mean: 81, sd: 2 } } });
    c = setBandLimits(c, 'orthoAnalysis', 'overjet', 'gt:3.5', undefined);
    expect(c.tools.find((x) => x.id === 'orthoAnalysis')!.edits).toBeUndefined();
    c = resetNorms(c, 'ceph');
    expect(isStandardClinical(c, ORTHO)).toBe(true);
  });
});

describe('own fields', () => {
  let counter = 0;
  const make = () => `${OWN_KEY_PREFIX}t${++counter}`;

  it('add up to the limit, never past it; edit, move, remove', () => {
    let c = cfg0();
    for (let i = 0; i < OWN_FIELD_LIMIT + 3; i++) c = addOwnField(c, 'teeth', i % 3 === 0 ? 'number' : i % 3 === 1 ? 'choice' : 'text', make);
    const own = c.tools.find((x) => x.id === 'teeth')!.own!;
    expect(own).toHaveLength(OWN_FIELD_LIMIT);
    expect(new Set(own.map((o) => o.id)).size).toBe(OWN_FIELD_LIMIT);
    expect(own.every((o) => o.id.startsWith(OWN_KEY_PREFIX))).toBe(true);
    expect(own[1]).toMatchObject({ kind: 'choice' });
    expect(own[1]!.options).toHaveLength(2);

    const first = own[0]!.id;
    c = updateOwnField(c, 'teeth', first, (f) => ({ ...f, label: 'Bite force', unit: 'N' }));
    c = moveOwnField(c, 'teeth', first, 1);
    expect(c.tools.find((x) => x.id === 'teeth')!.own![1]).toMatchObject({ id: first, label: 'Bite force' });
    c = removeOwnField(c, 'teeth', first);
    expect(c.tools.find((x) => x.id === 'teeth')!.own).toHaveLength(OWN_FIELD_LIMIT - 1);
  });

  it('are checked: a name is required, short, and unique; choices need names, at least two, no repeats; units are short', () => {
    let c = addOwnField(cfg0(), 'ceph', 'number', make);
    c = addOwnField(c, 'ceph', 'choice', make);
    const [a, b] = c.tools.find((x) => x.id === 'ceph')!.own!;
    expect(validateClinical(c).map((i) => [i.path, i.code])).toEqual(
      expect.arrayContaining([
        ['clinical.ceph.own.0.label', 'empty'],
        ['clinical.ceph.own.1.label', 'empty'],
        ['clinical.ceph.own.1.options.0', 'empty'],
        ['clinical.ceph.own.1.options.1', 'empty'],
      ]),
    );
    c = updateOwnField(c, 'ceph', a!.id, (f) => ({ ...f, label: 'Bite force', unit: 'N' }));
    c = updateOwnField(c, 'ceph', b!.id, (f) => ({ ...f, label: ' bite   FORCE ', options: [{ id: 'o1', label: 'Thumb' }, { id: 'o2', label: 'thumb' }] }));
    expect(validateClinical(c).map((i) => [i.path, i.code])).toEqual([['clinical.ceph.own.1.label', 'duplicate'], ['clinical.ceph.own.1.options.1', 'duplicate']]);
    c = updateOwnField(c, 'ceph', b!.id, (f) => ({ ...f, label: 'x'.repeat(41), options: [{ id: 'o1', label: 'Thumb' }] }));
    expect(validateClinical(c).map((i) => i.code)).toEqual(expect.arrayContaining(['long', 'few']));
    c = updateOwnField(c, 'ceph', b!.id, (f) => ({ ...f, label: 'Habit', options: [{ id: 'o1', label: 'Thumb' }, { id: 'o2', label: 'Dummy' }] }));
    c = updateOwnField(c, 'ceph', a!.id, (f) => ({ ...f, unit: 'x'.repeat(13) }));
    expect(validateClinical(c)).toEqual([{ path: 'clinical.ceph.own.0.unit', code: 'long' }]);
    c = updateOwnField(c, 'ceph', a!.id, (f) => ({ ...f, unit: 'N' }));
    expect(validateClinical(c)).toEqual([]);
  });

  it('norm numbers are checked: finite, a spread above zero, a low end below the high end, band limits that agree', () => {
    expect(validateClinical(setNorm(cfg0(), 'ceph', 'sna', { mean: 84, sd: 0 })).map((i) => i.code)).toEqual(['badSpread']);
    expect(validateClinical(setNorm(cfg0(), 'ceph', 'sna', { mean: Number.NaN, sd: 2 })).map((i) => i.code)).toEqual(['badNumber']);
    expect(validateClinical(setNorm(cfg0(), 'orthoAnalysis', 'overjet', { low: 4, high: 3 })).map((i) => i.code)).toEqual(['badRange']);
    expect(validateClinical(setBandLimits(cfg0(), 'orthoAnalysis', 'overjet', 'gte:1|lte:3.5', { gte: 5, lte: 2 })).map((i) => i.code)).toEqual(['badRange']);
    expect(validateClinical(setNorm(cfg0(), 'ceph', 'sna', { mean: 84, sd: 2 }))).toEqual([]);
  });
});

describe('the template row', () => {
  it('stores the section and the tool list it makes; the session does not save a section with a problem', async () => {
    const row = (await edit((c) => ojNorm(setToolOn(setToolOn(c, 'ceph', false), 'shade', true))))!;
    expect(row.clinical!.tools.map((x) => [x.id, x.on])).toEqual([['teeth', true], ['orthoAnalysis', true], ['caseComplexity', true], ['teethPlan', true], ['shade', true]]);
    expect(row.clinical!.baseTools).toEqual(ORTHO);
    expect(row.widgets).toEqual(['teeth', 'orthoAnalysis', 'caseComplexity', 'teethPlan', 'shade']);

    const s = createTemplateSession({ delay: 5, now: () => 4_000_000, track: () => undefined });
    await s.getState().open('ortho');
    s.getState().edit((d) => ({ ...d, clinical: addOwnField(d.clinical!, 'ceph', 'text') })); // an own field without a name
    expect(s.getState().clinicalIssues).toHaveLength(1);
    expect(s.getState().save).toBe('invalid');
    expect(await s.getState().flush()).toBe(false);
    expect((await db.templates.get('ortho'))!.clinical!.tools.find((x) => x.id === 'ceph')?.own).toBeUndefined();
    await s.getState().close();
  });

  it('a section that is just the standard list is not kept: the template follows the standard again', async () => {
    await edit((c) => setToolOn(c, 'ceph', false));
    expect((await db.templates.get('ortho'))!.clinical).toBeDefined();
    const back = await edit((c) => resetToolList(c, ORTHO));
    expect(back!.clinical).toBeUndefined();
    expect('clinical' in back!).toBe(false);
  });

  it('fromDraft tidies the labels the dentist typed and keeps their text otherwise exactly as typed', () => {
    const std = BUILT_IN_SPECIALTIES.ortho!;
    const draft = { ...toDraft(std), clinical: updateOwnField(addOwnField(cfg0(), 'ceph', 'text', () => `${OWN_KEY_PREFIX}zz`), 'ceph', `${OWN_KEY_PREFIX}zz`, (f) => ({ ...f, label: '  Habit   of  the child ' })) };
    const row = fromDraft(draft, std);
    expect(row.clinical!.tools.find((x) => x.id === 'ceph')!.own![0]!.label).toBe('Habit of the child');
  });
});

describe('merging a template with the standard (overlayStandard)', () => {
  const sectionRow = async (change: (c: ClinicalConfig) => ClinicalConfig) => (await edit(change))!;

  it('a template WITHOUT a clinical section follows the standard tools, as before (even one added by the owner later)', async () => {
    // an old template row: no `clinical`, and a stale list of widgets in it
    const std = BUILT_IN_SPECIALTIES.ortho!;
    const old: CustomTemplate = { ...std, id: 'ortho', baseId: 'ortho', updatedAt: 1, baseVersion: 0, widgets: ['teeth'] };
    expect(resolveSpecialty('ortho', null, [old]).widgets).toEqual(ORTHO);
    const doc = defaultContentDoc();
    doc.specialties.items.ortho!.widgets = [...ORTHO, 'shade'];
    expect(resolveSpecialty('ortho', { ...doc, version: 3 }, [old]).widgets).toEqual([...ORTHO, 'shade']);
    expect(resolveSpecialty('ortho', null, [old]).clinical).toBeUndefined();
  });

  it('a template WITH a clinical section chooses its own tools and order; the standard no longer forces them', async () => {
    const row = await sectionRow((c) => moveTool(setToolOn(setToolOn(c, 'ceph', false), 'shade', true), 'shade', -1));
    const doc = defaultContentDoc();
    doc.specialties.items.ortho!.widgets = [...ORTHO, 'tmdExam']; // the owner added a tool afterwards
    const sp = resolveSpecialty('ortho', { ...doc, version: 2 }, [row]);
    expect(sp.widgets).toEqual(['teeth', 'orthoAnalysis', 'caseComplexity', 'shade', 'teethPlan']);
    expect(sp.clinical).toBe(row.clinical); // the same object: the effective schema is built once per revision
    // everything else still follows the standard
    expect(sp.name).toBe('Orthodontics');
    expect(listSpecialties({ ...doc, version: 2 }, [row]).find((s) => s.id === 'ortho')!.widgets).toEqual(sp.widgets);
    expect(getSpecialty('ortho').widgets).toEqual(sp.widgets);
  });

  it('is one result per template revision', async () => {
    const row = await sectionRow((c) => setToolOn(c, 'ceph', false));
    expect(resolveSpecialty('ortho', null, [row])).toBe(resolveSpecialty('ortho', null, [row]));
  });
});

describe('the owner updated the standard tool list', () => {
  const owner = (widgets: string[], version = 2): ContentDoc => {
    const d = defaultContentDoc();
    d.specialties.items.ortho!.widgets = widgets;
    return { ...d, version, publishedAt: '2026-01-01T00:00:00.000Z' };
  };
  const std = (doc: ContentDoc) => standardSpecialty('ortho', doc)!;

  it('a tool the owner adds reaches a customised tool list as a change the dentist can accept', async () => {
    const row = (await edit((c) => setToolOn(c, 'ceph', false)))!;
    const doc = owner([...ORTHO, 'tmdExam']);
    useContent.setState({ doc });
    const up = standardUpdateFor(row, std(doc), 2)!;
    expect(up.changes).toContainEqual({ section: 'clinical', added: ['tmdExam'], removed: [] });
    expect(up.newItems).toBe(1);
    expect(up.approximate).toBe(false);
    // nothing changed for the dentist until they choose
    expect(resolveSpecialty('ortho', doc, [row]).widgets).toEqual(['teeth', 'orthoAnalysis', 'caseComplexity', 'teethPlan']);
  });

  it('"Add the new items" appends the tool, switched on, and touches nothing else; then there is nothing left to add', async () => {
    await edit((c) => ojNorm(setToolOn(c, 'ceph', false)));
    const doc = owner([...ORTHO, 'tmdExam']);
    useContent.setState({ doc });
    expect(await addNewItemsToMine('ortho')).toBe(1);
    const after = (await db.templates.get('ortho'))!;
    expect(after.widgets).toEqual(['teeth', 'orthoAnalysis', 'caseComplexity', 'teethPlan', 'tmdExam']);
    expect(after.clinical!.tools.at(-1)).toEqual({ id: 'tmdExam', on: true });
    expect(after.clinical!.tools.find((x) => x.id === 'orthoAnalysis')!.edits).toEqual({ overjet: OJ_EDIT });
    expect(after.clinical!.baseTools).toEqual([...ORTHO, 'tmdExam']);
    expect(after.baseVersion).toBe(2);
    expect(standardUpdateFor(after, std(doc), 2)).toBeNull();
    expect(await addNewItemsToMine('ortho')).toBe(0);
    await useSpecialties.getState().load();
    expect(resolveSpecialty('ortho', doc, useSpecialties.getState().custom).widgets).toEqual(after.widgets);
  });

  it('"Keep mine" leaves the list as it is, and the tool is not offered again', async () => {
    await edit((c) => setToolOn(c, 'ceph', false));
    const doc = owner([...ORTHO, 'tmdExam']);
    useContent.setState({ doc });
    expect(await keepMine('ortho')).toBe(true);
    const after = (await db.templates.get('ortho'))!;
    expect(after.widgets).toEqual(['teeth', 'orthoAnalysis', 'caseComplexity', 'teethPlan']);
    expect(after.clinical!.baseTools).toEqual([...ORTHO, 'tmdExam']);
    expect(standardUpdateFor(after, std(doc), 2)).toBeNull();
    // the dentist can still add it themselves from the list of all tools
    expect(effectiveWidgets(setToolOn(after.clinical!, 'tmdExam', true))).toContain('tmdExam');
  });

  it('"Reset to standard" deletes the copy (with undo), so the tool list follows the standard again', async () => {
    const row = (await edit((c) => setToolOn(c, 'ceph', false)))!;
    const doc = owner([...ORTHO, 'tmdExam']);
    expect(await resetTemplate('ortho')).toBeDefined();
    await useSpecialties.getState().load();
    expect(resolveSpecialty('ortho', doc, useSpecialties.getState().custom).widgets).toEqual([...ORTHO, 'tmdExam']);
    await restoreTemplate(row);
    expect((await db.templates.get('ortho'))!.clinical).toEqual(row.clinical);
  });

  it('a tool the dentist already listed (on or off) is not new; a tool the owner removed is reported but adds nothing', async () => {
    const row = (await edit((c) => setToolOn(setToolOn(c, 'tmdExam', true), 'ceph', false)))!;
    expect(diffClinical(row.clinical, [...ORTHO, 'tmdExam'])).toEqual([]);
    const off = (await edit((c) => setHidden(setToolOn(c, 'shade', false), 'shade', 'x', true)))!; // listed, off, with a setting
    expect(diffClinical(off.clinical, [...ORTHO, 'shade'])).toEqual([]);
    expect(diffClinical(row.clinical, ['teeth', 'orthoAnalysis'])).toEqual([{ section: 'clinical', added: [], removed: ['ceph', 'caseComplexity', 'teethPlan'] }]);
    expect(addNewTools(row.clinical!, ['teeth', 'orthoAnalysis']).added).toBe(0);
    // no section: no change here (the standard list is forced instead)
    expect(diffClinical(undefined, ORTHO)).toEqual([]);
  });

  it('a template without a clinical section gets no clinical change and "Add" counts only what it always did', async () => {
    const doc = owner([...ORTHO, 'tmdExam']);
    const plain: CustomTemplate = { ...BUILT_IN_SPECIALTIES.ortho!, id: 'ortho', baseId: 'ortho', updatedAt: 1, baseVersion: 0 };
    expect(standardUpdateFor(plain, std(doc), 2)).toBeNull();
  });
});

describe('the template travels', () => {
  const full = async () =>
    (await edit((c) => {
      let x = setToolOn(setToolOn(c, 'ceph', false), 'shade', true);
      x = ojNorm(x);
      x = setDefaultSets(x, 'orthoAnalysis', ['core', 'mixed']);
      x = setHidden(x, 'orthoAnalysis', 'molarR', true);
      x = addOwnField(x, 'shade', 'choice', () => `${OWN_KEY_PREFIX}w1`);
      x = updateOwnField(x, 'shade', `${OWN_KEY_PREFIX}w1`, (f) => ({ ...f, label: 'Habit', options: [{ id: 'o1', label: 'Thumb' }, { id: 'o2', label: 'Dummy' }] }));
      return setExport(x, 'shade', false);
    }))!;

  it('a .ccbackup file brings the section back exactly as it was', async () => {
    const before = await full();
    expect(validateClinical(before.clinical)).toEqual([]);
    const file = await exportBackup();
    for (const t of db.tables) await t.clear();
    await importBackup(file);
    expect(await db.templates.get('ortho')).toEqual(before);
  });

  it('the Drive library file carries it too, and the newer copy wins', async () => {
    const before = await full();
    const lib = libraryBackupFile(await readLibraryData(), 1);
    const parsed = parseLibraryBackup(JSON.parse(JSON.stringify(lib)))!;
    expect(parsed.templates[0]).toEqual(before);
    await db.templates.clear();
    await mergeLibraryData(parsed);
    expect(await db.templates.get('ortho')).toEqual(before);
    // an older copy without the section never replaces the newer one that has it
    const older = { ...before, updatedAt: before.updatedAt - 10, clinical: undefined, widgets: ORTHO } as CustomTemplate;
    delete (older as { clinical?: unknown }).clinical;
    await mergeLibraryData({ learned: [], pairs: [], corrections: [], kv: [], templates: [older] });
    expect((await db.templates.get('ortho'))!.clinical).toEqual(before.clinical);
  });
});

describe('usage events never carry what the dentist typed', () => {
  it('customising reports the feature and the specialty id only', async () => {
    const label = 'Secret label ABC';
    await edit((c) => {
      let x = addOwnField(c, 'ceph', 'text', () => `${OWN_KEY_PREFIX}u1`);
      x = updateOwnField(x, 'ceph', `${OWN_KEY_PREFIX}u1`, (f) => ({ ...f, label }));
      return setNorm(x, 'ceph', 'sna', { mean: 84, sd: 2 });
    });
    expect(trackFeature).toHaveBeenCalledTimes(1);
    expect(trackFeature).toHaveBeenCalledWith('specialty_template', 'ortho');
    expect(JSON.stringify(trackFeature.mock.calls)).not.toContain(label);
  });
});

describe('suggestion chips with a clinical section', () => {
  it('still resolve a problem column by its slot when the dentist also moved columns', async () => {
    const s = createTemplateSession({ delay: 10, now: () => 5_000_000, track: () => undefined });
    await s.getState().open('ortho');
    s.getState().edit((d) => ({ ...d, problem: [...d.problem.slice(2), ...d.problem.slice(0, 2)], clinical: setToolOn(configOf(d.clinical, ORTHO), 'ceph', false) }));
    await s.getState().close();
    await useSpecialties.getState().load();
    const sp = getSpecialty('ortho');
    expect(sp.clinical).toBeDefined();
    const idx = sp.problem.findIndex((c) => c.label === 'Skeletal');
    expect(idx).not.toBe(1); // moved...
    const { placementOf } = await import('@/features/specialties/widgets/suggest');
    const { blankCase } = await import('@/features/cases/repo');
    const p = placementOf(blankCase(sp), sp, { id: 'x', target: 'problem', hint: ['Skeletal'], text: 'Class II skeletal', flag: false, from: [] })!;
    expect(p).toMatchObject({ where: 'Skeletal', index: idx, slot: '1', field: 'ortho|problem.1' }); // ...and still its own slot
  });
});

describe('a tool that is switched off for the template', () => {
  it('proposals and typed inputs keep working: the missing input is named, and a value the case does hold still flows', () => {
    const complexity = WIDGET_SCHEMAS.caseComplexity!;
    const none = interpret(complexity, {}, readContextFor({ patient: { name: '', age: '', sex: '', cc: '' } as never, widgets: {} }));
    const anb = none.fields.anbPts!;
    expect(anb.filled).toBe(false);
    expect(anb.missing?.map((m) => m.en).join(' ')).toMatch(/ANB/);
    // the cephalometric table is not on the template, but this case holds a value for it: it is read
    const held = readContextFor({ patient: { name: '', age: '', sex: '', cc: '' } as never, widgets: { ceph: { sna: 90, snb: 78 } } });
    const reading = interpret(complexity, {}, held).fields.anbPts!;
    expect(reading.filled).toBe(true);
    expect(reading.missing).toBeUndefined();
    // the value typed in the tool itself (the fallback it offers for exactly this case) works without the table
    const typed = interpret(complexity, { anbTyped: 6 }, readContextFor({ patient: { name: '', age: '', sex: '', cc: '' } as never, widgets: {} })).fields.anbPts!;
    expect(typed.filled).toBe(true);
    expect(typed.value).toBeGreaterThan(0);
    // a proposal whose source field is not entered names what it needs, and proposes once it is there
    const ceph = WIDGET_SCHEMAS.ceph!;
    expect(interpret(ceph, {}).fields.skeletalClass!.missing?.map((m) => m.en)).toEqual(['ANB']);
    expect(interpret(ceph, {}).fields.skeletalClass!.proposal?.suggested).toBeUndefined();
    expect(interpret(ceph, { sna: 90, snb: 78 }).fields.skeletalClass!.proposal?.suggested?.value).toBe('II');
  });
});
