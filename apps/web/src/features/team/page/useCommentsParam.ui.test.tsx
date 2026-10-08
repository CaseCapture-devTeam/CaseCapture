import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { act, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { useCommentsParam } from './useCommentsParam';

let root: Root | null = null;
let host: HTMLElement | null = null;
const seen: Array<string | null> = [];
const opened: string[] = [];
let where = '';

function Page() {
  const stage = useCommentsParam();
  const loc = useLocation();
  where = loc.pathname + loc.search;
  seen.push(stage);
  useEffect(() => {
    if (stage) opened.push(stage);
  }, [stage]);
  return null;
}
async function mount(path: string) {
  seen.length = 0;
  opened.length = 0;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<MemoryRouter initialEntries={[path]}><Page /></MemoryRouter>));
  await act(async () => void (await new Promise((r) => setTimeout(r, 30))));
}

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = host = null;
});

describe('the comments= address of a mention', () => {
  it('hands the stage over once, takes it off the address and keeps the rest of it', async () => {
    await mount('/cases/shared/AbCd_fGh-JkLmNoP?tab=journey&comments=p:1');
    expect(opened).toEqual(['p:1']);
    expect(where).toBe('/cases/shared/AbCd_fGh-JkLmNoP?tab=journey');
    // after that single hand-over it is null again
    expect(seen.at(-1)).toBeNull();
  });

  it('accepts an added stage id', async () => {
    await mount('/x?comments=x:abc123');
    expect(opened).toEqual(['x:abc123']);
  });

  it('ignores (and still removes) anything that is not a stage id', async () => {
    await mount('/x?tab=journey&comments=../../admin%3Fa');
    expect(opened).toEqual([]);
    expect(where).toBe('/x?tab=journey');
  });

  it('does nothing without the parameter', async () => {
    await mount('/x?tab=overview');
    expect(opened).toEqual([]);
    expect(where).toBe('/x?tab=overview');
  });
});
