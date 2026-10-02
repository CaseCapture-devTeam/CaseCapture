import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import { LightboxHost, useLightbox } from './Lightbox';

let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(async () => {
  act(() => useLightbox.getState().close());
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  await i18n.changeLanguage('en');
});

async function show(lang: 'en' | 'ar') {
  await i18n.changeLanguage(lang);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(<LightboxHost />));
  act(() => useLightbox.getState().open([{ src: 'a.png' }, { src: 'b.png' }], 0));
}
const labels = () => [...document.querySelectorAll('[role="dialog"] button')].map((b) => b.getAttribute('aria-label'));

describe('Lightbox', () => {
  it('names Close, Previous and Next in English', async () => {
    await show('en');
    expect(labels()).toEqual(['Close', 'Previous', 'Next']);
  });

  it('names Close, Previous and Next in Arabic', async () => {
    await show('ar');
    expect(labels()).toEqual(['إغلاق', 'السابق', 'التالي']);
  });
});

describe('Lightbox with the photo editor', () => {
  const buttons = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"] button')];
  const text = (t: string) => buttons().find((b) => b.textContent === t);
  const img = () => document.querySelector<HTMLImageElement>('[role="dialog"] img')!.getAttribute('src');

  it('shows no Edit and no "Show original" for a plain photo', async () => {
    await show('en');
    expect(text('Edit photo')).toBeUndefined();
    expect(text('Show original')).toBeUndefined();
  });

  it('Edit closes the viewer first and then opens the editor', async () => {
    await i18n.changeLanguage('en');
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    const order: string[] = [];
    act(() => root!.render(<LightboxHost />));
    act(() => useLightbox.getState().open([{ src: 'a.png', onEdit: () => order.push(`edit while index=${useLightbox.getState().index}`) }], 0));
    await act(async () => text('Edit photo')!.click());
    expect(order).toEqual(['edit while index=-1']);
  });

  it('"Show original" and "Show edited" switch the picture, and a different photo starts on the edited picture again', async () => {
    await i18n.changeLanguage('en');
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => root!.render(<LightboxHost />));
    act(() => useLightbox.getState().open([{ src: 'edited.png', origSrc: 'orig.png' }, { src: 'other.png', origSrc: 'other-orig.png' }], 0));
    expect(img()).toBe('edited.png');
    await act(async () => text('Show original')!.click());
    expect(img()).toBe('orig.png');
    expect(text('Show edited')!.getAttribute('aria-pressed')).toBe('true');
    await act(async () => text('Show edited')!.click());
    expect(img()).toBe('edited.png');
    await act(async () => text('Show original')!.click());
    act(() => useLightbox.getState().go(1));
    expect(img()).toBe('other.png');
    expect(text('Show original')).toBeTruthy();
  });

  it('is in Arabic too', async () => {
    await i18n.changeLanguage('ar');
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => root!.render(<LightboxHost />));
    act(() => useLightbox.getState().open([{ src: 'a.png', origSrc: 'o.png', onEdit: () => undefined }], 0));
    expect(text('تعديل الصورة')).toBeTruthy();
    expect(text('عرض الأصل')).toBeTruthy();
  });
});
