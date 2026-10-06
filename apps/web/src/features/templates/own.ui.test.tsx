import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_GLOBAL_FEATURES, type LicenceClaims } from '@casecapture/shared';
import i18n from '@/i18n';
import { useSession } from '@/features/auth/session';
import { useAppConfig } from '@/features/appconfig/store';
import { useContent } from '@/features/content/store';
import { allSpecialties, useSpecialties } from '@/app/stores';
import { BUILT_IN_ORDER, BUILT_IN_SPECIALTIES } from '@/features/specialties/catalog';
import { blankCase } from '@/features/cases/repo';
import { ConfirmHost, ToastHost } from '@/ui/overlays';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { trackFeature } from '@/features/sync/caseEvents';
import { useTemplateSession } from './session';
import TemplatesPage from './TemplatesPage';
import { TEMPLATES_ROUTE } from './links';
import { createOwnTemplate } from './repo';

vi.mock('@/features/sync/caseEvents', () => ({ trackFeature: vi.fn(async () => undefined), trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackStatusChanged: vi.fn() }));

let root: Root | null = null;
let host: HTMLElement | null = null;
let userId: string;
let n = 0;
let where = '';

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  };
  Element.prototype.scrollIntoView = vi.fn();
});

beforeEach(async () => {
  userId = `own-ui-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  useContent.setState({ doc: null, ready: true });
  useSpecialties.setState({ custom: [] });
  useSession.setState({ licence: { features: { formats: ['pptx'], watermark: false, branding: true, driveBackup: false, templates: true } } as unknown as LicenceClaims, online: true });
  useAppConfig.setState({ config: { globalFeatures: { ...DEFAULT_GLOBAL_FEATURES, templates: true } } as never });
  vi.mocked(trackFeature).mockClear();
});
afterEach(async () => {
  for (let i = 0; i < 3; i++) await click(button(/^Cancel$/));
  await useTemplateSession.getState().close();
  await act(async () => root?.unmount());
  host?.remove();
  root = host = null;
  closeUserDb();
  await deleteUserDb(userId);
  await i18n.changeLanguage('en');
  document.documentElement.dir = 'ltr';
  document.querySelectorAll('[role="dialog"]').forEach((d) => d.remove());
});

function Where() {
  const loc = useLocation();
  where = loc.pathname + loc.search;
  return null;
}
async function render(url = TEMPLATES_ROUTE) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter initialEntries={[url]}>
        <Where />
        <Routes>
          <Route path={TEMPLATES_ROUTE} element={<TemplatesPage />} />
        </Routes>
        <ConfirmHost />
        <ToastHost />
      </MemoryRouter>,
    ),
  );
}
const text = () => document.body.textContent ?? '';
const button = (re: RegExp, within: ParentNode = document.body) =>
  [...within.querySelectorAll('button')].find((b) => re.test((b.textContent ?? '').trim()) || re.test(b.getAttribute('aria-label') ?? '')) as HTMLButtonElement | undefined;
const click = (el: Element | undefined) => act(async () => void (el as HTMLElement | undefined)?.click());
const section = (titleRe: RegExp) => [...host!.querySelectorAll('section')].find((s) => titleRe.test(s.querySelector('h3')?.textContent ?? ''))!;
function type(input: HTMLInputElement, value: string) {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  return act(async () => {
    set.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const dialog = () => document.querySelector('[role="dialog"]') as HTMLElement | null;
const settle = () => act(async () => new Promise((r) => setTimeout(r, 30)));
const ready = () => vi.waitFor(() => expect(host!.querySelectorAll('li h4').length).toBeGreaterThanOrEqual(BUILT_IN_ORDER.length));

/** Fill the New template dialog and press Create. */
async function createThroughDialog(name: string, opts: { start?: string; nameAr?: string; icon?: RegExp } = {}) {
  await click(button(/^New template$/));
  await vi.waitFor(() => expect(dialog()).not.toBeNull());
  await type(dialog()!.querySelector<HTMLInputElement>('#new-tpl-name')!, name);
  if (opts.nameAr) await type(dialog()!.querySelector<HTMLInputElement>('#new-tpl-name-ar')!, opts.nameAr);
  if (opts.icon) await click([...dialog()!.querySelectorAll('[role="radio"]')].find((b) => opts.icon!.test(b.getAttribute('aria-label') ?? '')));
  if (opts.start) {
    const sel = dialog()!.querySelector<HTMLSelectElement>('#new-tpl-start')!;
    await act(async () => {
      sel.value = opts.start!;
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    });
  }
  await click(button(/^Create template$/, dialog()!));
}

describe('the list: my own templates', () => {
  it('has its own group with a New template button and a one-line explanation while empty, above the standard specialties', async () => {
    await render();
    await ready();
    const own = section(/My own templates/);
    expect(own.textContent).toContain('You have no templates of your own yet');
    expect(button(/^New template$/, own)).toBeTruthy();
    expect(own.querySelector('li')).toBeNull();
    expect(host!.querySelectorAll('section')[0]).toBe(own);
    expect(section(/Standard specialties/).querySelectorAll('li h4').length).toBe(BUILT_IN_ORDER.length);
  });

  it('lists an own template in its group (not among the standard ones) with the right badges and actions', async () => {
    const mine = await createOwnTemplate({ name: 'Smile lab', icon: 'sparkles', startFrom: 'cosmetic' });
    await render();
    await ready();
    const r = within(section(/My own templates/), 'Smile lab');
    expect(r.textContent).toContain('Own template');
    expect(button(/Edit: Smile lab/, r)).toBeTruthy();
    expect(button(/Hide: Smile lab/, r)).toBeTruthy();
    expect(button(/Delete template: Smile lab/, r)).toBeTruthy();
    expect(button(/Reset to standard/, r)).toBeUndefined();
    expect(section(/Standard specialties/).textContent).not.toContain('Smile lab');
    expect(section(/Standard specialties/).textContent).toContain('0 customised'); // an own template is not a customised standard one
    await click(button(/Edit: Smile lab/, r));
    expect(where).toBe(`${TEMPLATES_ROUTE}?specialty=${mine.id}`);
  });
});

function within(parent: Element, name: string): Element {
  return [...parent.querySelectorAll('li')].find((li) => li.querySelector('h4')?.textContent === name)!;
}

describe('New template', () => {
  it('asks for a name first: nothing is created without one, and a too long name is marked', async () => {
    await render();
    await ready();
    await click(button(/^New template$/));
    await vi.waitFor(() => expect(dialog()).not.toBeNull());
    await click(button(/^Create template$/, dialog()!));
    expect(dialog()!.textContent).toContain('This can’t be empty.');
    expect(await db.templates.count()).toBe(0);
    await type(dialog()!.querySelector<HTMLInputElement>('#new-tpl-name')!, 'x'.repeat(41));
    expect(dialog()!.textContent).toContain('This is too long.');
    expect(dialog()!.textContent).toContain('41/40');
    await click(button(/^Create template$/, dialog()!));
    expect(await db.templates.count()).toBe(0);
    await type(dialog()!.querySelector<HTMLInputElement>('#new-tpl-name')!, 'Fine');
    expect(dialog()!.textContent).not.toContain('This is too long.');
  });

  it('offers a blank start and every specialty to start from, with the icon set of the specialties', async () => {
    await render();
    await ready();
    await click(button(/^New template$/));
    await vi.waitFor(() => expect(dialog()).not.toBeNull());
    const options = [...dialog()!.querySelectorAll('#new-tpl-start option')].map((o) => o.textContent);
    expect(options[0]).toBe('Nothing (a blank template)');
    expect(options).toContain('Orthodontics');
    expect(options).toHaveLength(BUILT_IN_ORDER.length + 1);
    expect(dialog()!.querySelectorAll('[role="radio"]').length).toBeGreaterThanOrEqual(30);
  });

  it('creates it from the chosen specialty, counts the use, and opens its editor with the Name and icon block', async () => {
    await render();
    await ready();
    await createThroughDialog('Endo plus', { start: 'endo', icon: /^Crown$/, nameAr: 'علاج جذور بلس' });
    await vi.waitFor(() => expect(where).toMatch(/\?specialty=t_[a-z0-9]{12}$/));
    const id = new URLSearchParams(where.split('?')[1]).get('specialty')!;
    const saved = (await db.templates.get(id))!;
    expect(saved).toMatchObject({ name: 'Endo plus', nameAr: 'علاج جذور بلس', icon: 'crown', builtIn: false });
    expect(saved.baseVersion).toBeUndefined();
    expect(saved.findings).toEqual(BUILT_IN_SPECIALTIES.endo!.findings);
    expect(trackFeature).toHaveBeenCalledWith('template_own_create');
    // the editor of an own template
    await vi.waitFor(() => expect(text()).toContain('Name and icon'));
    expect(host!.querySelector<HTMLInputElement>('#own-name-en')!.value).toBe('Endo plus');
    expect(host!.querySelector<HTMLInputElement>('#own-name-ar')!.value).toBe('علاج جذور بلس');
    expect(host!.querySelector('h2')!.textContent).toBe('Endo plus');
    expect(text()).toContain('Own template');
    expect(button(/Reset to standard/)).toBeUndefined();
    expect(button(/Delete template/)).toBeTruthy();
    expect(text()).toContain('No case on this device uses this template');
  });

  it('is offered for a new case at once, with its icon and name', async () => {
    await render();
    await ready();
    await createThroughDialog('Splint clinic', { start: 'tmd' });
    await vi.waitFor(() => expect(where).toMatch(/specialty=t_/));
    const last = allSpecialties().at(-1)!;
    expect(last).toMatchObject({ name: 'Splint clinic', nameAr: 'Splint clinic', builtIn: false });
    expect(blankCase(last).specialty).toBe(last.id);
  });

  it('says so when the dentist already has the most own templates', async () => {
    const base = BUILT_IN_SPECIALTIES.general!;
    await db.templates.bulkPut(Array.from({ length: 40 }, (_, i) => ({ ...base, id: `t_${String(i).padStart(12, '0')}`, baseId: `t_${String(i).padStart(12, '0')}`, builtIn: false, updatedAt: 1 })));
    await useSpecialties.getState().load();
    await render();
    await ready();
    await createThroughDialog('One more');
    await vi.waitFor(() => expect(dialog()!.textContent).toContain('limit of 40 templates'));
    expect(await db.templates.count()).toBe(40);
  });
});

describe('editing name and icon', () => {
  it('a new name and icon are saved by themselves and show in the list; a customised standard specialty has no such block', async () => {
    const mine = await createOwnTemplate({ name: 'Old name', icon: 'star', startFrom: 'general' });
    await render(`${TEMPLATES_ROUTE}?specialty=${mine.id}`);
    await vi.waitFor(() => expect(text()).toContain('Name and icon'));
    await type(host!.querySelector<HTMLInputElement>('#own-name-en')!, 'New name');
    await click([...host!.querySelectorAll('[role="radio"]')].find((b) => b.getAttribute('aria-label') === 'Anchor'));
    await vi.waitFor(() => expect(text()).toContain('Saved on this device'), { timeout: 3000 });
    expect(await db.templates.get(mine.id)).toMatchObject({ name: 'New name', nameAr: 'New name', icon: 'anchor' });
    expect(host!.querySelector('h2')!.textContent).toBe('New name');
    await click(button(/^Done$/));
    await vi.waitFor(() => expect(where).toBe(TEMPLATES_ROUTE));
    await vi.waitFor(() => expect(within(section(/My own templates/), 'New name')).toBeTruthy());

    await click(button(/Customise: Orthodontics/));
    await vi.waitFor(() => expect(text()).toContain('Problem list'));
    expect(text()).not.toContain('Name and icon');
    expect(button(/Delete template/)).toBeUndefined();
  });

  it('an empty name is marked and not saved', async () => {
    const mine = await createOwnTemplate({ name: 'Keep me', icon: 'star', startFrom: 'general' });
    await render(`${TEMPLATES_ROUTE}?specialty=${mine.id}`);
    await vi.waitFor(() => expect(text()).toContain('Name and icon'));
    await type(host!.querySelector<HTMLInputElement>('#own-name-en')!, '');
    await vi.waitFor(() => expect(text()).toContain('Fix the highlighted items to save'));
    expect(host!.querySelector('#own-name-en-issue')!.textContent).toContain('This can’t be empty.');
    await settle();
    expect((await db.templates.get(mine.id))!.name).toBe('Keep me');
  });
});

describe('delete or hide', () => {
  it('an unused template is deleted after asking, leaves every list, and Undo brings it back', async () => {
    const mine = await createOwnTemplate({ name: 'Short lived', icon: 'star', startFrom: 'general' });
    await render();
    await ready();
    await click(button(/Delete template: Short lived/));
    await vi.waitFor(() => expect(text()).toContain('Delete Short lived?'));
    await click(button(/^Delete template$/, dialog() ?? document.body));
    await vi.waitFor(() => expect(text()).toContain('Short lived was deleted'));
    expect(section(/My own templates/).textContent).not.toContain('Short lived');
    expect(allSpecialties().map((s) => s.id)).not.toContain(mine.id);
    expect((await db.templates.get(mine.id))!.deletedAt).toBeTypeOf('number');

    await click(button(/^Undo$/));
    await vi.waitFor(() => expect(within(section(/My own templates/), 'Short lived')).toBeTruthy());
    expect(allSpecialties().map((s) => s.id)).toContain(mine.id);
  });

  it('a template that a case uses cannot be deleted: Hide is offered instead, the case keeps its template, and Show again undoes it', async () => {
    const mine = await createOwnTemplate({ name: 'In use', icon: 'star', startFrom: 'general' });
    await db.cases.put(blankCase(allSpecialties().at(-1)!));
    await render();
    await ready();
    await click(button(/Delete template: In use/));
    await vi.waitFor(() => expect(text()).toContain('In use is used by your cases'));
    expect(text()).toContain('1 case uses this template, so it cannot be deleted');
    await click(button(/^Hide from New case$/));
    await vi.waitFor(() => expect(text()).toContain('In use is hidden from the New case list'));
    expect((await db.templates.get(mine.id))!.hidden).toBe(true);
    expect((await db.templates.get(mine.id))!.deletedAt).toBeUndefined();
    const r = within(section(/My own templates/), 'In use');
    expect(r.textContent).toContain('Hidden from New case');
    expect(allSpecialties().map((s) => s.id)).not.toContain(mine.id);
    // the case still opens with it
    expect((await import('@/app/stores')).getSpecialty(mine.id).name).toBe('In use');

    await click(button(/Show again: In use/));
    await vi.waitFor(() => expect(within(section(/My own templates/), 'In use').textContent).not.toContain('Hidden from New case'));
    expect(allSpecialties().map((s) => s.id)).toContain(mine.id);
  });

  it('Keep it leaves a used template exactly as it was', async () => {
    const mine = await createOwnTemplate({ name: 'Stay', icon: 'star', startFrom: 'general' });
    await db.cases.put(blankCase(allSpecialties().at(-1)!));
    await render();
    await ready();
    await click(button(/Delete template: Stay/));
    await vi.waitFor(() => expect(text()).toContain('Stay is used by your cases'));
    await click(button(/^Keep it$/));
    await settle();
    expect((await db.templates.get(mine.id))!.hidden).toBeUndefined();
    expect(allSpecialties().map((s) => s.id)).toContain(mine.id);
  });

  it('the editor says how many cases use the template and offers Hide and Delete there too', async () => {
    const mine = await createOwnTemplate({ name: 'Counted', icon: 'star', startFrom: 'general' });
    await db.cases.put(blankCase(allSpecialties().at(-1)!));
    await db.cases.put(blankCase(allSpecialties().at(-1)!));
    await render(`${TEMPLATES_ROUTE}?specialty=${mine.id}`);
    await vi.waitFor(() => expect(text()).toContain('2 cases on this device use this template'));
    await click(button(/^Hide$/));
    await vi.waitFor(() => expect(text()).toContain('Counted is hidden from the New case list'));
    await vi.waitFor(() => expect(text()).toContain('Hidden from New case'));
    expect(button(/^Show again$/)).toBeTruthy();
  });
});

describe('Arabic', () => {
  it('shows the list, the dialog and the editor in Arabic, right to left, with the Arabic name when there is one', async () => {
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    await createOwnTemplate({ name: 'Plus clinic', nameAr: 'عيادة بلس', icon: 'star', startFrom: 'general' });
    await createOwnTemplate({ name: 'English only', icon: 'star', startFrom: 'general' });
    await render();
    await vi.waitFor(() => expect(text()).toContain('قوالبي الخاصة'));
    const own = section(/قوالبي الخاصة/);
    expect(own.textContent).toContain('عيادة بلس');
    expect(own.textContent).toContain('English only'); // no Arabic name: the one name is shown
    expect(own.textContent).toContain('قالب خاص');
    await click(button(/^قالب جديد$/));
    await vi.waitFor(() => expect(dialog()).not.toBeNull());
    expect(dialog()!.textContent).toContain('الاسم بالعربية (اختياري)');
    expect(dialog()!.querySelector('#new-tpl-name-ar')!.getAttribute('dir')).toBe('rtl');
    await click(button(/^إلغاء$/, dialog()!));
    await click(button(/تعديل: عيادة بلس/));
    await vi.waitFor(() => expect(text()).toContain('الاسم والأيقونة'));
    expect(host!.querySelector('h2')!.textContent).toBe('عيادة بلس');
    expect(host!.querySelector('#own-name-ar')!.getAttribute('dir')).toBe('rtl');
    expect(text()).toContain('حذف هذا القالب أو إخفاؤه');
  });
});
