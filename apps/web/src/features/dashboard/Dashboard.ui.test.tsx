import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReferralDto } from '@casecapture/shared';
import i18n from '@/i18n';
import { closeUserDb, openUserDb } from '@/storage/db';
import { useSession } from '@/features/auth/session';
import { useReferral } from '@/features/referral/store';
import { Dashboard } from './Dashboard';

const READY: ReferralDto = { enabled: true, code: 'ACDEF34', link: 'http://x/register?ref=ACDEF34', inviterCredits: 2, inviteeCredits: 1, monthlyCap: 10, trigger: 'first_export', rewardedThisMonth: 0, invited: 0, joined: 0 };
let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  useSession.setState({ online: true });
  await openUserDb('dashboard-test');
  useReferral.setState({ load: vi.fn(async () => undefined), data: READY, state: 'ready' });
});
afterEach(() => {
  act(() => root?.unmount());
  closeUserDb();
  host?.remove();
  root = null;
  host = null;
  useReferral.getState().reset();
});

async function render() {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<MemoryRouter><Dashboard /></MemoryRouter>));
  // Let the (empty) local database answer, so the zero-cases state is on screen.
  for (let i = 0; i < 40 && !(host.textContent ?? '').includes(i18n.t('dashboard.emptyTitle')); i++) await act(async () => new Promise((r) => setTimeout(r, 50)));
}

describe('Dashboard', () => {
  it('shows the invite chip in the hero next to the free-cases chips and the New case button, not as a card', async () => {
    await render();
    const chip = host!.querySelector<HTMLButtonElement>('[data-invite-chip]');
    expect(chip).not.toBeNull();
    expect(chip!.textContent).toBe('Invite & get 2 free cases');
    // Only one chip on the page, and the old full card is gone.
    expect(host!.querySelectorAll('[data-invite-chip]')).toHaveLength(1);
    expect(host!.querySelector('[aria-labelledby="invite-title"]')).toBeNull();
    expect(host!.querySelector('input[readonly]')).toBeNull();

    // It sits in the brand hero (before the greeting heading), and the New case button is in the same hero.
    const heading = host!.querySelector('h1')!;
    expect(chip!.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    let hero: HTMLElement | null = chip!.parentElement;
    while (hero && ![...hero.querySelectorAll('button')].some((b) => /new case/i.test(b.textContent ?? ''))) hero = hero.parentElement;
    expect(hero).not.toBeNull();
    expect(hero!.contains(heading)).toBe(false);

    // The empty state and the privacy line are still on the page.
    const text = host!.textContent ?? '';
    expect(text).toContain(i18n.t('dashboard.emptyTitle'));
    expect(text).toContain(i18n.t('dashboard.privacy'));
  });

  it('the chip opens the invite pop-up with the link and the buttons', async () => {
    await render();
    await act(async () => host!.querySelector<HTMLButtonElement>('[data-invite-chip]')!.click());
    const dlg = document.querySelector('[role="dialog"]')!;
    expect(dlg.querySelector('h2')!.textContent).toBe('Invite a colleague, get 2 free cases');
    expect((dlg.querySelector('input[readonly]') as HTMLInputElement).value).toMatch(/\/register\?ref=ACDEF34$/);
    expect(dlg.textContent).toContain('Copy');
    expect(dlg.textContent).toContain('WhatsApp');
  });

  it('shows nothing extra when the owner switched invites off', async () => {
    useReferral.setState({ data: { ...READY, enabled: false, code: null, link: null } });
    await render();
    expect(host!.querySelector('[data-invite-chip]')).toBeNull();
  });
});
