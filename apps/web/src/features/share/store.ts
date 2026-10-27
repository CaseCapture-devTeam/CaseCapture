import { SHARE_ID_RE } from '@casecapture/shared';
import { db } from '@/storage/db';
import type { ShareScope } from './build';

/**
 * The links this device made, kept per case in the per-user `kv` table under `share.links.<caseId>` as `{ shares: ShareLocal[] }`.
 *
 * The KEY of each link is kept here (it is the only copy: the server never has it), so the dentist can see and copy a link again later
 * and revoke it. The "share." start is on purpose: `isDeviceOnlyKey` (storage/backup.ts) keeps these rows out of every backup file and out of
 * the Google Drive library, because a key in a backup would open the patient's page for whoever finds the backup. The rows are thrown away
 * when the dentist signs out and when the case is deleted for good.
 */

export const SHARE_PREFIX = 'share.links.';
/** The cases this dentist FOLLOWS keep their link key under this start (see follow.ts): device only, and thrown away at sign-out like the links above. */
export const FOLLOW_PREFIX = 'share.follow.';

export interface ShareLocal {
  /** The server's id for the link (16 url-safe characters). */
  shareId: string;
  caseId: string;
  /** The AES key, 43 characters of base64url. Device only. */
  key: string;
  hidePatient: boolean;
  scope: ShareScope;
  /** When the link was made, and when the server said it dies (ms since 1970). The first open may bring the end earlier; the server decides. */
  createdAt: number;
  diesAt: number;
  /** When the page on the server was last made or replaced from this case (ms, this device's clock). The case is "ahead" of its shared copy while its own `updatedAt` is newer. Links kept before this existed have none: their creation time stands in. */
  sharedAt?: number;
  /**
   * A fingerprint of what the case held (its content and its pictures' list, without times and bookkeeping) when the page on the server was last made or replaced: the automatic update
   * (features/pages) sends the page again only when the case's fingerprint moved. Links made before it existed have none (their `sharedAt` stands in once).
   */
  sharedSig?: string;
  /** The dentist said the patient agreed to the face photos on this page (when the link was made, or at an update): the automatic update may then send the page again with face photos. Never set otherwise. */
  faceOk?: true;
  /** The link asks for a password (Pro): its address is given WITHOUT the key part, the viewer types the password. Kept so an offline device still copies the right address. */
  pw?: true;
  /** The page on the server carries the dentist's identity card (a Pro link: logo, name, specialty, city, the Pro chip). A link made before the card existed has none: a Pro dentist is offered the update (and the automatic update does it once). */
  card?: true;
}

interface Row {
  shares: ShareLocal[];
}

const keyOf = (caseId: string) => SHARE_PREFIX + caseId;

function valid(x: unknown): x is ShareLocal {
  if (!x || typeof x !== 'object') return false;
  const s = x as Partial<ShareLocal>;
  return (
    typeof s.shareId === 'string' &&
    SHARE_ID_RE.test(s.shareId) &&
    typeof s.caseId === 'string' &&
    typeof s.key === 'string' &&
    s.key.length > 0 &&
    typeof s.hidePatient === 'boolean' &&
    (s.scope === 'highlights' || s.scope === 'full') &&
    typeof s.createdAt === 'number' &&
    typeof s.diesAt === 'number'
  );
}

function parse(value: unknown): ShareLocal[] {
  const shares = (value as Row | undefined)?.shares;
  return Array.isArray(shares) ? shares.filter(valid) : [];
}

/** Changes to the rows run one after the other (two links made at the same moment must not overwrite each other). */
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(run: () => Promise<T>): Promise<T> {
  const next = queue.then(run, run);
  queue = next.catch(() => undefined);
  return next;
}

async function write(caseId: string, shares: ShareLocal[]): Promise<void> {
  if (shares.length) await db.kv.put({ key: keyOf(caseId), value: { shares } satisfies Row });
  else await db.kv.delete(keyOf(caseId));
}

/** Remember a link just made. Throws when the device cannot store it (the caller should then say so: the dentist would otherwise lose the key). */
export function rememberShare(share: ShareLocal): Promise<void> {
  return serial(async () => {
    const rest = parse((await db.kv.get(keyOf(share.caseId)))?.value).filter((s) => s.shareId !== share.shareId);
    await write(share.caseId, [share, ...rest]);
  });
}

/** The links of one case, newest first. Never throws (an unreadable row is an empty list). */
export async function loadShares(caseId: string): Promise<ShareLocal[]> {
  try {
    return parse((await db.kv.get(keyOf(caseId)))?.value).sort((a, b) => b.createdAt - a.createdAt);
  } catch (e) {
    console.warn('loadShares failed', e);
    return [];
  }
}

export function forgetShare(caseId: string, shareId: string): Promise<void> {
  return serial(async () => {
    const all = parse((await db.kv.get(keyOf(caseId)))?.value);
    const rest = all.filter((s) => s.shareId !== shareId);
    if (rest.length !== all.length) await write(caseId, rest);
  });
}

/** Every link of every case on this device, newest first. Never throws. */
export async function allLocalShares(): Promise<ShareLocal[]> {
  try {
    const rows = await db.kv.where('key').startsWith(SHARE_PREFIX).toArray();
    return rows.flatMap((r) => parse(r.value)).sort((a, b) => b.createdAt - a.createdAt);
  } catch (e) {
    console.warn('allLocalShares failed', e);
    return [];
  }
}

/** The address to send: the app's origin, `/s/<id>`, and the key after `#` (a browser never sends the part after `#` to a server). */
export const shareUrl = (origin: string, id: string, key: string): string => `${origin.replace(/\/+$/, '')}/s/${id}#${key}`;

/**
 * The address to send for a link, as the dentist's card shows and copies it. A Pro link with a readable name is `/dr/<handle>/<name>`; every other link is `/s/<id>`. The key follows after `#`, unless the link asks
 * for a password: then the address has NO key part (the password opens it).
 */
export function shareUrlFor(origin: string, link: { shareId: string; key: string; pw?: boolean }, dto: { slug?: string | null; handle?: string | null; hasPassword?: boolean } | null): string {
  const base = origin.replace(/\/+$/, '');
  const named = dto?.slug && dto.handle ? `${base}/dr/${dto.handle}/${dto.slug}` : `${base}/s/${link.shareId}`;
  const locked = dto ? dto.hasPassword === true : link.pw === true;
  return locked ? named : `${named}#${link.key}`;
}

/** Forget every link on this device (sign-out, wiping the device). The links themselves stay alive on the server until they expire. */
export async function dropAllShares(): Promise<void> {
  try {
    await queue;
    await db.kv.where('key').startsWith(SHARE_PREFIX).delete();
    await db.kv.where('key').startsWith(FOLLOW_PREFIX).delete();
  } catch {
    /* nothing to drop */
  }
}
