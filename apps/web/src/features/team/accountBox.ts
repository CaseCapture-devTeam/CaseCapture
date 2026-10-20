/**
 * The dentist's ACCOUNT box: a small secret (a page key, a share-link key) locked so that only a device holding the account lock can open it. The server stores the box and can never open
 * it. Used by patient pages and share links, so one case has one link on every device. Both functions never throw and never log what they handle.
 * (The two engines are imported when first needed, so a screen that never makes a box does not load them.)
 */

/** The secret locked for the dentist's ACCOUNT (an RSA-OAEP box only a device holding the account lock can open), or null when this device has no account lock / no RSA. Never throws; the secret itself is never sent. */
export async function boxOf(secret: string): Promise<string | null> {
  try {
    const pub = await (await import('./accountLock')).accountPublicKey();
    if (!pub) return null;
    return await (await import('./device')).boxFor(pub, secret);
  } catch {
    return null;
  }
}

/** The secret a locked box holds, or null when this device cannot open it (no account lock here, a box for another lock). Never throws. */
export async function openBoxText(box: string): Promise<string | null> {
  try {
    return await (await import('./accountLock')).openAccountBox(box);
  } catch {
    return null;
  }
}

/** Any small secret (up to 190 bytes) locked for the ACCOUNT, or null when this device has no account lock / no RSA. Never throws; the secret itself is never sent. */
export async function boxBytes(bytes: Uint8Array): Promise<string | null> {
  try {
    const pub = await (await import('./accountLock')).accountPublicKey();
    if (!pub) return null;
    return await (await import('./device')).boxBytesFor(pub, bytes);
  } catch {
    return null;
  }
}

/** The bytes an account box made with {@link boxBytes} holds, or null when this device cannot open it. Never throws. */
export async function openBoxBytes(box: string): Promise<Uint8Array | null> {
  try {
    return await (await import('./accountLock')).openAccountBoxBytes(box);
  } catch {
    return null;
  }
}
