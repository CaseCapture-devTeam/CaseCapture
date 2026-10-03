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
  await act(async () => root!.render(<MemoryRouter initialEntries={['/cases']}><Library /></MemoryRouter>));
  for (let i = 0; i < 40 && host.querySelectorAll('input[type="checkbox"]').length === 0; i++) await act(async () => new Promise((r) => setTimeout(r, 50)));
}
const chip = () => host!.querySelector<HTMLButtonElement>('[data-invite-chip]');
const buttonByText = (re: RegExp) => [...host!.querySelectorAll('button')].find((b) => re.test(b.textContent ?? ''))!;

describe('Cases page', () => {
  it('has no invite chip beside New case (the chip lives on Home, Plans and the export step)', async () => {
    await db.cases.add(blankCase(getSpecialty('endo')));
    await render();
    expect(chip()).toBeNull();
    expect(buttonByText(/^New case$/i)).toBeTruthy();
  });

  it('shows the Cases / My templates tabs under the header, with Cases open, above the toolbar', async () => {
    await db.cases.add(blankCase(getSpecialty('endo')));
    await render();
    const nav = host!.querySelector('nav[aria-label="Cases sections"]')!;
    expect(nav).toBeTruthy();
    expect([...nav.querySelectorAll('a')].map((a) => [a.textContent, a.getAttribute('href'), a.getAttribute('aria-current')])).toEqual([
      ['Cases', '/cases', 'page'],
      ['My templates', '/cases/templates', null],
    ]);
    const h1 = host!.querySelector('h1')!;
    const toolbar = host!.querySelector('input[type="text"], input:not([type])')!.closest('.sticky')!;
    expect(h1.compareDocumentPosition(nav) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(nav.compareDocumentPosition(toolbar) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('hides the tabs in the trash (a corner of the case list), and brings them back', async () => {
    await db.cases.add(blankCase(getSpecialty('endo')));
    await render();
    await act(async () => buttonByText(/^Trash$/i).click());
    expect(host!.querySelector('nav[aria-label="Cases sections"]')).toBeNull();
    await act(async () => buttonByText(/^Trash$/i).click());
    expect(host!.querySelector('nav[aria-label="Cases sections"]')).not.toBeNull();
  });
});
