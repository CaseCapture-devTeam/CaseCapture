import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { TEMPLATES_ROUTE, templatesRoute } from '@/features/templates/links';
import TemplatesTabPage from './TemplatesTabPage';

// The templates page itself is tested on its own; here it only has to be recognisable (and loaded lazily).
vi.mock('@/features/templates/TemplatesPage', () => ({ default: () => <p data-testid="templates-page">templates page</p> }));

let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
});

async function mount(url: string) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter initialEntries={[url]}>
        <TemplatesTabPage />
      </MemoryRouter>,
    ),
  );
  for (let i = 0; i < 20 && !host.querySelector('[data-testid="templates-page"]'); i++) await act(async () => new Promise((r) => setTimeout(r, 20)));
}
const tabs = () => host!.querySelector('nav');

describe('Cases > My templates', () => {
  it('has the same header as the case list (so it does not jump between tabs), the tabs, then the templates page', async () => {
    await mount(TEMPLATES_ROUTE);
    expect(host!.querySelector('h1')!.textContent).toBe('Cases');
    expect(tabs()).not.toBeNull();
    expect([...tabs()!.querySelectorAll('a[aria-current="page"]')].map((a) => a.textContent)).toEqual(['My templates']);
    const page = host!.querySelector('[data-testid="templates-page"]')!;
    expect(tabs()!.compareDocumentPosition(page) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Same outer container as the case list.
    expect(host!.firstElementChild!.className).toContain('max-w-[1200px]');
  });

  it('hides the tabs while a specialty editor is open (it has its own Done / back)', async () => {
    await mount(templatesRoute('ortho', 'plan'));
    expect(tabs()).toBeNull();
    expect(host!.querySelector('[data-testid="templates-page"]')).not.toBeNull();
    expect(host!.querySelector('h1')!.textContent).toBe('Cases');
  });

  it('speaks Arabic', async () => {
    await i18n.changeLanguage('ar');
    await mount(TEMPLATES_ROUTE);
    expect(host!.querySelector('h1')!.textContent).toBe('الحالات');
    expect(tabs()!.getAttribute('aria-label')).toBe('أقسام الحالات');
  });
});
