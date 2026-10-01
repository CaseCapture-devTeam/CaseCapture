import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/features/auth/api';

const toast = vi.fn();
vi.mock('@/ui/overlays', () => ({ toast: (...a: unknown[]) => toast(...a) }));

import { reportUnhandled, resetGlobalErrorsForTests, shouldReport } from './globalErrors';

beforeEach(() => {
  toast.mockClear();
  resetGlobalErrorsForTests();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('unhandled rejections', () => {
  it('shows one friendly error toast', () => {
    expect(reportUnhandled(new Error('db closed'), 1000)).toBe(true);
    expect(toast).toHaveBeenCalledTimes(1);
    expect(toast.mock.calls[0]![1]).toMatchObject({ tone: 'error' });
  });

  it('does not repeat the same failure within 5 seconds, but does after', () => {
    reportUnhandled(new Error('db closed'), 1000);
    expect(reportUnhandled(new Error('db closed'), 2000)).toBe(false);
    expect(reportUnhandled(new Error('another one'), 2500)).toBe(true);
    expect(reportUnhandled(new Error('another one'), 9000)).toBe(true);
    expect(toast).toHaveBeenCalledTimes(3);
  });

  it('ignores network errors and cancelled requests', () => {
    expect(shouldReport(new ApiError(0, 'offline'))).toBe(false);
    expect(shouldReport(new DOMException('x', 'AbortError'))).toBe(false);
    expect(shouldReport(new TypeError('boom'))).toBe(true);
  });
});
