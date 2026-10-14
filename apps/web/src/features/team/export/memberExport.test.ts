// The pictures live in IndexedDB as Blobs: jsdom's Blob does not survive a round trip through fake-indexeddb, Node's own does.
// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The export flow imports the app's i18n set-up, which writes the page language into `document`: a node test has none, so a stand-in is made before any import runs.
vi.hoisted(() => {
  (globalThis as { document?: unknown }).document ??= { documentElement: {}, addEventListener: () => undefined, removeEventListener: () => undefined, visibilityState: 'visible' };
});

import type { LicenceClaims } from '@casecapture/shared';
import { db } from '@/storage/db';
import { World, makeLeadCase, type Person } from '../teamHarness';
import { exportRefFor } from '../crypto';
import { saveTeamKey } from '../keys';
import { getCaseRow, patchCaseRow } from '../cache';
import { teamCredit, type CreditMember } from '../credit';
import { getCase } from '@/features/cases/repo';
import { useSpecialties } from '@/app/stores';
import { BUILT_IN_SPECIALTIES } from '@/features/specialties/catalog';
import { startClinical } from '@/features/specialties/widgets/clinicalConfig';
import { effectiveSchema, effectiveTool } from '@/features/specialties/widgets/effective';
import { CEPH_SCHEMA } from '@/features/specialties/widgets/tools/ceph.tool';
import { setNorm } from '@/features/templates/clinicalOps';
import { exportSharedCase, type MemberExportDeps } from './memberExport';

vi.setConfig({ testTimeout: 60000 });

const caseEvents = vi.hoisted(() => ({ trackCaseExported: vi.fn(async (..._a: unknown[]) => undefined), trackFeature: vi.fn(async (..._a: unknown[]) => undefined) }));
vi.mock('@/features/sync/caseEvents', async (orig) => ({ ...(await orig<typeof import('@/features/sync/caseEvents')>()), ...caseEvents }));

const NOW = 1_800_000_000_000;
const claims = (): LicenceClaims =>
  ({
    v: 2,
    sub: 'u',
    name: 'Dr',
    plan: { id: 'trial', name: 'Free trial', billing: null },
    features: { formats: ['pptx', 'pdf', 'html'], watermark: false, branding: true, driveBackup: false, templates: true },
    quota: { monthlyLimit: null, usedThisPeriod: 0, periodStart: 0, periodEnd: 0, bonusRemaining: 0, trialLimit: 3, trialUsed: 0, isTrial: true },
    subscriptionEnd: null,
    countRule: 'export',
    offlineUntil: NOW + 86_400_000,
    serverTime: NOW,
    iat: 0,
    exp: 0,
  }) as unknown as LicenceClaims;

let w: World;
let lead: Person;
let col: Person;
beforeEach(() => {
  w = new World();
  lead = w.person('Dr. Lead', 'endo');
  col = w.person('Dr. Colleague', 'perio');
  caseEvents.trackCaseExported.mockClear();
  caseEvents.trackFeature.mockClear();
});
afterEach(async () => {
  useSpecialties.setState({ custom: [] });
  await w.cleanup();
});

/** A shared case the colleague has opened once (so this device holds its decrypted copy). */
async function sharedAndOpened(allowExport = true, leadTemplate?: object, over?: Parameters<typeof makeLeadCase>[0]): Promise<{ teamId: string; caseId: string }> {
  const { caseId, teamId, key } = await w.as(lead, async () => {
    // (the lead's own template, with his edited norms; the screens read it by the case's specialty)
    if (leadTemplate) useSpecialties.setState({ custom: [leadTemplate as never] });
    const { c } = await makeLeadCase(over);
    const { teamCaseId } = await lead.store.share(c.id, { showPatient: true, allowExport });
    useSpecialties.setState({ custom: [] });
    return { caseId: c.id, teamId: teamCaseId, key: (await getCase(c.id))!.team!.key };
  });
  const inv = await w.as(lead, () => lead.store.invite(caseId, { role: 'viewer', stageIds: [] }));
  await w.server.as(col.userId).acceptInvite(/\/j\/([A-Za-z0-9_-]{16})#/.exec(inv.url)![1]!);
  await w.as(col, async () => {
    await saveTeamKey(teamId, key);
    await col.store.open(teamId);
  });
  return { teamId, caseId };
}

const files = [{ format: 'pptx' as const, name: 'case.pptx', mime: 'application/x-pptx', data: new Blob(['x']) }];

function deps(over: Partial<MemberExportDeps> = {}) {
  const authorise = vi.fn(async (plan: { kind: string; cycle?: number; reason?: string }, _c: { id: string; syncId?: string }) =>
    plan.kind === 'charge' ? { ok: true as const, charge: { ok: true as const, cycle: plan.cycle!, reason: plan.reason as never, chargedAt: NOW, alreadyCharged: false, source: 'trial' as const } } : { ok: true as const, charge: null },
  );
  const generate = vi.fn(async () => ({ files, errors: [], stories: [] }));
  const merged: MemberExportDeps = {
    api: w.server.as(col.userId),
    now: () => NOW,
    claims: async () => claims(),
    loadPhotos: async () => [],
    authorise: authorise as never,
    generate: generate as never,
    ...over,
  };
  return { merged, authorise, generate };
}

describe('a colleague exports a shared case', () => {
  it('charges once under the case reference (never a case id), builds the files from the lead snapshot, and re-exports free in the window', async () => {
    const { teamId } = await sharedAndOpened();
    const d = deps();
    const first = await w.as(col, () => exportSharedCase(teamId, ['pptx'], { deps: d.merged }));
    expect(first).toMatchObject({ ok: true, charged: true });
    expect(d.authorise).toHaveBeenCalledTimes(1);
    const [plan, forCase] = d.authorise.mock.calls[0]!;
    expect(plan).toMatchObject({ kind: 'charge', cycle: 1, reason: 'first' });
    expect(forCase).toEqual({ id: `team:${teamId}`, syncId: exportRefFor(teamId) });

    // The file builder got the shared copy: a temporary case that is not this device's, the lead's specialty snapshot, this person's own output settings.
    const [caseArg, spArg, , opts] = d.generate.mock.calls[0]! as unknown as [import('@/domain/types').CaseRecord, { id: string; builtIn: boolean }, unknown[], { formats: string[] }];
    expect(caseArg.id).toBe(`team:${teamId}`);
    expect(caseArg.syncId).toBeUndefined();
    expect(caseArg.patient.name).toContain('PatientMarker'); // the lead chose to show it
    expect(spArg).toMatchObject({ id: 'endo', builtIn: false });
    expect(opts.formats).toEqual(['pptx']);

    // The charge is remembered, so the second export (inside the free window) costs nothing and is not charged again.
    expect((await getCaseRow(teamId))?.exportCharge).toMatchObject({ cycle: 1, chargedAt: NOW });
    const second = await w.as(col, () => exportSharedCase(teamId, ['pptx'], { deps: d.merged }));
    expect(second).toMatchObject({ ok: true, charged: false });
    expect(d.authorise.mock.calls[1]![0]).toMatchObject({ kind: 'free' });
  });

  it('builds the files with the Treatment team credit: the people of the shared case from the roster this device keeps', async () => {
    const { teamId } = await sharedAndOpened();
    const d = deps();
    expect(await w.as(col, () => exportSharedCase(teamId, ['pptx'], { deps: d.merged }))).toMatchObject({ ok: true });
    const opts = (d.generate.mock.calls[0]! as unknown as [unknown, unknown, unknown, { team: CreditMember[] | null }])[3];
    expect(opts.team?.map((m) => [m.name, m.role])).toEqual([
      ['Dr. Lead', 'lead'],
      ['Dr. Colleague', 'viewer'],
    ]);
    // …and that is the credit the slide prints: the lead first, the viewer named, nothing else about them
    const rows = teamCredit(opts.team!, [{ id: 'p:0', title: 'Plan' }], 'en');
    expect(rows.map((r) => [r.name, r.role, r.stages])).toEqual([
      ['Dr. Lead', 'lead', ['Plan']],
      ['Dr. Colleague', 'viewer', []],
    ]);
  });

  it('still exports when this device has no roster for the case (no credit, no failure, no network call for it)', async () => {
    const { teamId } = await sharedAndOpened();
    await w.as(col, () => patchCaseRow(teamId, { roster: undefined }));
    const d = deps();
    expect(await w.as(col, () => exportSharedCase(teamId, ['pptx'], { deps: d.merged }))).toMatchObject({ ok: true });
    expect((d.generate.mock.calls[0]! as unknown as [unknown, unknown, unknown, { team: unknown }])[3].team).toBeNull();
  });

  it('is never a case of this device: nothing in db.cases, no "case exported" event, no case fingerprint', async () => {
    const { teamId } = await sharedAndOpened();
    const before = await w.as(col, () => db.cases.count());
    expect(caseEvents.trackFeature.mock.calls.map((c) => c[0])).toEqual(['team_share', 'team_invite']);
    caseEvents.trackFeature.mockClear();
    const d = deps();
    await w.as(col, () => exportSharedCase(teamId, ['pptx'], { deps: d.merged }));
    await w.as(col, async () => {
      expect(await db.cases.count()).toBe(before);
      expect(await db.cases.get(`team:${teamId}`)).toBeUndefined();
    });
    expect(caseEvents.trackCaseExported).not.toHaveBeenCalled();
    expect(caseEvents.trackFeature.mock.calls.map((c) => c[0])).toEqual(['team_export']);
  });

  it('is refused when the lead does not allow it (asked fresh from the server), when this device has no key, and for the lead own case', async () => {
    const { teamId, caseId } = await sharedAndOpened(false);
    const d = deps();
    expect(await w.as(col, () => exportSharedCase(teamId, ['pptx'], { deps: d.merged }))).toEqual({ ok: false, why: 'not_allowed' });
    expect(d.authorise).not.toHaveBeenCalled();
    expect(d.generate).not.toHaveBeenCalled();

    // The lead switches it on: it works at once, without opening the case again.
    await w.as(lead, () => lead.store.setOptions(caseId, { allowExport: true }));
    expect(await w.as(col, () => exportSharedCase(teamId, ['pptx'], { deps: d.merged }))).toMatchObject({ ok: true });

    await w.as(col, () => db.kv.delete(`team.key.${teamId}`));
    expect(await w.as(col, () => exportSharedCase(teamId, ['pptx'], { deps: d.merged }))).toEqual({ ok: false, why: 'locked' });
    expect(await w.as(lead, () => exportSharedCase(teamId, ['pptx'], { deps: { ...d.merged, api: w.server.as(lead.userId) } }))).toEqual({ ok: false, why: 'not_allowed' });
  });

  it('a colleague whose free trial is used up gets no file: the export stops before the charge step and before anything is built', async () => {
    const { teamId } = await sharedAndOpened();
    const used = (): LicenceClaims => ({ ...claims(), quota: { ...claims().quota!, trialUsed: 3 } }) as LicenceClaims;
    const d = deps({ claims: async () => used() });
    expect(await w.as(col, () => exportSharedCase(teamId, ['pptx'], { deps: d.merged }))).toEqual({ ok: false, why: 'no_allowance', reason: 'trial_exhausted' });
    expect(d.authorise).not.toHaveBeenCalled();
    expect(d.generate).not.toHaveBeenCalled();
    expect((await w.as(col, () => getCaseRow(teamId)))?.exportCharge).toBeUndefined();
    // A case they already paid for stays free to export again, even with nothing left.
    const paid = deps();
    expect(await w.as(col, () => exportSharedCase(teamId, ['pptx'], { deps: paid.merged }))).toMatchObject({ ok: true, charged: true });
    const again = deps({ claims: async () => used() });
    expect(await w.as(col, () => exportSharedCase(teamId, ['pptx'], { deps: again.merged }))).toMatchObject({ ok: true, charged: false });
    expect(again.generate).toHaveBeenCalledTimes(1);
  });

  it('passes on what the charge step says: out of cases, offline, an error; and a build that makes no file keeps the credit (retry is free)', async () => {
    const { teamId } = await sharedAndOpened();
    const refuse = (a: object) => deps({ authorise: (async () => a) as never });
    expect(await w.as(col, () => exportSharedCase(teamId, ['pptx'], { deps: refuse({ ok: false, why: 'no_allowance', reason: 'trial_exhausted' }).merged }))).toEqual({ ok: false, why: 'no_allowance', reason: 'trial_exhausted' });
    expect(await w.as(col, () => exportSharedCase(teamId, ['pptx'], { deps: refuse({ ok: false, why: 'offline' }).merged }))).toEqual({ ok: false, why: 'offline' });
    expect(await w.as(col, () => exportSharedCase(teamId, ['pptx'], { deps: refuse({ ok: false, why: 'error', code: 'x' }).merged }))).toEqual({ ok: false, why: 'error', charged: false });
    expect((await w.as(col, () => getCaseRow(teamId)))?.exportCharge).toBeUndefined();

    const d = deps({ generate: (async () => ({ files: [], errors: [{ format: 'pptx', message: 'boom' }], stories: [] })) as never });
    expect(await w.as(col, () => exportSharedCase(teamId, ['pptx'], { deps: d.merged }))).toEqual({ ok: false, why: 'error', charged: true });
    expect((await w.as(col, () => getCaseRow(teamId)))?.exportCharge).toMatchObject({ cycle: 1 });
    // Trying again: the plan is free now, so the charge step is asked for nothing.
    const retry = deps();
    expect(await w.as(col, () => exportSharedCase(teamId, ['pptx'], { deps: retry.merged }))).toMatchObject({ ok: true, charged: false });
    expect(retry.authorise.mock.calls[0]![0]).toMatchObject({ kind: 'free' });
  });

  it('builds the files from the lead’s own normal ranges: the specialty it gets carries them, so SNA 86 is read with his 85 ± 2, not the standard 82 ± 2', async () => {
    const template = { ...BUILT_IN_SPECIALTIES.endo!, builtIn: false, clinical: setNorm(startClinical(BUILT_IN_SPECIALTIES.endo!.widgets), 'ceph', 'sna', { mean: 85, sd: 2 }) };
    const { teamId } = await sharedAndOpened(true, template, (c) => void (c.widgets = { ...c.widgets, ceph: { formatVersion: 1, sna: 86 } }));
    const d = deps();
    expect(await w.as(col, () => exportSharedCase(teamId, ['pptx'], { deps: d.merged }))).toMatchObject({ ok: true });
    const [, spArg] = d.generate.mock.calls[0]! as unknown as [unknown, import('@/features/specialties/catalog').Specialty];
    expect(spArg.builtIn).toBe(false);
    expect(spArg.clinical?.tools).toEqual([{ id: 'ceph', on: true, edits: { sna: { norm: { mean: 85, sd: 2 } } } }]);
    // the pieces that make the slides read the tool and its table through this specialty
    const sna = (sp: typeof spArg) => effectiveSchema(sp, CEPH_SCHEMA).sections.flatMap((x) => x.fields).find((f) => f.key === 'sna') as { norm: unknown };
    expect(sna(spArg).norm).toEqual({ mean: 85, sd: 2 });
    expect(effectiveTool(spArg, 'ceph')).toBeDefined();
    // the colleague’s own templates are not touched
    expect(useSpecialties.getState().custom).toEqual([]);
    // and a lead who edited nothing still shares the standard norms
    expect(sna({ ...spArg, clinical: undefined })).toMatchObject({ norm: { mean: 82, sd: 2 } });
  });

  it('is "gone" once the colleague was removed', async () => {
    const { teamId, caseId } = await sharedAndOpened();
    await w.as(lead, () => lead.store.revoke(caseId, col.userId));
    const d = deps();
    expect(await w.as(col, () => exportSharedCase(teamId, ['pptx'], { deps: d.merged }))).toEqual({ ok: false, why: 'gone' });
  });
});
