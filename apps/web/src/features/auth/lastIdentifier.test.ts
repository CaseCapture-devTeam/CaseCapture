import { describe, expect, it } from 'vitest';
import { loadLastIdentifier } from './lastIdentifier';
import { memoryMeta } from '@/test/memoryMeta';
import type { DeviceAccount } from '@/storage/metaDb';

const acc = (over: Partial<DeviceAccount>): DeviceAccount => ({
  userId: 'u1', name: 'Mona', email: 'mona@example.com', phone: '+201012345678', role: 'user', emailVerified: true,
  licenceToken: null, lastServerTime: 0, lastSignedInAt: 1, ...over,
});

describe('loadLastIdentifier', () => {
  it('is empty on a brand-new device', async () => {
    expect(await loadLastIdentifier(memoryMeta())).toBe('');
  });

  it('gives the email of the account that signed in last, even after a sign-out (licence cleared)', async () => {
    const meta = memoryMeta({ account: acc({ userId: 'old', email: 'old@example.com', lastSignedInAt: 1 }) });
    await meta.putAccount(acc({ userId: 'new', email: 'new@example.com', lastSignedInAt: 5 }));
    expect(await loadLastIdentifier(meta)).toBe('new@example.com');
  });

  it('falls back to the phone number when there is no email', async () => {
    expect(await loadLastIdentifier(memoryMeta({ account: acc({ email: '' }) }))).toBe('+201012345678');
  });

  it('ignores accounts that signed out without "Remember me"', async () => {
    const meta = memoryMeta({ account: acc({ rememberMe: false }) });
    expect(await loadLastIdentifier(meta)).toBe('');
  });
});
