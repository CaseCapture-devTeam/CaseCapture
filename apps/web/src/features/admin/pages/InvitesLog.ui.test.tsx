import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdminReferralRow, AdminReferralsResponse } from '@casecapture/shared';
import i18n from '@/i18n';

const list = vi.fn();
vi.mock('../api', () => ({ adminApi: { referrals: { list: (...args: unknown[]) => list(...args) } } }));

import { InvitesLog } from './InvitesLog';

let root: Root | null = null;
let host: HTMLElement | null = null;
const realMatchMedia = window.matchMedia;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  list.mockReset();
  await i18n.changeLanguage('en');
  setWide(true);
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  window.matchMedia = realMatchMedia;
});

/** The console's table is a real table from 768px and cards below: pick one. */
function setWide(wide: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: wide && query.includes('min-width: 768px'),
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;
}

const row = (n: number, over: Partial<AdminReferralRow> = {}): AdminReferralRow => ({
  inviteeId: `00000000-0000-4000-8000-00000000000${n}`,
  inviteeName: `Invited ${n}`,
  inviterId: '00000000-0000-4000-8000-0000000000aa',
  inviterName: 'Dr Inviter',
  registeredAt: '2026-10-01T10:00:00.000Z',
  status: 'waiting',
  inviterAmount: 0,
  inviteeAmount: 0,
  rewardedAt: null,
  ...over,
});
const page = (items: AdminReferralRow[], over: Partial<AdminReferralsResponse> = {}): AdminReferralsResponse => ({ items, total: items.length, nextCursor: null, pricePerCase: 1000, ...over });

async function show(props: Partial<{ status: string; inviter: string }> = {}, onFilter = vi.fn()) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<MemoryRouter><InvitesLog status={props.status ?? ''} inviter={props.inviter ?? ''} onFilter={onFilter} /></MemoryRouter>));
  await act(async () => new Promise((r) => setTimeout(r, 0)));
  return onFilter;
}

describe('InvitesLog (Owner Console)', () => {
  it('shows a loading state first', async () => {
    list.mockReturnValue(new Promise(() => undefined));
    await show();
    expect(host!.querySelector('[aria-busy]')).not.toBeNull();
  });

  it('shows an empty state when nobody was invited, and a different one when a filter hides everything', async () => {
    list.mockResolvedValue(page([]));
    await show();
    expect(host!.textContent).toContain('No invites yet');
    act(() => root?.unmount());
    host?.remove();
    list.mockResolvedValue(page([]));
    const onFilter = await show({ status: 'capped' });
    expect(host!.textContent).toContain('No invites match these filters');
    const clear = [...host!.querySelectorAll('button')].find((b) => b.textContent === 'Clear filters')!;
    act(() => clear.click());
    expect(onFilter).toHaveBeenCalledWith({ status: '', inviter: '' });
  });

  it('shows an error with Try again, and loads the rows on retry', async () => {
    list.mockRejectedValueOnce(new Error('boom')).mockResolvedValueOnce(page([row(1)]));
    await show();
    expect(host!.querySelector('[role="alert"]')).not.toBeNull();
    const retry = [...host!.querySelectorAll('button')].find((b) => /try again/i.test(b.textContent ?? ''))!;
    await act(async () => retry.click());
    expect(host!.textContent).toContain('Invited 1');
  });

  it('lists names as links to the dentist pages, the date, the status, the credits for each side and the rewarded date (table)', async () => {
    list.mockResolvedValue(
      page([
        row(1, { status: 'rewarded', inviterAmount: 2000, inviteeAmount: 1000, rewardedAt: '2026-10-02T10:00:00.000Z' }),
        row(2, { status: 'waiting' }),
        row(3, { status: 'capped', inviteeAmount: 1000, rewardedAt: '2026-10-03T10:00:00.000Z' }),
        row(4, { status: 'stopped', inviterName: 'Dr Stopped', inviterId: '00000000-0000-4000-8000-0000000000bb' }),
      ]),
    );
    await show();
    expect(host!.querySelector('table')).not.toBeNull();
    const text = host!.textContent ?? '';
    for (const label of ['Waiting', 'Rewarded', 'Rewarded, inviter over monthly limit', 'Inviter stopped']) expect(text).toContain(label);
    const hrefs = [...host!.querySelectorAll('a')].map((a) => a.getAttribute('href'));
    expect(hrefs).toEqual(expect.arrayContaining(['/admin/users/00000000-0000-4000-8000-0000000000aa', '/admin/users/00000000-0000-4000-8000-000000000001', '/admin/users/00000000-0000-4000-8000-0000000000bb']));
    // 2000 piasters at 1000 per case = 2 credits; the invited dentist's 1000 = 1 credit.
    expect(text).toContain('2 credits');
    expect(text).toContain('1 credit');
    expect(text).toContain('Not yet'); // the waiting row
    const tableRows = [...host!.querySelectorAll('tbody tr')];
    expect(tableRows).toHaveLength(4);
    expect(tableRows[0]!.textContent).toContain('Dr Inviter');
    expect(tableRows[0]!.textContent).toContain('Invited 1');
    // Links are tall enough to tap.
    expect((host!.querySelector('tbody a') as HTMLElement).className).toContain('pointer-coarse:min-h-11');
  });

  it('works as cards on a 375px phone: no table, every row still has its names, status and gifts', async () => {
    setWide(false);
    list.mockResolvedValue(page([row(1, { status: 'rewarded', inviterAmount: 2000, inviteeAmount: 1000, rewardedAt: '2026-10-02T10:00:00.000Z' })]));
    await show();
    expect(host!.querySelector('table')).toBeNull();
    const text = host!.textContent ?? '';
    expect(text).toContain('Dr Inviter');
    expect(text).toContain('Invited 1');
    expect(text).toContain('Rewarded');
    expect(text).toContain('Gift to the inviter');
    expect(text).toContain('2 credits');
  });

  it('passes the status and the inviter to the server, offers the status filter, and can drop the inviter filter', async () => {
    list.mockResolvedValue(page([row(1, { status: 'capped', inviteeAmount: 1000 })]));
    const onFilter = await show({ status: 'capped', inviter: '00000000-0000-4000-8000-0000000000aa' });
    expect(list.mock.calls[0]![0]).toMatchObject({ status: 'capped', inviterId: '00000000-0000-4000-8000-0000000000aa', limit: 50 });
    const select = host!.querySelector('select') as HTMLSelectElement;
    expect([...select.options].map((o) => o.value)).toEqual(['', 'waiting', 'rewarded', 'capped', 'stopped']);
    expect(select.value).toBe('capped');
    expect(host!.querySelector('label')?.textContent).toBe('Status');
    // The inviter filter shows the dentist's name and can be removed.
    const chip = [...host!.querySelectorAll('button')].find((b) => b.textContent === 'Dr Inviter')!;
    act(() => chip.click());
    expect(onFilter).toHaveBeenCalledWith({ inviter: '' });
    act(() => {
      select.value = 'stopped';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(onFilter).toHaveBeenCalledWith({ status: 'stopped' });
  });

  it('ignores an unknown status in the address bar', async () => {
    list.mockResolvedValue(page([]));
    await show({ status: 'nonsense' });
    expect(list.mock.calls[0]![0].status).toBeUndefined();
  });

  it('loads more with the cursor and shows how many of the total are shown', async () => {
    list.mockResolvedValueOnce(page([row(1), row(2)], { total: 3, nextCursor: 'next' })).mockResolvedValueOnce(page([row(3)], { total: 3 }));
    await show();
    expect(host!.textContent).toContain('Invited 2');
    expect(host!.textContent).not.toContain('Invited 3');
    const more = [...host!.querySelectorAll('button')].find((b) => /load more/i.test(b.textContent ?? ''))!;
    await act(async () => more.click());
    expect(list.mock.calls[1]![0].cursor).toBe('next');
    expect(host!.textContent).toContain('Invited 3');
  });

  it('reads in Arabic (right-to-left labels and statuses)', async () => {
    await i18n.changeLanguage('ar');
    list.mockResolvedValue(page([row(1, { status: 'stopped' }), row(2, { status: 'capped', inviteeAmount: 1000, rewardedAt: '2026-10-03T10:00:00.000Z' })]));
    await show();
    const text = host!.textContent ?? '';
    expect(text).toContain('الداعي موقوف');
    expect(text).toContain('تمت المكافأة، الداعي تجاوز الحد الشهري');
    expect(text).toContain('الداعي ← الطبيب المدعو');
    expect(text).toContain('رصيد واحد');
    await i18n.changeLanguage('en');
  });
});
