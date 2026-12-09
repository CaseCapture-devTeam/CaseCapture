/**
 * The Node implementation of RasterSource (sharp), for the real-engine harness and tests ONLY. App code never imports this file, so
 * sharp is never bundled. It implements the same interface and the same conventions as the browser raster (src/features/reader/raster.ts):
 * crop, scale, clockwise turn about the centre on a canvas that holds the whole turned crop, then the shared preparation
 * (`preprocessForOcr`), encoded as PNG.
 */
import sharp, { type OutputInfo } from 'sharp';
import { preprocessForOcr } from '../../src/features/photos/ocrImage';
import { clampRect, planRender, planSheet, type RasterSource } from '../../src/features/reader/raster';

const WHITE = { r: 255, g: 255, b: 255, alpha: 1 };

export async function createNodeRaster(input: string | Uint8Array): Promise<RasterSource> {
  // decode once (applying the EXIF turn) to raw RGBA on white
  const decoded = await sharp(input).rotate().flatten({ background: WHITE }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width, height } = decoded.info;
  const raw = decoded.data;
  const fresh = () => sharp(raw, { raw: { width, height, channels: 4 } });
  let closed = false;
  return {
    width,
    height,
    async render(opts) {
      if (closed) throw new Error('raster-closed');
      const plan = planRender(width, height, opts);
      let pipe = fresh()
        .extract({ left: plan.rect.x, top: plan.rect.y, width: plan.rect.w, height: plan.rect.h })
        .resize(plan.cropW, plan.cropH, { fit: 'fill', kernel: 'lanczos3' });
      if (plan.rotateDeg) pipe = pipe.rotate(plan.rotateDeg, { background: WHITE });
      let inverted: boolean | undefined;
      let out: { data: Buffer; info: OutputInfo };
      if (opts.prep) {
        const px = await pipe.flatten({ background: WHITE }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
        const done = preprocessForOcr({ data: new Uint8ClampedArray(px.data.buffer, px.data.byteOffset, px.data.byteLength), width: px.info.width, height: px.info.height }, opts.prep);
        inverted = done.inverted;
        out = await sharp(Buffer.from(done.image.data.buffer, done.image.data.byteOffset, done.image.data.byteLength), { raw: { width: done.image.width, height: done.image.height, channels: 4 } })
          .png()
          .toBuffer({ resolveWithObject: true });
      } else {
        out = await pipe.flatten({ background: WHITE }).png().toBuffer({ resolveWithObject: true });
      }
      return {
        image: new Uint8Array(out.data),
        width: out.info.width,
        height: out.info.height,
        rect: plan.rect,
        scale: plan.scale,
        rotateDeg: plan.rotateDeg,
        inverted,
      };
    },
    async sheet(rects, opts = {}) {
      if (closed) throw new Error('raster-closed');
      const plan = planSheet(width, height, rects, opts);
      const parts = await Promise.all(
        plan.cells.map(async (c) => ({
          input: await fresh()
            .extract({ left: c.rect.x, top: c.rect.y, width: c.rect.w, height: c.rect.h })
            .resize(c.w, c.h, { fit: 'fill', kernel: 'lanczos3' })
            .flatten({ background: WHITE })
            .png()
            .toBuffer(),
          left: c.x,
          top: c.y,
        })),
      );
      const base = await sharp({ create: { width: plan.width, height: plan.height, channels: 4, background: WHITE } })
        .composite(parts)
        .raw()
        .toBuffer({ resolveWithObject: true });
      let out: Buffer;
      if (opts.prep) {
        const done = preprocessForOcr({ data: new Uint8ClampedArray(base.data.buffer, base.data.byteOffset, base.data.byteLength), width: base.info.width, height: base.info.height }, opts.prep);
        out = await sharp(Buffer.from(done.image.data.buffer, done.image.data.byteOffset, done.image.data.byteLength), { raw: { width: done.image.width, height: done.image.height, channels: 4 } }).png().toBuffer();
      } else {
        out = await sharp(base.data, { raw: { width: base.info.width, height: base.info.height, channels: 4 } }).png().toBuffer();
      }
      return { image: new Uint8Array(out), width: plan.width, height: plan.height, lines: plan.lines };
    },
    async strip(rect, maxW = 640) {
      if (closed) throw new Error('raster-closed');
      const r = clampRect(rect, width, height);
      const s = Math.min(1, maxW / r.w);
      const buf = await fresh()
        .extract({ left: r.x, top: r.y, width: r.w, height: r.h })
        .resize(Math.max(1, Math.round(r.w * s)), Math.max(1, Math.round(r.h * s)))
        .flatten({ background: WHITE })
        .jpeg({ quality: 85 })
        .toBuffer();
      return new Blob([new Uint8Array(buf)], { type: 'image/jpeg' });
    },
    close() {
      closed = true;
    },
  };
}
