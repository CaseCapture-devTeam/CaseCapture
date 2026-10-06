import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdminMeResponse, InsightsDigestStatus } from '@casecapture/shared';
import i18n from '@/i18n';

const status = vi.fn();
const setEnabled = vi.fn();
const send = vi.fn();
const toast = vi.fn();
vi.mock('../api', () => ({ adminApi: { insightsDigest: { status: () => status(), setEnabled: (v: boolean) => setEnabled(v), send: () => send() } } }));
vi.mock('@/ui/overlays', () => ({ toast: (...args: unknown[]) => toast(...args) }));

import { useAdmin } from '../access';
import { DigestControls } from './DigestControls';

let root: Root | null = null;
let host: HTMLElement | null = null;

const ON: InsightsDigestStatus = { enabled: true, lastSentAt: '2026-10-04T05:00:00.000Z', mailReady: true, owners: 2 };

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  status.mockReset();
  setEnabled.mockReset();
  send.mockReset();
  toast.mockReset();
  status.mockResolvedValue(ON);
  await i18n.changeLanguage('en');
  setRole('owner');
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  useAdmin.getState().reset();
});

function setRole(role: 'owner' | 'manager') {
  useAdmin.setState({ status: 'ready', me: { role, permissions: ['insights.view'] } as unknown as AdminMeResponse });
}
const tick = () => act(async () => new Promise((r) => setTimeout(r, 0)));
async function show() {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<DigestControls lang={i18n.language} />));
  await tick();
}
const sw = () => host!.querySelector('[role="switch"]') as HTMLButtonElement;
const sendButton = () => [...host!.querySelectorAll('button')].find((b) => b.textContent?.includes('Send me this now')) as HTMLButtonElement;
const click = (el: Element) => act(async () => (el as HTMLElement).click());

describe('the weekly e-mail row of the Insights page', () => {
  it('shows the switch, who it goes to and when it last went', async () => {
    await show();
    expect(sw().getAttribute('aria-checked')).toBe('true');
    expect(host!.textContent).toContain('Weekly e-mail, Sundays 8:00');
    expect(host!.textContent).toContain('Goes to 2 owner accounts');
    expect(host!.textContent).toMatch(/Last sent 4 Oct 2026/);
    expect(host!.querySelector('[data-testid="digest-mail-note"]')).toBeNull();
  });

  it('says "1 owner account", "not sent yet", and what to do when there is no owner at all', async () => {
    status.mockResolvedValue({ enabled: false, lastSentAt: null, mailReady: true, owners: 1 });
    await show();
    expect(sw().getAttribute('aria-checked')).toBe('false');
    expect(host!.textContent).toContain('Goes to 1 owner account');
    expect(host!.textContent).not.toContain('accounts');
    expect(host!.textContent).toContain('Not sent yet');
    act(() => root?.unmount());
    host?.remove();
    status.mockResolvedValue({ ...ON, owners: 0 });
    await show();
    expect(host!.textContent).toContain('There is no active owner account to send it to');
  });

  it('lets the owner switch it off and tells them', async () => {
    setEnabled.mockResolvedValue({ ...ON, enabled: false });
    await show();
    expect(sw().disabled).toBe(false);
    await click(sw());
    expect(setEnabled).toHaveBeenCalledWith(false);
    expect(sw().getAttribute('aria-checked')).toBe('false');
    expect(toast).toHaveBeenCalledWith('The weekly e-mail is off', { tone: 'ok' });
  });

  it('keeps the old state and shows the reason when saving the switch fails', async () => {
    setEnabled.mockRejectedValue(new Error('network'));
    await show();
    await click(sw());
    expect(sw().getAttribute('aria-checked')).toBe('true');
    expect(toast).toHaveBeenCalledWith(expect.any(String), { tone: 'error' });
  });

  it('is read-only for anyone but the owner, with the reason written next to it', async () => {
    setRole('manager');
    await show();
    expect(sw().disabled).toBe(true);
    expect(host!.textContent).toContain('Only the owner can change this');
    await click(sw());
    expect(setEnabled).not.toHaveBeenCalled();
    // but they can still send it to themselves
    expect(sendButton().disabled).toBe(false);
  });

  it('"Send me this now" says where it went', async () => {
    send.mockResolvedValue({ delivered: true, to: 'me@example.com' });
    await show();
    await click(sendButton());
    expect(send).toHaveBeenCalledTimes(1);
    expect(toast).toHaveBeenCalledWith('Sent to me@example.com', { tone: 'ok' });
  });

  it('says the e-mail only went to the server log when no mail key is set up, in the toast and in a quiet note', async () => {
    status.mockResolvedValue({ ...ON, mailReady: false });
    send.mockResolvedValue({ delivered: false, to: 'me@example.com' });
    await show();
    const note = host!.querySelector('[data-testid="digest-mail-note"]');
    expect(note?.textContent).toBe('Written to the server log only: e-mail sending is not set up on this server');
    await click(sendButton());
    expect(toast).toHaveBeenCalledWith('Written to the server log only: e-mail sending is not set up on this server', { tone: 'default' });
  });

  it('shows why a send failed and lets them try again', async () => {
    send.mockRejectedValueOnce(Object.assign(new Error('x'), { status: 502, code: 'mail_failed' }));
    send.mockResolvedValueOnce({ delivered: true, to: 'me@example.com' });
    await show();
    await click(sendButton());
    expect(toast).toHaveBeenLastCalledWith(expect.any(String), { tone: 'error' });
    expect(sendButton().disabled).toBe(false);
    await click(sendButton());
    expect(toast).toHaveBeenLastCalledWith('Sent to me@example.com', { tone: 'ok' });
  });

  it('shows a loading placeholder, then an error with a retry when the status cannot be read', async () => {
    status.mockReturnValueOnce(new Promise(() => undefined));
    await show();
    expect(host!.querySelector('[aria-busy]')).not.toBeNull();
    act(() => root?.unmount());
    host?.remove();
    status.mockRejectedValueOnce(new Error('offline'));
    status.mockResolvedValueOnce(ON);
    await show();
    expect(host!.querySelector('[role="alert"]')).not.toBeNull();
    const retry = [...host!.querySelectorAll('button')].find((b) => b.textContent === 'Retry' || b.textContent === i18n.t('common.retry')) as HTMLButtonElement;
    await click(retry);
    await tick();
    expect(sw().getAttribute('aria-checked')).toBe('true');
  });

  it('reads in Arabic', async () => {
    await i18n.changeLanguage('ar');
    await show();
    expect(host!.textContent).toContain('بريد أسبوعي، أيام الأحد الساعة 8:00');
    expect(host!.textContent).toContain('يصل إلى حسابي مالك');
    expect(sendButton).toBeDefined();
    expect(host!.textContent).toContain('أرسِل لي هذا الآن');
  });
});
