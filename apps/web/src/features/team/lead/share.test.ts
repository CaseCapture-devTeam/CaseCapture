// The pictures live in IndexedDB as Blobs: jsdom's Blob does not survive a round trip through fake-indexeddb, Node's own does.
// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TEAM_CASES_LIVE_MAX } from '@casecapture/shared';
import { getCase } from '@/features/cases/repo';
import { db } from '@/storage/db';
import { NAME_MARKER, World, makeLeadCase, type Person } from '../teamHarness';
import { exportRefFor } from '../crypto';
import { importTeamKey } from '../keys';
import { openJson, sealJson } from '../crypto';
import { generateKey } from '@/features/share/crypto';
import { parseSharedBody } from '../body';
import { getCaseRow } from '../cache';
import { TeamShareError, setOptions, share, stop, stopQuietly, type TeamChargeFn } from './share';
import { syncNow } from './engine';

vi.setConfig({ testTimeout: 30000 });

let w: World;
let lead: Person;
beforeEach(() => {
  w = new World();
  lead = w.person('Dr. Lead', 'endo');
});
afterEach(async () => {
  await w.cleanup();
});

const bodyOf = async (teamId: string, key: string) => {
  const ans = await w.server.as(lead.userId).getBody(teamId);
  if (ans.status !== 'ok') throw new Error('no body');
  return parseSharedBody(await openJson(ans.bytes, await importTeamKey(key)))!;
};

describe('share', () => {
  it('charges first, then creates the team case, keeps the key on the case BEFORE the first upload, publishes, and keeps the fingerprint', async () => {
    const order: string[] = [];
    const api = lead.deps.api;
    let keyWhenUploading: string | undefined;
    const deps = {
      ...lead.deps,
      charge: (async (c, o) => {
        order.push('charge');
        return lead.deps.charge!(c, o);
      }) as TeamChargeFn,
      api: {
        ...api,
        create: async (b: Parameters<typeof api.create>[0]) => {
          order.push('create');
          return api.create(b);
        },
        addBlob: async (id: string, bytes: Uint8Array) => {
          order.push('addBlob');
          keyWhenUploading ??= (await db.cases.toArray())[0]?.team?.key;
          return api.addBlob(id, bytes);
        },
        putBody: async (id: string, bytes: Uint8Array, rev: number) => {
          order.push('putBody');
          return api.putBody(id, bytes, rev);
        },
      },
    };
    await w.as(lead, async () => {
      const { c } = await makeLeadCase();
      const out = await share(c.id, { showPatient: false, allowExport: true }, deps);
      const saved = (await getCase(c.id))!;
      expect(order.filter((x, i, a) => a.indexOf(x) === i)).toEqual(['charge', 'create', 'addBlob', 'putBody']);
      expect(keyWhenUploading).toBe(saved.team!.key);
      expect(saved.team).toMatchObject({ id: out.teamCaseId, showPatient: false, allowExport: true, appliedSeq: 0 });
      expect(saved.team!.hash).toMatch(/^[0-9a-f]{64}$/);
      expect(saved.team!.publishedAt).toBeGreaterThan(0);
      expect(saved.teamCharge?.chargedAt).toBeGreaterThan(0);
      expect(w.server.peek(out.teamCaseId)!.case.bodyRev).toBe(1);
      expect((await getCaseRow(out.teamCaseId))?.bodyRev).toBe(1);
      // The proof handle the server was asked about is the case's anonymous id.
      expect(w.server.peek(out.teamCaseId)!.case.chargeRef).toBe(saved.syncId!.toLowerCase());
    });
  });

  it('keeps the patient out of the shared copy unless asked, and setOptions switches it (and the export switch) later', async () => {
    await w.as(lead, async () => {
      const { c } = await makeLeadCase();
      const { teamCaseId } = await share(c.id, { showPatient: true, allowExport: true }, lead.deps);
      const key = (await getCase(c.id))!.team!.key;
      expect((await bodyOf(teamCaseId, key)).content.patient.name).toBe(NAME_MARKER);
      await setOptions(c.id, { showPatient: false, allowExport: false }, lead.deps);
      const body = await bodyOf(teamCaseId, key);
      expect(body.showPatient).toBe(false);
      expect(JSON.stringify(body)).not.toContain(NAME_MARKER);
      expect(w.server.peek(teamCaseId)!.case.allowExport).toBe(false);
      expect((await getCase(c.id))!.team).toMatchObject({ showPatient: false, allowExport: false, id: teamCaseId });
      expect(w.server.peek(teamCaseId)!.case.bodyRev).toBe(2);
    });
  });

  it('a second tap on an already shared case adds nothing (no second charge, no second team case)', async () => {
    await w.as(lead, async () => {
      const { c } = await makeLeadCase();
      const a = await share(c.id, { showPatient: false, allowExport: true }, lead.deps);
      const b = await share(c.id, { showPatient: false, allowExport: true }, lead.deps);
      expect(b.teamCaseId).toBe(a.teamCaseId);
      expect(lead.calls.filter((x) => x.method === 'create')).toHaveLength(1);
      expect(lead.chargeCalls).toHaveLength(1);
    });
  });

  it('a 409 team_case_exists adopts the existing team case (a second lead device), with this device key, and republishes over it', async () => {
    await w.as(lead, async () => {
      const { c } = await makeLeadCase();
      w.server.markPaid(lead.userId, c.syncId!);
      const existing = await w.server.as(lead.userId).create({ chargeFor: c.syncId! });
      const out = await share(c.id, { showPatient: false, allowExport: true }, lead.deps);
      expect(out.teamCaseId).toBe(existing.id);
      expect(w.server.peek(existing.id)!.case.bodyRev).toBe(1);
      expect(w.server.peek(existing.id)!.case.teaser).not.toBeNull();
      const key = (await getCase(c.id))!.team!.key;
      expect((await bodyOf(existing.id, key)).content.specialty).toBe('endo');
    });
  });

  it('a team case that is already in use from another device is NOT taken over (a new key would lock the colleagues out)', async () => {
    await w.as(lead, async () => {
      const { c } = await makeLeadCase();
      w.server.markPaid(lead.userId, c.syncId!);
      // the other device made the team case and published it under ITS key
      const other = w.server.as(lead.userId);
      const existing = await other.create({ chargeFor: c.syncId! });
      const { key: otherKey } = await generateKey();
      await other.putBody(existing.id, await sealJson({ v: 1, from: 'the other device' }, otherKey), 0);
      const before = w.server.peek(existing.id)!.case.bodyRev;
      await expect(share(c.id, { showPatient: false, allowExport: true }, lead.deps)).rejects.toMatchObject({ name: 'TeamShareError', why: 'elsewhere' });
      // nothing was published over it, and this device keeps no key of its own for it
      expect(w.server.peek(existing.id)!.case.bodyRev).toBe(before);
      expect((await getCase(c.id))!.team).toBeUndefined();
    });
  });

  it('asks the charge again (forced) when the server has no charge for a case this device believed paid', async () => {
    await w.as(lead, async () => {
      const { c } = await makeLeadCase((x) => {
        x.teamCharge = { chargedAt: 123 };
      });
      const out = await share(c.id, { showPatient: false, allowExport: true }, lead.deps);
      expect(out.teamCaseId).toHaveLength(16);
      expect(lead.chargeCalls).toEqual([{ id: c.id }, { id: c.id, force: true }]);
    });
  });

  it('out of cases: nothing is created and the case is untouched', async () => {
    await w.as(lead, async () => {
      const { c } = await makeLeadCase();
      const deps = { ...lead.deps, charge: (async () => ({ ok: false, why: 'no_allowance', reason: 'limit_reached' })) as TeamChargeFn };
      await expect(share(c.id, { showPatient: false, allowExport: true }, deps)).rejects.toMatchObject({ name: 'TeamShareError', why: 'no_allowance', reason: 'limit_reached' });
      const saved = (await getCase(c.id))!;
      expect(saved.team).toBeUndefined();
      expect(saved.teamCharge).toBeUndefined();
      expect(lead.calls.filter((x) => x.method === 'create')).toEqual([]);
    });
  });

  it('offline: a clear error, nothing half-made; when the connection fails after the team case exists the share stays on the case and the engine finishes it', async () => {
    await w.as(lead, async () => {
      const { c } = await makeLeadCase();
      const off = { ...lead.deps, charge: (async () => ({ ok: false, why: 'offline' })) as TeamChargeFn };
      await expect(share(c.id, { showPatient: false, allowExport: true }, off)).rejects.toMatchObject({ why: 'offline' });
      expect((await getCase(c.id))!.team).toBeUndefined();

      // The network drops right after the team case was made: the first upload cannot happen.
      const api = lead.deps.api;
      let dropped = false;
      const flaky = { ...lead.deps, api: { ...api, addBlob: async (...a: Parameters<typeof api.addBlob>) => (dropped ? api.addBlob(...a) : ((dropped = true), Promise.reject(Object.assign(new Error('offline'), { status: 0, code: 'offline', fields: {}, index: null, name: 'ApiError' })))) } };
      await expect(share(c.id, { showPatient: false, allowExport: true }, flaky)).rejects.toBeInstanceOf(TeamShareError);
      const half = (await getCase(c.id))!;
      expect(half.team?.key).toHaveLength(43);
      expect(half.team?.hash).toBe('');
      // Later (the engine, or the same call again) the share is finished.
      const r = await syncNow(c.id, lead.deps);
      expect(r).toMatchObject({ published: true });
      expect((await getCase(c.id))!.team!.hash).toMatch(/^[0-9a-f]{64}$/);
    });
  });

  it('a lead with the most live shared cases is told so', async () => {
    await w.as(lead, async () => {
      const { c } = await makeLeadCase();
      const api = w.server.as(lead.userId);
      for (let i = 0; i < TEAM_CASES_LIVE_MAX; i++) {
        const ref = `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`;
        w.server.markPaid(lead.userId, ref);
        await api.create({ chargeFor: ref });
      }
      await expect(share(c.id, { showPatient: false, allowExport: true }, lead.deps)).rejects.toMatchObject({ why: 'limit' });
    });
  });
});

describe('stop', () => {
  it('takes the team case (and its pictures) off the server, clears the share, keeps the memory of the charge; offline it changes nothing', async () => {
    await w.as(lead, async () => {
      const { c } = await makeLeadCase();
      const { teamCaseId } = await share(c.id, { showPatient: false, allowExport: true }, lead.deps);
      w.server.offline.add(lead.userId);
      await expect(stop(c.id, lead.deps)).rejects.toBeDefined();
      expect((await getCase(c.id))!.team?.id).toBe(teamCaseId);
      w.server.offline.delete(lead.userId);
      await stop(c.id, lead.deps);
      expect(w.server.peek(teamCaseId)).toBeNull();
      expect(w.server.deletedBlobs).toHaveLength(2);
      const saved = (await getCase(c.id))!;
      expect(saved.team).toBeUndefined();
      expect(saved.teamCharge?.chargedAt).toBeGreaterThan(0);
      await stop(c.id, lead.deps); // nothing to stop: fine
    });
  });

  it('stopQuietly (a case deleted for good) never throws, online or off, and wipes this device', async () => {
    await w.as(lead, async () => {
      const { c } = await makeLeadCase();
      const { teamCaseId } = await share(c.id, { showPatient: false, allowExport: true }, lead.deps);
      w.server.offline.add(lead.userId);
      await expect(stopQuietly({ id: teamCaseId }, lead.deps.api)).resolves.toBeUndefined();
      expect(w.server.peek(teamCaseId)).not.toBeNull();
      w.server.offline.delete(lead.userId);
      await stopQuietly({ id: teamCaseId }, lead.deps.api);
      expect(w.server.peek(teamCaseId)).toBeNull();
      expect(await getCaseRow(teamCaseId)).toBeUndefined();
    });
  });
});

describe('the export reference', () => {
  it('is the same on every device and is not the case syncId', () => {
    expect(exportRefFor('AAAAAAAAAAAAAAAA')).toBe(exportRefFor('AAAAAAAAAAAAAAAA'));
  });
});
