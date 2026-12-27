import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { resetPixelTruth } from './flat';
import { EmptyPhotoNotice, EmptyPhotoOverlay, pictureLooksEmpty, resetEmptyVerdicts } from './emptyPhoto';

/** A whole JPEG file of `size` bytes (start and end markers), its pixels decided by the fake canvas below. */
const jpeg = (size: number) => {
  const b = new Uint8Array(size);
  b.set([0xff, 0xd8], 0);
  b.set([0xff, 0xd9], size - 2);
  return new Blob([b as BlobPart], { type: 'image/jpeg' });
};

// What the canvas reads back: a flat white picture, or a real one with variation.
const h = vi.hoisted(() => ({ flat: true, truthful: true }));
class FakeCanvas {
  constructor(
    public width: number,
    public height: number,
  ) {}
  getContext() {
    const w = this.width;
    return {
      fillStyle: '',
      fillRect: vi.fn(),
      drawImage: vi.fn(),
      getImageData: (_x: number, _y: number, gw: number, gh: number) => {
        if (w === 2) return { data: new Uint8ClampedArray(h.truthful ? [255, 0, 0, 255, 0, 0, 255, 255] : [9, 9, 9, 255, 9, 9, 9, 255]) };
        const d = new Uint8ClampedArray(gw * gh * 4).fill(255);
        if (!h.flat) for (let i = 0; i < d.length; i += 40) d[i] = 60;
        return { data: d };
      },
    };
  }
}

let root: Root | null = null;
let host: HTMLElement | null = null;
beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  h.flat = true;
  h.truthful = true;
  resetPixelTruth();
  resetEmptyVerdicts();
  vi.stubGlobal('OffscreenCanvas', FakeCanvas);
  vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 480, height: 640, close: vi.fn() })));
  await i18n.changeLanguage('en');
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = host = null;
  vi.unstubAllGlobals();
});

describe('pictureLooksEmpty: a photo saved empty is recognised, a real one never', () => {
  it('a small flat white thumbnail (a few kilobytes for 480 x 640) is empty', async () => {
    expect(await pictureLooksEmpty(jpeg(4000))).toBe(true);
  });

  it('a real picture (with variation) is not empty', async () => {
    h.flat = false;
    expect(await pictureLooksEmpty(jpeg(4000))).toBe(false);
  });

  it('a thumbnail too heavy to be empty is not even drawn (a device whose drawing fails cannot mark a real photo)', async () => {
    expect(await pictureLooksEmpty(jpeg(40_000))).toBe(false);
    expect(createImageBitmap).not.toHaveBeenCalled();
  });

  it('a small file with many bytes per pixel (a small real display copy) is not empty, even if it drew flat', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 100, height: 75, close: vi.fn() })));
    expect(await pictureLooksEmpty(jpeg(8000))).toBe(false);
  });

  it('a browser that hides pixels never marks a photo', async () => {
    h.truthful = false;
    expect(await pictureLooksEmpty(jpeg(4000))).toBe(false);
  });

  it('a file cut short is left to the other repair (not called empty)', async () => {
    const cut = new Blob([new Uint8Array([0xff, 0xd8, 1, 2, 3])], { type: 'image/jpeg' });
    expect(await pictureLooksEmpty(cut)).toBe(false);
  });
});

async function show(node: React.ReactNode) {
  URL.createObjectURL = vi.fn(() => 'blob:x');
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(node));
  await act(async () => {
    await new Promise((r) => setTimeout(r, 20));
  });
}

describe('what the dentist sees', () => {
  const emptyPhoto = { id: 'p1', thumb: jpeg(4000), w: 1200, h: 1600 };

  it('the photo panel says the photo came in empty and what to do, in English', async () => {
    await show(<EmptyPhotoNotice p={emptyPhoto} />);
    expect(host!.textContent).toContain('This photo came in empty');
    expect(host!.textContent).toContain('Add it again from your gallery');
  });

  it('and in Arabic', async () => {
    await i18n.changeLanguage('ar');
    await show(<EmptyPhotoNotice p={{ ...emptyPhoto, id: 'p2' }} />);
    expect(host!.textContent).toContain('هذه الصورة وصلت فارغة');
  });

  it('the tile shows "Empty photo" over the white square', async () => {
    await show(<EmptyPhotoOverlay p={{ ...emptyPhoto, id: 'p3' }} />);
    expect(host!.querySelector('[data-empty-photo]')?.textContent).toBe('Empty photo');
  });

  it('a real photo shows nothing extra', async () => {
    h.flat = false;
    await show(
      <>
        <EmptyPhotoOverlay p={{ ...emptyPhoto, id: 'p4' }} />
        <EmptyPhotoNotice p={{ ...emptyPhoto, id: 'p4' }} />
      </>,
    );
    expect(host!.innerHTML).toBe('');
  });
});
