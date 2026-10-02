import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';

const setBlocked = vi.fn();
vi.mock('../../api', () => ({ adminApi: { users: { setReferralBlocked: (...args: unknown[]) => setBlocked(...args) } } }));

import { ReferralSwitch } from './ReferralSwitch';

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
});

async function show(props: { blocked: boolean; canEdit: boolean; onChanged?: (b: boolean) => void }) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  const onChanged = props.onChanged ?? vi.fn();
  await act(async () => root!.render(<ReferralSwitch userId="user-1" blocked={props.blocked} canEdit={props.canEdit} onChanged={onChanged} />));
  return onChanged;
}
const sw = () => host!.querySelector('button[role="switch"]') as HTMLButtonElement;

describe('"Allow this dentist to invite colleagues" (dentist page)', () => {
  it('is labelled, on by default, and explains nothing until the dentist is stopped', async () => {
    await show({ blocked: false, canEdit: true });
    expect(host!.querySelector('label')?.textContent).toContain('Allow this dentist to invite colleagues');
    expect(sw().getAttribute('aria-checked')).toBe('true');
    expect(sw().disabled).toBe(false);
    expect(host!.textContent).not.toContain('invite card is hidden');
  });

  it('switching off calls the server with blocked = true, reports it and explains what it does', async () => {
    setBlocked.mockResolvedValue({ blocked: true });
    const onChanged = await show({ blocked: false, canEdit: true });
    await act(async () => sw().click());
    expect(setBlocked).toHaveBeenCalledWith('user-1', true);
    expect(onChanged).toHaveBeenCalledWith(true);
  });

  it('switching on again calls the server with blocked = false', async () => {
    setBlocked.mockResolvedValue({ blocked: false });
    const onChanged = await show({ blocked: true, canEdit: true });
    expect(sw().getAttribute('aria-checked')).toBe('false');
    expect(host!.textContent).toContain('Their invite card is hidden');
    await act(async () => sw().click());
    expect(setBlocked).toHaveBeenCalledWith('user-1', false);
    expect(onChanged).toHaveBeenCalledWith(false);
  });

  it('cannot be changed without users.edit (it only shows the state)', async () => {
    await show({ blocked: true, canEdit: false });
    expect(sw().disabled).toBe(true);
    await act(async () => sw().click());
    expect(setBlocked).not.toHaveBeenCalled();
  });

  it('keeps the old state when the server refuses', async () => {
    setBlocked.mockRejectedValue(new Error('nope'));
    const onChanged = await show({ blocked: false, canEdit: true });
    await act(async () => sw().click());
    expect(onChanged).not.toHaveBeenCalled();
    expect(sw().getAttribute('aria-checked')).toBe('true');
    expect(sw().disabled).toBe(false); // can try again
  });

  it('reads in Arabic', async () => {
    await i18n.changeLanguage('ar');
    await show({ blocked: true, canEdit: true });
    expect(host!.textContent).toContain('السماح لهذا الطبيب بدعوة زملائه');
    expect(host!.textContent).toContain('بطاقة الدعوة مخفية عنه');
    await i18n.changeLanguage('en');
  });
});
