import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultContentDoc, librarySchema, type ContentDoc } from '@casecapture/shared';
import { useSpecialties, getSpecialty, allSpecialties } from '@/app/stores';
import { useContent } from '@/features/content/store';
import { listSpecialties, resolveSpecialty } from '@/features/content/merge';
import { blankCase } from '@/features/cases/repo';
import { BUILT_IN_SPECIALTIES } from '@/features/specialties/catalog';
import { buildLibraryPayload, TEMPLATE_TOMBSTONE_MS } from '@/features/library/payload';
import { closeUserDb, db, deleteUserDb, openUserDb, type CustomTemplate } from '@/storage/db';
import { exportBackup, importBackup, mergeLibraryData, readLibraryData } from '@/storage/backup';
import { libraryBackupFile, parseLibraryBackup } from '@/features/drive/serialize';
import { mergeTemplate } from '@/storage/merge';
import { OWN_NAME_MAX, validateDraft, validateOwnName, toDraft } from './convert';
import { BLANK_START, OWN_ID_RE, OWN_TEMPLATE_MAX, OwnTemplateError, casesUsing, createOwnTemplate, deleteOwnTemplate, isLiveOwn, setTemplateHidden, startDraft, undeleteOwnTemplate } from './repo';
import { createTemplateSession } from './session';

vi.mock('@/features/sync/caseEvents', () => ({ trackFeature: vi.fn(async () => undefined), trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackStatusChanged: vi.fn() }));

let userId: string;
let n = 0;
beforeEach(async () => {
  userId = `own-${++n}`;
  await openUserDb(userId);
  useContent.setState({ doc: null, ready: true });
  useSpecialties.setState({ custom: [] });
});
afterEach(async () => {
  closeUserDb();
  await deleteUserDb(userId);
});

const ortho = BUILT_IN_SPECIALTIES.ortho!;

describe('creating an own template', () => {
  it('has its own id, no standard behind it, and the name shown as typed in both languages', async () => {
    const row = await createOwnTemplate({ name: '  Full   mouth  ', icon: 'crown', startFrom: 'prostho' });
    expect(row.id).toMatch(OWN_ID_RE);
    expect(row.baseId).toBe(row.id);
    expect(row).toMatchObject({ name: 'Full mouth', nameAr: 'Full mouth', icon: 'crown', builtIn: false });
    expect(row.baseVersion).toBeUndefined();
    expect(row.baseSnapshot).toBeUndefined();
    expect(row.hidden).toBeUndefined();
    expect(await db.templates.get(row.id)).toMatchObject({ id: row.id, name: 'Full mouth' });
  });

  it('takes the Arabic name when one is given, and falls back to the stethoscope for an icon the app does not have', async () => {
    const row = await createOwnTemplate({ name: 'Kids', nameAr: 'أطفال', icon: 'not-an-icon', startFrom: 'pedo' });
    expect(row).toMatchObject({ name: 'Kids', nameAr: 'أطفال', icon: 'stethoscope' });
  });

  it('copies the sections of the starting specialty (a copy, not a reference), its clinical tools, and keeps every column slot', async () => {
    const row = await createOwnTemplate({ name: 'My ortho', icon: 'smile', startFrom: 'ortho' });
    const draft = toDraft(row);
    expect(row.problem.map((c) => ({ label: c.label, presets: c.presets }))).toEqual(ortho.problem.map((c) => ({ label: c.label, presets: c.presets })));
    expect(row.steps.map((c) => c.label)).toEqual(ortho.steps.map((c) => c.label));
    expect(row.plan.map((r) => ({ label: r.label, presets: r.presets, why: r.why ?? [] }))).toEqual(ortho.plan.map((r) => ({ label: r.label, presets: r.presets, why: r.why ?? [] })));
    expect(row.findings).toEqual(ortho.findings);
    expect(row.cc).toEqual(ortho.cc);
    expect(row.caseTypes).toEqual(ortho.caseTypes);
    expect(row.photoCats.map((c) => c.id)).toEqual(ortho.photoCats.map((c) => c.id));
    expect(row.shots).toEqual(ortho.shots);
    expect(row.titles).toEqual(ortho.titles);
    expect(row.widgets).toEqual(ortho.widgets);
    expect(row.problem.map((c) => c.slot)).toEqual(ortho.problem.map((_, i) => i));
    expect(row.nextSlot).toEqual({ problem: ortho.problem.length, steps: ortho.steps.length });
    expect(draft.name.en).toBe('My ortho');
    // changing the copy never touches the standard
    row.findings.push('Mine');
    expect(ortho.findings).not.toContain('Mine');
  });

  it('copies the dentist\'s own customised version when they start from a customised specialty', async () => {
    await db.templates.put({ ...ortho, id: 'ortho', baseId: 'ortho', updatedAt: 5, baseVersion: 0, findings: ['Only mine'] });
    await useSpecialties.getState().load();
    const row = await createOwnTemplate({ name: 'From mine', icon: 'smile', startFrom: 'ortho' });
    expect(row.findings).toEqual(['Only mine']);
    expect(row.baseVersion).toBeUndefined();
  });

  it('can start from a blank template that is valid, and from another own template', async () => {
    const blank = await createOwnTemplate({ name: 'Blank', icon: 'star', startFrom: BLANK_START });
    expect(validateDraft(toDraft(blank))).toEqual([]);
    expect(blank.steps).toHaveLength(1);
    const copy = await createOwnTemplate({ name: 'Copy of blank', icon: 'star', startFrom: blank.id });
    expect(copy.id).not.toBe(blank.id);
    expect(copy.steps.map((c) => c.label)).toEqual(blank.steps.map((c) => c.label));
  });

  it('refuses an empty or too long name, and more than the limit', async () => {
    await expect(createOwnTemplate({ name: '   ', icon: 'star', startFrom: 'general' })).rejects.toMatchObject({ code: 'name_required' });
    await expect(createOwnTemplate({ name: 'x'.repeat(OWN_NAME_MAX + 1), icon: 'star', startFrom: 'general' })).rejects.toBeInstanceOf(OwnTemplateError);
    await expect(createOwnTemplate({ name: 'ok', nameAr: 'ع'.repeat(OWN_NAME_MAX + 1), icon: 'star', startFrom: 'general' })).rejects.toMatchObject({ code: 'name_too_long' });
    await createOwnTemplate({ name: 'x'.repeat(OWN_NAME_MAX), icon: 'star', startFrom: 'general' });
    expect(await db.templates.count()).toBe(1);

    const rows: CustomTemplate[] = Array.from({ length: OWN_TEMPLATE_MAX - 1 }, (_, i) => ({ ...ortho, id: `t_${String(i).padStart(12, '0')}`, baseId: `t_${String(i).padStart(12, '0')}`, builtIn: false, updatedAt: 1 }));
    await db.templates.bulkPut(rows);
    await expect(createOwnTemplate({ name: 'one too many', icon: 'star', startFrom: 'general' })).rejects.toMatchObject({ code: 'limit' });
    expect(await db.templates.count()).toBe(OWN_TEMPLATE_MAX);
  });

  it('validates the name the way the dialog shows it', () => {
    const d = (en: string, ar = '') => ({ id: 't_aaaaaaaaaaaa', name: { en, ar } });
    expect(validateOwnName(d('Perio+'))).toEqual([]);
    expect(validateOwnName(d(' '))).toMatchObject([{ path: 'specialties.items.t_aaaaaaaaaaaa.name.en', code: 'required' }]);
    expect(validateOwnName(d('x'.repeat(41)))).toMatchObject([{ code: 'too_long' }]);
    expect(validateOwnName(d('ok', 'ع'.repeat(41)))).toMatchObject([{ path: 'specialties.items.t_aaaaaaaaaaaa.name.ar', code: 'too_long' }]);
  });
});

describe('where an own template shows up', () => {
  it('is offered for a new case after the standard ones, and the case it starts is made from it', async () => {
    const row = await createOwnTemplate({ name: 'Mine', icon: 'star', startFrom: 'endo' });
    const list = allSpecialties();
    expect(list.at(-1)!.id).toBe(row.id);
    expect(list.slice(0, -1).map((s) => s.id)).toEqual(listSpecialties(null, []).map((s) => s.id));
    const sp = getSpecialty(row.id);
    expect(sp.name).toBe('Mine');
    const c = blankCase(sp);
    expect(c.specialty).toBe(row.id);
    expect(c.plan.map((r) => r.label)).toEqual(BUILT_IN_SPECIALTIES.endo!.plan.map((r) => r.label));
    expect(c.casetype).toBe('');
  });

  it('is offered with a published document too, and stays after a standard specialty is switched off', () => {
    const doc: ContentDoc = { ...defaultContentDoc(), version: 3 };
    doc.specialties.items.endo!.enabled = false;
    const own = { ...ortho, id: 't_abcdefghijkl', baseId: 't_abcdefghijkl', builtIn: false, name: 'Own' } as CustomTemplate;
    const ids = listSpecialties(doc, [own]).map((s) => s.id);
    expect(ids).toContain('t_abcdefghijkl');
    expect(ids).not.toContain('endo');
  });

  it('is not offered for a new case once hidden, but still resolves for the cases that use it', async () => {
    const row = await createOwnTemplate({ name: 'Mine', icon: 'star', startFrom: 'perio' });
    expect(await setTemplateHidden(row.id, true)).toBe(true);
    expect(allSpecialties().map((s) => s.id)).not.toContain(row.id);
    const sp = getSpecialty(row.id);
    expect(sp.id).toBe(row.id);
    expect(sp.name).toBe('Mine');
    expect(sp.problem.length).toBeGreaterThan(0);
    expect(await setTemplateHidden(row.id, false)).toBe(true);
    expect(allSpecialties().map((s) => s.id)).toContain(row.id);
    expect((await db.templates.get(row.id))!.hidden).toBeUndefined();
  });

  it('resolveSpecialty uses an own row exactly as it is (it has no standard version to follow)', async () => {
    const row = await createOwnTemplate({ name: 'Mine', icon: 'star', startFrom: 'perio' });
    const doc: ContentDoc = { ...defaultContentDoc(), version: 7 };
    const sp = resolveSpecialty(row.id, doc, [row]);
    expect(sp).toMatchObject({ id: row.id, name: 'Mine', icon: 'star', builtIn: false });
  });
});

describe('delete or hide', () => {
  it('deleting is refused while a case on this device uses the template (trashed cases count too)', async () => {
    const row = await createOwnTemplate({ name: 'Mine', icon: 'star', startFrom: 'general' });
    const c = { ...blankCase(getSpecialty(row.id)), deletedAt: Date.now() };
    await db.cases.put(c);
    expect(await casesUsing(row.id)).toBe(1);
    const res = await deleteOwnTemplate(row.id);
    expect(res).toMatchObject({ ok: false, reason: 'in_use', cases: 1 });
    expect(isLiveOwn(await db.templates.get(row.id))).toBe(true);
    expect(allSpecialties().map((s) => s.id)).toContain(row.id);
  });

  it('deleting an unused template keeps a tombstone (same id, newer change time) and lists it nowhere; Undo brings it back', async () => {
    const row = await createOwnTemplate({ name: 'Mine', icon: 'star', startFrom: 'general' }, 1_000);
    const res = await deleteOwnTemplate(row.id, 5_000);
    expect(res.ok).toBe(true);
    const gone = (await db.templates.get(row.id))!;
    expect(gone.deletedAt).toBe(5_000);
    expect(gone.updatedAt).toBeGreaterThanOrEqual(5_000);
    expect(isLiveOwn(gone)).toBe(false);
    expect(allSpecialties().map((s) => s.id)).not.toContain(row.id);
    expect(await startDraft(row.id)).toBeNull(); // the editor cannot open it
    expect(await deleteOwnTemplate(row.id)).toMatchObject({ ok: false, reason: 'missing' });

    if (res.ok) await undeleteOwnTemplate(res.row, 9_000);
    const back = (await db.templates.get(row.id))!;
    expect(back.deletedAt).toBeUndefined();
    expect(back.updatedAt).toBeGreaterThan(gone.updatedAt);
    expect(allSpecialties().map((s) => s.id)).toContain(row.id);
  });

  it('a deleted template still opens a case that was made on another device with it', async () => {
    const row = await createOwnTemplate({ name: 'Mine', icon: 'star', startFrom: 'general' });
    await deleteOwnTemplate(row.id);
    expect(getSpecialty(row.id).name).toBe('Mine');
  });
});

describe('the library file and the other devices', () => {
  const NOW = 2_000_000_000_000;

  it('an own template travels in the library file, with its name, icon and hidden flag, and the shared format accepts it', async () => {
    const row = await createOwnTemplate({ name: 'Mine', nameAr: 'قالبي', icon: 'crown', startFrom: 'prostho' });
    await setTemplateHidden(row.id, true);
    const lib = buildLibraryPayload({ templates: await db.templates.toArray(), learned: [], pairs: [], corrections: [] })!;
    expect(librarySchema.safeParse(lib).success).toBe(true);
    const sent = lib.templates.find((t) => t.id === row.id)!;
    expect(sent).toMatchObject({ name: 'Mine', nameAr: 'قالبي', icon: 'crown', builtIn: false, hidden: true });
    expect(sent.baseVersion).toBeUndefined();
  });

  it('a deleted template travels as a tombstone, and an old tombstone is dropped from the file', async () => {
    const live = await createOwnTemplate({ name: 'Live', icon: 'star', startFrom: 'general' });
    const dead = await createOwnTemplate({ name: 'Dead', icon: 'star', startFrom: 'general' });
    await deleteOwnTemplate(dead.id, NOW);
    const rows = { templates: await db.templates.toArray(), learned: [], pairs: [], corrections: [] };
    const fresh = buildLibraryPayload(rows, NOW + 1_000)!;
    expect(fresh.templates.map((t) => t.id).sort()).toEqual([live.id, dead.id].sort());
    expect(fresh.templates.find((t) => t.id === dead.id)!.deletedAt).toBe(NOW);
    expect(librarySchema.safeParse(fresh).success).toBe(true);
    const later = buildLibraryPayload(rows, NOW + TEMPLATE_TOMBSTONE_MS + 1)!;
    expect(later.templates.map((t) => t.id)).toEqual([live.id]);
  });

  it('a deleted template does not come back when another device that still has it is merged in (and the other way round)', async () => {
    const row = await createOwnTemplate({ name: 'Mine', icon: 'star', startFrom: 'general' }, 1_000);
    const stillThere: CustomTemplate = { ...row }; // what a second device pushes: the live row, older than the deletion
    await deleteOwnTemplate(row.id, 5_000);

    // device A (deleted) pulls the file the second device made: the older live row loses
    await mergeLibraryData({ templates: [stillThere], learned: [], pairs: [], corrections: [], kv: [] });
    expect((await db.templates.get(row.id))!.deletedAt).toBe(5_000);

    // the second device pulls device A's file: the tombstone is newer, so it wins there too
    const tomb = (await db.templates.get(row.id))!;
    expect(mergeTemplate(stillThere, tomb)).toMatchObject({ id: row.id, deletedAt: 5_000 });
    // a second pull of the same file changes nothing
    expect(mergeTemplate(tomb, tomb)).toBeNull();
  });

  it('a newer edit made after the deletion on another device does win (the newest change is kept)', async () => {
    const row = await createOwnTemplate({ name: 'Mine', icon: 'star', startFrom: 'general' }, 1_000);
    await deleteOwnTemplate(row.id, 5_000);
    const tomb = (await db.templates.get(row.id))!;
    const edited: CustomTemplate = { ...row, name: 'Mine, edited', nameAr: 'Mine, edited', updatedAt: tomb.updatedAt + 10 };
    expect(mergeTemplate(tomb, edited)).toMatchObject({ name: 'Mine, edited' });
    expect(mergeTemplate(tomb, edited)!.deletedAt).toBeUndefined();
  });

  it('the hidden flag and a rename follow the newer change time', async () => {
    const row = await createOwnTemplate({ name: 'Mine', icon: 'star', startFrom: 'general' }, 1_000);
    await setTemplateHidden(row.id, true, 5_000);
    const hiddenRow = (await db.templates.get(row.id))!;
    expect(mergeTemplate(row, hiddenRow)).toMatchObject({ hidden: true });
    expect(mergeTemplate(hiddenRow, row)).toBeNull(); // the older, un-hidden copy changes nothing
    const lib = await readLibraryData();
    expect(lib.templates.find((t) => t.id === row.id)).toMatchObject({ hidden: true });
  });
});

describe('backups: a .ccbackup file and the Google Drive library', () => {
  it('bring an own template back exactly as it was, with its hidden mark, and keep the deleted one deleted', async () => {
    const mine = await createOwnTemplate({ name: 'Mine', nameAr: 'قالبي', icon: 'crown', startFrom: 'prostho' });
    const gone = await createOwnTemplate({ name: 'Gone', icon: 'star', startFrom: 'general' });
    await setTemplateHidden(mine.id, true);
    await deleteOwnTemplate(gone.id);
    const before = { mine: (await db.templates.get(mine.id))!, gone: (await db.templates.get(gone.id))! };

    const file = await exportBackup();
    for (const t of db.tables) await t.clear();
    await importBackup(file);
    expect(await db.templates.get(mine.id)).toEqual(before.mine);
    expect(await db.templates.get(gone.id)).toEqual(before.gone);
    await useSpecialties.getState().load();
    expect(allSpecialties().map((x) => x.id)).not.toContain(mine.id); // hidden
    expect(allSpecialties().map((x) => x.id)).not.toContain(gone.id); // deleted

    // the Drive library file carries the same rows
    const lib = parseLibraryBackup(JSON.parse(JSON.stringify(libraryBackupFile(await readLibraryData(), 1))))!;
    await db.templates.clear();
    await mergeLibraryData(lib);
    expect(await db.templates.get(mine.id)).toEqual(before.mine);
    expect((await db.templates.get(gone.id))!.deletedAt).toBe(before.gone.deletedAt);
    // …and a device that still holds the template, alive and older, cannot bring the deleted one back
    await mergeLibraryData({ learned: [], pairs: [], corrections: [], kv: [], templates: [{ ...before.gone, deletedAt: undefined, updatedAt: before.gone.updatedAt - 5 } as CustomTemplate] });
    expect((await db.templates.get(gone.id))!.deletedAt).toBe(before.gone.deletedAt);
  });
});

describe('editing an own template (the session)', () => {
  const make = () => createTemplateSession({ delay: 5, now: () => 9_000_000, track: vi.fn(), trackEdit: vi.fn() });

  it('opens its saved row (no standard), saves a new name and icon with the lists, and still has no standard version', async () => {
    const row = await createOwnTemplate({ name: 'Mine', icon: 'star', startFrom: 'general' });
    const s = make();
    await s.getState().open(row.id);
    expect(s.getState()).toMatchObject({ status: 'ready', own: true });
    expect(s.getState().draft!.name).toEqual({ en: 'Mine', ar: '' });
    s.getState().edit((d) => ({ ...d, name: { en: 'Renamed', ar: 'اسم' }, icon: 'crown', findings: [...d.findings, 'Extra'] }));
    expect(await s.getState().flush()).toBe(true);
    const saved = (await db.templates.get(row.id))!;
    expect(saved).toMatchObject({ name: 'Renamed', nameAr: 'اسم', icon: 'crown', builtIn: false });
    expect(saved.findings.at(-1)).toBe('Extra');
    expect(saved.baseVersion).toBeUndefined();
    expect(saved.baseSnapshot).toBeUndefined();
    expect(getSpecialty(row.id).name).toBe('Renamed');
    await s.getState().close();
  });

  it('an empty name is a problem that blocks saving until it is fixed', async () => {
    const row = await createOwnTemplate({ name: 'Mine', icon: 'star', startFrom: 'general' });
    const s = make();
    await s.getState().open(row.id);
    s.getState().edit((d) => ({ ...d, name: { en: '  ', ar: '' } }));
    expect(s.getState().issues.map((i) => i.code)).toContain('required');
    expect(await s.getState().flush()).toBe(false);
    expect((await db.templates.get(row.id))!.name).toBe('Mine');
    s.getState().edit((d) => ({ ...d, name: { en: 'Fixed', ar: '' } }));
    expect(s.getState().issues).toEqual([]);
    expect(await s.getState().flush()).toBe(true);
    expect((await db.templates.get(row.id))!.nameAr).toBe('Fixed');
    await s.getState().close();
  });

  it('a name that has no Arabic twin is shown in both languages, and an Arabic name only in Arabic', async () => {
    const row = await createOwnTemplate({ name: 'Only English', icon: 'star', startFrom: 'general' });
    expect(getSpecialty(row.id).nameAr).toBe('Only English');
    const s = make();
    await s.getState().open(row.id);
    s.getState().edit((d) => ({ ...d, name: { en: 'Only English', ar: 'عربي' } }));
    await s.getState().flush();
    expect(getSpecialty(row.id)).toMatchObject({ name: 'Only English', nameAr: 'عربي' });
    await s.getState().close();
  });
});
