import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { ApiError } from '@/features/auth/api';

const setBlocked = vi.fn();
vi.mock('../../api', () => ({ adminApi: { users: { setWhatsappBlocked: (...args: unknown[]) => setBlocked(...args) } } }));

import { ToastHost } from '@/ui/overlays';
import { WhatsappSwitch } from './WhatsappSwitch';

let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  setBlocked.mockReset();
  await i18n.changeLanguage('en');
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  document.body.innerHTML = '';
});

async function show(props: { blocked: boolean; canEdit: boolean }) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  const onChanged = vi.fn();
  await act(async () =>
    root!.render(
      <>
        <WhatsappSwitch userId="user-1" blocked={props.blocked} canEdit={props.canEdit} onChanged={onChanged} />
        <ToastHost />
      </>,
    ),
  );
  return onChanged;
}
const sw = () => host!.querySelector('button[role="switch"]') as HTMLButtonElement;

describe('"Include this dentist in WhatsApp outreach lists" (dentist page)', () => {
  it('is on by default and says nothing until the dentist is excluded', async () => {
    await show({ blocked: false, canEdit: true });
    expect(host!.querySelector('label')?.textContent).toContain('Include this dentist in WhatsApp outreach lists');
    expect(sw().getAttribute('aria-checked')).toBe('true');
    expect(host!.textContent).not.toContain('asked not to be contacted');
  });

  it('switching off sends blocked = true, reports it and explains it', async () => {
    setBlocked.mockResolvedValue({ blocked: true });
    const onChanged = await show({ blocked: false, canEdit: true });
    await act(async () => sw().click());
    expect(setBlocked).toHaveBeenCalledWith('user-1', true);
    expect(onChanged).toHaveBeenCalledWith(true);
    expect(document.body.textContent).toContain('will not appear on WhatsApp lists any more');
  });

  it('switching back on sends blocked = false', async () => {
    setBlocked.mockResolvedValue({ blocked: false });
    const onChanged = await show({ blocked: true, canEdit: true });
    expect(sw().getAttribute('aria-checked')).toBe('false');
    expect(host!.textContent).toContain('hidden from every outreach list');
    await act(async () => sw().click());
    expect(setBlocked).toHaveBeenCalledWith('user-1', false);
    expect(onChanged).toHaveBeenCalledWith(false);
  });

  it('cannot be changed without permission to edit users, and shows the server\'s refusal otherwise', async () => {
    await show({ blocked: false, canEdit: false });
    expect(sw().disabled).toBe(true);
    act(() => root?.unmount());
    host?.remove();
    setBlocked.mockRejectedValue(new ApiError(403, 'forbidden', 'x'));
    const onChanged = await show({ blocked: false, canEdit: true });
    await act(async () => sw().click());
    await act(async () => void (await new Promise((r) => setTimeout(r, 20))));
    expect(onChanged).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('You don’t have permission to do this.');
  });

  it('Arabic', async () => {
    await i18n.changeLanguage('ar');
    await show({ blocked: true, canEdit: true });
    expect(host!.textContent).toContain('إدراج هذا الطبيب في قوائم التواصل عبر واتساب');
    expect(host!.textContent).toContain('طلب ألا يُتواصل معه عبر واتساب');
  });
});
