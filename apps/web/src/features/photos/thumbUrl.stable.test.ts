import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetThumbUrl, resetThumbUrls, thumbUrl, type ThumbSource } from './thumbUrl';
import { thumbKey } from './tiny';

let made = 0;
beforeEach(() => {
  vi.useFakeTimers();
  made = 0;
  resetThumbUrls();
  URL.createObjectURL = vi.fn(() => `blob:test/${++made}`);
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const thumb = (size: number) => new Blob([new Uint8Array(size)], { type: 'image/jpeg' });
const bytes = (n: number, fill = 9) => new Uint8Array(n).fill(fill).buffer;
/** The same photo read from the database again: new Blob and ArrayBuffer objects, same content. */
const read = (id: string, over: Partial<ThumbSource> = {}): ThumbSource => {
  const base = { thumb: thumb(2000), w: 800, h: 600 };
  return { id, ...base, tiny: bytes(300), tinyType: 'image/jpeg', tinyOf: thumbKey(base), ...over };
};

describe('thumbUrl keeps a photo\'s address while the picture is the same', () => {
  it('the same photo read again from the database (new Blob objects) keeps its address: no new address, no blank flash', () => {
    const first = thumbUrl(read('p1'));
    const second = thumbUrl(read('p1'));
    const third = thumbUrl(read('p1'));
    expect(first).toBe('blob:test/1');
    expect(second).toBe(first);
    expect(third).toBe(first);
    expect(made).toBe(1);
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();
  });

  it('another photo gets its own address', () => {
    expect(thumbUrl(read('p1'))).not.toBe(thumbUrl(read('p2')));
  });

  it('without a tiny copy the stored thumbnail is used, and is also stable by its size', () => {
    const a = thumbUrl(read('p1', { tiny: undefined, tinyOf: undefined, tinyType: undefined }));
    const b = thumbUrl(read('p1', { tiny: undefined, tinyOf: undefined, tinyType: undefined }));
    expect(a).toBe(b);
    expect(made).toBe(1);
  });

  it('a different picture (the copy was made again) gets a new address', () => {
    const old = thumbUrl(read('p1'));
    const fresh = thumbUrl(read('p1', { tiny: bytes(412, 3) }));
    expect(fresh).not.toBe(old);
    expect(thumbUrl(read('p1', { tiny: bytes(412, 3) }))).toBe(fresh);
  });

  it('a copy of the same length but other content is another picture', () => {
    const a = thumbUrl(read('p1', { tiny: bytes(300, 1) }));
    const b = thumbUrl(read('p1', { tiny: bytes(300, 2) }));
    expect(a).not.toBe(b);
  });

  it('forgetThumbUrl makes the next call a new address', () => {
    const a = thumbUrl(read('p1'));
    forgetThumbUrl('p1');
    expect(thumbUrl(read('p1'))).not.toBe(a);
  });

  it('a source without an id keeps the old behaviour (one address per Blob)', () => {
    const s = read('p1');
    const noId = { ...s, id: undefined };
    expect(thumbUrl(noId)).toBe(thumbUrl(noId));
  });
});
