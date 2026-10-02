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
  it('has one welcoming hero: the greeting (the only h1), New case and the invite chip together, and the invite is a chip, not a card', async () => {
    await render();
    const chips = host!.querySelectorAll<HTMLButtonElement>('[data-invite-chip]');
    expect(chips).toHaveLength(1);
    const chip = chips[0]!;
    expect(chip.textContent).toBe('Invite & get 2 free cases');
    expect(host!.querySelector('[aria-labelledby="invite-title"]')).toBeNull();
    expect(host!.querySelector('input[readonly]')).toBeNull();

    // The greeting is the page's one h1, and the hero section (named by it) holds the logo, the New case button and the chip.
    expect(host!.querySelectorAll('h1')).toHaveLength(1);
    const heading = host!.querySelector('h1')!;
    const hero = heading.closest('section')!;
    expect(hero.getAttribute('aria-labelledby')).toBe(heading.id);
    expect(hero.contains(chip)).toBe(true);
    expect(hero.querySelector('svg[aria-label="CaseCapture"]')).not.toBeNull();
    const newCase = [...hero.querySelectorAll('button')].find((b) => /new case/i.test(b.textContent ?? ''));
    expect(newCase).toBeDefined();
    // The slogan is a quiet line under the box, not a second heading, and the old chips are gone from Home.
    expect(hero.nextElementSibling!.textContent).toContain(i18n.t('dashboard.subtitle'));
    expect(host!.querySelector('a[href="/subscription"]')).toBeNull();

    // The empty state and the privacy line are still on the page, and New case stays obvious with zero cases (hero + empty state).
    const text = host!.textContent ?? '';
    expect(text).toContain(i18n.t('dashboard.emptyTitle'));
    expect(text).toContain(i18n.t('dashboard.privacy'));
    expect([...host!.querySelectorAll('button')].filter((b) => /new case/i.test(b.textContent ?? '')).length).toBeGreaterThanOrEqual(1);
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

  it('on a phone the hero drops its New case button (the bottom bar has it), and the empty state keeps its own "Start a new case"; from 768px up the hero button stays', async () => {
    const real = window.matchMedia;
    window.matchMedia = ((q: string) => ({ matches: /max-width/.test(q), media: q, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false })) as never;
    try {
      await render();
      const hero = host!.querySelector('h1')!.closest('section')!;
      expect([...hero.querySelectorAll('button')].some((b) => /new case/i.test(b.textContent ?? ''))).toBe(false);
      const empty = [...host!.querySelectorAll('button')].filter((b) => b.textContent === i18n.t('dashboard.newCase'));
      expect(empty).toHaveLength(1);
      expect(hero.contains(empty[0]!)).toBe(false);
      // The invite chip is still in the hero, in its small form.
      expect(hero.querySelector('[data-invite-chip]')!.textContent).toBe('Invite +2');
    } finally {
      window.matchMedia = real;
    }
  });

  it('shows nothing extra when the owner switched invites off', async () => {
    useReferral.setState({ data: { ...READY, enabled: false, code: null, link: null } });
    await render();
    expect(host!.querySelector('[data-invite-chip]')).toBeNull();
  });
});
