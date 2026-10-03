import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import { TEMPLATES_ROUTE } from '@/features/templates/links';
import { CasesTabs } from './CasesTabs';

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
  document.documentElement.dir = 'ltr';
});

function mount(path: string) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() =>
    root!.render(
      <MemoryRouter initialEntries={[path]}>
        <CasesTabs />
      </MemoryRouter>,
    ),
  );
}
const unmount = () => {
  act(() => root?.unmount());
  host?.remove();
};
const links = () => [...host!.querySelectorAll('a')] as HTMLAnchorElement[];
const current = () => links().filter((a) => a.getAttribute('aria-current') === 'page').map((a) => a.textContent);

describe('Cases tabs', () => {
  it('has two tabs: Cases and My templates, in that order, each with an icon', () => {
    mount('/cases');
    expect(links().map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
      ['Cases', '/cases'],
      ['My templates', TEMPLATES_ROUTE],
    ]);
    expect(links()[0]!.querySelector('svg.lucide-folder-open')).not.toBeNull();
    expect(links()[1]!.querySelector('svg.lucide-layout-template')).not.toBeNull();
    expect(host!.querySelector('nav')!.getAttribute('aria-label')).toBe('Cases sections');
  });

  it('Cases is the open tab at /cases', () => {
    mount('/cases');
    expect(current()).toEqual(['Cases']);
  });

  it('My templates is the open tab at /cases/templates, with or without an editor open', () => {
    mount('/cases/templates');
    expect(current()).toEqual(['My templates']);
    unmount();
    mount('/cases/templates?specialty=ortho&tab=plan');
    expect(current()).toEqual(['My templates']);
  });

  it('is in Arabic, with the same links', async () => {
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    mount('/cases/templates');
    expect(links().map((a) => a.textContent)).toEqual(['الحالات', 'قوالبي']);
    expect(links().map((a) => a.getAttribute('href'))).toEqual(['/cases', TEMPLATES_ROUTE]);
    expect(current()).toEqual(['قوالبي']);
    expect(host!.querySelector('nav')!.getAttribute('aria-label')).toBe('أقسام الحالات');
  });
});
