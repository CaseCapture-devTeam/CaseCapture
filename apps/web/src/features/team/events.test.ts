// The pictures live in IndexedDB as Blobs: jsdom's Blob does not survive a round trip through fake-indexeddb, Node's own does.
// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getCase } from '@/features/cases/repo';
import { db } from '@/storage/db';
import { World, makeLeadCase, type Person } from './teamHarness';
import { makeEntry } from './journal';
import { saveTeamKey } from './keys';
import { acceptStashedInvite } from './invite/acceptCore';
import { stashInvite } from './keys';
import { flushOutbox } from './outbox';
import { chipKey } from '@/lib/chipAlias';

vi.setConfig({ testTimeout: 30000 });

const track = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('@/features/sync/caseEvents', async (orig) => ({ ...(await orig<typeof import('@/features/sync/caseEvents')>()), trackFeature: track }));

let w: World;
let lead: Person;
let col: Person;
beforeEach(() => {
  w = new World();
  lead = w.person('Dr. Lead', 'endo');
  col = w.person('Dr. Colleague', 'perio');
  track.mockClear();
});
afterEach(async () => {
  await w.cleanup();
});

const auth = (p: Person) => ({ userId: p.userId, name: p.name });
const events = () => (track.mock.calls as unknown as unknown[][]).map((c) => c[0]);

describe('usage events: one per action, by the store that performs it, with no free text', () => {
  it('share, invite, join, comment, suggest, decide, photo, stop', async () => {
    const { caseId, teamId, key } = await w.as(lead, async () => {
      const { c } = await makeLeadCase();
      const { teamCaseId } = await lead.store.share(c.id, { showPatient: true, allowExport: true });
      return { caseId: c.id, teamId: teamCaseId, key: (await getCase(c.id))!.team!.key };
    });
    expect(events()).toEqual(['team_share']);
    const inv = await w.as(lead, () => lead.store.invite(caseId, { role: 'contributor', stageIds: ['p:1'] }));
    expect(events()).toEqual(['team_share', 'team_invite']);
    const m = /\/j\/([A-Za-z0-9_-]{16})#k=(.{43})$/.exec(inv.url)!;
    stashInvite(m[1]!, m[2]!);
    await w.as(col, () => acceptStashedInvite({ api: w.server.as(col.userId) }));
    expect(events()).toContain('team_join');
    // Opening the same link again on another device is not a second join.
    const phone = w.device(col);
    stashInvite(m[1]!, m[2]!);
    await w.as(phone, () => acceptStashedInvite({ api: w.server.as(phone.userId) }));
    expect(events().filter((e) => e === 'team_join')).toHaveLength(1);
    track.mockClear();

    await w.as(col, async () => {
      await saveTeamKey(teamId, key);
      await col.store.append(teamId, makeEntry(auth(col), { type: 'comment', stageId: 'p:1', text: 'secret words' }, w.server.clock + 1));
      await col.store.append(teamId, makeEntry(auth(col), { type: 'proposal', proposalId: 'prop00000001', target: { kind: 'stage_steps', stageId: 'p:1' }, change: { add: ['secret step'] }, reason: 'secret reason' }, w.server.clock + 2));
      // A tick is not counted (it is not one of the events).
      await col.store.append(teamId, makeEntry(auth(col), { type: 'step_status', stageId: 'p:1', stepKey: chipKey('x'), status: 'done' }, w.server.clock + 3));
      await col.store.addPhoto(teamId, { stageId: 'p:1', role: 'during', file: new Blob(['jpeg']) });
    });
    expect(events()).toEqual(['team_comment', 'team_suggest', 'team_photo']);

    await w.as(lead, async () => {
      const open = await lead.store.open(teamId);
      void open;
      await lead.store.append(teamId, makeEntry(auth(lead), { type: 'proposal_decision', proposalId: 'prop00000001', decision: 'declined' }, w.server.clock + 10));
    });
    expect(events().at(-1)).toBe('team_decide');
    await w.as(lead, () => lead.store.stop(caseId));
    expect(events().at(-1)).toBe('team_stop');

    // Nothing but the event name (and, for the lead, the specialty code) was ever passed: no text, no id.
    for (const call of track.mock.calls as unknown as unknown[][]) {
      expect(call.length).toBeLessThanOrEqual(2);
      expect(JSON.stringify(call)).not.toMatch(/secret|PatientMarker|AAAA/);
      if (call[1] !== undefined) expect(call[1]).toMatch(/^[a-z]+$/);
    }
    void db;
  });

  it('a waiting entry that is sent later is not counted a second time', async () => {
    const { caseId, teamId, key } = await w.as(lead, async () => {
      const { c } = await makeLeadCase();
      const { teamCaseId } = await lead.store.share(c.id, { showPatient: false, allowExport: true });
      return { caseId: c.id, teamId: teamCaseId, key: (await getCase(c.id))!.team!.key };
    });
    const inv = await w.as(lead, () => lead.store.invite(caseId, { role: 'contributor', stageIds: ['p:1'] }));
    await w.server.as(col.userId).acceptInvite(/\/j\/([A-Za-z0-9_-]{16})#/.exec(inv.url)![1]!);
    track.mockClear();
    await w.as(col, async () => {
      await saveTeamKey(teamId, key);
      w.server.offline.add(col.userId);
      await col.store.append(teamId, makeEntry(auth(col), { type: 'comment', stageId: 'p:1', text: 'offline' }, w.server.clock + 1));
      w.server.offline.delete(col.userId);
      await flushOutbox(w.server.as(col.userId));
    });
    expect(events()).toEqual(['team_comment']);
  });
});
