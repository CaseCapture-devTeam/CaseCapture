// The pictures live in IndexedDB as Blobs: jsdom's Blob does not survive a round trip through fake-indexeddb, Node's own does.
// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TEAM_ERROR } from '@casecapture/shared';
import { ApiError } from '@/features/auth/api';
import { getCase, saveCase } from '@/features/cases/repo';
import { getSpecialty } from '@/app/stores';
import { db } from '@/storage/db';
import { chipKey } from '@/lib/chipAlias';
import { World, makeLeadCase, type Person } from '../teamHarness';
import { toSharedBody, parseSharedBody } from '../body';
import { sealJson } from '../crypto';
import { importTeamKey, saveTeamKey } from '../keys';
import { makeEntry } from '../journal';
import { acceptStashedInvite } from '../invite/acceptCore';
import { stashInvite } from '../keys';
import { getCaseRow } from '../cache';
import { syncNow, useTeamSync } from './engine';

vi.setConfig({ testTimeout: 30000 });

let w: World;
let lead: Person;
let col: Person;
beforeEach(() => {
  w = new World();
  lead = w.person('Dr. Lead', 'endo');
  col = w.person('Dr. Colleague', 'perio');
});
afterEach(async () => {
  await w.cleanup();
});

const auth = (p: Person) => ({ userId: p.userId, name: p.name });
const methods = (p: Person, from = 0) => p.calls.slice(from).map((c) => c.method);

/** The lead shares a fresh case; a colleague owning phase two joins. */
async function setup(): Promise<{ caseId: string; teamId: string; key: string; chip1: string }> {
  const { caseId, teamId, key, chip1 } = await w.as(lead, async () => {
    const { c } = await makeLeadCase();
    const { teamCaseId } = await lead.store.share(c.id, { showPatient: false, allowExport: true });
    const team = (await getCase(c.id))!.team!;
    const inv = await lead.store.invite(c.id, { role: 'contributor', stageIds: ['p:1'] });
    return { caseId: c.id, teamId: teamCaseId, key: team.key, chip1: c.steps['1']![0]!.text, url: inv.url };
  });
  const url = (await w.as(lead, () => lead.store.listInvites(caseId)))[0]!.url;
  const m = /\/j\/([A-Za-z0-9_-]{16})#k=(.{43})$/.exec(url)!;
  stashInvite(m[1]!, m[2]!);
  await w.as(col, () => acceptStashedInvite({ api: w.server.as(col.userId) }));
  return { caseId, teamId, key, chip1 };
}

const colTick = (teamId: string, chip: string, status: 'done' | 'planned' = 'done') =>
  w.as(col, async () => {
    w.server.advance(1000);
    await col.store.append(teamId, makeEntry(auth(col), { type: 'step_status', stageId: 'p:1', stepKey: chipKey(chip), status }, w.server.clock));
  });

describe('the lead engine', () => {
  it('does not loop: after a publish the next passes make ONE request each and publish nothing', async () => {
    const { caseId, teamId, chip1 } = await setup();
    await colTick(teamId, chip1);
    await w.as(lead, async () => {
      const r = await syncNow(caseId, lead.deps);
      expect(r).toMatchObject({ state: 'idle', published: true, applied: true });
    });
    expect(w.server.peek(teamId)!.case.bodyRev).toBe(2);
    await w.as(lead, async () => {
      for (let i = 0; i < 3; i++) {
        const from = lead.calls.length;
        const r = await syncNow(caseId, lead.deps);
        expect(r).toMatchObject({ state: 'idle', published: false, applied: false });
        expect(methods(lead, from)).toEqual(['open']);
      }
    });
    expect(w.server.peek(teamId)!.case.bodyRev).toBe(2);
  });

  it('a 412 pulls again and publishes once more, taking the other device floor', async () => {
    const { caseId, teamId, key } = await setup();
    await w.as(lead, async () => {
      // The dentist edits the case, so the next pass has something to publish.
      const c = (await getCase(caseId))!;
      c.findings = [...c.findings, { text: 'New finding', flag: false }];
      await saveCase(c);
      let intercepted = 0;
      const inner = lead.deps.api;
      const other = w.server.as(lead.userId);
      const api = {
        ...inner,
        putBody: async (id: string, bytes: Uint8Array, rev: number) => {
          if (!intercepted++) {
            // Another device of the lead publishes first.
            const k = await importTeamKey(key);
            const body = toSharedBody(c, getSpecialty(c.specialty), [], { showPatient: false, foldedSeq: 0, caseUpdatedAt: c.updatedAt - 1, salt: key });
            await other.putBody(id, await sealJson(body, k), rev);
          }
          return inner.putBody(id, bytes, rev);
        },
      };
      const from = lead.calls.length;
      const r = await syncNow(caseId, { ...lead.deps, api });
      expect(r).toMatchObject({ state: 'idle', published: true });
      expect(intercepted).toBe(2);
      expect(w.server.peek(teamId)!.case.bodyRev).toBe(3);
      void from;
    });
  });

  it('a second lead device never replays what the first absorbed, and does not publish over a newer shared copy', async () => {
    const { caseId, teamId, chip1 } = await setup();
    const b = w.device(lead);
    // Device B has the case from before anything was absorbed.
    const copy = await w.as(lead, async () => ({ c: (await getCase(caseId))!, photos: await db.photos.where('caseId').equals(caseId).toArray() }));
    await w.as(b, async () => {
      await db.cases.put(copy.c);
      await db.photos.bulkPut(copy.photos);
      // The dentist also changed something on device B (it has not reached the other device).
      const mine = (await getCase(caseId))!;
      mine.findings = [...mine.findings, { text: 'Edited on device B', flag: false }];
      await saveCase(mine);
    });
    await colTick(teamId, chip1);
    await new Promise((r) => setTimeout(r, 8));
    await w.as(lead, async () => {
      expect(await syncNow(caseId, lead.deps)).toMatchObject({ published: true, applied: true });
    });
    const absorbedAt = (await w.as(lead, () => getCase(caseId)))!.team!.appliedSeq;
    expect(absorbedAt).toBeGreaterThan(0);
    await w.as(b, async () => {
      const r = await syncNow(caseId, b.deps);
      expect(r).toMatchObject({ state: 'ahead-elsewhere', published: false, applied: false });
      expect(methods(b)).not.toContain('putBody');
      const mine = (await getCase(caseId))!;
      // Nothing was replayed into B's copy, and B knows where the first device got to.
      expect(mine.journey?.marks?.[`p:1|${chipKey(chip1)}`]).toBeUndefined();
      expect(mine.team!.appliedSeq).toBe(absorbedAt);
      expect(useTeamSync.getState().cases[caseId]?.state).toBe('ahead-elsewhere');
    });
    expect(w.server.peek(teamId)!.case.bodyRev).toBe(2);
  });

  it('when the server no longer knows the team case, the share ends on the case: team is cleared, teamCharge and the case stay, the cache is wiped', async () => {
    const { caseId, teamId } = await setup();
    await w.server.as(lead.userId).remove(teamId);
    await w.as(lead, async () => {
      const r = await syncNow(caseId, lead.deps);
      expect(r).toMatchObject({ ended: true, published: false });
      const c = (await getCase(caseId))!;
      expect(c.team).toBeUndefined();
      expect(c.teamCharge?.chargedAt).toBeGreaterThan(0);
      expect(await getCaseRow(teamId)).toBeUndefined();
    });
  });

  it('offline it waits (nothing is lost), and the change goes up when the network is back', async () => {
    const { caseId, teamId } = await setup();
    await w.as(lead, async () => {
      const c = (await getCase(caseId))!;
      c.findings = [...c.findings, { text: 'Edited offline', flag: false }];
      await saveCase(c);
      w.server.offline.add(lead.userId);
      expect(await syncNow(caseId, lead.deps)).toMatchObject({ state: 'waiting', published: false });
      expect(useTeamSync.getState().cases[caseId]?.state).toBe('waiting');
      w.server.offline.delete(lead.userId);
      expect(await syncNow(caseId, lead.deps)).toMatchObject({ state: 'idle', published: true });
    });
    expect(w.server.peek(teamId)!.case.bodyRev).toBe(2);
  });

  it('a stopped share: the lead stops, the case stays, sharing it again is free (the charge is once per case)', async () => {
    const { caseId, teamId } = await setup();
    await w.as(lead, async () => {
      await lead.store.stop(caseId);
      const c = (await getCase(caseId))!;
      expect(c.team).toBeUndefined();
      expect(c.teamCharge?.chargedAt).toBeGreaterThan(0);
      expect(w.server.peek(teamId)).toBeNull();
      // Every picture and entry went with it.
      expect(w.server.deletedBlobs.length).toBeGreaterThan(0);
      const again = await lead.store.share(caseId, { showPatient: false, allowExport: true });
      expect(again.teamCaseId).not.toBe(teamId);
      expect(lead.chargeCalls.length).toBe(2); // asked twice; the second answer was "already charged" (no new charge row)
    });
  });

  it('keeps a picture it could not bring yet for the next pass instead of skipping it', async () => {
    const { caseId, teamId, chip1 } = await setup();
    await w.as(col, () => col.store.addPhoto(teamId, { stageId: 'p:1', stepKey: chipKey(chip1), role: 'after', file: new Blob(['colleague-picture'], { type: 'image/jpeg' }) }));
    await w.as(lead, async () => {
      let fail = true;
      const deps = {
        ...lead.deps,
        importPhoto: async (...args: Parameters<NonNullable<typeof lead.deps.importPhoto>>) => {
          if (fail) throw new Error('offline');
          const { importPhotoReal } = await import('./engine');
          return importPhotoReal(...args);
        },
      };
      await syncNow(caseId, deps);
      expect((await getCase(caseId))!.team!.appliedSeq).toBe(0);
      expect(await db.photos.where('caseId').equals(caseId).filter((p) => p.id.startsWith('tp')).count()).toBe(0);
      fail = false;
      await syncNow(caseId, deps);
      expect((await getCase(caseId))!.team!.appliedSeq).toBeGreaterThan(0);
      expect(await db.photos.where('caseId').equals(caseId).filter((p) => p.id.startsWith('tp')).count()).toBe(1);
    });
  });
});

describe('the fake server stands in for the real rules', () => {
  it('answers a stranger the same 404 as a removed member and publishes only with the right revision', async () => {
    const { teamId } = await setup();
    const stranger = w.person('Dr. Stranger');
    const api = w.server.as(stranger.userId);
    await expect(api.open(teamId, 0)).rejects.toMatchObject({ status: 404, code: TEAM_ERROR.caseGone });
    await expect(api.getBody(teamId)).rejects.toMatchObject({ status: 404, code: TEAM_ERROR.caseGone });
    await expect(w.server.as(col.userId).putBody(teamId, new Uint8Array(40), 1)).rejects.toMatchObject({ status: 404 });
    const leadApi = w.server.as(lead.userId);
    await expect(leadApi.putBody(teamId, new Uint8Array(40), 7)).rejects.toBeInstanceOf(ApiError);
  });
  it('a viewer cannot write, and an invite works once', async () => {
    const { caseId, teamId } = await setup();
    const viewer = w.person('Dr. Viewer');
    const inv = await w.as(lead, () => lead.store.invite(caseId, { role: 'viewer', stageIds: [] }));
    const id = /\/j\/([A-Za-z0-9_-]{16})#/.exec(inv.url)![1]!;
    await w.server.as(viewer.userId).acceptInvite(id);
    const third = w.person('Dr. Third');
    await expect(w.server.as(third.userId).acceptInvite(id)).rejects.toMatchObject({ status: 404, code: TEAM_ERROR.inviteGone });
    await expect(w.server.as(viewer.userId).appendEntry(teamId, { id: 'abcdefghijkl', kind: 'comment', data: 'A'.repeat(60) })).rejects.toMatchObject({ status: 403, code: TEAM_ERROR.readOnly });
    // The same link opened again by the member it admitted still works (it unlocks the case on another device).
    expect(await w.server.as(viewer.userId).acceptInvite(id)).toMatchObject({ already: true });
    void saveTeamKey;
    void parseSharedBody;
  });
});
