import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_GLOBAL_FEATURES, defaultContentDoc, type LicenceClaims } from '@casecapture/shared';
import i18n from '@/i18n';
import { useSession } from '@/features/auth/session';
import { useAppConfig } from '@/features/appconfig/store';
import { useContent } from '@/features/content/store';
import { useSpecialties } from '@/app/stores';
import { BUILT_IN_ORDER, BUILT_IN_SPECIALTIES } from '@/features/specialties/catalog';
import { NewCaseDialog, useNewCase } from '@/features/cases/newCase';
import { useAdminDraftAdapter } from '@/features/admin/content/adminAdapter';
import { useEditor as useAdminEditor } from '@/features/admin/content/editorStore';
import { closeUserDb, deleteUserDb, openUserDb } from '@/storage/db';
import { TEMPLATES_ROUTE } from './links';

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
});
beforeEach(async () => {
  userId = `tpl-entry-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  useContent.setState({ doc: null, ready: true });
  useSpecialties.setState({ custom: [] });
  useNewCase.setState({ open: true });
});
afterEach(async () => {
  useNewCase.setState({ open: false });
  await act(async () => root?.unmount());
  host?.remove();
  root = host = null;
  closeUserDb();
  await deleteUserDb(userId);
});

const allow = (plan: boolean) => {
  useSession.setState({ licence: { features: { formats: ['pptx'], watermark: false, branding: true, driveBackup: false, templates: plan } } as unknown as LicenceClaims, online: true });
  useAppConfig.setState({ config: { globalFeatures: DEFAULT_GLOBAL_FEATURES } as never });
};
function Where() {
  const l = useLocation();
  where = l.pathname + l.search;
  return null;
}
async function mount(node: React.ReactNode) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter initialEntries={['/cases']}>
        <Where />
        <Routes>
          <Route path="*" element={node} />
        </Routes>
      </MemoryRouter>,
    ),
  );
}
const links = () => [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button[aria-label^="Customise"]')];

describe('"Customise this specialty" in the new-case dialog', () => {
  it('every standard specialty has a link to its editor (and picking the specialty itself still starts a case)', async () => {
    allow(true);
    await mount(<NewCaseDialog />);
    expect(links()).toHaveLength(BUILT_IN_ORDER.length);
    const ortho = links().find((b) => b.getAttribute('aria-label') === 'Customise Orthodontics')!;
    expect(ortho.title).toBe('Customise this specialty');
    await act(async () => ortho.click());
    expect(where).toBe(`${TEMPLATES_ROUTE}?specialty=ortho`);
    expect(useNewCase.getState().open).toBe(false); // the dialog closed
  });

  it('is not offered when the plan or the owner\'s switch does not allow it', async () => {
    allow(false);
    await mount(<NewCaseDialog />);
    expect(document.querySelectorAll('[role="dialog"] button').length).toBeGreaterThan(10); // the specialties are there
    expect(links()).toHaveLength(0);
  });

  it('the dentist\'s own template is in the list, after the standard ones, and its link opens its own editor', async () => {
    allow(true);
    const own = { ...BUILT_IN_SPECIALTIES.general!, id: 't_abcdefghijkl', baseId: 't_abcdefghijkl', name: 'Smile lab', nameAr: 'Smile lab', builtIn: false, updatedAt: 1 };
    useSpecialties.setState({ custom: [own as never] });
    await mount(<NewCaseDialog />);
    const names = [...document.querySelectorAll('[role="dialog"] button span.font-bold')].map((s) => s.textContent);
    expect(names.at(-1)).toBe('Smile lab');
    const link = links().find((b) => b.getAttribute('aria-label') === 'Customise Smile lab')!;
    await act(async () => link.click());
    expect(where).toBe(`${TEMPLATES_ROUTE}?specialty=t_abcdefghijkl`);
  });

  it('a specialty the owner added gets the link too; the dentist\'s old-style extra templates do not', async () => {
    allow(true);
    const doc = defaultContentDoc();
    useContent.setState({ doc: { ...doc, version: 2 } });
    useSpecialties.setState({ custom: [{ ...doc.specialties.items.ortho!, id: 'ortho~mine', name: 'My old template', nameAr: 'x', desc: '', descAr: '', builtIn: false, baseId: 'ortho', updatedAt: 1, titles: { problem: 'a', steps: 'b', plan: 'c' }, problem: [], steps: [], plan: [], findings: [], cc: [], caseTypes: [], photoCats: [], shots: [], widgets: [], icon: 'x' } as never] });
    await mount(<NewCaseDialog />);
    expect(links().map((b) => b.getAttribute('aria-label'))).not.toContain('Customise My old template');
    expect(links()).toHaveLength(BUILT_IN_ORDER.length);
  });
});

describe('the owner console adapter', () => {
  function Probe() {
    const a = useAdminDraftAdapter('ortho');
    const missing = useAdminDraftAdapter('nope');
    return (
      <output>
        {JSON.stringify({ base: a?.base, canEdit: a?.canEdit, language: a?.language, lastEnabled: a?.lastEnabled, showCategoryIds: a?.showCategoryIds, name: a?.sp.name.en, missing: missing === null })}
      </output>
    );
  }

  it('gives the tabs the console draft, its problems and an updater that edits the store', async () => {
    useAdminEditor.setState({ doc: defaultContentDoc(), status: 'ready', issues: [{ path: 'specialties.items.ortho.findings.0', code: 'duplicate', message: '' }] });
    await mount(<Probe />);
    const out = JSON.parse(host!.querySelector('output')!.textContent!);
    expect(out).toEqual({ base: 'specialties.items.ortho', canEdit: true, language: 'en', lastEnabled: false, name: 'Orthodontics', missing: true });
    useAdminEditor.getState().reset();
  });
});
