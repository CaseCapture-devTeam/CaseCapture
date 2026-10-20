import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PatientPageDto } from '@casecapture/shared';
import { patientPageEndsAt, wallToUtc } from '@casecapture/shared';
import i18n from '@/i18n';
import type { CasePatientPage } from '@/domain/types';
import { userTimeZone } from '@/lib/dates';
import { $, mount, setupDom, unmount } from '@/features/specialties/widgets/ui.testkit';
import { PatientLinkCard } from './PatientLinkCard';

vi.mock('@/features/export/deliver', async (orig) => ({ ...(await orig<typeof import('@/features/export/deliver')>()), copyText: vi.fn(async () => true) }));

const tz = userTimeZone();
const KEY = 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
const page = (over: Partial<CasePatientPage> = {}): CasePatientPage => ({ id: 'AAAAAAAAAAAAAAAA', key: KEY, lang: 'en', photoIds: [], showName: false, say: {}, createdAt: 1, updatedAt: wallToUtc(2026, 10, 20, 0, 35, 0, 0, tz), hash: 'h', ...over });
const dto = (over: Partial<PatientPageDto> = {}): PatientPageDto => ({ id: 'AAAAAAAAAAAAAAAA', createdAt: 1, updatedAt: wallToUtc(2026, 10, 20, 0, 35, 0, 0, tz), endsAt: 0, size: 5, openCount: 0, lastOpenedAt: null, alive: true, ...over });
const status = () => $('[data-testid="pp-status"]')?.textContent ?? '';

beforeAll(setupDom);
beforeEach(async () => {
  await i18n.changeLanguage('en');
});
afterEach(() => unmount());

describe('what the dentist reads under the patient link', () => {
  it('THE OCTOBER BUG: updated 20 Oct 00:35 -> works until January 18, 2027, whatever the server number says', () => {
    // the server's old number: exactly 90 x 24 h later, which on a clock that went back is 17 Jan 23:35
    const old = wallToUtc(2026, 10, 20, 0, 35, 0, 0, tz) + 90 * 86_400_000;
    mount(<PatientLinkCard page={page()} dto={dto({ endsAt: old })} />);
    expect(status()).toContain('January 18, 2027');
    expect(status()).not.toContain('January 17');
    // the same worked out with the shared rule
    expect(new Date(patientPageEndsAt(wallToUtc(2026, 10, 20, 0, 35, 0, 0, tz), tz)).getFullYear()).toBe(2027);
  });
  it('offline (no answer from the server) it says the same', () => {
    mount(<PatientLinkCard page={page()} dto={null} />);
    expect(status()).toContain('January 18, 2027');
  });
  it('a page with no real update time shows no status line at all, never 1970 or Invalid Date', () => {
    for (const updatedAt of [0, 1, 2, Number.NaN]) {
      unmount();
      mount(<PatientLinkCard page={page({ updatedAt })} dto={dto({ updatedAt, endsAt: 0 })} />);
      const text = document.body.textContent ?? '';
      expect(text, String(updatedAt)).not.toMatch(/1970|Invalid Date|NaN/);
      expect(status(), String(updatedAt)).toBe('');
    }
  });
  it('a stopped page with no real time says nothing about when', () => {
    mount(<PatientLinkCard page={page({ stoppedAt: 0 })} dto={null} />);
    expect(document.body.textContent ?? '').not.toMatch(/1970|Invalid Date|NaN/);
  });
});
