import { describe, expect, it } from 'vitest';
import { imageSize } from './imageSize';

const b64 = (bytes: number[] | Uint8Array) => Buffer.from(bytes).toString('base64');
/** The first bytes of a PNG: the signature and the IHDR chunk that holds the size (all that `imageSize` reads). */
const png = (w: number, h: number) => {
  const head = Buffer.alloc(33);
  head.set([137, 80, 78, 71, 13, 10, 26, 10], 0);
  head.writeUInt32BE(13, 8);
  head.write('IHDR', 12);
  head.writeUInt32BE(w, 16);
  head.writeUInt32BE(h, 20);
  return `data:image/png;base64,${head.toString('base64')}`;
};

describe('imageSize', () => {
  it('reads a PNG', () => expect(imageSize(png(120, 90))).toEqual({ w: 120, h: 90 }));

  it('reads a JPEG past other segments, baseline or progressive', () => {
    const app0 = [0xff, 0xe0, 0x00, 0x06, 0, 0, 0, 0];
    // marker, length 17, precision 8, height 768, width 1024, three components
    const sof = (marker: number) => [0xff, marker, 0x00, 0x11, 8, 0x03, 0x00, 0x04, 0x00, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1];
    expect(imageSize(`data:image/jpeg;base64,${b64([0xff, 0xd8, ...app0, ...sof(0xc0)])}`)).toEqual({ w: 1024, h: 768 });
    expect(imageSize(`data:image/jpeg;base64,${b64([0xff, 0xd8, ...app0, ...sof(0xc2)])}`)).toEqual({ w: 1024, h: 768 });
  });

  it('reads a GIF and a lossy WebP', () => {
    expect(imageSize(`data:image/gif;base64,${b64([...Buffer.from('GIF89a'), 0x40, 0x01, 0xf0, 0x00, 0, 0, 0])}`)).toEqual({ w: 320, h: 240 });
    const webp = new Uint8Array(40);
    webp.set(Buffer.from('RIFF'), 0);
    webp.set(Buffer.from('WEBP'), 8);
    webp.set(Buffer.from('VP8 '), 12);
    webp.set([0x40, 0x01, 0xf0, 0x00], 26);
    expect(imageSize(`data:image/webp;base64,${b64(webp)}`)).toEqual({ w: 320, h: 240 });
  });

  it('is null for anything else, and never throws', () => {
    expect(imageSize('data:image/jpeg;base64,/9j/4AAQSkZJRg==')).toBeNull();
    expect(imageSize('data:image/png;base64,AAAA')).toBeNull();
    expect(imageSize('https://x.test/a.png')).toBeNull();
    expect(imageSize('data:image/svg+xml;base64,PHN2Zz4=')).toBeNull();
    expect(imageSize('')).toBeNull();
  });
});
