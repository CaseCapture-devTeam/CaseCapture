import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_GLOBAL_FEATURES, defaultContentDoc, type ContentDoc, type LicenceClaims } from '@casecapture/shared';
import i18n from '@/i18n';
import { useSession } from '@/features/auth/session';
import { useAppConfig } from '@/features/appconfig/store';
import { useContent } from '@/features/content/store';
import { useSpecialties } from '@/app/stores';
import { BUILT_IN_SPECIALTIES } from '@/features/specialties/catalog';
import { ConfirmHost, ToastHost } from '@/ui/overlays';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { useTemplateSession } from './session';
import { addNewItemsToMine } from './repo';
import TemplatesPage from './TemplatesPage';
import { TEMPLATES_ROUTE } from './links';
import { fromDraft, initialNextSlots, normalizeDraft, toDraft } from './convert';
import { sectionsOf } from './types';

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

const licence = (templates: boolean) => ({ features: { formats: ['pptx'], watermark: false, branding: true, driveBackup: false, templates } }) as unknown as LicenceClaims;
function allow(over: { plan?: boolean; global?: boolean } = {}) {
  useSession.setState({ licence: licence(over.plan ?? true), online: true });
  useAppConfig.setState({ config: { globalFeatures: { ...DEFAULT_GLOBAL_FEATURES, templates: over.global ?? true } } as never });
}

beforeEach(async () => {
  userId = `tpl-ui-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  useContent.setState({ doc: null, ready: true });
  useSpecialties.setState({ custom: [] });
  allow();
});
afterEach(async () => {
  // A confirmation a test left open must not leak into the next one.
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
          <Route path="/subscription" element={<p>plans page</p>} />
        </Routes>
        <ConfirmHost />
        <ToastHost />
      </MemoryRouter>,
    ),
  );
}
const text = () => document.body.textContent ?? '';
const button = (re: RegExp, within: ParentNode = document.body) => [...within.querySelectorAll('button')].find((b) => re.test((b.textContent ?? '').trim()) || re.test(b.getAttribute('aria-label') ?? '')) as HTMLButtonElement | undefined;
const click = (el: Element | undefined) => act(async () => void (el as HTMLElement | undefined)?.click());
const row = (name: string) => [...host!.querySelectorAll('li')].find((li) => li.querySelector('h4')?.textContent === name)!;
function type(input: HTMLInputElement, value: string) {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  return act(async () => {
    set.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const enter = (el: Element) => act(async () => void el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })));
const settle = () => act(async () => new Promise((r) => setTimeout(r, 30)));

/** A saved template of one specialty (what the editor writes). */
async function saveTemplate(id: string, edit: (d: ReturnType<typeof toDraft>) => ReturnType<typeof toDraft>, extra: Record<string, unknown> = {}) {
  const std = BUILT_IN_SPECIALTIES[id]!;
  const { draft, next } = normalizeDraft(edit(toDraft(std)), initialNextSlots(std));
  await db.templates.put({ ...fromDraft(draft, std), id, baseId: id, updatedAt: Date.now() - 3 * 86_400_000, baseVersion: 0, baseSnapshot: sectionsOf(std), nextSlot: next, ...extra });
  await useSpecialties.getState().load();
}
const published = (version: number, edit: (d: ContentDoc) => void): ContentDoc => {
  const d = defaultContentDoc();
  edit(d);
  return { ...d, version, publishedAt: '2026-01-01T00:00:00.000Z' };
};

describe('the list', () => {
  it('shows a loading state first, then every specialty as Standard', async () => {
    await render();
    await vi.waitFor(() => expect(host!.querySelectorAll('li h4').length).toBe(15));
    expect(text()).toContain('My specialty templates');
    expect(row('Orthodontics').textContent).toContain('Standard');
    expect(button(/Customise: Orthodontics/, row('Orthodontics'))).toBeTruthy();
    expect(button(/Reset to standard/, row('Orthodontics'))).toBeUndefined();
    expect(text()).toContain('0 customised');
  });

  it('a customised specialty says so, with when it was edited, and offers Edit and Reset to standard', async () => {
    await saveTemplate('ortho', (d) => ({ ...d, findings: ['Mine'] }));
    await render();
    await vi.waitFor(() => expect(host!.querySelectorAll('li h4').length).toBe(15));
    const r = row('Orthodontics');
    expect(r.textContent).toMatch(/Customised · edited .*3/);
    expect(button(/Edit: Orthodontics/, r)).toBeTruthy();
    expect(button(/Reset to standard: Orthodontics/, r)).toBeTruthy();
    expect(button(/Customise: Orthodontics/, r)).toBeUndefined();
    expect(row('Endodontics').textContent).toContain('Standard');
    expect(text()).toContain('1 customised');
  });

  it('shows an error with Try again when the templates cannot be read', async () => {
    const spy = vi.spyOn(db.templates, 'toArray').mockRejectedValueOnce(new Error('disk'));
    await render();
    await vi.waitFor(() => expect(host!.querySelector('[role="alert"]')).not.toBeNull());
    expect(text()).toContain('Try again');
    spy.mockRestore();
    await click(button(/Try again/));
    await vi.waitFor(() => expect(host!.querySelectorAll('li h4').length).toBe(15));
  });

  it('marks a customised specialty whose standard was updated by the owner', async () => {
    await saveTemplate('ortho', (d) => ({ ...d, findings: ['Mine'] }));
    useContent.setState({ doc: published(2, (d) => d.specialties.items.ortho!.findings.push('Retained primary tooth')) });
    await render();
    await vi.waitFor(() => expect(host!.querySelectorAll('li h4').length).toBe(15));
    expect(row('Orthodontics').textContent).toContain('Standard updated');
    expect(row('Endodontics').textContent).not.toContain('Standard updated');
  });
});

describe('customising', () => {
  it('Customise opens the editor of that specialty; only the dentist\'s tabs are there', async () => {
    await render();
    await vi.waitFor(() => expect(host!.querySelectorAll('li h4').length).toBe(15));
    await click(button(/Customise: Orthodontics/));
    expect(where).toBe(`${TEMPLATES_ROUTE}?specialty=ortho`);
    await vi.waitFor(() => expect(text()).toContain('Problem list'));
    const tabs = [...host!.querySelectorAll('nav[aria-label="Parts of the specialty"] button')].map((b) => b.textContent?.trim());
    expect(tabs).toEqual(['Problem list', 'Treatment steps', 'Plan & reasons', 'Findings & complaints', 'Case types', 'Photos', 'Clinical records', 'Tooth chart']);
    // no basics (name/icon), widgets, publish or preview
    expect(text()).not.toMatch(/Publish|Widgets|Preview|Basics/);
    expect(host!.querySelector('input[value="Pathology"]')).not.toBeNull(); // the standard's columns are there to change
    expect(text()).toContain('No changes yet');
    expect(await db.templates.count()).toBe(0); // nothing is saved until something changes
  });

  it('a change is saved by itself and the specialty then shows as Customised in the list', async () => {
    await render(`${TEMPLATES_ROUTE}?specialty=ortho&tab=findings`);
    await vi.waitFor(() => expect(text()).toContain('Key findings'));
    const adder = host!.querySelector<HTMLInputElement>('input[aria-labelledby]')!;
    await type(adder, 'Retained primary tooth');
    await enter(adder);
    await vi.waitFor(() => expect(text()).toContain('Saved on this device'), { timeout: 3000 });
    const saved = (await db.templates.get('ortho'))!;
    expect(saved.findings.at(-1)).toBe('Retained primary tooth');

    await click(button(/^Done$/));
    expect(where).toBe(TEMPLATES_ROUTE);
    await vi.waitFor(() => expect(row('Orthodontics').textContent).toMatch(/Customised/));
  });

  it('Undo takes the last change back (and the change is saved again)', async () => {
    await render(`${TEMPLATES_ROUTE}?specialty=ortho&tab=findings`);
    await vi.waitFor(() => expect(text()).toContain('Key findings'));
    const adder = host!.querySelector<HTMLInputElement>('input[aria-labelledby]')!;
    await type(adder, 'Temporary');
    await enter(adder);
    await vi.waitFor(() => expect(text()).toContain('Temporary'));
    await click(button(/Undo last change/));
    expect(text()).not.toContain('Temporary');
    await vi.waitFor(() => expect(useTemplateSession.getState().save).toBe('saved'), { timeout: 3000 });
    expect((await db.templates.get('ortho'))!.findings).toEqual(BUILT_IN_SPECIALTIES.ortho!.findings);
  });

  it('a rule-breaking edit is marked, not saved, and Done asks before leaving it behind', async () => {
    await render(`${TEMPLATES_ROUTE}?specialty=ortho&tab=steps`);
    await vi.waitFor(() => expect(host!.querySelector('input[value="Initial"]')).not.toBeNull());
    await type(host!.querySelector<HTMLInputElement>('input[value="Initial"]')!, '');
    await vi.waitFor(() => expect(text()).toContain('Fix the highlighted items to save'));
    expect(text()).toMatch(/1 item needs fixing/);
    await click(button(/^Done$/));
    await vi.waitFor(() => expect(text()).toContain('Leave without saving these changes?'));
    await click(button(/^Keep editing$/));
    expect(where).toContain('specialty=ortho');
    expect(await db.templates.count()).toBe(0);
    await click(button(/^Done$/));
    await click(button(/^Leave$/));
    await vi.waitFor(() => expect(where).toBe(TEMPLATES_ROUTE));
    expect(await db.templates.count()).toBe(0);
  });

  it('removing a column that cases use shows a gentle note; their content stays', async () => {
    await db.cases.put({ id: 'c1', specialty: 'ortho', deletedAt: null, problem: { '1': [{ text: 'Class II skeletal', hl: false }] }, steps: {}, plan: [], casetype: '' } as never);
    await render(`${TEMPLATES_ROUTE}?specialty=ortho&tab=problem`);
    await vi.waitFor(() => expect(host!.querySelector('input[value="Skeletal"]')).not.toBeNull());
    const removeSkeletal = button(/Remove Column 2/)!;
    await click(removeSkeletal);
    await click(button(/^Remove$/, document.body)); // the column has chips: it asks first
    await vi.waitFor(() => expect(text()).toContain('Some cases still use what you removed'));
    expect(text()).toContain('Skeletal: 1 case');
    expect(text()).toContain('Their content stays in those cases');
    await vi.waitFor(() => expect(useTemplateSession.getState().save).toBe('saved'), { timeout: 3000 });
    expect((await db.cases.get('c1'))!.problem['1']).toEqual([{ text: 'Class II skeletal', hl: false }]);
  });
});

describe('reset to standard', () => {
  it('asks first; deleting the copy brings the standard back; Undo puts it back', async () => {
    await saveTemplate('ortho', (d) => ({ ...d, findings: ['Only mine'] }));
    await render();
    await vi.waitFor(() => expect(host!.querySelectorAll('li h4').length).toBe(15));
    await click(button(/Reset to standard: Orthodontics/));
    await vi.waitFor(() => expect(text()).toContain('Reset Orthodontics to standard?'));
    // Cancel keeps it
    await click(button(/^Cancel$/));
    expect(await db.templates.get('ortho')).toBeDefined();

    await click(button(/Reset to standard: Orthodontics/));
    await vi.waitFor(() => expect(text()).toContain('Reset Orthodontics to standard?'));
    await click([...document.querySelectorAll('[role="dialog"] button')].find((b) => /^Reset to standard$/.test(b.textContent ?? '')));
    await vi.waitFor(async () => expect(await db.templates.get('ortho')).toBeUndefined());
    await vi.waitFor(() => expect(row('Orthodontics').textContent).toContain('Standard'));
    expect(text()).toContain('Orthodontics is back to standard');

    await click(button(/^Undo$/));
    await vi.waitFor(async () => expect((await db.templates.get('ortho'))!.findings).toEqual(['Only mine']));
    await vi.waitFor(() => expect(row('Orthodontics').textContent).toMatch(/Customised/));
  });
});

describe('the standard was updated', () => {
  const owner = published(2, (d) => {
    d.specialties.items.ortho!.findings.push('Retained primary tooth');
    d.specialties.items.ortho!.problem[1]!.presets.push('Transverse deficiency');
  });

  async function openEditor() {
    await saveTemplate('ortho', (d) => ({ ...d, findings: [...d.findings, 'My finding'] }));
    useContent.setState({ doc: owner });
    await render(`${TEMPLATES_ROUTE}?specialty=ortho&tab=findings`);
    await vi.waitFor(() => expect(text()).toContain('The standard version was updated'));
  }

  it('shows what changed in a simple list', async () => {
    await openEditor();
    await click(button(/See what changed/));
    await vi.waitFor(() => expect(text()).toContain('What changed in the standard Orthodontics'));
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain('Findings');
    expect(dialog.textContent).toContain('Retained primary tooth');
    expect(dialog.textContent).toContain('Problem list › Skeletal');
    expect(dialog.textContent).toContain('Transverse deficiency');
    expect(dialog.textContent).not.toContain('My finding'); // the dentist's own change is not part of the list
  });

  it('Keep mine records the new base version and the banner goes away; nothing else changes', async () => {
    await openEditor();
    const before = (await db.templates.get('ortho'))!;
    await click(button(/^Keep mine$/));
    await vi.waitFor(() => expect(text()).not.toContain('The standard version was updated'));
    const after = (await db.templates.get('ortho'))!;
    expect(after.baseVersion).toBe(2);
    expect(after.findings).toEqual(before.findings);
  });

  it('Add the new items to mine appends only what is new, keeping the dentist\'s own', async () => {
    await openEditor();
    await click(button(/Add the new items to mine/));
    await vi.waitFor(() => expect(text()).not.toContain('The standard version was updated'));
    const row2 = (await db.templates.get('ortho'))!;
    expect(row2.findings.slice(-2)).toEqual(['My finding', 'Retained primary tooth']);
    expect(row2.problem[1]!.presets.at(-1)).toBe('Transverse deficiency');
    expect(row2.baseVersion).toBe(2);
    expect(text()).toContain('Retained primary tooth'); // the editor reloaded and shows it
    expect(text()).toContain('Added 2 new items to your version');
    expect(await addNewItemsToMine('ortho')).toBe(0);
  });

  it('Reset to standard from the banner deletes the copy and returns to the list', async () => {
    await openEditor();
    await click([...host!.querySelectorAll('section button')].find((b) => /^Reset to standard$/.test(b.textContent ?? '')));
    await vi.waitFor(() => expect(text()).toContain('Reset Orthodontics to standard?'));
    await click([...document.querySelectorAll('[role="dialog"] button')].find((b) => /^Reset to standard$/.test(b.textContent ?? '')));
    await vi.waitFor(() => expect(where).toBe(TEMPLATES_ROUTE));
    await vi.waitFor(async () => expect(await db.templates.get('ortho')).toBeUndefined());
    await settle();
    expect(await db.templates.get('ortho')).toBeUndefined(); // the editor did not write it back while closing
  });
});

describe('locked states', () => {
  it('a plan without templates: a lock with an upgrade hint, no list, no editor even from a link', async () => {
    allow({ plan: false });
    await render(`${TEMPLATES_ROUTE}?specialty=ortho`);
    expect(text()).toContain('Specialty templates are not in your plan');
    expect(text()).toContain('Templates you already made keep working');
    expect(host!.querySelector('li h4')).toBeNull();
    expect(host!.querySelector('nav[aria-label="Parts of the specialty"]')).toBeNull();
    await click([...host!.querySelectorAll('a')].find((a) => /See plans/.test(a.textContent ?? '')));
    expect(host!.textContent).toContain('plans page');
  });

  it('switched off by the owner for everybody: says so, without an upgrade button', async () => {
    allow({ global: false });
    await render();
    expect(text()).toContain('Specialty templates are switched off for now');
    expect(host!.querySelectorAll('a').length).toBe(0);
  });

  it('with both on the page is usable', async () => {
    allow({ plan: true, global: true });
    await render();
    await vi.waitFor(() => expect(host!.querySelectorAll('li h4').length).toBe(15));
  });
});

describe('Arabic', () => {
  it('the list, the editor and the update banner are in Arabic, and the page is right-to-left', async () => {
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    await saveTemplate('ortho', (d) => ({ ...d, findings: [...d.findings, 'ملاحظتي'] }));
    useContent.setState({ doc: published(2, (d) => d.specialties.items.ortho!.findings.push('سن لبنية محتبسة')) });
    await render();
    await vi.waitFor(() => expect(host!.querySelectorAll('li h4').length).toBe(15));
    expect(text()).toContain('قوالب تخصصي');
    expect(row('تقويم الأسنان').textContent).toContain('مخصّص');
    expect(row('علاج الجذور').textContent).toContain('قياسي');
    expect(row('تقويم الأسنان').textContent).toContain('تم تحديث القياسي');

    await click(button(/تعديل: تقويم الأسنان/));
    await vi.waitFor(() => expect(text()).toContain('تم تحديث النسخة القياسية'));
    expect([...host!.querySelectorAll('nav[aria-label] button')].map((b) => b.textContent?.trim())).toContain('قائمة المشكلات');
    expect(text()).toContain('الإبقاء على نسختي');
    expect(text()).toContain('إضافة العناصر الجديدة إلى نسختي');
    expect(text()).toContain('تم');
    expect(document.documentElement.dir).toBe('rtl');
  });

  it('the locked state is in Arabic too', async () => {
    await i18n.changeLanguage('ar');
    allow({ plan: false });
    await render();
    expect(text()).toContain('قوالب التخصصات ليست ضمن باقتك');
    expect(text()).toContain('عرض الباقات');
  });
});
