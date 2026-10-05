// @vitest-environment node
import { describe, expect, it } from 'vitest';
import en from './en';
import ar from './ar';

/**
 * The privacy promises printed in the app. "Share a link" keeps an ENCRYPTED copy of a shared case page on our server (which we cannot
 * read) until the link dies or the dentist removes it, so no promise may say "never leaves the device" without that exception.
 */
const KEYS = [
  'dashboard.privacy',
  'settings.privacy',
  'auth.point3',
  'sync.privacy',
  'howItWorks.s9Body',
  'howItWorks.finaleBodyOut',
] as const;

const at = (obj: unknown, path: string): unknown => path.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], obj);

describe('the privacy promises', () => {
  it.each(KEYS)('%s exists in English and Arabic and names the encrypted copy', (key) => {
    const e = at(en, key);
    const a = at(ar, key);
    expect(typeof e, `en ${key}`).toBe('string');
    expect(typeof a, `ar ${key}`).toBe('string');
    expect(e as string).toMatch(/encrypted/);
    expect(a as string).toContain('مشفّرة');
    expect(e as string).toMatch(/cannot read/);
    expect(a as string).toContain('لا يمكننا قراءتها');
  });

  it('the longer ones say when the copy goes: when the link dies or the dentist removes it', () => {
    for (const key of ['dashboard.privacy', 'settings.privacy', 'sync.privacy', 'howItWorks.s9Body'] as const) {
      expect(at(en, key) as string, key).toMatch(/until the link dies/);
      expect(at(ar, key) as string, key).toContain('حتى ينتهي الرابط');
    }
    for (const key of ['dashboard.privacy', 'settings.privacy', 'sync.privacy'] as const) {
      expect(at(en, key) as string, key).toMatch(/or you remove it/);
      expect(at(ar, key) as string, key).toContain('أو تحذفه');
    }
  });

  it('the Settings texts for the sign-up line exist in both languages', () => {
    for (const key of ['settings.madeWith', 'settings.madeWithHint', 'settings.madeWithTrialHint']) {
      expect(typeof at(en, key), `en ${key}`).toBe('string');
      expect(typeof at(ar, key), `ar ${key}`).toBe('string');
    }
  });
});
