import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { getSpecialty } from '@/app/stores';
import type { CaseRecord } from '@/domain/types';
import { fingerprintOf } from '@/features/export/kept';
import { caseBackupFile, parseCaseBackup } from '@/features/drive/serialize';
import { buildPreviewContext } from '@/features/export/context';
import { patientPageContent, type ContentOptions } from '@/features/patientPage/content';
import { parseSharedBody, toSharedBody } from '@/features/team/body';
import { parseWidgetData } from '@/features/specialties/widgets/schema';
import { parsePerioChart } from '@/features/specialties/widgets/perio/model';
import { parseToothChart } from '@/features/specialties/widgets/teeth/model';
import { parseToothPlan } from '@/features/specialties/widgets/teeth/planModel';
import { BUILTIN_TREE } from '@/features/specialties/widgets/teeth/builtinTree';
import { toolOf } from '@/features/specialties/widgets/registry';
import { closeUserDb, db, openUserDb } from '@/storage/db';
import { useEditor } from '@/app/stores';
import { chartOf, current, openCase, writeTool } from './cycle.testkit';
import { readAuto, carryAuto, withAuto } from './sync';

vi.setConfig({ testTimeout: 20000 });
beforeAll(async () => {
  await openUserDb('cycle-consumers-test');
});
afterAll(() => closeUserDb());

const AUTO = { 'caries.deep': { problem: { slot: '2', text: 'Caries · deep: 16' }, finding: { text: 'Caries · deep: 16' }, key: 'on' as const }, missing: { off: true as const } };

/** A synced case: records, the chips they wrote, and the memory. */
function synced(): CaseRecord {
  openCase('prostho');
  writeTool('teeth', chartOf({ '16': ['caries.deep'], '36': ['missing'] }));
  return structuredClone(current());
}
/** The same case as if the dentist had typed every chip himself: no memory anywhere. */
function typedTwin(c: CaseRecord): CaseRecord {
  const twin = structuredClone(c);
  for (const [id, data] of Object.entries(twin.widgets)) twin.widgets[id] = withAuto(data, {});
  return twin;
}

describe('the memory (_auto) survives the code that reads and rewrites a tool\'s data', () => {
  it('the tooth chart parser keeps it, with the chart\'s other unknown keys', () => {
    const parsed = parseToothChart(chartOf({ '16': ['caries'] }, { _auto: AUTO, future: 'keep' }));
    expect(parsed).toMatchObject({ _auto: AUTO, future: 'keep' });
    expect(readAuto(parsed)).toEqual(AUTO);
  });

  it('the gum chart parser and the form engine keep it', () => {
    expect((parsePerioChart({ formatVersion: 1, teeth: {}, _auto: AUTO }) as Record<string, unknown>)._auto).toEqual(AUTO);
    const schema = toolOf('bpeScreen')!.schema!;
    expect((parseWidgetData(schema, { formatVersion: 1, ur: '1', _auto: AUTO }) as Record<string, unknown>)._auto).toEqual(AUTO);
  });

  it('the planning chart parser leaves the plan chart alone: it has no memory of its own for the diagnosis', () => {
    expect(parseToothPlan({ formatVersion: 1, teeth: { '16': { plan: ['crown'] } } }, BUILTIN_TREE)._applied).toBeUndefined();
  });

  it('a form handing over data without it (or with a stale copy) never loses or changes it', () => {
    const previous = { formatVersion: 1, teeth: {}, _auto: AUTO };
    expect(readAuto(carryAuto(previous, { formatVersion: 1, teeth: { '16': { status: ['caries'] } } }))).toEqual(AUTO);
    expect(readAuto(carryAuto(previous, { formatVersion: 1, _auto: { stale: { off: true } } }))).toEqual(AUTO);
    // nothing remembered: nothing is added, and a stray copy is dropped
    expect(carryAuto({ formatVersion: 1 }, { formatVersion: 1, _auto: AUTO })).toEqual({ formatVersion: 1 });
    expect(carryAuto(undefined, { formatVersion: 1 })).toEqual({ formatVersion: 1 });
  });

  it('is read tolerantly: garbage is ignored, never thrown at', () => {
    expect(readAuto({ _auto: 'x' })).toEqual({});
    expect(readAuto({ _auto: { a: 5, b: { problem: { slot: 1 }, key: 'maybe', finding: { text: 'ok' } }, __proto__: { c: {} } } })).toEqual({ b: { finding: { text: 'ok' } } });
    expect(readAuto(undefined)).toEqual({});
  });

  it('goes through the team copy of the case (deep-cloned with the widgets)', () => {
    const c = synced();
    const sp = getSpecialty('prostho');
    const body = toSharedBody(c, sp, [], { showPatient: false, foldedSeq: 0, caseUpdatedAt: 1, salt: 'k' });
    expect(readAuto(body.content.widgets.teeth)).toEqual(readAuto(c.widgets.teeth));
    expect(Object.keys(readAuto(body.content.widgets.teeth)).sort()).toEqual(['caries.deep', 'missing']);
    expect(body.content.problem).toEqual(c.problem);
    expect(body.content.findings).toEqual(c.findings);
    // and a colleague's device reading the encrypted body back
    const read = parseSharedBody(JSON.parse(JSON.stringify(body)));
    expect(readAuto(read?.content.widgets.teeth)).toEqual(readAuto(c.widgets.teeth));
  });

  it('goes through a case file (backup, Drive) and back', () => {
    const c = synced();
    const parsed = parseCaseBackup(JSON.parse(JSON.stringify(caseBackupFile(c, [], 1))));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(readAuto(parsed.file.case.widgets.teeth)).toEqual(readAuto(c.widgets.teeth));
      expect(parsed.file.case.problem).toEqual(c.problem);
    }
  });
});

describe('the exports and the patient page read the written chips exactly as typed ones', () => {
  it('the problem list and the key findings of the files are the same, chip for chip, as the case a dentist typed', () => {
    const c = synced();
    const twin = typedTwin(c);
    const sp = getSpecialty('prostho');
    const a = buildPreviewContext(c, sp, []);
    const b = buildPreviewContext(twin, sp, []);
    expect(a.problemCols).toEqual(b.problemCols);
    expect(a.c.findings).toEqual(b.c.findings);
    expect(a.problemCols.flatMap((x) => x.items)).toEqual(expect.arrayContaining([{ text: 'Caries · deep: 16', hl: false }]));
    // the chips have exactly the shapes of typed ones: nothing was added to a finding or a problem chip
    for (const f of c.findings) expect(Object.keys(f).sort()).toEqual(['flag', 'text']);
    for (const t of Object.values(c.problem).flat()) expect(Object.keys(t).sort()).toEqual(['hl', 'text']);
  });

  it('"What we found" on the patient page is the same', () => {
    const c = synced();
    const sp = getSpecialty('prostho');
    const opts: ContentOptions = { lang: 'en', photoIds: [], showName: false, say: {}, photos: [], clinic: '', doctor: '', logo: null, whatsapp: null, madeWith: false, today: '2026-10-08' };
    const a = patientPageContent(c, sp, null, opts);
    const b = patientPageContent(typedTwin(c), sp, null, opts);
    expect(a).toEqual(b);
    expect(JSON.stringify(a)).toContain('Caries');
  });

  it('the memory is part of the case\'s content for "your files are old", like the chips it goes with (it changes only when a record or a chip does)', () => {
    const c = synced();
    expect(fingerprintOf(c)).not.toBe(fingerprintOf(typedTwin(c)));
    // opening a case writes nothing: the same case read twice has one fingerprint
    expect(fingerprintOf(structuredClone(c))).toBe(fingerprintOf(c));
  });
});

describe('opening a case writes nothing', () => {
  it('an older case with records and no memory comes up exactly as it was saved: no chips, no new version, no undo step', async () => {
    const old = openCase('prostho', { widgets: { teeth: chartOf({ '16': ['caries.deep'], '36': ['missing'] }) } });
    useEditor.setState({ c: null });
    await db.cases.put(structuredClone(old));
    await useEditor.getState().open(old.id);
    const c = useEditor.getState().c!;
    expect(c.problem).toEqual({});
    expect(c.findings).toEqual([]);
    expect(c.widgets).toEqual(old.widgets);
    expect(c.updatedAt).toBe(old.updatedAt);
    expect(useEditor.getState().past).toHaveLength(0);
    expect(fingerprintOf(c)).toBe(fingerprintOf(old));
    expect((await db.cases.get(old.id))!.updatedAt).toBe(old.updatedAt);
    useEditor.getState().close();
  });
});
