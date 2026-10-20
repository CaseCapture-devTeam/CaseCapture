import { TEAM_LINK_ERROR, type TeamLinkDto } from '@casecapture/shared';
import { publicOrigin } from '@/app/publicAddress';
import { isApiError } from '@/features/auth/api';
import { db } from '@/storage/db';
import { boxBytes, openBoxBytes } from '../accountBox';
import { isTeamKeyText, teamKeyText, teamLinkRow } from '../keys';
import { linkLeadApi, type LinkApi, type LinkLeadApi } from './api';
import { linkAddress, newLinkId, parseSecretsBytes, secretsBytes } from './crypto';

/**
 * The dentist's side of the LINK FOR ANOTHER APP (see packages/shared/src/teamLink.ts): make the link of a shared case, show it again (on any of the dentist's devices), stop it.
 *
 * VERSION 2: the link opens only on devices signed in to this account, so it has no PIN and no edit token. The one secret (the case key) is kept in two places that only the dentist can
 * read: this device (`team.link.<teamCaseId>` in the per-user storage, device only like every `team.` row) and, locked for the dentist's ACCOUNT, on the server (`link_box`), so another
 * signed-in device of theirs shows the same link. The server holds neither the key nor anything about the patient. Nothing here logs a secret.
 */

export interface LinkSecrets {
  linkId: string;
  caseKey: string;
}

interface Row extends LinkSecrets {
  at: number;
}

const isRow = (v: unknown): v is Row =>
  !!v && typeof v === 'object' && typeof (v as Row).linkId === 'string' && typeof (v as Row).caseKey === 'string';

/** What this device keeps for the case's link, or null. */
export async function readLocalSecrets(teamCaseId: string): Promise<LinkSecrets | null> {
  try {
    const row = (await db.kv.get(teamLinkRow(teamCaseId)))?.value;
    return isRow(row) ? { linkId: row.linkId, caseKey: row.caseKey } : null;
  } catch {
    return null;
  }
}

async function keepLocal(teamCaseId: string, s: LinkSecrets): Promise<void> {
  try {
    await db.kv.put({ key: teamLinkRow(teamCaseId), value: { ...s, at: Date.now() } satisfies Row });
  } catch {
    /* the locked copy on the server is the other copy */
  }
}

async function dropLocal(teamCaseId: string): Promise<void> {
  try {
    await db.kv.delete(teamLinkRow(teamCaseId));
  } catch {
    /* nothing kept */
  }
}

/** The address to give out. */
export const addressOf = (s: LinkSecrets, teamCaseId?: string, origin: string = publicOrigin()): string => linkAddress(origin, s.linkId, s.caseKey, teamCaseId);

/**
 * Make the case's link. The older link of the case stops in the same step on the server. Throws the API's errors (offline, the case is not shared...).
 * A link id that is taken is made again (up to three times).
 */
export async function createAppLink(args: { teamCaseId: string; caseKey: string; api?: LinkLeadApi; lock?: (secrets: Uint8Array) => Promise<string | null> }): Promise<{ secrets: LinkSecrets; dto: TeamLinkDto }> {
  const api = args.api ?? linkLeadApi;
  const lock = args.lock ?? boxBytes;
  for (let attempt = 0; ; attempt++) {
    const secrets: LinkSecrets = { linkId: newLinkId(), caseKey: args.caseKey };
    const box = await lock(secretsBytes(secrets.caseKey));
    try {
      const dto = await api.make(args.teamCaseId, { linkId: secrets.linkId, ...(box ? { linkBox: box } : {}) });
      await keepLocal(args.teamCaseId, secrets);
      return { secrets, dto };
    } catch (e) {
      if (isApiError(e) && e.code === TEAM_LINK_ERROR.idTaken && attempt < 2) continue;
      throw e;
    }
  }
}

export type LinkState =
  /** The case has no link. */
  | { state: 'none' }
  /** The link is alive and this device can show it (`dto` is null when the server could not be asked). */
  | { state: 'ready'; dto: TeamLinkDto | null; secrets: LinkSecrets }
  /** The link is alive, made on another device, and this device cannot open its locked copy (no account lock here yet, or the link was made without one). `canUnlock` = the server holds a locked copy. */
  | { state: 'elsewhere'; dto: TeamLinkDto; canUnlock: boolean };

/**
 * What the case's link is, as this device can show it. Asks the server (the truth about whether a link is alive and locked); when the server cannot be reached, the copy this device
 * holds is shown. A local copy of a link the server no longer knows is dropped. Never throws for being offline.
 */
export async function resolveAppLink(teamCaseId: string, api: LinkLeadApi = linkLeadApi): Promise<LinkState> {
  const local = await readLocalSecrets(teamCaseId);
  let dto: TeamLinkDto | null;
  try {
    dto = await api.read(teamCaseId);
  } catch (e) {
    if (isApiError(e) && (e.status === 404 || e.code === 'team_case_gone')) {
      await dropLocal(teamCaseId);
      return { state: 'none' };
    }
    return local ? { state: 'ready', dto: null, secrets: local } : { state: 'none' };
  }
  if (!dto) {
    if (local) await dropLocal(teamCaseId);
    return { state: 'none' };
  }
  if (local && local.linkId === dto.id) return { state: 'ready', dto, secrets: local };
  const bytes = dto.linkBox ? await openBoxBytes(dto.linkBox) : null;
  const opened = bytes ? parseSecretsBytes(bytes) : null;
  if (opened) {
    const secrets: LinkSecrets = { linkId: dto.id, ...opened };
    await keepLocal(teamCaseId, secrets);
    return { state: 'ready', dto, secrets };
  }
  return { state: 'elsewhere', dto, canUnlock: !!dto.linkBox };
}

/** Stop the case's link (it dies at once for everybody who has it) and forget the secrets here. Throws when the server cannot be reached: nothing changes then. */
export async function stopAppLink(teamCaseId: string, api: LinkLeadApi = linkLeadApi): Promise<void> {
  await api.stop(teamCaseId);
  await dropLocal(teamCaseId);
}

/**
 * FINDING THE KEY AGAIN. A link carries the case key after its `#`, but another company's system may drop or damage that part. The key is also kept, locked for the dentist's ACCOUNT, so the owner's
 * device can find it without the address: first what this device itself keeps (the link's secrets made here, or the case it leads), then the link's locked copy on the server, opened with the account
 * lock. Only a device signed in to the owner's account that holds the account lock gets a key; any other gets `caseKey: null` (and the page says so in plain words).
 *
 * The shared case's id comes from the address (`?c=`) or, when that is lost too, from the link itself (the server tells the case of a link to its owner). Throws the API's errors (a 404 when the
 * account is not the link's owner, offline...), so the page can show the right state. Nothing here logs, and the key is returned to the caller only.
 */
export async function recoverLinkKey(a: {
  linkId: string;
  teamCaseId: string | null;
  api: Pick<LinkApi, 'open'>;
  lead?: LinkLeadApi;
  openBox?: (box: string) => Promise<Uint8Array | null>;
}): Promise<{ caseKey: string | null; teamCaseId: string | null }> {
  let teamCaseId = a.teamCaseId;
  // Asking for the case is also how the server checks that this account owns the link: a stranger gets its one 404 here, whatever else follows.
  const opened = await a.api.open(teamCaseId ?? a.linkId, 0);
  teamCaseId = opened.case.id;

  const local = await readLocalSecrets(teamCaseId);
  if (local && local.linkId === a.linkId && isTeamKeyText(local.caseKey)) return { caseKey: local.caseKey, teamCaseId };
  const led = await teamKeyText(teamCaseId).catch(() => null);
  if (led) return { caseKey: led, teamCaseId };

  try {
    const dto = await (a.lead ?? linkLeadApi).read(teamCaseId);
    if (dto && dto.id === a.linkId && dto.linkBox) {
      const bytes = await (a.openBox ?? openBoxBytes)(dto.linkBox);
      const parsed = bytes ? parseSecretsBytes(bytes) : null;
      if (parsed) return { caseKey: parsed.caseKey, teamCaseId };
    }
  } catch (e) {
    // no connection is the page's to report; anything else (the case is gone, the account has no right) only means there is no key to find here
    if (isApiError(e) && (e.status === 0 || e.code === 'offline' || e.status >= 500)) throw e;
  }
  return { caseKey: null, teamCaseId };
}
