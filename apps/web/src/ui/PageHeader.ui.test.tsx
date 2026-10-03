import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { PageHeader, PageHeaderSlotProvider } from './primitives';

let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
});

function mount(ui: React.ReactNode) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(ui));
}
const slot = () => host!.querySelector<HTMLElement>('[data-testid="page-header-slot"]');
const Cluster = <span data-testid="cluster">cluster</span>;

describe('PageHeader slot (the phone status cluster)', () => {
  it('without a provider (the owner console) nothing extra is drawn and the layout is the one it always was', () => {
    mount(<PageHeader title="Users" subtitle="All" actions={<button>Add</button>} />);
    expect(slot()).toBeNull();
    expect(host!.querySelector('[data-testid="cluster"]')).toBeNull();
    expect(host!.querySelector('h1')!.textContent).toBe('Users');
    // The title block is not forced to full width when there is nothing to put at its end.
    expect(host!.querySelector('h1')!.parentElement!.parentElement!.className).not.toContain('max-md:w-full');
  });

  it('with a provider the slot is the last thing in the TITLE row, right after the heading', () => {
    mount(
      <PageHeaderSlotProvider value={Cluster}>
        <PageHeader title="Cases" subtitle="12 cases" actions={<button data-testid="act">New case</button>} />
      </PageHeaderSlotProvider>,
    );
    const h1 = host!.querySelector('h1')!;
    const row = h1.parentElement!;
    expect(row.lastElementChild).toBe(slot());
    expect(h1.nextElementSibling).toBe(slot());
    expect(slot()!.contains(host!.querySelector('[data-testid="cluster"]'))).toBe(true);
    // It is in the title row, not next to the actions, and the subtitle stays under the heading.
    expect(slot()!.closest('[data-testid="act"]')).toBeNull();
    expect(host!.querySelector('[data-testid="act"]')!.parentElement).not.toBe(row);
    expect(row.nextElementSibling!.tagName).toBe('P');
    expect(row.nextElementSibling!.textContent).toBe('12 cases');
  });

  it('is for phones only: it is hidden from 768px up, and the title block is full width only below that', () => {
    mount(
      <PageHeaderSlotProvider value={Cluster}>
        <PageHeader title="Cases" />
      </PageHeaderSlotProvider>,
    );
    expect(slot()!.className).toContain('md:hidden');
    expect(slot()!.className).toContain('shrink-0');
    const block = host!.querySelector('h1')!.parentElement!.parentElement!;
    expect(block.className).toContain('max-md:w-full');
  });

  it('a long title wraps instead of pushing the cluster out, and the cluster keeps its size', () => {
    mount(
      <PageHeaderSlotProvider value={Cluster}>
        <PageHeader title="A very long page title that has to wrap on a small phone" />
      </PageHeaderSlotProvider>,
    );
    const h1 = host!.querySelector('h1')!;
    expect(h1.className).toContain('break-words');
    expect(h1.className).toContain('min-w-0');
    expect(slot()!.className).toContain('shrink-0');
  });

  it('a page without actions or subtitle still works, and an empty slot (null) draws nothing', () => {
    mount(
      <PageHeaderSlotProvider value={null}>
        <PageHeader title="Settings" />
      </PageHeaderSlotProvider>,
    );
    expect(slot()).toBeNull();
    expect(host!.querySelector('h1')!.textContent).toBe('Settings');
  });
});
