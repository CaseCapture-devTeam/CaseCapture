import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReferralDto } from '@casecapture/shared';
import i18n from '@/i18n';

// The sections have their own tests and their own data; here only the page's layout is under test.
vi.mock('@/features/hero/CasesHero', () => ({ CasesHero: () => <section data-stub="hero">hero</section> }));
vi.mock('./TrackCards', () => ({ TrackCards: () => <section data-stub="tracks">tracks</section> }));
vi.mock('./PlansSection', () => ({ PlansSection: () => <section data-stub="plans">plans</section> }));
vi.mock('./RequestsSection', () => ({ RequestsSection: () => <section data-stub="requests">requests</section> }));
vi.mock('./WalletSection', () => ({ HistorySection: () => <section data-stub="history">history</section> }));

import { useBilling } from '@/features/billing/store';
import { useSession } from '@/features/auth/session';
import { useReferral } from '@/features/referral/store';
import SubscriptionPage from './SubscriptionPage';

const READY: ReferralDto = { enabled: true, code: 'ACDEF34', link: 'http://x/register?ref=ACDEF34', inviterCredits: 2, inviteeCredits: 1, monthlyCap: 10, trigger: 'first_export', rewardedThisMonth: 0, invited: 0, joined: 0 };
let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  useSession.setState({ online: true });
  useBilling.setState({ load: vi.fn(async () => undefined), loadNotifications: vi.fn(async () => undefined) });
  useReferral.setState({ load: vi.fn(async () => undefined), data: READY, state: 'ready' });
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  useReferral.getState().reset();
});

async function render() {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<MemoryRouter><SubscriptionPage /></MemoryRouter>));
}

/** The whole page header block: heading row (inside the title block) and the actions. */
const pageHeader = (heading: HTMLElement) => heading.parentElement!.parentElement!.parentElement!;

describe('Plans page', () => {
  it("today's page (look a): the invite chip beside the page heading, above the plan sections, and no longer a card at the bottom", async () => {
    sessionStorage.setItem('protoPlans', 'a');
    await render();
    const chips = host!.querySelectorAll('[data-invite-chip]');
    expect(chips).toHaveLength(1);
    const chip = chips[0]!;
    const heading = host!.querySelector('h1')!;
    expect(heading).not.toBeNull();
    // In the same header block as the heading, and before the status hero and everything else.
    expect(pageHeader(heading).contains(chip)).toBe(true);
    for (const stub of ['hero', 'tracks', 'plans', 'requests', 'history']) {
      expect(chip.compareDocumentPosition(host!.querySelector(`[data-stub="${stub}"]`)!) & Node.DOCUMENT_POSITION_FOLLOWING, stub).toBeTruthy();
    }
    expect(host!.querySelector('[aria-labelledby="invite-title"]')).toBeNull();
    expect(host!.querySelector('input[readonly]')).toBeNull();
    sessionStorage.removeItem('protoPlans');
  });

  it('the shorter page (look b, owner 2026-11-28): the invite sits right under the balance box (a phone), not beside the heading', async () => {
    sessionStorage.removeItem('protoPlans');
    await render();
    const chips = host!.querySelectorAll('[data-invite-chip]');
    // two chips: one for the phone, one kept in the header for desktop. CSS picks which one the dentist sees.
    expect(chips).toHaveLength(2);
    const under = host!.querySelector('[data-testid="plans-invite-under-box"]')!;
    expect(under.className).toContain('md:hidden');
    const chip = under.querySelector('[data-invite-chip]')!;
    expect(chip).toBeTruthy();
    const desktopChip = [...chips].find((c) => !under.contains(c))!;
    const desktopWrap = desktopChip.closest('span')!;
    expect(desktopWrap.className).toContain('hidden');
    expect(desktopWrap.className).toContain('md:inline-flex');
    const hero = host!.querySelector('[data-stub="hero"]')!;
    expect(hero.compareDocumentPosition(chip) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(chip.compareDocumentPosition(host!.querySelector('[data-stub="tracks"]')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('has no chip, and no empty gap in the header, when invites are off', async () => {
    useReferral.setState({ data: { ...READY, enabled: false, code: null, link: null } });
    await render();
    expect(host!.querySelector('[data-invite-chip]')).toBeNull();
    const header = pageHeader(host!.querySelector('h1')!);
    expect(header.children).toHaveLength(1);
  });
});
