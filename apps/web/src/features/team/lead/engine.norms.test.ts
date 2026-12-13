// The pictures live in IndexedDB as Blobs: jsdom's Blob does not survive a round trip through fake-indexeddb, Node's own does.
// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSpecialties } from '@/app/stores';
import { getCase } from '@/features/cases/repo';
import { BUILT_IN_SPECIALTIES } from '@/features/specialties/catalog';
import { startClinical } from '@/features/specialties/widgets/clinicalConfig';
import { setNorm } from '@/features/templates/clinicalOps';
import { World, makeLeadCase, type Person } from '../teamHarness';
import { parseSharedBody } from '../body';
import { openJson } from '../crypto';
import { importTeamKey, stashInvite } from '../keys';
import { acceptStashedInvite } from '../invite/acceptCore';
import { DEFAULT_GLOBAL_FEATURES } from '@casecapture/shared';
import { useAppConfig } from '@/features/appconfig/store';
import { useSession } from '@/features/auth/session';
import { startTeamEngine, stopTeamEngine, syncNow } from './engine';

vi.setConfig({ testTimeout: 30000 });

/** The lead's own normal ranges reach a colleague through the lead's engine, and a later change of them is published once. */

const template = (mean?: number) => {
  const base = BUILT_IN_SPECIALTIES.endo!;
  const cfg = startClinical(base.widgets);
  return { ...base, builtIn: false, ...(mean === undefined ? {} : { clinical: setNorm(cfg, 'ceph', 'sna', { mean, sd: 2 }) }) } as never;
};

let w: World;
let lead: Person;
let col: Person;
beforeEach(() => {
  w = new World();
  lead = w.person('Dr. Lead', 'endo');
  col = w.person('Dr. Colleague', 'perio');
});
afterEach(async () => {
  stopTeamEngine();
  useSpecialties.setState({ custom: [] });
  await w.cleanup();
});

async function setup(): Promise<{ caseId: string; teamId: string; key: string }> {
  const out = await w.as(lead, async () => {
    useSpecialties.setState({ custom: [template(85)] });
    const { c } = await makeLeadCase((x) => void (x.widgets = { ...x.widgets, ceph: { formatVersion: 1, sna: 86 } }));
    const { teamCaseId } = await lead.store.share(c.id, { showPatient: false, allowExport: true });
    const team = (await getCase(c.id))!.team!;
    await lead.store.invite(c.id, { role: 'viewer', stageIds: [] });
    return { caseId: c.id, teamId: teamCaseId, key: team.key };
  });
  const url = (await w.as(lead, () => lead.store.listInvites(out.caseId)))[0]!.url;
  const m = /\/j\/([A-Za-z0-9_-]{16})#k=(.{43})$/.exec(url)!;
  stashInvite(m[1]!, m[2]!);
  await w.as(col, () => acceptStashedInvite({ api: w.server.as(col.userId) }));
  return out;
}

const serverBody = async (teamId: string, key: string) => {
  const ans = await w.server.as(lead.userId).getBody(teamId);
  if (ans.status !== 'ok') throw new Error('no body');
  return parseSharedBody(await openJson(ans.bytes, await importTeamKey(key)))!;
};

describe('the lead’s normal ranges, through the lead engine', () => {
  it('are in the first shared copy and reach the colleague’s page; a later change of them is published once, then every pass is quiet', async () => {
    const { caseId, teamId, key } = await setup();
    expect((await serverBody(teamId, key)).normRanges).toEqual({ ceph: { sna: { norm: { mean: 85, sd: 2 } } } });
    expect(w.server.peek(teamId)!.case.bodyRev).toBe(1);
    const seen = await w.as(col, () => col.store.open(teamId));
    expect(seen.specialty.clinical?.tools[0]).toMatchObject({ id: 'ceph', edits: { sna: { norm: { mean: 85, sd: 2 } } } });

    // The lead edits his norm in My templates: nothing about the case changed, the next pass publishes the new ones once.
    useSpecialties.setState({ custom: [template(84)] });
    await w.as(lead, async () => {
      expect(await syncNow(caseId, lead.deps)).toMatchObject({ state: 'idle', published: true });
      expect(await syncNow(caseId, lead.deps)).toMatchObject({ state: 'idle', published: false });
    });
    expect(w.server.peek(teamId)!.case.bodyRev).toBe(2);
    expect((await serverBody(teamId, key)).normRanges).toEqual({ ceph: { sna: { norm: { mean: 84, sd: 2 } } } });
    expect((await w.as(col, () => col.store.open(teamId))).specialty.clinical?.tools[0]).toMatchObject({ edits: { sna: { norm: { mean: 84, sd: 2 } } } });

    // He goes back to the standard norms: the field is gone from the copy and the colleague reads the standard ones again.
    useSpecialties.setState({ custom: [template()] });
    await w.as(lead, async () => expect(await syncNow(caseId, lead.deps)).toMatchObject({ published: true }));
    expect('normRanges' in (await serverBody(teamId, key))).toBe(false);
    expect((await w.as(col, () => col.store.open(teamId))).specialty.clinical).toBeUndefined();
  });

  it('a change of the ranges in My templates is noticed by the running engine by itself (after a short pause), once, and a change of anything else in a template is not', async () => {
    const { caseId, teamId } = await setup();
    const g = { ...DEFAULT_GLOBAL_FEATURES, teams: true };
    useAppConfig.setState({ config: { globalFeatures: g } as never, loaded: true });
    useSession.setState({ licence: { globalFeatures: g, features: { driveBackup: true } } as never, user: { id: lead.userId, name: lead.name } as never, online: true });
    await w.as(lead, async () => {
      startTeamEngine(lead.userId, lead.deps, { editDelayMs: 50 });
      await new Promise((r) => setTimeout(r, 300));
      expect(w.server.peek(teamId)!.case.bodyRev).toBe(1);
      // a template edit that is not a range: no pass is started
      const opens = () => lead.calls.filter((c) => c.method === 'open').length;
      const before = opens();
      useSpecialties.setState({ custom: [{ ...(template(85) as object), desc: 'another words' } as never] });
      await new Promise((r) => setTimeout(r, 300));
      expect(opens()).toBe(before);
      // the range changes: one pass, one publish
      useSpecialties.setState({ custom: [template(84)] });
      await vi.waitFor(() => expect(w.server.peek(teamId)!.case.bodyRev).toBe(2));
    });
    expect(caseId).toBeTruthy();
  });
});
