import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReferralDto } from '@casecapture/shared';
import i18n from '@/i18n';
import { useSession } from '@/features/auth/session';
import { InviteCard } from './InviteCard';
import { useReferral } from './store';

const BASE: ReferralDto = { enabled: true, code: 'ACDEF34', link: 'http://x/register?ref=ACDEF34', inviterCredits: 3, inviteeCredits: 3, invited: 3, joined: 1 };
let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  useSession.setState({ online: true });
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  useReferral.getState().reset();
});

async function show(state: Partial<ReturnType<typeof useReferral.getState>>) {
  useReferral.setState({ load: vi.fn(async () => undefined), ...state });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<InviteCard />));
}

describe('InviteCard', () => {
  it('shows the reward, the link, the buttons and the counters', async () => {
    await show({ data: BASE, state: 'ready' });
    const text = host!.textContent ?? '';
    expect(text).toContain('Give 3 free cases, get 3 free cases');
    expect(text).toContain('3 invited · 1 joined');
    expect((host!.querySelector('input[readonly]') as HTMLInputElement).value).toMatch(/\/register\?ref=ACDEF34$/);
    const labels = [...host!.querySelectorAll('button, a')].map((el) => el.textContent?.trim());
    expect(labels).toEqual(expect.arrayContaining(['Copy', 'WhatsApp']));
    const wa = [...host!.querySelectorAll('a')].find((a) => a.textContent === 'WhatsApp') as HTMLAnchorElement;
    expect(wa.href.startsWith('https://wa.me/?text=')).toBe(true);
    expect(decodeURIComponent(wa.href)).toContain('ACDEF34');
  });

  it('is hidden when the owner switched invites off', async () => {
    await show({ data: { ...BASE, enabled: false, code: null, link: null }, state: 'ready' });
    expect(host!.textContent).toBe('');
  });

  it('says so when it cannot load, and offers a retry', async () => {
    await show({ data: null, state: 'error' });
    expect(host!.textContent).toContain('We could not load your invite link.');
    expect([...host!.querySelectorAll('button')].some((b) => b.textContent === 'Try again')).toBe(true);
  });

  it('works in Arabic with the reward in the right plural', async () => {
    await i18n.changeLanguage('ar');
    await show({ data: { ...BASE, inviteeCredits: 2, inviterCredits: 1 }, state: 'ready' });
    expect(host!.textContent).toContain('امنح حالتان مجانيتان، واحصل على حالة مجانية واحدة');
    await i18n.changeLanguage('en');
  });
});
