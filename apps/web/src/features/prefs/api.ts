import { prefsAnswerSchema, type PrefsAnswer, type PrefsChange, type PrefsLogo } from '@casecapture/shared';
import { authedBlob, authedCall, authedFile } from '@/features/auth/api';

/** The preference calls of the server (`/v1/me/prefs`, `/v1/me/logo`). Patient data never goes through here. */
export const prefsApi = {
  /** Every preference of the account. An answer that does not look right is refused (the device keeps what it has). */
  async get(): Promise<PrefsAnswer> {
    const raw = await authedCall<unknown>('GET', '/me/prefs');
    const parsed = prefsAnswerSchema.safeParse(raw);
    if (!parsed.success) throw new Error('prefs_answer_invalid');
    return parsed.data;
  },
  async put(changes: PrefsChange[]): Promise<PrefsAnswer> {
    const raw = await authedCall<unknown>('PUT', '/me/prefs', { changes });
    const parsed = prefsAnswerSchema.safeParse(raw);
    if (!parsed.success) throw new Error('prefs_answer_invalid');
    return parsed.data;
  },
  /** Send the clinic logo (a PNG). The answer is the fingerprint of the logo that now counts (ours, or a newer one from another device). */
  async putLogo(png: Blob): Promise<PrefsLogo> {
    const res = await authedFile<{ logo: PrefsLogo }>('PUT', '/me/logo', png, 'image/png');
    return res.logo;
  },
  getLogo: () => authedBlob('/me/logo'),
  async deleteLogo(): Promise<void> {
    await authedCall<unknown>('DELETE', '/me/logo');
  },
};
