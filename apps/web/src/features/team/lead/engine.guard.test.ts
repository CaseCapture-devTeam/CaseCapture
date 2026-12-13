// The pictures live in IndexedDB as Blobs: jsdom's Blob does not survive a round trip through fake-indexeddb, Node's own does.
// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getCase, saveCase } from '@/features/cases/repo';
import { bindHealth, emitHealth } from '@/features/photos/health/signal';
import { db } from '@/storage/db';
import { chipKey } from '@/lib/chipAlias';
import { World, makeLeadCase, type Person } from '../teamHarness';
import { makeEntry } from '../journal';
import { acceptStashedInvite } from '../invite/acceptCore';
import { stashInvite } from '../keys';
import { startTeamEngine, stopTeamEngine, syncNow, useTeamSync } from './engine';
import type { ImageTools } from './publish';

vi.setConfig({ testTimeout: 30000 });

// A reader that is stuck: asking a stored picture for a byte fails (size and type still work), exactly like the fault the guards are for.
let unreadable = false;
const realSlice = Blob.prototype.slice;
let w: World;
let lead: Person;
let col: Person;
let check: ReturnType<typeof vi.fn<(reason: string) => void>>;
// The picture-health store itself needs the browser (it shows toasts); the engine only talks to it through the small signal, which a test binds here.
let health: 'unknown' | 'ok' | 'stuck' = 'unknown';
let checkedAt = 0;
const setHealth = (state: typeof health, bumpCheck = false) => {
  health = state;
  if (bumpCheck) checkedAt++;
  emitHealth({ state, lastCheckAt: checkedAt });
};
beforeEach(() => {
  unreadable = false;
  Blob.prototype.slice = function (this: Blob, ...a: Parameters<Blob['slice']>) {
    const part = realSlice.apply(this, a);
    if (unreadable && this.type === 'image/jpeg' && a[0] === 0 && a[1] === 1) return { arrayBuffer: () => Promise.reject(new Error('reader stuck')) } as unknown as Blob;
    return part;
  };
  health = 'unknown';
  checkedAt = 0;
  check = vi.fn<(reason: string) => void>();
  bindHealth({ check, stuck: () => health === 'stuck' });
  w = new World();
  lead = w.person('Dr. Lead', 'endo');
  col = w.person('Dr. Colleague', 'perio');
});
afterEach(async () => {
  stopTeamEngine();
  Blob.prototype.slice = realSlice;
  bindHealth(null);
  await w.cleanup();
});

const auth = (p: Person) => ({ userId: p.userId, name: p.name });
const methods = (p: Person, from = 0) => p.calls.slice(from).map((c) => c.method);
const WRITES = ['putBody', 'addBlob', 'deleteBlobs'];
const writesOf = (p: Person, from = 0) => methods(p, from).filter((m) => WRITES.includes(m));
const syncOf = (caseId: string) => useTeamSync.getState().cases[caseId];

async function setup(): Promise<{ caseId: string; teamId: string; chip1: string }> {
  const { caseId, teamId, chip1 } = await w.as(lead, async () => {
    const { c } = await makeLeadCase();
    const { teamCaseId } = await lead.store.share(c.id, { showPatient: false, allowExport: true });
    await lead.store.invite(c.id, { role: 'contributor', stageIds: ['p:1'] });
    return { caseId: c.id, teamId: teamCaseId, chip1: c.steps['1']![0]!.text };
  });
  const url = (await w.as(lead, () => lead.store.listInvites(caseId)))[0]!.url;
  const m = /\/j\/([A-Za-z0-9_-]{16})#k=(.{43})$/.exec(url)!;
  stashInvite(m[1]!, m[2]!);
  await w.as(col, () => acceptStashedInvite({ api: w.server.as(col.userId) }));
  return { caseId, teamId, chip1 };
}

/** The dentist adds a new picture to the shared case (it has to be uploaded) and edits a finding. */
async function addPictureAndEdit(caseId: string, id = 'newpicture01'): Promise<void> {
  const c = (await getCase(caseId))!;
  const first = (await db.photos.where('caseId').equals(caseId).toArray())[0]!;
  await db.photos.put({ ...first, id, blob: new Blob([`JPEG-${id}`], { type: 'image/jpeg' }), thumb: new Blob([`THUMB-${id}`], { type: 'image/jpeg' }), cover: false, order: 9 });
  c.findings = [...c.findings, { text: `Finding ${id}`, flag: false }];
  await saveCase(c);
}

describe('a shared case is never published without its pictures', () => {
  it('holds the whole pass when a picture cannot be read: nothing is put, deleted or committed, a check is asked for, and the next pass publishes', async () => {
    const { caseId, teamId } = await setup();
    await w.as(lead, async () => {
      await addPictureAndEdit(caseId);
      const hashBefore = (await getCase(caseId))!.team!.hash;
      const revBefore = w.server.peek(teamId)!.case.bodyRev;
      unreadable = true;
      const from = lead.calls.length;
      const r = await syncNow(caseId, lead.deps);
      expect(r).toMatchObject({ state: 'waiting', why: 'pictures', published: false });
      expect(writesOf(lead, from)).toEqual([]);
      // One pull and nothing else: the pass does not call itself again.
      expect(methods(lead, from).filter((m) => m === 'open')).toHaveLength(1);
      expect((await getCase(caseId))!.team!.hash).toBe(hashBefore);
      expect(w.server.peek(teamId)!.case.bodyRev).toBe(revBefore);
      expect(check).toHaveBeenCalled();
      expect(syncOf(caseId)).toMatchObject({ state: 'waiting', why: 'pictures' });

      unreadable = false;
      expect(await syncNow(caseId, lead.deps)).toMatchObject({ state: 'idle', published: true });
      expect(w.server.peek(teamId)!.case.bodyRev).toBe(revBefore + 1);
      expect(syncOf(caseId)?.why).toBeUndefined();
    });
  });

  it('a picture the canvas cannot make is left out, but one that cannot be READ holds the publish (also when the failure only shows while shrinking)', async () => {
    const { caseId, teamId } = await setup();
    await w.as(lead, async () => {
      await addPictureAndEdit(caseId);
      // The shrink gives up on a picture that reads fine: legitimately not shared.
      const nope: ImageTools = { ...lead.deps.images!, shrink: async (b, ...rest) => (b.size === 'JPEG-newpicture01'.length ? null : lead.deps.images!.shrink(b, ...rest)) };
      expect(await syncNow(caseId, { ...lead.deps, images: nope })).toMatchObject({ state: 'idle', published: true });
      expect(w.server.peek(teamId)!.case.bodyRev).toBe(2);

      // The same give-up on a picture that has just stopped reading is a hold, not an omission.
      await addPictureAndEdit(caseId, 'newpicture02');
      const flip: ImageTools = {
        ...lead.deps.images!,
        shrink: async () => {
          unreadable = true;
          return null;
        },
      };
      const from = lead.calls.length;
      expect(await syncNow(caseId, { ...lead.deps, images: flip })).toMatchObject({ state: 'waiting', why: 'pictures', published: false });
      expect(writesOf(lead, from)).toEqual([]);
    });
  });

  it('while the device is known to be stuck the pass does no write, still absorbs a colleague, and publishes once the device reads again', async () => {
    const { caseId, teamId, chip1 } = await setup();
    await w.as(col, async () => {
      w.server.advance(1000);
      await col.store.append(teamId, makeEntry(auth(col), { type: 'step_status', stageId: 'p:1', stepKey: chipKey(chip1), status: 'done' }, w.server.clock));
    });
    await w.as(lead, async () => {
      await addPictureAndEdit(caseId);
      setHealth('stuck');
      const from = lead.calls.length;
      const r = await syncNow(caseId, lead.deps);
      expect(r).toMatchObject({ state: 'waiting', why: 'pictures', published: false, applied: true });
      expect(writesOf(lead, from)).toEqual([]);
      expect((await getCase(caseId))!.team!.appliedSeq).toBeGreaterThan(0);
      expect(check).toHaveBeenCalled();
      setHealth('ok');
      expect(await syncNow(caseId, lead.deps)).toMatchObject({ state: 'idle', published: true });
    });
  });

  it('is retried by itself when the device recovers, once after a clean check, and never in a loop', async () => {
    const { caseId, teamId } = await setup();
    await w.as(lead, async () => {
      await addPictureAndEdit(caseId);
      setHealth('stuck');
      expect(await syncNow(caseId, lead.deps)).toMatchObject({ state: 'waiting', why: 'pictures' });
      startTeamEngine(lead.userId, lead.deps, { editDelayMs: 1_000_000 });
      const opens = () => methods(lead).filter((m) => m === 'open').length;
      const passes0 = opens();

      // The device "recovers" but the picture is still unreadable: one automatic pass, held again.
      unreadable = true;
      setHealth('ok');
      await vi.waitFor(() => expect(opens()).toBe(passes0 + 1));
      await new Promise((r) => setTimeout(r, 200));
      // Further clean checks do not start more passes for this case.
      setHealth('ok', true);
      setHealth('ok', true);
      await new Promise((r) => setTimeout(r, 200));
      expect(opens()).toBe(passes0 + 1);
      expect(w.server.peek(teamId)!.case.bodyRev).toBe(1);

      // The device really recovers (was stuck, reads again): the held case publishes at once.
      setHealth('stuck');
      unreadable = false;
      setHealth('ok');
      await vi.waitFor(() => expect(w.server.peek(teamId)!.case.bodyRev).toBe(2));
    });
  });
});
