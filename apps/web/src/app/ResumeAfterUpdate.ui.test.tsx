import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ setCurrentPath: vi.fn(), takeRememberedPlace: vi.fn() }));
vi.mock('./appUpdate', () => ({ setCurrentPath: h.setCurrentPath, takeRememberedPlace: h.takeRememberedPlace }));

import { ResumeAfterUpdate, resetRememberedForTests } from './ResumeAfterUpdate';

let root: Root | null = null;
let host: HTMLElement | null = null;
const here = { path: '' };

function Where() {
  const l = useLocation();
  here.path = l.pathname + l.search + l.hash;
  return null;
}

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => {
  vi.useFakeTimers();
  resetRememberedForTests();
  h.setCurrentPath.mockReset();
  h.takeRememberedPlace.mockReset().mockReturnValue(null);
  here.path = '';
  vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function mount(initial: string) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() =>
    root!.render(
      <MemoryRouter initialEntries={[initial]}>
        <ResumeAfterUpdate />
        <Where />
      </MemoryRouter>,
    ),
  );
}

describe('ResumeAfterUpdate', () => {
  it('draws nothing and tells the updater which page the dentist is on, and that they left it', () => {
    mount('/cases');
    expect(host!.textContent).toBe('');
    expect(h.setCurrentPath).toHaveBeenCalledWith('/cases');
    act(() => root!.unmount());
    root = null;
    expect(h.setCurrentPath).toHaveBeenLastCalledWith(null);
  });

  it('after an update reload it puts the dentist back on the page they were on (when the address came back different)', () => {
    h.takeRememberedPlace.mockReturnValue({ path: '/cases/abc123def456/photos?tab=2', y: 0 });
    mount('/');
    expect(here.path).toBe('/cases/abc123def456/photos?tab=2');
  });

  it('...and does not move them when the address is already right', () => {
    window.history.replaceState({}, '', '/cases');
    h.takeRememberedPlace.mockReturnValue({ path: '/cases', y: 0 });
    mount('/cases');
    expect(here.path).toBe('/cases');
    window.history.replaceState({}, '', '/');
  });

  it('puts the scroll back once the page is tall enough (the content fills in a moment after the reload)', () => {
    window.history.replaceState({}, '', '/how-it-works');
    h.takeRememberedPlace.mockReturnValue({ path: '/how-it-works', y: 640 });
    const root_ = document.scrollingElement ?? document.documentElement;
    let tall = 300;
    Object.defineProperty(root_, 'scrollHeight', { configurable: true, get: () => tall });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 100 });
    mount('/how-it-works');
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(window.scrollTo).not.toHaveBeenCalled(); // 300 - 100 < 640: not tall enough yet
    tall = 900;
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(window.scrollTo).toHaveBeenCalledWith(0, 640);
    Reflect.deleteProperty(root_, 'scrollHeight');
    window.history.replaceState({}, '', '/');
  });

  it('gives up on the scroll after 3 seconds and does it anyway (the browser clamps it)', () => {
    window.history.replaceState({}, '', '/how-it-works');
    h.takeRememberedPlace.mockReturnValue({ path: '/how-it-works', y: 5000 });
    mount('/how-it-works');
    act(() => {
      vi.advanceTimersByTime(3300);
    });
    expect(window.scrollTo).toHaveBeenCalledWith(0, 5000);
    window.history.replaceState({}, '', '/');
  });

  it('with nothing remembered it does nothing', () => {
    mount('/cases');
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(window.scrollTo).not.toHaveBeenCalled();
    expect(here.path).toBe('/cases');
  });
});
