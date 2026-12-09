// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { PhotoEmbedder, type EmbedDeps } from './embedPhoto';

const blob = {} as Blob;
const long = Array.from({ length: 1024 }, (_, i) => Math.sin(i * 0.4));
const deps = (over: Partial<EmbedDeps> = {}): EmbedDeps => ({
  openVision: async () => ({ embed: () => long }),
  canvasOf: async () => ({ src: {} as never, w: 10, h: 10 }),
  loadMs: 200,
  lookMs: 200,
  ...over,
});

describe('making a photo\'s fingerprint on this device', () => {
  it('gives 64 whole numbers from the model\'s long embedding, and opens the model once', async () => {
    const open = vi.fn(async () => ({ embed: () => long }));
    const e = new PhotoEmbedder(deps({ openVision: open }));
    const a = await e.embed(blob);
    expect(a).toHaveLength(64);
    expect([...(await e.embed(blob))!]).toEqual([...a!]);
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('FALLBACK: when the model cannot load the answer is null (the sorter then uses its colour features) and the failure is remembered', async () => {
    const open = vi.fn(async () => {
      throw new Error('blocked');
    });
    const e = new PhotoEmbedder(deps({ openVision: open }));
    expect(await e.embed(blob)).toBeNull();
    expect(await e.embed(blob)).toBeNull();
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('gives up on a slow model download, and on a look that hangs', async () => {
    expect(await new PhotoEmbedder(deps({ openVision: () => new Promise<never>(() => undefined), loadMs: 20 })).embed(blob)).toBeNull();
    expect(await new PhotoEmbedder(deps({ openVision: async () => ({ embed: () => new Promise<never>(() => undefined) as never }), lookMs: 20 })).embed(blob)).toBeNull();
  });

  it('an engine that finishes loading late is used by the next photo, and warm() starts the load early', async () => {
    let finish: (e: { embed: () => number[] }) => void = () => undefined;
    const open = vi.fn(() => new Promise<{ embed: () => number[] }>((res) => (finish = res)));
    const e = new PhotoEmbedder(deps({ openVision: open as never, loadMs: 20 }));
    e.warm();
    expect(open).toHaveBeenCalledTimes(1);
    expect(await e.embed(blob)).toBeNull();
    finish({ embed: () => long });
    await new Promise((r) => setTimeout(r, 5));
    expect(await e.embed(blob)).toHaveLength(64);
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('null for a picture that cannot be drawn, and for a model that answers nothing usable', async () => {
    expect(await new PhotoEmbedder(deps({ canvasOf: async () => null })).embed(blob)).toBeNull();
    expect(await new PhotoEmbedder(deps({ openVision: async () => ({ embed: () => null }) })).embed(blob)).toBeNull();
    expect(await new PhotoEmbedder(deps({ openVision: async () => ({ embed: () => [1, 2] }) })).embed(blob)).toBeNull();
  });

  it('never throws', async () => {
    expect(await new PhotoEmbedder(deps({ canvasOf: async () => Promise.reject(new Error('x')) })).embed(blob)).toBeNull();
  });
});
