import { pulseResponseSchema, type PulseResponse } from '@casecapture/shared';
import { authedCall } from '@/features/auth/api';

/** The pulse call of the server (`GET /v1/me/pulse`): a few short fingerprints and counts, nothing readable. */
export const pulseApi = {
  /** An answer that does not look right is refused (the app keeps what it has and asks again later). */
  async get(): Promise<PulseResponse> {
    const raw = await authedCall<unknown>('GET', '/me/pulse');
    const parsed = pulseResponseSchema.safeParse(raw);
    if (!parsed.success) throw new Error('pulse_answer_invalid');
    return parsed.data;
  },
};
