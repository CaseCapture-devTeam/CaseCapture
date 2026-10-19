import { TEAM_LINK_ERROR, type TeamLinkDto } from '@casecapture/shared';
import { publicOrigin } from '@/app/publicAddress';
import { isApiError } from '@/features/auth/api';
import { db } from '@/storage/db';
import { boxBytes, openBoxBytes } from '../accountBox';
import { teamLinkRow } from '../keys';
import { linkLeadApi, type LinkLeadApi } from './api';
import { linkAddress, newEditToken, newLinkId, parseSecretsBytes, pinProof, secretsBytes, tokenHash } from './crypto';

/**
 * The dentist's side of the LINK FOR ANOTHER APP (see packages/shared/src/teamLink.ts): make the link of a shared case, show it again (on any of the dentist's devices), stop it.
 *
 * The secrets (the case key, the edit token and the PIN) are kept in two places that only the dentist can read: this device (`team.link.<teamCaseId>` in the per-user storage, device
 * only like every `team.` row) and, locked for the dentist's ACCOUNT, on the server (`link_box`), so another signed-in device of theirs shows the same link and PIN. The server holds
 * only a hash of the token and a keyed hash of the PIN's proof. Nothing here logs a secret.
 */

export interface LinkSecrets {
  linkId: string;
  caseKey: string;
  token: string;
  pin: string;
}

interface Row extends LinkSecrets {
  at: number;
}

const isRow = (v: unknown): v is Row =>
  !!v && typeof v === 'object' && typeof (v as Row).linkId === 'string' && typeof (v as Row).caseKey === 'string' && typeof (v as Row).token === 'string' && typeof (v as Row).pin === 'string';

/** What this device keeps for the case's link, or null. */
export async function readLocalSecrets(teamCaseId: string): Promise<LinkSecrets | null> {
  try {
    const row = (await db.kv.get(teamLinkRow(teamCaseId)))?.value;
    return isRow(row) ? { linkId: row.linkId, caseKey: row.caseKey, token: row.token, pin: row.pin } : null;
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
export const addressOf = (s: LinkSecrets, origin: string = publicOrigin()): string => linkAddress(origin, s.linkId, s.caseKey, s.token);

/**
 * Make the case's link with a PIN the dentist chose. The older link of the case stops in the same step on the server. Throws the API's errors (offline, the case is not shared...).
 * A link id that is taken is made again (up to three times).
 */
export async function createAppLink(args: { teamCaseId: string; caseKey: string; pin: string; api?: LinkLeadApi; lock?: (secrets: Uint8Array) => Promise<string | null> }): Promise<{ secrets: LinkSecrets; dto: TeamLinkDto }> {
  const api = args.api ?? linkLeadApi;
  const lock = args.lock ?? boxBytes;
  for (let attempt = 0; ; attempt++) {
    const secrets: LinkSecrets = { linkId: newLinkId(), caseKey: args.caseKey, token: newEditToken(), pin: args.pin };
    const box = await lock(secretsBytes(secrets.caseKey, secrets.token, secrets.pin));
    try {
      const dto = await api.make(args.teamCaseId, {
        linkId: secrets.linkId,
        tokenHash: await tokenHash(secrets.token),
        pinProof: await pinProof(secrets.token, secrets.pin, secrets.linkId),
        ...(box ? { linkBox: box } : {}),
      });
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
