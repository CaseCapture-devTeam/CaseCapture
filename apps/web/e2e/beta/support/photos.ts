import { deflateSync } from 'node:zlib';

const crcTable = (() => {
  const t: number[] = [];
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
const crc = (buf: Buffer) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 255]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type: string, data: Buffer) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const c = Buffer.alloc(4);
  c.writeUInt32BE(crc(body));
  return Buffer.concat([len, body, c]);
};

/** A made-up picture (a coloured gradient with a pale "tooth row" band): a real PNG, so the app can decode, resize and export it. */
export function makePng(width = 640, height = 480, hue = 200): Buffer {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    const row = y * (width * 3 + 1);
    raw[row] = 0;
    for (let x = 0; x < width; x++) {
      const band = Math.abs(y - height / 2) < height / 8 && x > width / 8 && x < (width * 7) / 8;
      const tooth = band && Math.floor((x / width) * 14) % 2 === 0;
      const i = row + 1 + x * 3;
      if (tooth) {
        raw[i] = 245; raw[i + 1] = 245; raw[i + 2] = 238;
      } else if (band) {
        raw[i] = 210; raw[i + 1] = 90; raw[i + 2] = 100;
      } else {
        raw[i] = Math.round(80 + 100 * Math.sin(((hue + x / 5) * Math.PI) / 180) ** 2);
        raw[i + 1] = Math.round(90 + 80 * (y / height));
        raw[i + 2] = Math.round(120 + 100 * (x / width));
      }
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

export const photoFile = (name: string, hue = 200, portrait = false) => ({ name, mimeType: 'image/png', buffer: portrait ? makePng(480, 720, hue) : makePng(640, 480, hue) });
