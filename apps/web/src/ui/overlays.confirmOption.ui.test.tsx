import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ConfirmHost, confirmDialog, confirmDialogWithOption, dismissAllConfirms } from './overlays';

let root: Root | null = null;
let host: HTMLElement | null = null;
beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(async () => {
  dismissAllConfirms();
  await act(async () => void (await new Promise((r) => setTimeout(r, 80))));
  await act(async () => root?.unmount());
  host?.remove();
  root = host = null;
});
async function mount() {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<ConfirmHost />));
}
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 60))));
const box = () => document.querySelector<HTMLInputElement>('input[type="checkbox"]');
const button = (label: string) => [...document.querySelectorAll('button')].find((b) => b.textContent === label) as HTMLButtonElement;

describe('a confirm question with an extra choice', () => {
  it('shows the box OFF, gives its state back with the answer, and starts off again for the next question', async () => {
    await mount();
    let answer: { ok: boolean; checked: boolean } | null = null;
    void confirmDialogWithOption({ title: 'Delete?', confirmLabel: 'Delete', option: { label: 'Also bin the folder' } }).then((a) => (answer = a));
    await settle();
    expect(document.body.textContent).toContain('Also bin the folder');
    expect(box()!.checked).toBe(false);
    await act(async () => box()!.click());
    expect(box()!.checked).toBe(true);
    await act(async () => button('Delete').click());
    expect(answer).toEqual({ ok: true, checked: true });

    void confirmDialogWithOption({ title: 'Again?', confirmLabel: 'Delete', option: { label: 'Also bin the folder' } }).then((a) => (answer = a));
    await settle();
    expect(box()!.checked).toBe(false);
    await act(async () => button('Delete').click());
    expect(answer).toEqual({ ok: true, checked: false });
  });

  it('cancelling gives checked: false whatever the box says; a question without an option shows no box', async () => {
    await mount();
    let answer: { ok: boolean; checked: boolean } | null = null;
    void confirmDialogWithOption({ title: 'Delete?', confirmLabel: 'Delete', cancelLabel: 'Cancel', option: { label: 'Also bin the folder' } }).then((a) => (answer = a));
    await settle();
    await act(async () => box()!.click());
    await act(async () => button('Cancel').click());
    expect(answer).toEqual({ ok: false, checked: false });

    let plain: boolean | null = null;
    void confirmDialog({ title: 'Sure?', confirmLabel: 'Yes' }).then((a) => (plain = a));
    await settle();
    expect(box()).toBeNull();
    await act(async () => button('Yes').click());
    expect(plain).toBe(true);
  });

  it('without the option (Drive not connected) the delete question has no box', async () => {
    await mount();
    void confirmDialogWithOption({ title: 'Delete?', confirmLabel: 'Delete', option: undefined });
    await settle();
    expect(box()).toBeNull();
  });
});
