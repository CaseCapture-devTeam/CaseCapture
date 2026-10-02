import { describe, expect, it } from 'vitest';
import { PROTECT_HIDE_DAYS, shouldShowProtect } from './protect';

const DAY = 86_400_000;
const base = { available: true, ready: true, status: 'disconnected', caseCount: 1, dismissedAt: null, now: 100 * DAY } as const;

describe('shouldShowProtect', () => {
  it('shows for a dentist with a case, where Drive is available and not connected', () => {
    expect(shouldShowProtect(base)).toBe(true);
  });

  it('disappears once Drive is connected, including while the first restore is running', () => {
    expect(shouldShowProtect({ ...base, status: 'restoring' })).toBe(false);
  });

  it('needs at least one case', () => {
    expect(shouldShowProtect({ ...base, caseCount: 0 })).toBe(false);
  });

  it('not when Drive is unavailable, not looked up yet, or already connected / in any other state', () => {
    expect(shouldShowProtect({ ...base, available: false })).toBe(false);
    expect(shouldShowProtect({ ...base, ready: false })).toBe(false);
    for (const status of ['off', 'idle', 'restoring', 'backing_up', 'paused_offline', 'error_auth', 'error_full', 'error'] as const) expect(shouldShowProtect({ ...base, status }), status).toBe(false);
  });

  it('stays hidden for 14 days after being dismissed, then comes back', () => {
    expect(PROTECT_HIDE_DAYS).toBe(14);
    expect(shouldShowProtect({ ...base, dismissedAt: base.now - 1 * DAY })).toBe(false);
    expect(shouldShowProtect({ ...base, dismissedAt: base.now - 13 * DAY - 1000 })).toBe(false);
    expect(shouldShowProtect({ ...base, dismissedAt: base.now - 14 * DAY })).toBe(true);
    expect(shouldShowProtect({ ...base, dismissedAt: base.now - 40 * DAY })).toBe(true);
  });
});
