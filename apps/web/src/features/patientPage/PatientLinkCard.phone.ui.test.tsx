import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import type { CasePatientPage } from '@/domain/types';
import { $, mount, setupDom, unmount } from '@/features/specialties/widgets/ui.testkit';
import type { PageContent } from './content';
import { PatientLinkCard } from './PatientLinkCard';

const PAGE: CasePatientPage = { id: 'AAAAAAAAAAAAAAAA', key: 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8', lang: 'en', photoIds: [], showName: false, say: {}, createdAt: 1, updatedAt: 2, hash: 'h' };
const href = () => $<HTMLAnchorElement>('[data-testid="pp-whatsapp"]')!.getAttribute('href')!;
/** The message inside the WhatsApp link, as the patient's phone shows it. */
const message = () => decodeURIComponent(href().replace(/^[^?]*\?text=/, ''));

const line = { key: 'k', text: 'x', source: 'plain', auto: 'x' };
const CONTENT = {
  clinic: { name: 'Smith & Sons', doctor: 'Dr Sara', logo: null },
  photos: [],
  found: [line],
  stages: [{ id: 's', title: line, owner: null, state: 'current', steps: [{ ...line, status: 'now' }] }],
  progress: { done: 1, total: 4, percent: 25 },
  nextVisit: null,
  whatsapp: null,
} as unknown as PageContent;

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
    expect(message()).toContain('Here is the private page for your treatment.');
  });

  it("writes the message in the dentist's own language (the app's), whatever language an older page was made in", async () => {
    await i18n.changeLanguage('ar');
    mount(<PatientLinkCard page={{ ...PAGE, lang: 'en' }} dto={null} phone="01012345678" />);
    expect(message()).toContain('السلام عليكم');
    expect(message()).not.toContain('Here is the private page');
    unmount();
    await i18n.changeLanguage('en');
    mount(<PatientLinkCard page={{ ...PAGE, lang: 'ar' }} dto={null} phone="01012345678" />);
    expect(message()).toContain('Here is the private page for your treatment.');
  });

  it('a number that is not usable falls back to the picker', () => {
    mount(<PatientLinkCard page={PAGE} dto={null} phone="not a number" />);
    expect(href()).toMatch(/^https:\/\/wa\.me\/\?text=/);
  });

  it('without page content it sends the short form: greeting, plain introduction, link and closing', () => {
    mount(<PatientLinkCard page={PAGE} dto={null} phone="01012345678" />);
    const url = $<HTMLInputElement>('[data-testid="pp-url"]')!.value;
    expect(message()).toBe(
      [
        'Hello,',
        '',
        'Here is the private page for your treatment.',
        '',
        '*Open your page:*',
        url,
        '',
        'This page is private. Anyone who has the link can open it, so share it only with people you trust.',
        'For any question, reply to this message.',
      ].join('\n'),
    );
  });

  it("with the page content it sends the organised message, still to the patient's number", () => {
    mount(<PatientLinkCard page={{ ...PAGE, showName: true }} dto={null} phone="01012345678" caption={{ content: CONTENT, fresh: true, firstName: 'Mona' }} />);
    expect(href()).toMatch(/^https:\/\/wa\.me\/201012345678\?text=/);
    const url = $<HTMLInputElement>('[data-testid="pp-url"]')!.value;
    expect(message()).toContain(
      `Hello Mona,\n\nDr Sara (Smith & Sons) prepared a private page for your treatment.\n\n*On your page:*\n• What we found, in simple words\n• Your treatment plan, step by step\n• Your progress: 1 of 4 steps done\n\n*Open your page:*\n${url}\n\n`,
    );
    expect(message()).not.toContain('Photos of your case');
  });

  it('a page that is not up to date quotes no progress', () => {
    mount(<PatientLinkCard page={PAGE} dto={null} caption={{ content: CONTENT, fresh: false, firstName: null }} />);
    expect(message()).not.toContain('Your progress');
    expect(message()).toContain('Hello,\n\nDr Sara (Smith & Sons) prepared');
  });
});
