import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import i18n from '@/i18n';
import type { CasePatientPage } from '@/domain/types';
import { $, mount, setupDom, unmount } from '@/features/specialties/widgets/ui.testkit';
import { PatientLinkCard } from './PatientLinkCard';

const mocks = vi.hoisted(() => ({ copy: vi.fn(async (_t: string) => true) }));
vi.mock('@/features/export/deliver', async (orig) => ({ ...(await orig<typeof import('@/features/export/deliver')>()), copyText: mocks.copy }));

const PAGE: CasePatientPage = { id: 'AAAAAAAAAAAAAAAA', key: 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8', lang: 'en', photoIds: [], showName: false, say: {}, createdAt: 1, updatedAt: 2, hash: 'h' };
const button = (label: RegExp) => [...document.querySelectorAll<HTMLButtonElement>('button')].find((b) => label.test(b.textContent ?? ''))!;
const wa = () => decodeURIComponent($<HTMLAnchorElement>('[data-testid="pp-whatsapp"]')!.getAttribute('href')!);

beforeAll(setupDom);
afterEach(async () => {
  unmount();
  vi.restoreAllMocks();
  mocks.copy.mockClear();
  await i18n.changeLanguage('en');
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
});

/** The language the dentist uses is added after the key in the link's # part: the link the patient gets opens the page in that language. */
describe.each([
  ['en', 'en'],
  ['ar', 'ar'],
] as const)('the patient link made by a dentist whose app is in %s', (appLang, tag) => {
  const tail = `/p/${PAGE.id}#${PAGE.key}&l=${tag}`;

  it('shows, copies, sends on WhatsApp and opens the same link, with the language after the key', async () => {
    await i18n.changeLanguage(appLang);
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    mount(<PatientLinkCard page={PAGE} dto={null} />);
    expect($<HTMLInputElement>('[data-testid="pp-url"]')!.value).toBe(`${window.location.origin}${tail}`);
    expect(wa()).toContain(`${window.location.origin}${tail}`);
    await act(async () => button(appLang === 'ar' ? /نسخ/ : /Copy/).click());
    expect(mocks.copy).toHaveBeenCalledWith(`${window.location.origin}${tail}`);
    await act(async () => button(appLang === 'ar' ? /فتح/ : /Open/).click());
    expect(open).toHaveBeenCalledWith(`${window.location.origin}${tail}`, '_blank', 'noopener');
  });

  it('never puts the key or the language in the part of the address a server sees', async () => {
    await i18n.changeLanguage(appLang);
    mount(<PatientLinkCard page={PAGE} dto={null} />);
    const url = new URL($<HTMLInputElement>('[data-testid="pp-url"]')!.value);
    expect(url.pathname).toBe(`/p/${PAGE.id}`);
    expect(url.search).toBe('');
    expect(url.hash).toBe(`#${PAGE.key}&l=${tag}`);
  });
});
