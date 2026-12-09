// The pictures live in IndexedDB as Blobs: jsdom's Blob does not survive a round trip through fake-indexeddb, Node's own does.
// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { webcrypto } from 'node:crypto';
import { getSpecialty } from '@/app/stores';
import { chipKey } from '@/lib/chipAlias';
import { getCase } from '@/features/cases/repo';
import { db } from '@/storage/db';
import { PHOTO_MARKER, NAME_MARKER, World, keySpellings, makeLeadCase, type Person } from './teamHarness';
import { acceptStashedInvite } from './invite/acceptCore';
import { INVITE_STASH_KEY, stashInvite } from './keys';
import { makeEntry, teamView, mergeJournals, type ProposalView } from './journal';
import { syncNow } from './lead/engine';
import { parseSharedBody } from './body';
import { openJson } from './crypto';
import { importTeamKey } from './keys';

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
const COMMENT = 'COMMENTMARKER the crown margin looks short';
const STEP_NOTE = 'STEPMARKER Open the access cavity';
const parseInvite = (url: string) => {
  const m = /\/j\/([A-Za-z0-9_-]{16})#k=([A-Za-z0-9_-]{43})$/.exec(url);
  expect(m, url).not.toBeNull();
  return { inviteId: m![1]!, key: m![2]! };
};

describe('two accounts, one shared case', () => {
  it('share -> invite -> join -> read -> comment, tick, suggest, photo -> the lead absorbs and publishes -> accept -> both see it -> remove', async () => {
    // --- the lead shares the case (with the patient's name on, and a marker in a step and in a picture) -----------------------------------------
    const { c, shared } = await w.as(lead, async () => {
      const { c } = await makeLeadCase((x) => {
        x.steps['0'] = [{ text: STEP_NOTE, hl: false }, ...(x.steps['0'] ?? [])];
      });
      const shared = await lead.store.share(c.id, { showPatient: true, allowExport: true });
      return { c, shared };
    });
    const teamId = shared.teamCaseId;
    expect(teamId).toMatch(/^[A-Za-z0-9_-]{16}$/);
    const afterShare = await w.as(lead, () => getCase(c.id));
    expect(afterShare?.team).toMatchObject({ id: teamId, showPatient: true, allowExport: true, appliedSeq: 0 });
    expect(afterShare?.team?.key).toHaveLength(43);
    expect(afterShare?.team?.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(afterShare?.teamCharge?.chargedAt).toBeGreaterThan(0);
    const key = afterShare!.team!.key;
    expect(w.server.peek(teamId)!.case.bodyRev).toBe(1);
    expect(w.server.peek(teamId)!.blobs).toHaveLength(2);

    // --- the lead invites a colleague who owns the second phase -----------------------------------------------------------------------------
    const invite = await w.as(lead, () => lead.store.invite(c.id, { role: 'contributor', stageIds: ['p:1'] }));
    expect(invite.ready).toBe(true);
    const { inviteId, key: linkKey } = parseInvite(invite.url);
    expect(linkKey).toBe(key);

    // --- the colleague (no account yet at the teaser) keeps the invite, signs in, and it is accepted ------------------------------------------
    expect(stashInvite(inviteId, linkKey)).toBe(true);
    const joined = await w.as(col, () => acceptStashedInvite({ api: w.server.as(col.userId) }));
    expect(joined).toMatchObject({ kind: 'joined', teamCaseId: teamId, role: 'contributor', already: false });
    expect(localStorage.getItem(INVITE_STASH_KEY)).toBeNull();

    // --- the colleague reads the case -------------------------------------------------------------------------------------------------------
    const first = await w.as(col, () => col.store.open(teamId));
    expect(first.body.patient.name).toBe(NAME_MARKER);
    expect(first.lead.name).toBe('Dr. Lead');
    expect(first.photos).toHaveLength(2);
    expect(first.photos[0]!.thumb).toMatch(/^data:image\/jpeg;base64,/);
    expect(first.allowExport).toBe(true);
    const v0 = teamView(first.body, first.specialty, first.members, mergeJournals(first.journals), col.userId);
    expect(v0.viewerRole).toBe('contributor');
    expect(v0.canEdit('p:1')).toBe(true);
    expect(v0.canEdit('p:0')).toBe(false);
    const bytes = await w.as(col, async () => new TextDecoder().decode(await (await col.store.photo(teamId, first.photos[0]!.id)).arrayBuffer()));
    expect(bytes).toContain(PHOTO_MARKER);

    // --- the colleague works: a comment, a tick on THEIR stage, a tick on somebody else's stage, a suggestion, a picture -------------------------
    const sp = getSpecialty('endo');
    const chip1 = c.steps['1']![0]!.text;
    const chip0 = c.steps['0']![0]!.text;
    const newItem = 'Add the apex locator';
    const photoId = await w.as(col, async () => {
      w.server.advance(1000);
      await col.store.append(teamId, makeEntry(auth(col), { type: 'comment', stageId: 'p:1', text: COMMENT }, w.server.clock));
      w.server.advance(1000);
      await col.store.append(teamId, makeEntry(auth(col), { type: 'step_status', stageId: 'p:1', stepKey: chipKey(chip1), status: 'done' }, w.server.clock));
      w.server.advance(1000);
      await col.store.append(teamId, makeEntry(auth(col), { type: 'step_status', stageId: 'p:0', stepKey: chipKey(chip0), status: 'done' }, w.server.clock));
      w.server.advance(1000);
      await col.store.append(
        teamId,
        makeEntry(auth(col), { type: 'proposal', proposalId: 'prop00000001', target: { kind: 'stage_steps', stageId: 'p:1' }, change: { add: [newItem] }, reason: 'Needed for working length' }, w.server.clock),
      );
      w.server.advance(1000);
      await col.store.addPhoto(teamId, { stageId: 'p:1', stepKey: chipKey(chip1), role: 'after', file: new Blob([`JPEG-COLLEAGUE-${PHOTO_MARKER}`], { type: 'image/jpeg' }) });
      const now = await col.store.open(teamId);
      // The colleague sees their own tick at once (their stage), not the one on a stage that is not theirs.
      const v = teamView(now.body, now.specialty, now.members, mergeJournals(now.journals), col.userId);
      expect(v.stages['p:1']!.comments.map((x) => x.text)).toEqual([COMMENT]);
      expect(v.journey.stages.find((s) => s.id === 'p:1')!.steps[0]!.status).toBe('done');
      expect(v.journey.stages.find((s) => s.id === 'p:0')!.steps[0]!.status).toBe('planned');
      expect(v.proposals).toHaveLength(1);
      // Their picture shows at once (it is not in the shared copy yet).
      expect(now.photos).toHaveLength(3);
      return now.photos[2]!.id;
    });
    expect(photoId).toMatch(/^tp/);

    // --- the lead's engine absorbs and publishes --------------------------------------------------------------------------------------------
    const pass = await w.as(lead, () => syncNow(c.id, lead.deps));
    void pass;
    const afterPass = await w.as(lead, () => getCase(c.id));
    // The tick on the colleague's own stage is in the real case; the one on the lead's stage is not.
    expect(afterPass!.journey?.marks?.[`p:1|${chipKey(chip1)}`]?.s).toBe('done');
    expect(afterPass!.journey?.marks?.[`p:0|${chipKey(chip0)}`]).toBeUndefined();
    // The colleague's picture is a photo of the case now, linked under its step, with the deterministic id.
    const imported = await w.as(lead, () => db.photos.where('caseId').equals(c.id).filter((p) => p.id.startsWith('tp')).toArray());
    expect(imported).toHaveLength(1);
    expect(imported[0]!.id).toBe(photoId);
    expect(afterPass!.journey?.photos?.[`p:1|${chipKey(chip1)}`]).toEqual([{ id: photoId, r: 'a' }]);
    expect(afterPass!.team!.appliedSeq).toBeGreaterThan(0);
    expect(w.server.peek(teamId)!.case.bodyRev).toBe(2);

    // --- the lead sees the suggestion, accepts it, and the real case changes ---------------------------------------------------------------------
    const proposal = await w.as(lead, async () => {
      const open = await lead.store.open(teamId);
      const v = teamView(open.body, open.specialty, open.members, mergeJournals(open.journals), lead.userId);
      expect(v.openProposals).toBe(1);
      expect(v.stages['p:1']!.comments).toHaveLength(1);
      // The tick that was absorbed is not played twice (it is in the body already).
      expect(open.journals.flat().some((e) => e.type === 'step_status')).toBe(false);
      return v.proposals[0]!;
    });
    await w.as(lead, async () => {
      w.server.advance(1000);
      await lead.store.append(teamId, makeEntry(auth(lead), { type: 'proposal_decision', proposalId: proposal.proposalId, decision: 'accepted' }, w.server.clock));
      await lead.store.applyAccepted(teamId, proposal as ProposalView);
      await syncNow(c.id, lead.deps);
    });
    const accepted = await w.as(lead, () => getCase(c.id));
    expect(accepted!.steps['1']!.map((t) => t.text)).toContain(newItem);
    expect(w.server.peek(teamId)!.case.bodyRev).toBe(3);

    // --- both see it ------------------------------------------------------------------------------------------------------------------------
    const seen = await w.as(col, () => col.store.open(teamId));
    expect(seen.body.steps['1']!.map((t) => t.text)).toContain(newItem);
    const vSeen = teamView(seen.body, seen.specialty, seen.members, mergeJournals(seen.journals), col.userId);
    expect(vSeen.proposals[0]!.state).toBe('accepted');
    expect(vSeen.journey.stages.find((s) => s.id === 'p:1')!.steps[0]!.status).toBe('done');
    expect(seen.photos.map((p) => p.id)).toHaveLength(3);
    expect(seen.photos.find((p) => p.stepKey === chipKey(chip1))).toBeDefined();
    void sp;

    // --- the lead removes the colleague: their list loses the case and the device is wiped ---------------------------------------------------
    await w.as(lead, () => lead.store.revoke(c.id, col.userId));
    const list = await w.as(col, () => col.store.listShared());
    expect(list).toEqual([]);
    await w.as(col, async () => {
      expect(await db.teamCases.count()).toBe(0);
      expect(await db.teamPhotos.count()).toBe(0);
      expect(await db.teamOutbox.count()).toBe(0);
      expect(await db.kv.get(`team.key.${teamId}`)).toBeUndefined();
      await expect(col.store.open(teamId)).rejects.toMatchObject({ name: expect.stringMatching(/TeamLocked|TeamNotFound/) });
    });

    // --- privacy: nothing readable and no key ever went to the server -------------------------------------------------------------------------
    const all = [...lead.calls, ...col.calls];
    expect(all.length).toBeGreaterThan(15);
    for (const marker of [NAME_MARKER, PHOTO_MARKER, COMMENT, STEP_NOTE, newItem, 'Needed for working length', 'Dr. Colleague']) {
      expect(all.filter((x) => x.text.includes(marker)).map((x) => x.method), marker).toEqual([]);
    }
    for (const spelling of keySpellings(key)) {
      expect(all.filter((x) => x.text.includes(spelling) || x.hex.includes(spelling)).map((x) => x.method), spelling).toEqual([]);
    }
    // The case itself stays shared after a colleague is removed; only that colleague is out.
    expect(w.server.peek(teamId)!.members.filter((m) => m.removedAt === null)).toEqual([]);
  });

  it('the body on the server opens only with the case key and holds the patient only when the lead said so', async () => {
    const { c, teamId, key } = await w.as(lead, async () => {
      const { c } = await makeLeadCase();
      const { teamCaseId } = await lead.store.share(c.id, { showPatient: false, allowExport: false });
      return { c, teamId: teamCaseId, key: (await getCase(c.id))!.team!.key };
    });
    const ans = await w.server.as(lead.userId).getBody(teamId);
    expect(ans.status).toBe('ok');
    if (ans.status !== 'ok') return;
    const body = parseSharedBody(await openJson(ans.bytes, await importTeamKey(key)));
    expect(body?.showPatient).toBe(false);
    expect(JSON.stringify(body)).not.toContain(NAME_MARKER);
    expect(JSON.stringify(body)).not.toContain(c.patient.fileNo);
    // A wrong key opens nothing.
    const other = await webcrypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['decrypt']);
    await expect(openJson(ans.bytes, other as CryptoKey)).rejects.toBeDefined();
  });
});
