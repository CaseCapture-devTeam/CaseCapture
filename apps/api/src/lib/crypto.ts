import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from 'node:crypto';
import type { Config } from '../config.js';

/** A 32-byte key derived (HKDF-SHA256) from ACCESS_TOKEN_SECRET for one purpose, so keys never get reused across uses. */
function deriveKey(config: Config, purpose: string): Buffer {
  return Buffer.from(hkdfSync('sha256', config.ACCESS_TOKEN_SECRET, 'casecapture-v1', purpose, 32));
}

/** AES-256-GCM. Output: base64url(iv[12] | authTag[16] | ciphertext). */
export function encryptSecret(config: Config, purpose: string, plaintext: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', deriveKey(config, purpose), iv);
  const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ct]).toString('base64url');
}

export function decryptSecret(config: Config, purpose: string, encoded: string): string {
  const raw = Buffer.from(encoded, 'base64url');
  const decipher = createDecipheriv('aes-256-gcm', deriveKey(config, purpose), raw.subarray(0, 12));
  decipher.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
}

/** A keyed hash (HMAC-SHA256) for values we want to compare but never store in the clear, e.g. unknown login identifiers. */
export function keyedHash(config: Config, purpose: string, value: string): string {
  return createHmac('sha256', deriveKey(config, purpose)).update(value.trim().toLowerCase()).digest('hex');
}
