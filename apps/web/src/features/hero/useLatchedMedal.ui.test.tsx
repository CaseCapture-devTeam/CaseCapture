import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { useLatchedMedal } from './useSmartLine';

let root: Root | null = null;
let host: HTMLElement | null = null;
let seen: (number | null)[] = [];

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  seen = [];
});

function Probe({ medal }: { medal: number | null }) {
  seen.push(useLatchedMedal(medal));
  return null;
}
function show(medal: number | null) {
  if (!root) {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  }
  act(() => root!.render(<Probe medal={medal} />));
  return seen[seen.length - 1];
}

describe('useLatchedMedal (the smart line keeps a new medal for as long as the page is open)', () => {
  it('nothing until a medal is reported', () => {
    expect(show(null)).toBeNull();
    expect(show(null)).toBeNull();
  });

  it('the first medal is kept when the rewards box lets it go (its value goes back to null after a few seconds)', () => {
    expect(show(null)).toBeNull();
    expect(show(25)).toBe(25);
    expect(show(null)).toBe(25);
    expect(show(null)).toBe(25);
  });

  it('is already right on the very render where the medal first shows (no frame without it)', () => {
    show(null);
    seen = [];
    show(10);
    expect(seen.every((m) => m === 10)).toBe(true);
  });

  it('a higher medal reached while the page is open replaces it; a lower or equal one does not', () => {
    show(10);
    expect(show(null)).toBe(10);
    expect(show(25)).toBe(25);
    expect(show(10)).toBe(25);
    expect(show(25)).toBe(25);
    expect(show(null)).toBe(25);
  });

  it('a new page visit (a fresh mount) starts clean', () => {
    show(25);
    act(() => root?.unmount());
    host?.remove();
    root = host = null;
    seen = [];
    expect(show(null)).toBeNull();
  });
});
