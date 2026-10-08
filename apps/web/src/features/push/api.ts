import { pushKeyResponseSchema, pushOkResponseSchema, type PutPushBody } from '@casecapture/shared';
import { authedCall } from '@/features/auth/api';

/** The three push calls of the server (`/v1/push/key`, `/v1/me/push`). Only the device's subscription travels: no patient and no case. */
export const pushApi = {
  /** The server's public key (`applicationServerKey`), as the server wrote it (base64url). An answer that does not look right is refused. */
  async key(): Promise<string> {
    const parsed = pushKeyResponseSchema.safeParse(await authedCall<unknown>('GET', '/push/key'));
    if (!parsed.success) throw new Error('push_key_invalid');
    return parsed.data.key;
  },
  /** Register (or refresh) this device for the signed-in dentist. */
  async put(body: PutPushBody): Promise<void> {
    const parsed = pushOkResponseSchema.safeParse(await authedCall<unknown>('PUT', '/me/push', body));
    if (!parsed.success) throw new Error('push_put_invalid');
  },
  /** Forget this device. Idempotent on the server. */
  async remove(endpoint: string): Promise<void> {
    await authedCall<unknown>('DELETE', '/me/push', { endpoint });
  },
};
