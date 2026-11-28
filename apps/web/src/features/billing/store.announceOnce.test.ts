import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NotificationDto } from '@casecapture/shared';

// The "already announced" list lives in the device database: here its read is slow (as on a busy phone), so two deliveries overlap.
const kv = vi.hoisted(() => ({ stored: [] as string[], get: vi.fn(), set: vi.fn() }));
vi.mock('@/storage/db', async (orig) => ({
  ...(await orig<typeof import('@/storage/db')>()),
  kvGet: kv.get,
  kvSet: kv.set,
}));
const toasts = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock('@/ui/overlays', async (orig) => ({ ...(await orig<typeof import('@/ui/overlays')>()), toast: toasts.toast }));
vi.mock('@/features/engagement/celebrate', () => ({ celebrate: vi.fn(async () => undefined), markLevelCelebrated: () => true }));

import { useBilling } from './store';

const reward: NotificationDto = {
  id: 'n-reward',
  type: 'referral_reward',
  data: { role: 'sharer', credits: 1, amount: 2000, trigger: 'first_export' },
  readAt: null,
  createdAt: '2026-11-28T14:44:23.799Z',
} as NotificationDto;

describe('a notice pops up once, even when two deliveries arrive at the same moment (sync + the bell)', () => {
  beforeEach(() => {
    useBilling.getState().reset();
    toasts.toast.mockReset();
    kv.stored = [];
    kv.get.mockImplementation(() => new Promise((r) => setTimeout(() => r([...kv.stored]), 20)));
    // The write lands later than the second read would: exactly the case that showed the reward twice.
    kv.set.mockImplementation((_k: string, v: string[]) => new Promise<void>((r) => setTimeout(() => ((kv.stored = v), r()), 60)));
  });

  it('two overlapping deliveries of the same notice: one message', async () => {
    await Promise.all([useBilling.getState().ingestNotifications([reward]), useBilling.getState().ingestNotifications([reward])]);
    expect(toasts.toast).toHaveBeenCalledTimes(1);
  });

  it('a later delivery of the same notice: still one message', async () => {
    await useBilling.getState().ingestNotifications([reward]);
    await useBilling.getState().ingestNotifications([reward]);
    expect(toasts.toast).toHaveBeenCalledTimes(1);
  });
});
