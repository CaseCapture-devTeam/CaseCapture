import { hash, verify } from '@node-rs/argon2';

// @node-rs/argon2's `Algorithm` is a `declare const enum`, which isolatedModules
// forbids importing directly. Argon2id = 2 (its default/recommended algorithm).
const ARGON2ID = 2;
const OPTIONS = { algorithm: ARGON2ID };

export function hashPassword(password: string): Promise<string> {
  return hash(password, OPTIONS);
}

export function verifyPassword(hashValue: string, password: string): Promise<boolean> {
  return verify(hashValue, password, OPTIONS);
}

let dummyHashPromise: Promise<string> | undefined;

/**
 * A valid-looking Argon2id hash with no matching password, computed once and
 * cached. Login verifies against this when no user is found, so an
 * unknown-identifier attempt takes the same time as a wrong-password one and
 * an attacker cannot use response timing to enumerate accounts.
 */
export function getDummyHash(): Promise<string> {
  if (!dummyHashPromise) {
    dummyHashPromise = hashPassword('dummy-password-not-a-real-account');
  }
  return dummyHashPromise;
}
