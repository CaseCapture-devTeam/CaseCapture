import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { getSpecialty } from '@/app/stores';
import type { PhotoRecord } from '@/domain/types';
import { thumbKey } from '@/features/photos/tiny';
import { blankCase } from '../repo';
import { PhotoTile } from './PhotoTile';

// Every picture address is made from the size of the Blob it is for, so the test can tell the stored thumbnail (2000) from the display copy (300).
vi.mock('@/lib/hooks', async (orig) => ({
  ...(await orig<typeof import('@/lib/hooks')>()),
  objectUrl: (b?: { size: number }) => (b ? `blob:${b.size}` : undefined),
}));

let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = host = null;
});

const pic = (size: number) => ({ size, type: 'image/jpeg' }) as unknown as Blob;
const base: PhotoRecord = { id: 'p1', caseId: 'c1', name: 'a.jpg', category: 'extraoral', order: 0, cover: false, w: 4, h: 3, blob: pic(900), thumb: pic(2000), mime: 'image/jpeg', createdAt: 1, updatedAt: 1 };

async function show(p: PhotoRecord) {
  URL.createObjectURL = vi.fn((b: Blob) => `blob:${b.size}`);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  const c = blankCase(getSpecialty('endo'));
  await act(async () => root!.render(<PhotoTile p={p} c={c} flash={false} handle={{}} onSelect={() => undefined} />));
  return host.querySelector('img')?.getAttribute('src');
}

describe('a photo tile', () => {
  it('draws the small copy kept in the photo when it belongs to the thumbnail', async () => {
    expect(await show({ ...base, tiny: new ArrayBuffer(300), tinyType: 'image/jpeg', tinyOf: thumbKey(base) })).toBe('blob:300');
  });

  it('draws the stored thumbnail without a copy, or with a copy of another thumbnail', async () => {
    expect(await show(base)).toBe('blob:2000');
    await act(async () => root?.unmount());
    host?.remove();
    expect(await show({ ...base, tiny: new ArrayBuffer(300), tinyType: 'image/jpeg', tinyOf: '5:image/jpeg:4x3' })).toBe('blob:2000');
  });
});
