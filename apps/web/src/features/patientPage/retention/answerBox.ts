import { TEAM_BOX_CHARS, patientAnswerSchema, type PatientAnswer } from '@casecapture/shared';
import { fromBase64Url, toBase64Url } from '@/features/share/crypto';

/**
 * THE LOCKED ANSWER. A patient's phone makes `{kind, value, ref?, note?, at}`, locks it for the dentist's ACCOUNT public key and posts only the lock; our server stores it and can never open it.
 *
 * The lock is a hybrid box (an RSA-OAEP box holds at most 190 bytes, a private note is longer): the phone makes a random AES-256-GCM key, locks THAT with the dentist's account public key
 * (the same box shape as a page key: exactly {@link TEAM_BOX_CHARS} characters), seals the answer text with it, and sends `<box>.<iv + ciphertext, base64url>`. Only a device that holds the account
 * lock can open the box, take the AES key out and read the answer. The shape is also what the server checks (`PATIENT_ANSWER_BOX_RE` in packages/shared).
 */

const AES = { name: 'AES-GCM', length: 256 } as const;
const IV_BYTES = 12;
const te = new TextEncoder();
const td = new TextDecoder();

/** Lock an answer for the dentist (`ownerPublicKey`: the account's SPKI, base64url). Throws when the key or the answer is not valid or Web Crypto is missing. Runs on the PATIENT's phone. */
export async function sealAnswer(ownerPublicKey: string, answer: PatientAnswer): Promise<string> {
  const valid = patientAnswerSchema.parse(answer);
  const subtle = globalThis.crypto.subtle;
  const aes = await subtle.generateKey(AES, true, ['encrypt']);
  const raw = new Uint8Array(await subtle.exportKey('raw', aes));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const sealed = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv }, aes, te.encode(JSON.stringify(valid))));
  const body = new Uint8Array(IV_BYTES + sealed.length);
  body.set(iv, 0);
  body.set(sealed, IV_BYTES);
  const { boxBytesFor } = await import('@/features/team/device');
  const box = await boxBytesFor(ownerPublicKey, raw);
  return `${box}.${toBase64Url(body)}`;
}

/** The answer a locked answer holds, or null when this device cannot open it (no account lock here, a lock for another account, a damaged box). Never throws. Runs on the DENTIST's device. */
export async function openAnswer(locked: string): Promise<PatientAnswer | null> {
  try {
    if (typeof locked !== 'string') return null;
    const dot = locked.indexOf('.');
    if (dot !== TEAM_BOX_CHARS) return null;
    const { openBoxBytes } = await import('@/features/team/accountBox');
    const raw = await openBoxBytes(locked.slice(0, dot));
    if (!raw || raw.length !== 32) return null;
    const body = fromBase64Url(locked.slice(dot + 1));
    if (body.length <= IV_BYTES + 16) return null;
    const subtle = globalThis.crypto.subtle;
    const key = await subtle.importKey('raw', raw as BufferSource, AES, false, ['decrypt']);
    const plain = new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: body.slice(0, IV_BYTES) as BufferSource }, key, body.slice(IV_BYTES) as BufferSource));
    const parsed = patientAnswerSchema.safeParse(JSON.parse(td.decode(plain)));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
