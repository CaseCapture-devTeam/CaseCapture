import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import type { CasePatientPage } from '@/domain/types';
import { $, mount, setupDom, unmount } from '@/features/specialties/widgets/ui.testkit';
import { PatientLinkCard } from './PatientLinkCard';

const PAGE: CasePatientPage = { id: 'AAAAAAAAAAAAAAAA', key: 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8', lang: 'en', photoIds: [], showName: false, say: {}, createdAt: 1, updatedAt: 2, hash: 'h' };
const href = () => $<HTMLAnchorElement>('[data-testid="pp-whatsapp"]')!.getAttribute('href')!;

beforeAll(setupDom);
beforeEach(async () => {
  await i18n.changeLanguage('en');
});
afterEach(unmount);

describe('the link card WhatsApp button', () => {
  it('opens the chat picker when the case has no patient number (as before)', () => {
    mount(<PatientLinkCard page={PAGE} dto={null} />);
    expect(href()).toMatch(/^https:\/\/wa\.me\/\?text=/);
    expect(decodeURIComponent(href())).toContain(`/p/${PAGE.id}#${PAGE.key}`);
  });

  it("opens the patient's chat when the case has a number", () => {
    mount(<PatientLinkCard page={PAGE} dto={null} phone="01012345678" />);
    expect(href()).toMatch(/^https:\/\/wa\.me\/201012345678\?text=/);
    expect(decodeURIComponent(href())).toContain('Hello, here is the private page for your treatment.');
  });

  it("writes the message in the dentist's own language (the app's), whatever language an older page was made in", async () => {
    await i18n.changeLanguage('ar');
    mount(<PatientLinkCard page={{ ...PAGE, lang: 'en' }} dto={null} phone="01012345678" />);
    expect(decodeURIComponent(href())).toContain('السلام عليكم');
    expect(decodeURIComponent(href())).not.toContain('Hello, here is the private page');
    unmount();
    await i18n.changeLanguage('en');
    mount(<PatientLinkCard page={{ ...PAGE, lang: 'ar' }} dto={null} phone="01012345678" />);
    expect(decodeURIComponent(href())).toContain('Hello, here is the private page for your treatment.');
  });

  it('a number that is not usable falls back to the picker', () => {
    mount(<PatientLinkCard page={PAGE} dto={null} phone="not a number" />);
    expect(href()).toMatch(/^https:\/\/wa\.me\/\?text=/);
  });
});
