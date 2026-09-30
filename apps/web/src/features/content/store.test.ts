import { describe, expect, it, vi } from 'vitest';
import { defaultContentDoc, type ContentDoc, type ContentResponse } from '@casecapture/shared';
import { memoryMeta } from '@/test/memoryMeta';
import { createContentStore } from './store';

const published = (version: number, edit: (d: ContentDoc) => void = () => undefined): ContentDoc => {
  const doc = defaultContentDoc();
  edit(doc);
  return { ...doc, version, publishedAt: '2026-09-01T10:00:00.000Z', note: `v${version}` };
};
const response = (doc: ContentDoc): ContentResponse => ({ version: doc.version, doc });

function setup(answer: (since: number | undefined) => Promise<ContentResponse | undefined> = async () => undefined) {
  const meta = memoryMeta();
  const fetch = vi.fn(answer);
  const store = createContentStore({ meta, fetch, now: () => 1_000 });
  return { meta, fetch, store };
}

describe('content store', () => {
  it('starts with no document: the built-in content is used', async () => {
    const { store } = setup();
    expect(store.getState().doc).toBeNull();
    await store.getState().loadCached();
    expect(store.getState()).toMatchObject({ doc: null, ready: true });
  });

  it('downloads, checks and remembers a document, and loads it again on the next start (offline first)', async () => {
    const v1 = published(1, (d) => {
      d.specialties.items.ortho!.name.en = 'Ortho (owner)';
    });
    const { store, meta, fetch } = setup(async () => response(v1));
    expect(await store.getState().refresh()).toBe(true);
    expect(fetch).toHaveBeenCalledWith(undefined);
    expect(store.getState().doc?.version).toBe(1);
    expect(meta.kv.get('content.doc')).toMatchObject({ version: 1 });

    // a new app start: nothing in memory, the remembered copy is read, no network needed
    const again = createContentStore({ meta, fetch: async () => Promise.reject(new Error('offline')), now: () => 2_000 });
    await again.getState().loadCached();
    expect(again.getState().doc?.specialties.items.ortho!.name.en).toBe('Ortho (owner)');
  });

  it('asks for what is newer than what it holds (?since=), and keeps its copy on 204', async () => {
    const { store, fetch } = setup(async (since) => (since === undefined ? response(published(2)) : undefined));
    await store.getState().refresh();
    expect(await store.getState().refresh()).toBe(false);
    expect(fetch).toHaveBeenLastCalledWith(2);
    expect(store.getState().doc?.version).toBe(2);
  });

  it('never keeps an invalid document: the previous good copy stays, and nothing bad is remembered', async () => {
    const good = published(3);
    const bad = published(4, (d) => {
      d.specialties.items.ortho!.problem[0]!.presets.push('mouth breather');
    });
    let next: ContentDoc = good;
    const { store, meta } = setup(async () => response(next));
    await store.getState().refresh();
    next = bad;
    expect(await store.getState().refresh()).toBe(false);
    expect(store.getState().doc?.version).toBe(3);
    expect(meta.kv.get('content.doc')).toMatchObject({ version: 3 });
    expect(await store.getState().accept({ nonsense: true })).toBe(false);
    expect(await store.getState().accept(null)).toBe(false);
  });

  it('rejects an answer whose envelope and document disagree', async () => {
    const { store } = setup(async () => ({ version: 9, doc: published(5) }));
    expect(await store.getState().refresh()).toBe(false);
    expect(store.getState().doc).toBeNull();
  });

  it('does not remember the built-in content (version 0) as a published document', async () => {
    const { store, meta } = setup(async () => response(defaultContentDoc()));
    expect(await store.getState().refresh()).toBe(false);
    expect(store.getState().doc).toBeNull();
    expect(meta.kv.has('content.doc')).toBe(false);
  });

  it('never goes back to an older version on a late answer, but a rollback (a higher version) is taken', async () => {
    const { store } = setup();
    expect(await store.getState().accept(published(5))).toBe(true);
    expect(await store.getState().accept(published(4))).toBe(false);
    expect(store.getState().doc?.version).toBe(5);
    expect(
      await store.getState().accept(
        published(6, (d) => {
          d.specialties.items.ortho!.enabled = false;
        }),
      ),
    ).toBe(true);
    expect(store.getState().doc?.specialties.items.ortho!.enabled).toBe(false);
  });

  it('a corrupted remembered copy is ignored', async () => {
    const meta = memoryMeta();
    await meta.kvSet('content.doc', { version: 7, oops: true });
    const store = createContentStore({ meta, fetch: async () => undefined, now: () => 0 });
    await store.getState().loadCached();
    expect(store.getState()).toMatchObject({ doc: null, ready: true });
  });

  it('a sync that reports a newer version triggers a download; an equal or older one does not', async () => {
    const { store, fetch } = setup(async () => response(published(8)));
    expect(await store.getState().noteServerVersion(undefined)).toBe(false);
    expect(await store.getState().noteServerVersion(0)).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
    expect(await store.getState().noteServerVersion(8)).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(await store.getState().noteServerVersion(8)).toBe(false);
    expect(await store.getState().noteServerVersion(3)).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('survives network failures and shares one request between concurrent callers', async () => {
    let release: (r: ContentResponse) => void = () => undefined;
    const { store, fetch } = setup(() => new Promise((res) => (release = res)));
    const a = store.getState().refresh();
    const b = store.getState().refresh();
    release(response(published(2)));
    expect(await Promise.all([a, b])).toEqual([true, true]);
    expect(fetch).toHaveBeenCalledTimes(1);

    const down = createContentStore({ meta: memoryMeta(), fetch: async () => Promise.reject(new Error('offline')), now: () => 0 });
    expect(await down.getState().refresh()).toBe(false);
    expect(down.getState().doc).toBeNull();
  });
});
