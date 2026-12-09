import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlansResponse } from '@casecapture/shared';

// The saved copy of the prices lives in the device database: here it is slow and empty, so the order of the states can be seen.
const kv = vi.hoisted(() => ({ get: vi.fn(async (): Promise<unknown> => null) }));
vi.mock('@/storage/metaDb', () => ({ metaStore: { kvGet: kv.get, kvSet: async () => undefined } }));

import { ApiError } from '@/features/auth/api';
import { billingApi } from './api';
import { useBilling } from './store';

describe('loadPlans: the state while asking', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    kv.get.mockImplementation(async () => null);
    useBilling.setState({ plans: null, plansStale: false, plansState: { status: 'idle', error: null } });
  });

  it('an earlier failure is cleared the moment a new load starts, before the saved copy is even read (no error flash while loading)', async () => {
    useBilling.setState({ plansState: { status: 'error', error: 'unknown' } });
    let release!: (v: PlansResponse) => void;
    vi.spyOn(billingApi, 'plans').mockImplementation(() => new Promise<PlansResponse>((r) => (release = r)));
    const done = useBilling.getState().loadPlans();
    // Synchronously, with the saved copy still being read: already "loading", never "error".
    expect(useBilling.getState().plansState).toEqual({ status: 'loading', error: null });
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    expect(useBilling.getState().plansState.status).toBe('loading');
    release({ plans: [], packs: [] } as unknown as PlansResponse);
    await done;
    expect(useBilling.getState().plansState.status).toBe('ready');
  });

  it('a load that fails again still ends in the error (with its reason) when there is nothing to show', async () => {
    vi.spyOn(billingApi, 'plans').mockRejectedValue(new ApiError(0, 'offline'));
    await useBilling.getState().loadPlans();
    expect(useBilling.getState().plansState).toEqual({ status: 'error', error: 'offline' });
  });

  it('with a saved copy the screen goes straight to ready (the copy is shown while the server is asked)', async () => {
    kv.get.mockImplementation(async () => ({ plans: [{ code: 'monthly' }], packs: [] }));
    vi.spyOn(billingApi, 'plans').mockRejectedValue(new ApiError(0, 'offline'));
    await useBilling.getState().loadPlans();
    expect(useBilling.getState().plansState.status).toBe('ready');
    expect(useBilling.getState().plansStale).toBe(true);
  });
});
