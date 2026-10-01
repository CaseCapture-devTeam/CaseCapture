import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { isCoarsePointer, useAutoFocus } from './hooks';

const original = window.matchMedia;
const pointer = (coarse: boolean) => {
  window.matchMedia = ((q: string) => ({
    matches: coarse && q.includes('pointer: coarse'),
    media: q,
    addEventListener() {},
    removeEventListener() {},
  })) as unknown as typeof window.matchMedia;
};
beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  window.matchMedia = original;
});

function read(): boolean {
  let value: boolean | null = null;
  function Probe() {
    value = useAutoFocus();
    return null;
  }
  const host = document.createElement('div');
  const root = createRoot(host);
  act(() => root.render(<Probe />));
  act(() => root.unmount());
  return value!;
}

describe('useAutoFocus', () => {
  it('is on for a mouse or keyboard', () => {
    pointer(false);
    expect(isCoarsePointer()).toBe(false);
    expect(read()).toBe(true);
  });
  it('is off on a touch screen, so the on-screen keyboard does not pop up by itself', () => {
    pointer(true);
    expect(isCoarsePointer()).toBe(true);
    expect(read()).toBe(false);
  });
  it('is on where matchMedia does not exist', () => {
    (window as { matchMedia?: unknown }).matchMedia = undefined;
    expect(read()).toBe(true);
  });
});
