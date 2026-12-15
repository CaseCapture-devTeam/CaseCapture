import { describe, expect, it } from 'vitest';
import { unsentReasonOf, type UnsentReasonInput } from './unsentReason';

const base: UnsentReasonInput = { online: true, status: 'idle', lastError: null, pending: 1, pendingText: 1 };

describe('why something is not in Drive yet', () => {
  it('says nothing when nothing waits', () => {
    expect(unsentReasonOf({ ...base, pending: 0, pendingText: 0, lastError: 'server' })).toBeNull();
  });
  it('names the thing the dentist must do first', () => {
    expect(unsentReasonOf({ ...base, status: 'error_auth', lastError: 'auth' })).toBe('auth');
    expect(unsentReasonOf({ ...base, status: 'error_full', lastError: 'full' })).toBe('full');
  });
  it('names the connection, Google and the device', () => {
    expect(unsentReasonOf({ ...base, online: false })).toBe('offline');
    expect(unsentReasonOf({ ...base, status: 'paused_pictures', lastError: 'pictures' })).toBe('storage');
    expect(unsentReasonOf({ ...base, lastError: 'some_cases_failed' })).toBe('refused');
    expect(unsentReasonOf({ ...base, lastError: 'timeout' })).toBe('timeout');
    expect(unsentReasonOf({ ...base, lastError: 'rate_limited' })).toBe('busy');
    expect(unsentReasonOf({ ...base, lastError: 'server' })).toBe('server');
  });
  it('says the text is safe in Drive when only pictures are on their way', () => {
    expect(unsentReasonOf({ ...base, pendingText: 0 })).toBe('picturesUp');
  });
  it('has no particular reason for text that is simply waiting its turn', () => {
    expect(unsentReasonOf(base)).toBeNull();
  });
});
