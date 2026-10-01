import { metaStore, type MetaStore } from '@/storage/metaDb';

/**
 * The email (or, failing that, the phone number) of the account that signed in last on this device, so the login form
 * can be pre-filled. Account rows stay on the device after a sign-out. A password is never stored.
 */
export async function loadLastIdentifier(meta: Pick<MetaStore, 'lastAccount'> = metaStore): Promise<string> {
  try {
    const acc = await meta.lastAccount?.();
    return acc?.email?.trim() || acc?.phone?.trim() || '';
  } catch {
    return '';
  }
}
