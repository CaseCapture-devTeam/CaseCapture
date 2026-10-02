import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReferralDto } from '@casecapture/shared';
import i18n from '@/i18n';
import { db, closeUserDb, openUserDb } from '@/storage/db';
import { getSpecialty } from '@/app/stores';
import { useSession } from '@/features/auth/session';
import { useReferral } from '@/features/referral/store';
import { blankCase } from './repo';
import Library from './Library';

const READY: ReferralDto = { enabled: true, code: 'ACDEF34', link: 'http://x/register?ref=ACDEF34', inviterCredits: 2, inviteeCredits: 1, monthlyCap: 10, trigger: 'first_export', rewardedThisMonth: 0, invited: 0, joined: 0 };
let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  useSession.setState({ online: true });
  await openUserDb('library-test');
  await db.cases.clear();
  useReferral.setState({ load: vi.fn(async () => undefined), data: READY, state: 'ready' });
});
afterEach(() => {
  act(() => root?.unmount());
  closeUserDb();
  host?.remove();
  root = host = null;
  useReferral.getState().reset();
});

async function render() {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<MemoryRouter><Library /></MemoryRouter>));
  for (let i = 0; i < 40 && host.querySelectorAll('input[type="checkbox"]').length === 0; i++) await act(async () => new Promise((r) => setTimeout(r, 50)));
}
const chip = () => host!.querySelector<HTMLButtonElement>('[data-invite-chip]');
const buttonByText = (re: RegExp) => [...host!.querySelectorAll('button')].find((b) => re.test(b.textContent ?? ''))!;

describe('Cases page', () => {
  it('shows the invite chip in the page header right before the New case button', async () => {
    await db.cases.add(blankCase(getSpecialty('endo')));
    await render();
    expect(host!.querySelectorAll('[data-invite-chip]')).toHaveLength(1);
    const newCase = buttonByText(/^New case$/i);
    expect(newCase).toBeTruthy();
    // Same actions row, chip immediately before the New case button, and the row sits in the header (before the toolbar).
    expect(chip()!.nextElementSibling).toBe(newCase);
    expect(chip()!.parentElement).toBe(newCase.parentElement);
    expect(host!.querySelector('h1')!.compareDocumentPosition(chip()!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(host!.querySelector('input[readonly]')).toBeNull();
  });

  it('uses the short wording on a phone-width screen and the full one on a wider screen', async () => {
    const real = window.matchMedia;
    const fake = (matches: boolean) => (q: string) => ({ matches: matches && q.includes('max-width'), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false }) as unknown as MediaQueryList;
    try {
      window.matchMedia = fake(true);
      await db.cases.add(blankCase(getSpecialty('endo')));
      await render();
      expect(chip()!.textContent).toBe('Get 2 free cases');
      expect(chip()!.getAttribute('aria-label')).toBe('Invite a colleague, get 2 free cases');
      act(() => root?.unmount());
      host?.remove();
      window.matchMedia = fake(false);
      await render();
      expect(chip()!.textContent).toBe('Invite & get 2 free cases');
    } finally {
      window.matchMedia = real;
    }
  });

  it('is not there in the Trash view (which replaces the header actions) or while cases are selected', async () => {
    await db.cases.add(blankCase(getSpecialty('endo')));
    await render();
    expect(chip()).not.toBeNull();

    // Selecting a case brings the selection bar: the chip steps aside, and comes back when the selection is cleared.
    const box = host!.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    await act(async () => box.click());
    expect(chip()).toBeNull();
    await act(async () => host!.querySelector<HTMLButtonElement>('.bg-accent-soft button[aria-label="Close"]')!.click());
    expect(chip()).not.toBeNull();

    // The Trash view.
    await act(async () => buttonByText(/^Trash$/).click());
    expect(chip()).toBeNull();
    await act(async () => buttonByText(/^Trash$/).click());
    expect(chip()).not.toBeNull();
  });

  it('has no chip when the owner switched invites off', async () => {
    useReferral.setState({ data: { ...READY, enabled: false, code: null, link: null } });
    await db.cases.add(blankCase(getSpecialty('endo')));
    await render();
    expect(chip()).toBeNull();
    expect(buttonByText(/^New case$/i)).toBeTruthy();
  });
});
