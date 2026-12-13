import { Blob as NodeBlob } from 'node:buffer';
import { useSession } from '@/features/auth/session';
import { db, openUserDb } from '@/storage/db';
import type { CaseRecord } from '@/domain/types';
import { acceptStashedInvite } from './invite/acceptCore';
import { stashInvite } from './keys';
import { syncNow } from './lead/engine';
import { World, makeLeadCase, type Person } from './teamHarness';
import { setTeams } from './testKit';
import { setTeamStore } from './useTeam';

/** Helpers for the team SCREEN tests: real stores over the in-memory server, so a screen is tried against the same engine the app runs. Never imported by the app. */

export function signInAs(p: Person, online = true): void {
  useSession.setState({ status: 'signedIn', user: { id: p.userId, name: p.name } as never, online });
  setTeams(true);
  // `setTeams` names its own viewer: this person is the one signed in.
  useSession.setState({ user: { id: p.userId, name: p.name } as never, online });
  setTeamStore(p.store);
}

/** A lead with a saved case (two pictures), signed in, on their own device. */
export async function leadWorld(prepare?: (c: CaseRecord) => void): Promise<{ w: World; lead: Person; c: CaseRecord }> {
  const w = new World();
  const lead = w.person('Dr. Lead', 'endo');
  await openUserDb(lead.dbId);
  const { c, photos } = await makeLeadCase(prepare);
  // jsdom's Blob does not survive a round trip through the fake database; Node's own does.
  await db.photos.bulkPut(photos.map((p, i) => ({ ...p, blob: new NodeBlob([`JPEG-PHOTOBYTESMARKER-${i}`], { type: 'image/jpeg' }) as unknown as Blob, thumb: new NodeBlob([`THUMB-${i}`], { type: 'image/jpeg' }) as unknown as Blob })));
  signInAs(lead);
  return { w, lead, c };
}

/**
 * A lead who shared the case, and a colleague who joined it with the given role (and stages). Ends signed in as `as` (default: the lead), on their device.
 */
export async function sharedWorld(opts: { role?: 'contributor' | 'viewer'; stageIds?: string[]; charts?: boolean; showPatient?: boolean; allowExport?: boolean; as?: 'lead' | 'member'; prepare?: (c: CaseRecord) => void } = {}) {
  const { w, lead, c } = await leadWorld(opts.prepare);
  const col = w.person('Dr. Colleague', 'perio');
  const shared = await w.as(lead, async () => {
    const { teamCaseId } = await lead.store.share(c.id, { showPatient: opts.showPatient ?? false, allowExport: opts.allowExport ?? true });
    const invite = await lead.store.invite(c.id, { role: opts.role ?? 'contributor', stageIds: opts.stageIds ?? [], ...(opts.charts ? { charts: true } : {}) });
    return { teamCaseId, invite };
  });
  const inviteId = shared.invite.inviteId;
  const key = shared.invite.url.split('#k=')[1]!;
  stashInvite(inviteId, key);
  await w.as(col, () => acceptStashedInvite({ api: w.server.as(col.userId) }));
  const who = opts.as === 'member' ? col : lead;
  await openUserDb(who.dbId);
  signInAs(who);
  return { w, lead, col, c, teamCaseId: shared.teamCaseId, invite: shared.invite, key, syncLead: () => w.as(lead, () => syncNow(c.id, lead.deps)) };
}
