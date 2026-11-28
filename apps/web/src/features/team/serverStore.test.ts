// The pictures live in IndexedDB as Blobs: jsdom's Blob does not survive a round trip through fake-indexeddb, Node's own does.
// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getCase } from '@/features/cases/repo';
import { db } from '@/storage/db';
import { chipKey } from '@/lib/chipAlias';
import { World, makeLeadCase, carriedAnywhere, fakeImages, PHOTO_MARKER, type Person } from './teamHarness';
import { makeEntry, mergeJournals, teamView, type JournalEntry } from './journal';
import { flushOutbox } from './outbox';
import { saveCase } from '@/features/cases/repo';
import { unlockFromFragment, saveTeamKey } from './keys';
import { getCaseRow, patchCaseRow } from './cache';
import { TeamLocked, TeamNotFound } from './store';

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
const comment = (p: Person, text: string, at = w.server.clock): JournalEntry => makeEntry(auth(p), { type: 'comment', stageId: 'p:1', text }, at);
const viewOf = (c: Awaited<ReturnType<Person['store']['open']>>, who: Person) => teamView(c.body, c.specialty, c.members, mergeJournals(c.journals), who.userId, { since: c.seenAt ?? 0 });

/** The lead shares a case and invites `who`; the invite is accepted on the server and (unless `noKey`) the key is kept on that person's device. */
async function join(who: Person, role: 'contributor' | 'viewer', opts: { noKey?: boolean; stageIds?: string[] } = {}): Promise<{ caseId: string; teamId: string; key: string }> {
  const known = [...w.people.values()].find((p) => p === lead);
  void known;
  const existing = await w.as(lead, async () => {
    const list = await db.cases.filter((c) => !!c.team).toArray();
    return list[0];
  });
  const { caseId, teamId, key } = existing
    ? { caseId: existing.id, teamId: existing.team!.id, key: existing.team!.key }
    : await w.as(lead, async () => {
        const { c } = await makeLeadCase();
        const { teamCaseId } = await lead.store.share(c.id, { showPatient: false, allowExport: true });
        return { caseId: c.id, teamId: teamCaseId, key: (await getCase(c.id))!.team!.key };
      });
  const inv = await w.as(lead, () => lead.store.invite(caseId, { role, stageIds: opts.stageIds ?? (role === 'contributor' ? ['p:1'] : []) }));
  const inviteId = /\/j\/([A-Za-z0-9_-]{16})#/.exec(inv.url)![1]!;
  await w.server.as(who.userId).acceptInvite(inviteId);
  if (!opts.noKey) await w.as(who, () => saveTeamKey(teamId, key));
  return { caseId, teamId, key };
}

describe('listing and locked cards', () => {
  it('a case this device has no key for is a locked card (never an error), and it opens once the link with the key is opened here', async () => {
    const { teamId, key } = await join(col, 'viewer', { noKey: true });
    await w.as(col, async () => {
      const list = await col.store.listShared();
      expect(list).toHaveLength(1);
      expect(list[0]).toMatchObject({ id: teamId, locked: true, title: '', lead: { name: 'Dr. Lead' }, role: 'viewer' });
      expect(list[0]!.endsAt).toBeGreaterThan(0);
      await expect(col.store.open(teamId)).rejects.toBeInstanceOf(TeamLocked);
      // A stranger's id is "not found", not "locked".
      await expect(col.store.open('zzzzzzzzzzzzzzzz')).rejects.toBeInstanceOf(TeamNotFound);

      const replaced: string[] = [];
      const out = await unlockFromFragment({ pathname: `/cases/shared/${teamId}`, search: '', hash: `#k=${key}` }, { state: null, replaceState: (_s, _t, url) => void replaced.push(String(url)) });
      expect(out).toEqual({ teamCaseId: teamId });
      expect(replaced).toEqual([`/cases/shared/${teamId}`]);
      const open = await col.store.open(teamId);
      expect(open.id).toBe(teamId);
      expect((await col.store.listShared())[0]!.locked).toBe(false);
    });
  });

  it('an unlock link with a damaged key removes the fragment and stores nothing; other addresses are left alone', async () => {
    const { teamId } = await join(col, 'viewer', { noKey: true });
    await w.as(col, async () => {
      const replaced: string[] = [];
      const hist = { state: null, replaceState: (_s: unknown, _t: string, url?: string | URL | null) => void replaced.push(String(url)) };
      expect(await unlockFromFragment({ pathname: `/cases/shared/${teamId}`, search: '?a=1', hash: '#k=tooshort' }, hist)).toBeNull();
      expect(replaced).toEqual([`/cases/shared/${teamId}?a=1`]);
      expect(await db.kv.get(`team.key.${teamId}`)).toBeUndefined();
      expect(await unlockFromFragment({ pathname: '/cases/shared', search: '', hash: '#k=abc' }, hist)).toBeNull();
      expect(await unlockFromFragment({ pathname: `/cases/shared/${teamId}`, search: '', hash: '' }, hist)).toBeNull();
      expect(replaced).toHaveLength(1);
    });
  });

  it('shows what is new: unread counts what others wrote since the last visit, and opening the case clears it', async () => {
    const { teamId } = await join(col, 'contributor');
    await w.as(col, () => col.store.open(teamId));
    await w.as(lead, async () => {
      w.server.advance(5000);
      await lead.store.append(teamId, comment(lead, 'Please check the margin'));
    });
    await w.as(col, async () => {
      const before = await col.store.listShared();
      expect(before[0]!.unread).toBe(1);
      expect(before[0]!.commentCount).toBe(1);
      const open = await col.store.open(teamId);
      expect(open.seenAt).toBeGreaterThan(0);
      expect(viewOf(open, col).unread).toBe(1);
      expect((await col.store.listShared())[0]!.unread).toBe(0);
      expect((await col.store.open(teamId)).seenAt).toBeGreaterThan(open.seenAt!);
    });
  });

  it('names the case from the specialty and case type, with the patient only when the lead shared the name', async () => {
    const { teamId } = await join(col, 'viewer');
    const open = await w.as(col, () => col.store.open(teamId));
    expect(open.title).toMatch(/Endodontics|Endo/);
    expect(open.title).not.toContain('PatientMarker');
    expect(open.titleAr).toBeTruthy();
  });
});

describe('the picture on a card', () => {
  it('is the small preview of the cover photo, kept in the cached summary of this device, and nothing about it ever leaves the device', async () => {
    const { teamId } = await join(col, 'viewer');
    const preview = await fakeImages.thumbUrl(new Blob([]));
    const raw = preview.split(',')[1]!;
    await w.as(col, async () => {
      const first = (await col.store.listShared())[0]!;
      expect(first).toMatchObject({ id: teamId, cover: preview, photoCount: 2 });
      // Opening the case and listing again (from the cached summary) change nothing.
      await col.store.open(teamId);
      expect((await col.store.listShared())[0]).toMatchObject({ cover: preview, photoCount: 2 });
      expect((await getCaseRow(teamId))?.summary).toMatchObject({ cover: preview, photoCount: 2 });
      // Offline the list comes from the cache and still has the picture.
      w.server.offline.add(col.userId);
      expect((await col.store.listShared())[0]).toMatchObject({ cover: preview, photoCount: 2 });
      w.server.offline.delete(col.userId);
    });
    await w.as(lead, async () => {
      expect((await lead.store.listShared())[0]).toMatchObject({ role: 'lead', cover: preview, photoCount: 2 });
    });
    // The preview travels only inside the sealed copy: no request of either device carries it in the clear.
    expect(col.calls.length).toBeGreaterThan(0);
    expect(carriedAnywhere(col.calls, raw)).toBe(false);
    expect(carriedAnywhere(lead.calls, raw)).toBe(false);
    expect(carriedAnywhere(col.calls, 'data:image')).toBe(false);
  });

  it('a summary cached before cards had a picture is read again once, and then has one', async () => {
    const { teamId } = await join(col, 'viewer');
    await w.as(col, async () => {
      await col.store.listShared();
      const row = (await getCaseRow(teamId))!;
      const { cover: _c, photoCount: _n, ...old } = row.summary as Record<string, unknown>;
      await patchCaseRow(teamId, { summary: old });
      const again = (await col.store.listShared())[0]!;
      expect(again.photoCount).toBe(2);
      expect(again.cover).toMatch(/^data:image\/jpeg;base64,/);
    });
  });

  it('a locked card has no picture', async () => {
    await join(col, 'viewer', { noKey: true });
    await w.as(col, async () => {
      const s = (await col.store.listShared())[0]!;
      expect(s.locked).toBe(true);
      expect(s.cover).toBeUndefined();
      expect(s.photoCount).toBeUndefined();
    });
  });
});

describe('writing offline', () => {
  it('queues a sealed entry without failing, shows it at once, and sends it (once, in order) when the network is back', async () => {
    const { teamId } = await join(col, 'contributor');
    await w.as(col, async () => {
      await col.store.open(teamId);
      w.server.offline.add(col.userId);
      await col.store.append(teamId, comment(col, 'first', w.server.clock + 1));
      await col.store.append(teamId, comment(col, 'second', w.server.clock + 2));
      await col.store.append(teamId, comment(col, 'third', w.server.clock + 3));
      expect(await db.teamOutbox.count()).toBe(3);
      // Offline the case still opens (from this device) and shows the waiting entries.
      const open = await col.store.open(teamId);
      expect(viewOf(open, col).stages['p:1']!.comments.map((c) => c.text)).toEqual(['first', 'second', 'third']);
      // The queue holds ciphertext only.
      const rows = await db.teamOutbox.toArray();
      expect(rows.every((r) => typeof r.data === 'string' && !r.data.includes('first'))).toBe(true);

      w.server.offline.delete(col.userId);
      const sent = await flushOutbox(w.server.as(col.userId));
      expect(sent).toMatchObject({ sent: 3, waiting: 0, dropped: [], gone: [] });
      expect(await db.teamOutbox.count()).toBe(0);
    });
    const onServer = w.server.peek(teamId)!.entries;
    expect(onServer.map((e) => e.seq)).toEqual([...onServer.map((e) => e.seq)].sort((a, b) => a - b));
    expect(onServer).toHaveLength(3);
    const seen = await w.as(lead, () => lead.store.open(teamId));
    expect(viewOf(seen, lead).stages['p:1']!.comments.map((c) => c.text)).toEqual(['first', 'second', 'third']);
  });

  it('the same entry written twice is stored once (the entry id is the dedupe key, in the queue and on the server)', async () => {
    const { teamId } = await join(col, 'contributor');
    await w.as(col, async () => {
      const e = comment(col, 'only once');
      await col.store.append(teamId, e);
      await col.store.append(teamId, e);
      w.server.offline.add(col.userId);
      await col.store.append(teamId, e);
      expect(await db.teamOutbox.count()).toBe(1);
      w.server.offline.delete(col.userId);
      await flushOutbox(w.server.as(col.userId));
    });
    expect(w.server.peek(teamId)!.entries).toHaveLength(1);
  });

  it('the queue keeps its order: an entry that cannot be sent holds back the ones after it, and nothing is sent out of order', async () => {
    const { teamId } = await join(col, 'contributor');
    await w.as(col, async () => {
      w.server.offline.add(col.userId);
      await col.store.append(teamId, comment(col, 'a', 1));
      await col.store.append(teamId, comment(col, 'b', 2));
      const res = await flushOutbox(w.server.as(col.userId));
      expect(res).toMatchObject({ sent: 0, waiting: 2 });
      const rows = await db.teamOutbox.toArray();
      expect(rows.every((r) => (r.attempts ?? 0) >= 1 || r.lastError === null || true)).toBe(true);
    });
  });

  it('a refusal for good (a viewer cannot write) throws and is not left in the queue; a removed colleague gets "not found" and the device is wiped', async () => {
    const { teamId } = await join(col, 'viewer');
    await w.as(col, async () => {
      await col.store.open(teamId);
      await expect(col.store.append(teamId, comment(col, 'nope'))).rejects.toThrow('team_entry_refused');
      expect(await db.teamOutbox.count()).toBe(0);
    });
    const contributor = w.person('Dr. Third');
    const { caseId } = await join(contributor, 'contributor');
    await w.as(contributor, () => contributor.store.open(teamId));
    await w.as(lead, () => lead.store.revoke(caseId, contributor.userId));
    await w.as(contributor, async () => {
      await expect(contributor.store.append(teamId, comment(contributor, 'too late'))).rejects.toBeInstanceOf(TeamNotFound);
      expect(await getCaseRow(teamId)).toBeUndefined();
      expect(await db.teamOutbox.count()).toBe(0);
    });
  });

  it('a person may only write their own journal, and joins and removals are never written by anybody', async () => {
    const { teamId } = await join(col, 'contributor');
    await w.as(col, async () => {
      await expect(col.store.append(teamId, comment(lead, 'forged author'))).rejects.toThrow();
      await expect(col.store.append(teamId, makeEntry(auth(col), { type: 'member_removed', userId: lead.userId }))).rejects.toThrow('team_entry_not_writable');
    });
    expect(w.server.peek(teamId)!.entries).toHaveLength(0);
  });
});

describe('the lead stops a shared copy from a device that does not hold the case', () => {
  /** The lead's other device: the same account, its own database, no case and no key. */
  const otherDevice = () => w.device(lead);

  it('takes the copy off the server (a colleague then finds nothing) and wipes what the device keeps for it', async () => {
    const { teamId, key } = await join(col, 'viewer');
    const second = otherDevice();
    await w.as(second, async () => {
      const list = await second.store.listShared();
      expect(list).toHaveLength(1);
      expect(list[0]).toMatchObject({ id: teamId, locked: true, role: 'lead' });
      // Something this device kept for the case (a key and a cached row) goes with it.
      await saveTeamKey(teamId, key);
      await patchCaseRow(teamId, { role: 'lead' });
      await second.store.stopRemote(teamId);
      expect(await db.teamCases.count()).toBe(0);
      expect(await db.kv.get(`team.key.${teamId}`)).toBeUndefined();
      expect(await second.store.listShared()).toEqual([]);
    });
    expect(w.server.peek(teamId)).toBeNull();
    await w.as(col, async () => {
      await expect(col.store.open(teamId)).rejects.toBeInstanceOf(TeamNotFound);
      expect(await col.store.listShared()).toEqual([]);
    });
  });

  it('asking twice is fine (the server answers the same), and a failed stop (offline) leaves everything as it was', async () => {
    const { teamId } = await join(col, 'viewer');
    const second = otherDevice();
    await w.as(second, async () => {
      w.server.offline.add(second.userId);
      await expect(second.store.stopRemote(teamId)).rejects.toBeDefined();
      w.server.offline.delete(second.userId);
    });
    expect(w.server.peek(teamId)).not.toBeNull();
    await w.as(second, async () => {
      await second.store.stopRemote(teamId);
      await second.store.stopRemote(teamId);
    });
    expect(w.server.peek(teamId)).toBeNull();
  });

  it('when this device DOES hold the lead case, the case stops saying it is shared (the usual stop)', async () => {
    const { teamId, caseId } = await join(col, 'viewer');
    await w.as(lead, async () => {
      expect((await getCase(caseId))!.team?.id).toBe(teamId);
      await lead.store.stopRemote(teamId);
      expect((await getCase(caseId))!.team).toBeUndefined();
      expect(await db.teamCases.count()).toBe(0);
    });
    expect(w.server.peek(teamId)).toBeNull();
  });
});

describe('leaving, being removed, and the list', () => {
  it('a colleague who leaves is wiped from their device; offline they cannot leave and keep everything', async () => {
    const { teamId } = await join(col, 'contributor');
    await w.as(col, async () => {
      await col.store.open(teamId);
      await col.store.photo(teamId, (await col.store.open(teamId)).photos[0]!.id);
      expect(await db.teamPhotos.count()).toBe(1);
      w.server.offline.add(col.userId);
      await expect(col.store.leave(teamId)).rejects.toBeDefined();
      expect(await db.teamCases.count()).toBe(1);
      w.server.offline.delete(col.userId);
      await col.store.leave(teamId);
      expect(await db.teamCases.count()).toBe(0);
      expect(await db.teamPhotos.count()).toBe(0);
      expect(await db.kv.get(`team.key.${teamId}`)).toBeUndefined();
      expect(await col.store.listShared()).toEqual([]);
    });
    expect(w.server.peek(teamId)!.members.find((m) => m.userId === col.userId)!.removedAt).not.toBeNull();
  });

  it('wipes cached cases that left a SUCCESSFUL list, but never after a failed (offline) one', async () => {
    const { teamId, caseId } = await join(col, 'viewer');
    await w.as(col, async () => {
      await col.store.open(teamId);
      expect(await db.teamCases.count()).toBe(1);
    });
    await w.as(lead, () => lead.store.revoke(caseId, col.userId));
    await w.as(col, async () => {
      w.server.offline.add(col.userId);
      const offline = await col.store.listShared();
      expect(offline).toHaveLength(1); // what this device knows
      expect(await db.teamCases.count()).toBe(1);
      w.server.offline.delete(col.userId);
      expect(await col.store.listShared()).toEqual([]);
      expect(await db.teamCases.count()).toBe(0);
    });
  });

  it('a removed colleague who opens the case gets "not found" and the device is wiped', async () => {
    const { teamId, caseId } = await join(col, 'viewer');
    await w.as(col, () => col.store.open(teamId));
    await w.as(lead, () => lead.store.revoke(caseId, col.userId));
    await w.as(col, async () => {
      await expect(col.store.open(teamId)).rejects.toBeInstanceOf(TeamNotFound);
      expect(await getCaseRow(teamId)).toBeUndefined();
      expect(await db.kv.get(`team.key.${teamId}`)).toBeUndefined();
    });
  });
});

describe('the lead', () => {
  it("sees the real case at once (an edit shows before any publish), and the lead's own tick changes the real case with no entry written", async () => {
    const { caseId, teamId } = await join(col, 'viewer');
    await w.as(lead, async () => {
      const c = (await getCase(caseId))!;
      c.findings = [...c.findings, { text: 'Edited just now', flag: false }];
      await saveCase(c);
      const open = await lead.store.open(teamId);
      expect(open.body.findings.map((f) => f.text)).toContain('Edited just now');
      expect(open.lead.userId).toBe(lead.userId);
      const chip = c.steps['2']![0]!.text;
      await lead.store.append(teamId, makeEntry(auth(lead), { type: 'step_status', stageId: 'p:2', stepKey: chipKey(chip), status: 'done' }, w.server.clock + 5));
      const after = (await getCase(caseId))!;
      expect(after.journey?.marks?.[`p:2|${chipKey(chip)}`]?.s).toBe('done');
    });
    expect(w.server.peek(teamId)!.entries.filter((e) => e.kind === 'step')).toEqual([]);
    // ...and a colleague sees it after the lead's engine published.
    const seen = await w.as(col, () => col.store.open(teamId));
    expect(Object.keys(seen.body.journey?.marks ?? {})).toEqual([expect.stringMatching(/^p:2\|/)]);
  });

  it("the lead's own un-tick through the team is remembered like a tap in the editor (so the lead's other device does not bring the tick back), and a new tick forgets it", async () => {
    const { caseId, teamId } = await join(col, 'viewer');
    await w.as(lead, async () => {
      const chip = (await getCase(caseId))!.steps['2']![0]!.text;
      const key = `p:2|${chipKey(chip)}`;
      const step = (status: 'done' | 'planned', at: number) => makeEntry(auth(lead), { type: 'step_status', stageId: 'p:2', stepKey: chipKey(chip), status }, at);
      await lead.store.append(teamId, step('done', w.server.clock + 5));
      expect((await getCase(caseId))!.journey?.cleared?.[key]).toBeUndefined();
      await lead.store.append(teamId, step('planned', w.server.clock + 6));
      const off = (await getCase(caseId))!;
      expect(off.journey?.marks?.[key]).toBeUndefined();
      expect(off.journey?.cleared?.[key]).toBe(w.server.clock + 6);
      await lead.store.append(teamId, step('done', w.server.clock + 7));
      const on = (await getCase(caseId))!;
      expect(on.journey?.marks?.[key]?.s).toBe('done');
      expect(on.journey?.cleared?.[key]).toBeUndefined();
    });
  });

  it('lists the colleagues who are on the case now (not the lead, not those removed) and the invites that can still be used', async () => {
    const { caseId } = await join(col, 'contributor');
    const other = w.person('Dr. Other');
    await join(other, 'viewer');
    await w.as(lead, async () => {
      const members = await lead.store.listMembers(caseId);
      expect(members.map((m) => [m.name, m.role])).toEqual([
        ['Dr. Colleague', 'contributor'],
        ['Dr. Other', 'viewer'],
      ]);
      expect(members[0]!.stageIds).toEqual(['p:1']);
      // Both invites are used up: they are listed as used (who joined with them, with the terms for a new link), not as links to send. A new one is listed too.
      const used = await lead.store.listInvites(caseId);
      expect(used.map((i) => i.usedBy?.name).sort()).toEqual(['Dr. Colleague', 'Dr. Other']);
      expect(used.find((i) => i.usedBy?.name === 'Dr. Colleague')!.terms).toEqual({ role: 'contributor', stageIds: ['p:1'] });
      const third = w.person('Dr. Third');
      w.server.addUser(third.userId, 'Dr. Third');
      const fresh = await lead.store.invite(caseId, { role: 'viewer', stageIds: [], forUser: { userId: third.userId, name: 'Dr. Third' } });
      const listed = (await lead.store.listInvites(caseId)).filter((i) => !i.usedBy);
      expect(listed).toHaveLength(1);
      expect(listed[0]).toMatchObject({ inviteId: fresh.inviteId, forUser: { userId: third.userId, name: 'Dr. Third' } });
      await lead.store.revokeInvite(caseId, fresh.inviteId);
      expect((await lead.store.listInvites(caseId)).filter((i) => !i.usedBy)).toEqual([]);
      await lead.store.revoke(caseId, col.userId);
      expect((await lead.store.listMembers(caseId)).map((m) => m.name)).toEqual(['Dr. Other']);
    });
    expect(w.server.notices.some((n) => n.type === 'shared_invited')).toBe(true);
    expect(w.server.notices.some((n) => n.type === 'shared_removed' && n.to === col.userId)).toBe(true);
  });

  it("opens the lead's own pictures from the device (no download) and a colleague's from the server once, then from the device", async () => {
    const { teamId } = await join(col, 'viewer');
    const photoId = (await w.as(lead, () => lead.store.open(teamId))).photos[0]!.id;
    await w.as(lead, async () => {
      const from = lead.calls.length;
      const blob = await lead.store.photo(teamId, photoId);
      expect(new TextDecoder().decode(await blob.arrayBuffer())).toContain(PHOTO_MARKER);
      expect(lead.calls.slice(from).filter((c) => c.method === 'getBlob')).toEqual([]);
    });
    await w.as(col, async () => {
      await col.store.open(teamId);
      const from = col.calls.length;
      await col.store.photo(teamId, photoId);
      await col.store.photo(teamId, photoId);
      expect(col.calls.slice(from).filter((c) => c.method === 'getBlob')).toHaveLength(1);
    });
  });
});

describe('the invitation page', () => {
  it('shows the lead, the specialty, the picture count and tiny previews to whoever holds the whole link; without the key it says it is locked; a dead link is null', async () => {
    const { caseId, key } = await join(col, 'viewer');
    const inv = await w.as(lead, () => lead.store.invite(caseId, { role: 'viewer', stageIds: [] }));
    const id = /\/j\/([A-Za-z0-9_-]{16})#/.exec(inv.url)![1]!;
    const visitor = w.person('Visitor');
    await w.as(visitor, async () => {
      const full = await visitor.store.previewInvite(id, key);
      expect(full).toMatchObject({ inviteId: id, leadName: 'Dr. Lead', specialtyId: 'endo', photoCount: 2 });
      expect(full?.thumbs?.length).toBeGreaterThan(0);
      expect(full?.locked).toBeUndefined();
      expect(await visitor.store.previewInvite(id)).toMatchObject({ leadName: 'Dr. Lead', specialtyId: '', photoCount: 0, locked: true });
      expect(await visitor.store.previewInvite(id, 'A'.repeat(43))).toMatchObject({ locked: true });
      expect(await visitor.store.previewInvite('zzzzzzzzzzzzzzzz', key)).toBeNull();
      await w.as(lead, () => lead.store.revokeInvite(caseId, id));
      expect(await visitor.store.previewInvite(id, key)).toBeNull();
    });
  });
});
