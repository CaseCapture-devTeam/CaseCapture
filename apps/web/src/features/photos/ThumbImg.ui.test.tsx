import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ whole: vi.fn(async () => true), repair: vi.fn(async () => true) }));
vi.mock('./thumbCheck', () => ({ blobLooksWhole: h.whole }));
vi.mock('./tinyRepair', () => ({ repairThumbCopy: h.repair }));

import { ThumbImg } from './ThumbImg';
import { resetThumbUrls, type ThumbSource } from './thumbUrl';

let root: Root | null = null;
let host: HTMLElement | null = null;
let made = 0;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => {
  made = 0;
  resetThumbUrls();
  h.whole.mockReset().mockResolvedValue(true);
  h.repair.mockReset().mockResolvedValue(true);
  URL.createObjectURL = vi.fn(() => `blob:test/${++made}`);
  URL.revokeObjectURL = vi.fn();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
});

const source = (id = 'p1', size = 2000): ThumbSource => ({ id, thumb: new Blob([new Uint8Array(size)], { type: 'image/jpeg' }), w: 4, h: 3 });
const img = () => host!.querySelector('img');
const show = async (s: ThumbSource | null) => {
  await act(async () => {
    root!.render(<ThumbImg source={s} imgClassName="x" />);
  });
  // (the look at the file's first and last bytes answers a moment later)
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
};

describe('ThumbImg', () => {
  it('draws the picture, and keeps the same address when the photo is read again', async () => {
    await show(source());
    expect(img()?.getAttribute('src')).toBe('blob:test/1');
    await show(source());
    expect(img()?.getAttribute('src')).toBe('blob:test/1');
    expect(made).toBe(1);
    expect(h.repair).not.toHaveBeenCalled();
  });

  it('shows a neutral icon, not a white box, when there is no picture', async () => {
    await show(null);
    expect(img()).toBeNull();
    expect(host!.querySelector('svg')).not.toBeNull();
  });

  it('a picture that is known to be cut short is replaced by the icon at once, and made again from the full picture', async () => {
    h.whole.mockResolvedValue(false);
    await show(source('cut1'));
    expect(img()).toBeNull();
    expect(host!.querySelector('svg')).not.toBeNull();
    expect(h.repair).toHaveBeenCalledWith('cut1');
  });

  it('a picture the browser cannot draw (error) shows the icon and asks for the repair; a repaired copy brings the picture back', async () => {
    await show(source());
    await act(async () => {
      img()!.dispatchEvent(new Event('error'));
    });
    expect(img()).toBeNull();
    expect(host!.querySelector('svg')).not.toBeNull();
    expect(h.repair).toHaveBeenCalledWith('p1');
    // the repaired copy is another picture (another size): it is drawn
    await show(source('p1', 2500));
    expect(img()).not.toBeNull();
  });

  it('a picture that decodes to a thin strip or nothing (1 pixel) is treated the same way', async () => {
    await show(source());
    const el = img()!;
    Object.defineProperty(el, 'naturalWidth', { value: 1 });
    Object.defineProperty(el, 'naturalHeight', { value: 1 });
    await act(async () => {
      el.dispatchEvent(new Event('load'));
    });
    expect(img()).toBeNull();
    expect(h.repair).toHaveBeenCalledWith('p1');
  });
});
