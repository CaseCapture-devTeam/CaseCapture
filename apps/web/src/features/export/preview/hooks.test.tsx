import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as build from './buildPreview';
import { fixtureCase } from './fixtures';
import { useBlobUrls, usePreviewDeck, type UsePreviewDeck, type UsePreviewDeckInput } from './hooks';

let root: Root | null = null;
let host: HTMLElement | null = null;
let created: string[] = [];
let revoked: string[] = [];

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => {
  created = [];
  revoked = [];
  let n = 0;
  URL.createObjectURL = vi.fn(() => {
    const u = `blob:test-${++n}`;
    created.push(u);
    return u;
  });
  URL.revokeObjectURL = vi.fn((u: string) => {
    revoked.push(u);
  });
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function mount(node: React.ReactElement) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(node));
}

describe('useBlobUrls', () => {
  const blob = (s: string) => new Blob([s]);
  let latest: ReadonlyMap<string, string> | null = null;
  function Probe({ items }: { items: { id: string; blob: Blob }[] }) {
    latest = useBlobUrls(items);
    return null;
  }

  it('creates one URL per blob, keeps it while the blob is the same, and revokes replaced, removed and unmounted ones', () => {
    const a = blob('a');
    const b = blob('b');
    mount(<Probe items={[{ id: 'a', blob: a }, { id: 'b', blob: b }]} />);
    expect(created).toHaveLength(2);
    expect(latest?.get('a')).toBe('blob:test-1');

    // same blobs in a new array: nothing created, nothing revoked
    act(() => root!.render(<Probe items={[{ id: 'a', blob: a }, { id: 'b', blob: b }]} />));
    expect(created).toHaveLength(2);
    expect(revoked).toEqual([]);

    // photo "a" gets a new thumbnail: its old URL is revoked, a new one made
    const a2 = blob('a2');
    act(() => root!.render(<Probe items={[{ id: 'a', blob: a2 }, { id: 'b', blob: b }]} />));
    expect(revoked).toEqual(['blob:test-1']);
    expect(latest?.get('a')).toBe('blob:test-3');

    // photo "b" removed
    act(() => root!.render(<Probe items={[{ id: 'a', blob: a2 }]} />));
    expect(revoked).toEqual(['blob:test-1', 'blob:test-2']);
    expect(latest?.has('b')).toBe(false);

    // unmount revokes what is left
    act(() => root!.unmount());
    root = null;
    expect(revoked).toContain('blob:test-3');
    expect(revoked).toHaveLength(3);
  });
});

describe('usePreviewDeck', () => {
  let result: UsePreviewDeck;
  function Probe({ input }: { input: UsePreviewDeckInput }) {
    result = usePreviewDeck(input);
    return null;
  }
  const flush = async (ms: number) => {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  };

  it('builds once at start, then debounces a burst of edits into one rebuild', async () => {
    vi.useFakeTimers();
    const spy = vi.spyOn(build, 'buildPreviewDeck');
    const f = fixtureCase('ortho');
    mount(<Probe input={{ ...f }} />);
    expect(result.status).toBe('loading');
    await flush(10);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(result.status).toBe('ready');
    expect(result.deck?.sections.length).toBeGreaterThan(3);

    // three quick edits (each a new case object, like the editor store produces)
    for (const title of ['A', 'Ab', 'Abc']) {
      const c = { ...f.c, slides: { ...f.c.slides, titles: { plan: title } } };
      act(() => root!.render(<Probe input={{ ...f, c }} />));
      await flush(100);
    }
    expect(spy).toHaveBeenCalledTimes(1); // still waiting for typing to settle
    expect(result.refreshing).toBe(true);
    await flush(500);
    expect(spy).toHaveBeenCalledTimes(2);
    expect(result.refreshing).toBe(false);
    const plan = result.deck!.sections.find((s) => s.entry.id === 'plan')!;
    expect(plan.entry.title).toBe('Abc');
  });

  it('does not rebuild when nothing that affects the output changed', async () => {
    vi.useFakeTimers();
    const spy = vi.spyOn(build, 'buildPreviewDeck');
    const f = fixtureCase('endo');
    mount(<Probe input={{ ...f }} />);
    await flush(10);
    // a fresh object with the same content and only the saved-at stamp moved
    act(() => root!.render(<Probe input={{ ...f, c: { ...f.c, updatedAt: f.c.updatedAt + 5000 } }} />));
    await flush(1000);
    expect(spy).toHaveBeenCalledTimes(1);
    // picking another file format or transition does not change a single slide either
    act(() => root!.render(<Probe input={{ ...f, c: { ...f.c, status: 'active', output: { ...f.c.output, formats: ['pdf'], transition: 'fade', motion: 'rise' } } }} />));
    await flush(1000);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('rebuilds for theme, language, hidden slides, branding and watermark changes', async () => {
    vi.useFakeTimers();
    const spy = vi.spyOn(build, 'buildPreviewDeck');
    const f = fixtureCase('ortho');
    mount(<Probe input={{ ...f }} />);
    await flush(10);
    const variants: UsePreviewDeckInput[] = [
      { ...f, c: { ...f.c, output: { ...f.c.output, theme: 'rose' } } },
      { ...f, c: { ...f.c, output: { ...f.c.output, lang: 'ar' } } },
      { ...f, c: { ...f.c, slides: { ...f.c.slides, hidden: ['plan'] } } },
      { ...f, brand: { clinic: 'X' } },
      { ...f, watermark: 'Trial' },
    ];
    let calls = 1;
    for (const input of variants) {
      act(() => root!.render(<Probe input={input} />));
      await flush(600);
      expect(spy).toHaveBeenCalledTimes(++calls);
    }
  });

  it('cancels a pending build when it unmounts and revokes its object URLs', async () => {
    vi.useFakeTimers();
    const spy = vi.spyOn(build, 'buildPreviewDeck');
    const f = fixtureCase('ortho');
    mount(<Probe input={{ ...f }} />);
    await flush(10);
    expect(spy).toHaveBeenCalledTimes(1);
    const c = { ...f.c, output: { ...f.c.output, theme: 'plum' } };
    act(() => root!.render(<Probe input={{ ...f, c }} />));
    await flush(100); // inside the debounce window
    act(() => root!.unmount());
    root = null;
    await flush(2000);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(revoked).toHaveLength(created.length);
    expect(created.length).toBe(f.photos.length);
  });

  it('builds nothing while disabled, and builds when it becomes enabled', async () => {
    vi.useFakeTimers();
    const spy = vi.spyOn(build, 'buildPreviewDeck');
    const f = fixtureCase('ortho');
    mount(<Probe input={{ ...f, enabled: false }} />);
    await flush(2000);
    expect(spy).not.toHaveBeenCalled();
    expect(result.status).toBe('loading');
    act(() => root!.render(<Probe input={{ ...f, enabled: true }} />));
    await flush(10);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(result.status).toBe('ready');
  });

  it('reports an error without throwing, keeps the last deck, and retries on request', async () => {
    vi.useFakeTimers();
    const real = build.buildPreviewDeck;
    const spy = vi.spyOn(build, 'buildPreviewDeck').mockImplementationOnce(() => {
      throw new Error('boom');
    });
    const f = fixtureCase('ortho');
    mount(<Probe input={{ ...f }} />);
    await flush(10);
    expect(result.status).toBe('error');
    expect(result.error?.message).toBe('boom');
    expect(result.deck).toBeNull();
    spy.mockImplementation(real);
    act(() => result.retry());
    await flush(10);
    expect(result.status).toBe('ready');
    expect(result.error).toBeNull();
    expect(result.deck?.sections.length).toBeGreaterThan(3);
  });
});
