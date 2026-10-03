import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PageTabs, type PageTab } from './PageTabs';

let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => {
  document.documentElement.dir = 'ltr';
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  document.documentElement.dir = 'ltr';
});

const TABS: PageTab[] = [
  { to: '/a', end: true, label: 'First', icon: <svg data-testid="icon-a" /> },
  { to: '/a/b', label: 'Second' },
];
function mount(path: string, tabs = TABS) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() =>
    root!.render(
      <MemoryRouter initialEntries={[path]}>
        <PageTabs label="Sections" tabs={tabs} />
      </MemoryRouter>,
    ),
  );
  return host.querySelector('nav')!;
}
const unmount = () => {
  act(() => root?.unmount());
  host?.remove();
};
const links = () => [...host!.querySelectorAll('a')] as HTMLAnchorElement[];

describe('PageTabs', () => {
  it('is a labelled navigation with one real link per tab', () => {
    const nav = mount('/a');
    expect(nav.getAttribute('aria-label')).toBe('Sections');
    expect(links().map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
      ['First', '/a'],
      ['Second', '/a/b'],
    ]);
  });

  it('marks the open tab with aria-current="page" and no other', () => {
    mount('/a');
    expect(links().map((a) => a.getAttribute('aria-current'))).toEqual(['page', null]);
    unmount();
    mount('/a/b');
    expect(links().map((a) => a.getAttribute('aria-current'))).toEqual([null, 'page']);
  });

  it('`end` keeps a tab from lighting up inside its neighbour', () => {
    mount('/a/b');
    expect(links()[0]!.getAttribute('aria-current')).toBeNull();
    unmount();
    // Without `end` the first tab would stay lit on /a/b.
    mount('/a/b', [{ to: '/a', label: 'First' }, { to: '/a/b', label: 'Second' }]);
    expect(links()[0]!.getAttribute('aria-current')).toBe('page');
  });

  it('shows an icon without announcing it', () => {
    mount('/a');
    const icon = host!.querySelector('[data-testid="icon-a"]')!;
    expect(icon.closest('[aria-hidden="true"]')).not.toBeNull();
  });

  it('every tab is at least 44px tall, so it is easy to hit on a phone', () => {
    mount('/a');
    for (const a of links()) expect(a.className).toContain('min-h-11');
  });

  it('is reachable by keyboard: every tab is a link in the tab order that can take focus', () => {
    mount('/a');
    for (const a of links()) {
      expect(a.tabIndex).toBe(0);
      act(() => a.focus());
      expect(document.activeElement).toBe(a);
    }
  });

  it('scrolls sideways without a visible scrollbar when the tabs do not fit', () => {
    const nav = mount('/a');
    expect(nav.className).toContain('overflow-x-auto');
    expect(nav.className).toContain('no-scrollbar');
    for (const a of links()) expect(a.className).toContain('shrink-0');
  });

  it('uses logical edges only, so it mirrors in right-to-left', () => {
    document.documentElement.dir = 'rtl';
    const nav = mount('/a');
    const all = [nav, ...nav.querySelectorAll('*')].map((e) => e.getAttribute('class') ?? '').join(' ');
    expect(all).not.toMatch(/(^|\s)(pl|pr|ml|mr|left|right)-/);
    // The first tab is first in the DOM, so it sits at the start edge (the right one) in Arabic.
    expect(links()[0]!.textContent).toBe('First');
    expect(document.documentElement.dir).toBe('rtl');
  });
});
