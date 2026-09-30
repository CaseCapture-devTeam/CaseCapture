import { argon2id, argon2Verify } from 'argon2-wasm-edge';

/**
 * Argon2id in WebAssembly (runs on Node and on Cloudflare Workers; on Workers `setWASMModules` is called once in
 * `worker.ts`). Hashes are standard PHC strings ("$argon2id$v=19$m=19456,t=2,p=1$salt$hash"), so hashes made earlier by the
 * native library verify unchanged. Parameters are the OWASP minimum for Argon2id: 19 MiB memory, 2 passes, 1 lane.
 */
const PARAMS = { parallelism: 1, iterations: 2, memorySize: 19_456, hashLength: 32, outputType: 'encoded' } as const;

export function hashPassword(password: string): Promise<string> {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  return argon2id({ ...PARAMS, password, salt });
}

export async function verifyPassword(hashValue: string, password: string): Promise<boolean> {
  try {
    return await argon2Verify({ password, hash: hashValue });
  } catch {
    // A malformed stored hash counts as "wrong password", like the native library did.
    return false;
  }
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
