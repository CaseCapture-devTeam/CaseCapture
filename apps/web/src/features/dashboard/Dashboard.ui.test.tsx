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
  it('shows the Invite card right under the greeting heading, above the empty state, and keeps a New case button before it', async () => {
    await render();
    const heading = host!.querySelector('h1');
    const invite = host!.querySelector('[aria-labelledby="invite-title"]');
    expect(heading).not.toBeNull();
    expect(invite).not.toBeNull();
    // Document order: the page heading comes first, then the invite card.
    expect(heading!.compareDocumentPosition(invite!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    // With zero cases, the empty state and the privacy line come after the card.
    const text = host!.textContent ?? '';
    expect(i18n.t('dashboard.emptyTitle').length).toBeGreaterThan(0);
    expect(text.indexOf(i18n.t('dashboard.emptyTitle'))).toBeGreaterThan(text.indexOf('Invite a colleague'));
    expect(text.indexOf(i18n.t('dashboard.privacy'))).toBeGreaterThan(text.indexOf('Invite a colleague'));

    // The primary action is still obvious: a New case button exists above the card (the hero), and one in the empty state.
    const newCaseButtons = [...host!.querySelectorAll('button')].filter((b) => /new case/i.test(b.textContent ?? ''));
    expect(newCaseButtons.length).toBeGreaterThanOrEqual(1);
    expect(newCaseButtons[0]!.compareDocumentPosition(invite!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    expect(invite!.textContent).toContain('Invite a colleague, get 2 free cases');
    // Only one card on the page (it moved, it was not duplicated).
    expect(host!.querySelectorAll('[aria-labelledby="invite-title"]')).toHaveLength(1);
  });

  it('shows nothing extra when the owner switched invites off', async () => {
    useReferral.setState({ data: { ...READY, enabled: false, code: null, link: null } });
    await render();
    expect(host!.querySelector('[aria-labelledby="invite-title"]')).toBeNull();
  });
});
