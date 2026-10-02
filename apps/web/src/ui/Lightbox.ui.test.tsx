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
