import { create } from 'zustand';

/**
 * When the owner requires a verified email, the server answers sync with 403 `email_unverified`. Retrying every few
 * seconds would only spam the server, so the first refusal switches this gate on: nothing is sent until the dentist
 * verifies (the session then reports `emailVerified`) and the gate is cleared.
 */
export const useEmailGate = create<{ blocked: boolean; block: () => void; clear: () => void }>((set) => ({
  blocked: false,
  block: () => set({ blocked: true }),
  clear: () => set({ blocked: false }),
}));

export const isEmailUnverified = (e: unknown): boolean => {
  const err = e as { status?: number; code?: string } | null;
  return !!err && err.status === 403 && err.code === 'email_unverified';
};
