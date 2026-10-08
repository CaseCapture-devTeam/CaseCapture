import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { thumbBlob, thumbUrl, type ThumbSource } from './thumbUrl';
import { thumbKey } from './tiny';

let made = 0;
const created: Blob[] = [];
beforeEach(() => {
  made = 0;
  created.length = 0;
  URL.createObjectURL = vi.fn((b: Blob) => {
    created.push(b);
    return `blob:test/${++made}`;
  });
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => vi.restoreAllMocks());

const bytes = (n: number) => new Uint8Array(n).fill(9).buffer;
const thumb = (size: number) => new Blob([new Uint8Array(size)], { type: 'image/jpeg' });
const source = (over: Partial<ThumbSource> = {}): ThumbSource => {
  const t = thumb(2000);
  const base = { thumb: t, w: 800, h: 600 };
  return { ...base, tiny: bytes(300), tinyType: 'image/jpeg', tinyOf: thumbKey(base), ...over };
};

describe('thumbUrl: the picture address of a thumbnail', () => {
  it('uses the small copy kept in the row when it belongs to the current thumbnail', () => {
    const s = source();
    const url = thumbUrl(s);
    expect(url).toBe('blob:test/1');
    expect(created[0]).not.toBe(s.thumb);
    expect(created[0]!.size).toBe(300);
    expect(created[0]!.type).toBe('image/jpeg');
  });

  it('falls back to the stored thumbnail when there is no copy', () => {
    const s = source({ tiny: undefined, tinyOf: undefined, tinyType: undefined });
    thumbUrl(s);
    expect(created[0]).toBe(s.thumb);
  });

  it('falls back when the copy is of another thumbnail (replaced, or a different size/dimensions)', () => {
    const s = source({ tinyOf: '1:image/jpeg:800x600' });
    expect(thumbBlob(s)).toBe(s.thumb);
    const resized = source();
    expect(thumbBlob({ ...resized, w: 600, h: 800 })).toBe(resized.thumb);
    const swapped = thumb(2001);
    expect(thumbBlob({ ...resized, thumb: swapped })).toBe(swapped);
  });

  it('falls back for an empty or damaged copy', () => {
    const s = source();
    expect(thumbBlob({ ...s, tiny: new ArrayBuffer(0) })).toBe(s.thumb);
    expect(thumbBlob({ ...s, tiny: { not: 'bytes' } as unknown as ArrayBuffer })).toBe(s.thumb);
  });

  it('the address is the same from one call to the next, and a copy is one in-memory Blob', () => {
    const s = source();
    expect(thumbUrl(s)).toBe(thumbUrl(s));
    expect(thumbUrl({ ...s })).toBe(thumbUrl(s)); // a re-render with a copied row object still holds the same bytes
    expect(made).toBe(1);
  });

  it('after the thumbnail changes (and a new copy is made) the address is a different one', () => {
    const s = source();
    const first = thumbUrl(s);
    const base = { thumb: thumb(2500), w: 800, h: 600 };
    const next = { ...base, tiny: bytes(310), tinyType: 'image/jpeg', tinyOf: thumbKey(base) };
    expect(thumbUrl(next)).not.toBe(first);
    // and a changed thumbnail with the OLD copy never shows the old picture
    expect(thumbBlob({ ...s, thumb: thumb(2500) })).not.toBe(thumbBlob(s));
  });

  it('answers undefined for no photo, and the stored thumbnail address is stable too', () => {
    expect(thumbUrl(undefined)).toBeUndefined();
    expect(thumbUrl(null)).toBeUndefined();
    const s = source({ tiny: undefined });
    expect(thumbUrl(s)).toBe(thumbUrl(s));
  });
});
