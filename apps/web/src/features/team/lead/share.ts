import { TEAM_ERROR, TEAM_ERROR_FIELD, TEAM_TEASER_MAX } from '@casecapture/shared';
import { beginBusy } from '@/app/busy';
import { getSpecialty } from '@/app/stores';
import type { CaseRecord } from '@/domain/types';
import { isApiError } from '@/features/auth/api';
import { listPhotos } from '@/features/cases/repo';
import { selectablePhotos } from '@/features/patientPage/photos';
import { photoCategoriesFor, type Specialty } from '@/features/specialties/catalog';
import { generateKey, hasWebCrypto } from '@/features/share/crypto';
import { trackFeature } from '@/features/sync/caseEvents';
import { isGone, isOffline } from '../api';
import { nudgeTeam, wipeTeamCase } from '../cache';
import { sealJsonText } from '../crypto';
import type { ShareOptions } from '../store';
import { commitTeam, commitTeamCharge, currentCase } from './commit';
import { defaultDeps, resetTeamSync, syncCase, type EngineDeps } from './engine';
import { realImageTools, type ImageTools } from './publish';

export { commitTeam } from './commit';

/**
 * The lead shares a case, stops sharing it, or changes what colleagues may do. All of it goes through the lead's REAL case (`c.team`, `c.teamCharge`) and
 * the shared copy on the server; nothing readable about the case or the patient leaves the device.
 */

/** The answer of the charge step (the shape of `ensureTeamCharged` in `features/sync/onlineCharge.ts`). */
export type TeamChargeAttempt =
  | { ok: true; syncId: string; charge: { chargedAt: number; alreadyCharged: boolean; source?: string; freeTeamCasesLeft?: number } | null }
  | { ok: false; why: 'offline' }
  | { ok: false; why: 'no_allowance'; reason: 'trial_exhausted' | 'limit_reached' }
  | { ok: false; why: 'error'; code: string };

export type TeamChargeFn = (c: Pick<CaseRecord, 'id' | 'syncId' | 'team' | 'teamCharge'>, opts?: { force?: boolean }) => Promise<TeamChargeAttempt>;

/**
 * Sharing could not go ahead. `why`: 'offline' (the first share of a case needs the internet for a moment), 'pictures' (this device cannot open its pictures right now; the shared copy stays unpublished until it can), 'no_allowance' (nothing covers it: show the
 * recharge choice), 'limit' (the dentist has the most live shared cases), 'not_found' (the case is gone), 'elsewhere' (the case is already shared from another
 * device of this dentist and this device does not hold its key yet: sharing it again here would lock the colleagues out), 'error' (any other refusal; `code` says which).
 */
export class TeamShareError extends Error {
  readonly why: 'offline' | 'pictures' | 'no_allowance' | 'limit' | 'not_found' | 'elsewhere' | 'error';
  readonly reason?: 'trial_exhausted' | 'limit_reached';
  readonly code?: string;
  constructor(why: TeamShareError['why'], extra: { reason?: 'trial_exhausted' | 'limit_reached'; code?: string } = {}) {
    super(`team_share_${why}`);
    this.name = 'TeamShareError';
    this.why = why;
    if (extra.reason) this.reason = extra.reason;
    if (extra.code) this.code = extra.code;
  }
}

export interface ShareDeps extends EngineDeps {
  /**
   * The charge step: one case (or one of the dentist's free first shared cases), once per case. Default: `ensureTeamCharged` of
   * `features/sync/onlineCharge.ts`, imported when it is first needed. A test passes a fake.
   */
  charge?: TeamChargeFn;
  images?: ImageTools;
}

async function defaultCharge(): Promise<TeamChargeFn> {
  // Imported when first needed, so the charge code stays out of the first download.
  const m = await import('@/features/sync/onlineCharge');
  return m.ensureTeamCharged;
}

/** Pay for the share (once per case), keep the memory of it on the case and return the proof handle (the case's anonymous id). */
async function payForTeam(c: CaseRecord, deps: ShareDeps, opts: { force?: boolean } = {}): Promise<string> {
  const charge = deps.charge ?? (await defaultCharge());
  const attempt = await charge(c, opts);
  if (!attempt.ok) throw new TeamShareError(attempt.why, attempt.why === 'no_allowance' ? { reason: attempt.reason } : attempt.why === 'error' ? { code: attempt.code } : {});
  if (attempt.charge) await commitTeamCharge(c.id, { chargedAt: attempt.charge.chargedAt });
  return attempt.syncId;
}

/**
 * What the invitation page may show before the visitor signs up: the specialty, how many pictures there are and up to three tiny previews of pictures that
 * are not of a face. Sealed with the case key, so only somebody who holds the invite link can read it.
 */
export async function buildTeaser(c: CaseRecord, sp: Specialty, photos: Awaited<ReturnType<typeof listPhotos>>, key: CryptoKey, images: ImageTools = realImageTools): Promise<string> {
  const offered = selectablePhotos(c, photos);
  const face = new Set(photoCategoriesFor(sp).filter((x) => x.kind === 'face' || x.kind === 'profile').map((x) => x.id));
  const candidates = offered.filter((p) => !face.has(p.category)).slice(0, 3);
  const thumbs: string[] = [];
  for (const p of candidates) {
    const url = await images.tinyUrl(p.thumb).catch(() => '');
    if (url) thumbs.push(url);
  }
  for (;;) {
    const text = await sealJsonText({ v: 1, specialtyId: c.specialty, photoCount: offered.length, thumbs }, key);
    if (text.length <= TEAM_TEASER_MAX || !thumbs.length) return text;
    thumbs.pop();
  }
}

/**
 * Share a case: charge (once per case) -> make the team case -> keep the key on the case -> first publish.
 * The key is saved on the case RIGHT after the team case exists and BEFORE the first upload (the key on the case is the only copy: nothing may lose it).
 * A share that stopped half way (the first publish could not finish) stays on the case and is finished by the engine or by calling this again.
 */
export async function share(caseId: string, opts: ShareOptions, deps: ShareDeps = defaultDeps()): Promise<{ teamCaseId: string }> {
  if (!hasWebCrypto()) throw new Error('web_crypto_missing');
  const c = await currentCase(caseId);
  if (!c) throw new TeamShareError('not_found');
  const finish = async (teamCaseId: string): Promise<{ teamCaseId: string }> => {
    const result = await syncCase(caseId, deps);
    if (result.state === 'waiting') throw new TeamShareError(result.why === 'pictures' ? 'pictures' : 'offline');
    if (result.state === 'error') throw new TeamShareError('error', { code: 'publish_failed' });
    return { teamCaseId };
  };
  // Already shared (a second tap, or a share that stopped half way): carry on from where it is.
  if (c.team) {
    if (c.team.showPatient !== opts.showPatient || c.team.allowExport !== opts.allowExport) await setOptions(caseId, opts, deps);
    return finish(c.team.id);
  }

  const endBusy = beginBusy('teamShare');
  try {
    let proof = await payForTeam(c, deps);
    const sp = getSpecialty(c.specialty);
    const photos = await listPhotos(c.id);
    const { key, keyB64 } = await generateKey();
    const teaser = await buildTeaser(c, sp, photos, key, deps.images);

    let teamCaseId: string;
    let adopted = false;
    const create = () => deps.api.create({ chargeFor: proof, teaser, allowExport: opts.allowExport });
    try {
      teamCaseId = (await create()).id;
    } catch (e) {
      if (!isApiError(e)) throw new TeamShareError('offline');
      if (e.code === TEAM_ERROR.caseUnpaid) {
        // The server has no charge for this case although this device thought there was one (an account restored, a charge that never reached it): ask again, once.
        proof = await payForTeam(c, deps, { force: true });
        try {
          teamCaseId = (await create()).id;
        } catch (e2) {
          throw e2 instanceof TeamShareError ? e2 : new TeamShareError(isOffline(e2) ? 'offline' : 'error', { code: isApiError(e2) ? e2.code : undefined });
        }
      } else if (e.code === TEAM_ERROR.caseExists && e.fields[TEAM_ERROR_FIELD.existingId]) {
        // A team case already exists for this case. It may only be taken over (with this device's NEW key) when nobody can hold its old key: nothing was
        // ever published and no colleague joined (a share that stopped before it could keep its id). A team case that is in use was shared from another
        // device of this dentist: publishing under a new key here would lock every colleague out, so this device waits for the case (and its key) to
        // arrive through the dentist's own backup instead.
        const existing = e.fields[TEAM_ERROR_FIELD.existingId]!;
        let unused = false;
        try {
          const got = await deps.api.open(existing, 0);
          unused = got.case.bodyRev === 0 && got.members.every((m) => m.role === 'lead');
        } catch (e3) {
          throw new TeamShareError(isOffline(e3) ? 'offline' : 'error', { code: isApiError(e3) ? e3.code : undefined });
        }
        if (!unused) throw new TeamShareError('elsewhere');
        teamCaseId = existing;
        adopted = true;
      } else if (e.code === TEAM_ERROR.caseLimit) {
        throw new TeamShareError('limit');
      } else if (isOffline(e)) {
        throw new TeamShareError('offline');
      } else {
        throw new TeamShareError('error', { code: e.code });
      }
    }

    const now = deps.now();
    await commitTeam(c.id, { id: teamCaseId, key: keyB64, showPatient: opts.showPatient, allowExport: opts.allowExport, sharedAt: now, publishedAt: 0, hash: '', appliedSeq: 0 });
    // A team case that was taken over was made with another key: its teaser and its export switch are this device's now.
    if (adopted) await deps.api.patch(teamCaseId, { teaser, allowExport: opts.allowExport }).catch(() => undefined);
    const out = await finish(teamCaseId);
    void trackFeature('team_share', c.specialty);
    return out;
  } finally {
    endBusy();
  }
}

/**
 * Stop sharing and take the team case off the server (its pictures and entries go with it). Throws when the server cannot be reached: the share then
 * stays as it was and nothing is lost. The memory that the case was paid for stays on the case, so sharing it again is free.
 */
export async function stop(caseId: string, deps: ShareDeps = defaultDeps()): Promise<void> {
  const c = await currentCase(caseId);
  if (!c?.team) return;
  const id = c.team.id;
  try {
    await deps.api.remove(id);
  } catch (e) {
    if (!isGone(e)) throw e;
  }
  await commitTeam(c.id, undefined);
  await wipeTeamCase(id);
  resetTeamSync();
  nudgeTeam();
  void trackFeature('team_stop', c.specialty);
}

/**
 * Take a team case off the server when the case behind it is deleted for good (best effort, never blocks the deletion; does not touch the case). Only the
 * id is needed to stop it, never the key.
 */
export async function stopQuietly(team: { id: string }, api: ShareDeps['api'] = defaultDeps().api): Promise<void> {
  try {
    await api.remove(team.id);
  } catch {
    /* offline or signed out: the shared copy ends by itself after 180 quiet days */
  }
  await wipeTeamCase(team.id).catch(() => undefined);
}

/**
 * Change what colleagues may do (`allowExport`) or see (`showPatient`: the patient's name and details in the shared copy). Throws when the server cannot
 * be reached (nothing changes). Switching the patient's details off republishes at once, so they leave the shared copy.
 */
export async function setOptions(caseId: string, opts: Partial<ShareOptions>, deps: ShareDeps = defaultDeps()): Promise<void> {
  const c = await currentCase(caseId);
  if (!c?.team) return;
  const team = c.team;
  if (opts.allowExport !== undefined && opts.allowExport !== team.allowExport) {
    try {
      await deps.api.patch(team.id, { allowExport: opts.allowExport });
    } catch (e) {
      if (isGone(e)) {
        await commitTeam(c.id, undefined);
        await wipeTeamCase(team.id);
        nudgeTeam();
      }
      throw e;
    }
  }
  const next = { ...team, ...(opts.allowExport !== undefined ? { allowExport: opts.allowExport } : {}), ...(opts.showPatient !== undefined ? { showPatient: opts.showPatient } : {}) };
  await commitTeam(c.id, next);
  if (opts.showPatient !== undefined && opts.showPatient !== team.showPatient) await syncCase(c.id, deps);
}
