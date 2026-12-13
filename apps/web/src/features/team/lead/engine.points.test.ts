// The pictures live in IndexedDB as Blobs: jsdom's Blob does not survive a round trip through fake-indexeddb, Node's own does.
// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getCase, saveCase } from '@/features/cases/repo';
import { pointKeyOfChip } from '@/features/cases/pointPhotos';
import type { CaseRecord, PointPhotos } from '@/domain/types';
import { World, carriedAnywhere, keySpellings, makeLeadCase, type Person } from '../teamHarness';
import { opaquePhotoId, parseSharedBody } from '../body';
import { openJson, sealJson } from '../crypto';
import { importTeamKey, stashInvite } from '../keys';
import { acceptStashedInvite } from '../invite/acceptCore';
import { syncNow } from './engine';

vi.setConfig({ testTimeout: 30000 });

/** The photos of the diagnosis points reach a colleague through the lead's engine: sealed, once per change, never in a readable form. */

const MARK = 'Zzyqx marker finding';
const MARK2 = 'Qqvwz other marker finding';
const links = (points: PointPhotos['points']): PointPhotos => ({ v: 1, points });
const ONE = links({ [pointKeyOfChip(MARK)]: [{ id: 'ph0', t: '16' }, { id: 'ph1' }] });
const BOTH = links({ [pointKeyOfChip(MARK)]: [{ id: 'ph0', t: '16' }, { id: 'ph1' }], [pointKeyOfChip(MARK2)]: [{ id: 'ph1' }] });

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

async function setup(pp: PointPhotos | undefined): Promise<{ caseId: string; teamId: string; key: string }> {
  const out = await w.as(lead, async () => {
    const { c } = await makeLeadCase((x) => {
      x.findings = [
        { text: MARK, flag: true },
        { text: MARK2, flag: false },
      ];
      if (pp) x.pointPhotos = pp;
    });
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
const edit = (caseId: string, fn: (c: CaseRecord) => void) =>
  w.as(lead, async () => {
    const c = (await getCase(caseId))!;
    fn(c);
    await saveCase(c);
  });
const methods = (p: Person, from = 0) => p.calls.slice(from).map((c) => c.method);

describe('the photos of the diagnosis points, through the lead engine', () => {
  it('reach a colleague in the shared copy: the words of the finding, the opaque photo ids, the tooth', async () => {
    const { caseId, teamId, key } = await setup(ONE);
    const body = await serverBody(teamId, key);
    const salt = (await w.as(lead, () => getCase(caseId)))!.team!.key;
    expect(body.content.pointPhotos).toEqual(links({ [pointKeyOfChip(MARK)]: [{ id: opaquePhotoId(salt, 'ph0'), t: '16' }, { id: opaquePhotoId(salt, 'ph1') }] }));
    // The colleague's page has the links, and every linked id is one of the shared photos.
    const seen = await w.as(col, () => col.store.open(teamId));
    expect(seen.pointPhotos).toEqual(body.content.pointPhotos);
    const ids = new Set(seen.photos.map((p) => p.id));
    for (const x of Object.values(seen.pointPhotos!.points).flat()) expect(ids.has(x.id)).toBe(true);
    // The lead's own page shows the same.
    const mine = await w.as(lead, () => lead.store.open(teamId));
    expect(mine.pointPhotos).toEqual(body.content.pointPhotos);
  });

  it('a case without links shares none, and its body has no such field', async () => {
    const { teamId, key } = await setup(undefined);
    const body = await serverBody(teamId, key);
    expect('pointPhotos' in body.content).toBe(false);
    expect((await w.as(col, () => col.store.open(teamId))).pointPhotos).toBeUndefined();
  });

  it('nothing readable reaches the server: no key, no words of the finding, no tooth', async () => {
    const { caseId, teamId, key } = await setup(ONE);
    await edit(caseId, (c) => void (c.pointPhotos = BOTH));
    await w.as(lead, () => syncNow(caseId, lead.deps));
    await w.as(col, () => col.store.open(teamId));
    const all = [...lead.calls, ...col.calls];
    expect(all.some((c) => c.method === 'putBody')).toBe(true);
    for (const spelling of keySpellings(key)) expect(carriedAnywhere(all, spelling), spelling.slice(0, 8)).toBe(false);
    for (const needle of [MARK, MARK.toLowerCase(), MARK2, MARK2.toLowerCase(), pointKeyOfChip(MARK), 'Zzyqx', 'Qqvwz']) expect(carriedAnywhere(all, needle), needle).toBe(false);
    // the same words as hex bytes
    const hexOf = (s: string) => Buffer.from(s).toString('hex');
    for (const needle of [MARK, MARK2, MARK.toLowerCase()]) expect(all.some((c) => c.hex.includes(hexOf(needle))), needle).toBe(false);
  });

  it('a changed link republishes ONCE and then every pass is quiet (no loop); a change that is not a link does not republish', async () => {
    const { caseId, teamId, key } = await setup(ONE);
    expect(w.server.peek(teamId)!.case.bodyRev).toBe(1);
    await edit(caseId, (c) => void (c.pointPhotos = BOTH));
    await w.as(lead, async () => {
      expect(await syncNow(caseId, lead.deps)).toMatchObject({ state: 'idle', published: true });
      for (let i = 0; i < 3; i++) {
        const from = lead.calls.length;
        expect(await syncNow(caseId, lead.deps)).toMatchObject({ state: 'idle', published: false });
        expect(methods(lead, from)).toEqual(['open']);
      }
    });
    expect(w.server.peek(teamId)!.case.bodyRev).toBe(2);
    expect(Object.keys((await serverBody(teamId, key)).content.pointPhotos!.points)).toHaveLength(2);
    // The case changes in a way colleagues never see (a tag): the copy says the same, so nothing is published.
    await edit(caseId, (c) => void (c.tags = ['my private tag']));
    await w.as(lead, async () => expect(await syncNow(caseId, lead.deps)).toMatchObject({ published: false }));
    expect(w.server.peek(teamId)!.case.bodyRev).toBe(2);
    // A link is taken off: one more publish, and the colleague sees it gone.
    await edit(caseId, (c) => void (c.pointPhotos = ONE));
    await w.as(lead, async () => expect(await syncNow(caseId, lead.deps)).toMatchObject({ published: true }));
    expect(w.server.peek(teamId)!.case.bodyRev).toBe(3);
    expect(Object.keys((await w.as(col, () => col.store.open(teamId))).pointPhotos!.points)).toEqual([pointKeyOfChip(MARK)]);
    await edit(caseId, (c) => void delete c.pointPhotos);
    await w.as(lead, async () => expect(await syncNow(caseId, lead.deps)).toMatchObject({ published: true }));
    expect((await w.as(col, () => col.store.open(teamId))).pointPhotos).toBeUndefined();
  });

  it('a link to a finding whose words are gone from the case is not shared', async () => {
    const { caseId, teamId, key } = await setup(BOTH);
    await edit(caseId, (c) => void (c.findings = c.findings.filter((f) => f.text !== MARK2)));
    await w.as(lead, () => syncNow(caseId, lead.deps));
    expect(Object.keys((await serverBody(teamId, key)).content.pointPhotos!.points)).toEqual([pointKeyOfChip(MARK)]);
  });

  it("never writes the field into the lead's case: a body without it on the server (an older lead device) leaves the links where they are", async () => {
    const { caseId, teamId, key } = await setup(ONE);
    const before = (await w.as(lead, () => getCase(caseId)))!.pointPhotos;
    expect(before).toEqual(ONE);
    // An older app published a body that has no such field.
    const old = await serverBody(teamId, key);
    delete old.content.pointPhotos;
    const k = await importTeamKey(key);
    await w.server.as(lead.userId).putBody(teamId, await sealJson(old, k), w.server.peek(teamId)!.case.bodyRev);
    await w.as(lead, async () => {
      await syncNow(caseId, lead.deps);
      await syncNow(caseId, lead.deps);
    });
    expect((await w.as(lead, () => getCase(caseId)))!.pointPhotos).toEqual(before);
    // The colleague simply sees no photos under the findings until the newer device publishes.
    expect((await w.as(col, () => col.store.open(teamId))).pointPhotos).toBeUndefined();
  });
});
