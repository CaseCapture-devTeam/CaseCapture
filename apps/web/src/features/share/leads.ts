import { SHARE_ASK_PHONE_RE, SHARE_ASK_QUESTION_MAX, type ShareAskDto } from '@casecapture/shared';
import { db } from '@/storage/db';
import { decryptBytes, encryptBytes, fromBase64Url, hasWebCrypto, importKey, toBase64Url } from './crypto';
import { allLocalShares } from './store';

/**
 * A VIEWER'S QUESTION (a lead, Pro). The viewer's browser locks the question, their WhatsApp number and their consent with a fresh random key, then locks that key with the dentist's ACCOUNT public key (the same lock
 * the dentist's own cases use), and sends only the locked text: `<342-character account box>.<the encrypted question>`. The server stores it as it comes and can read nothing; the dentist's device opens the box
 * with the account lock and shows the question with a "Reply on WhatsApp" button. The number never travels or rests anywhere readable.
 */

/** What a question holds once opened (inside the lock, never on the server). */
export interface LeadPayload {
  v: 1;
  q: string;
  phone: string;
  consent: true;
  /** ms since 1970 on the viewer's clock. */
  at: number;
}

export interface Lead extends LeadPayload {
  id: string;
  shareId: string;
  /** When the server received it (ms). */
  receivedAt: number;
  /** The case's name on this device, when this device made or knows the link ('' = unknown). */
  caseName: string;
}

/** Tidy a typed WhatsApp number to what the link needs: digits with an optional leading +; null when it cannot be a phone number. */
export function normalPhone(typed: string): string | null {
  const t = typed.trim();
  if (!SHARE_ASK_PHONE_RE.test(t)) return null;
  const plus = t.startsWith('+') ? '+' : '';
  const digits = t.replace(/[^0-9]/g, '');
  return digits.length >= 8 && digits.length <= 16 ? plus + digits : null;
}

/** The question as it will be sent, or null when it is empty or too long. */
export function cleanQuestion(typed: string): string | null {
  const t = typed.replace(/\s+/g, ' ').trim();
  return t.length > 0 && t.length <= SHARE_ASK_QUESTION_MAX ? t : null;
}

/**
 * Lock a question for the dentist's account public key (SPKI, base64url). Runs in the VIEWER'S browser. Throws on a missing Web Crypto or a key that is not valid (the page then says it could not be sent).
 * `boxBytes` is the account-box function (RSA-OAEP), handed in so the viewer's page loads it only when a question is sent.
 */
export async function lockQuestion(payload: LeadPayload, publicKey: string, boxBytes: (publicKey: string, bytes: Uint8Array) => Promise<string>): Promise<string> {
  if (!hasWebCrypto()) throw new Error('web_crypto_missing');
  const raw = new Uint8Array(32);
  crypto.getRandomValues(raw);
  const aes = await importKey(toBase64Url(raw));
  const sealed = await encryptBytes(new TextEncoder().encode(JSON.stringify(payload)), aes);
  const box = await boxBytes(publicKey, raw);
  raw.fill(0);
  return `${box}.${toBase64Url(sealed)}`;
}

/** The question a locked text holds, or null when this device cannot open it (no account lock here, a box for another lock, damaged). Never throws. `openBytes` opens an account box (see `openBoxBytes`). */
export async function openQuestion(box: string, openBytes: (box: string) => Promise<Uint8Array | null>): Promise<LeadPayload | null> {
  try {
    const dot = box.indexOf('.');
    if (dot < 0) return null;
    const key = await openBytes(box.slice(0, dot));
    if (!key || key.length !== 32) return null;
    const aes = await importKey(toBase64Url(key));
    const text = new TextDecoder().decode(await decryptBytes(fromBase64Url(box.slice(dot + 1)), aes));
    const v = JSON.parse(text) as Partial<LeadPayload>;
    if (v.v !== 1 || typeof v.q !== 'string' || typeof v.phone !== 'string' || v.consent !== true || typeof v.at !== 'number') return null;
    return { v: 1, q: v.q.slice(0, SHARE_ASK_QUESTION_MAX), phone: v.phone.slice(0, 30), consent: true, at: v.at };
  } catch {
    return null;
  }
}

/** The names of the cases whose links this device holds, by link id (so a question can say which case it is about). Never throws. */
async function caseNamesByShare(): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  try {
    const locals = await allLocalShares();
    const cases = await db.cases.bulkGet([...new Set(locals.map((l) => l.caseId))]);
    const byId = new Map(cases.filter((k): k is NonNullable<typeof k> => !!k).map((k) => [k.id, k.patient.name || k.casetype || '']));
    for (const l of locals) out.set(l.shareId, byId.get(l.caseId) ?? '');
  } catch {
    /* the names are only a help */
  }
  return out;
}

/** The dentist's questions, opened on this device (newest first). A question this device cannot open (no account lock here yet) is left out. Never throws. */
export async function openLeads(asks: readonly ShareAskDto[]): Promise<Lead[]> {
  if (asks.length === 0) return [];
  const { openBoxBytes } = await import('@/features/team/accountBox');
  const names = await caseNamesByShare();
  const out: Lead[] = [];
  for (const a of asks) {
    const p = await openQuestion(a.box, openBoxBytes);
    if (p) out.push({ ...p, id: a.id, shareId: a.shareId, receivedAt: a.createdAt, caseName: names.get(a.shareId) ?? '' });
  }
  return out;
}

/** The WhatsApp address that opens a chat with this number (digits only, no plus), or null. */
export function whatsappChatUrl(phone: string): string | null {
  const digits = phone.replace(/[^0-9]/g, '');
  return digits.length >= 8 && digits.length <= 16 ? `https://wa.me/${digits}` : null;
}
