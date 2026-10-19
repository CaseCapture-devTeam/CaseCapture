import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_GLOBAL_FEATURES } from '@casecapture/shared';
import i18n from '@/i18n';
import { DEFAULT_SETTINGS, getSpecialty, useEditor, useSettings } from '@/app/stores';
import { useAppConfig } from '@/features/appconfig/store';
import { useSession } from '@/features/auth/session';
import { closeUserDb, deleteUserDb, openUserDb } from '@/storage/db';
import { ConfirmHost, dismissAllConfirms } from '@/ui/overlays';
import type { CasePatientPage, CaseRecord } from '@/domain/types';
import { blankCase } from '@/features/cases/repo';
import { CaseCard, CaseRow, type CaseActions } from '@/features/cases/CaseCard';
import { CaseMenu } from '@/features/cases/editor/CaseMenu';
import { JourneyStep } from '@/features/cases/editor/JourneyStep';
import { useCaseActions } from '@/features/cases/useCaseActions';

const mocks = vi.hoisted(() => ({ update: vi.fn(), toast: vi.fn(), track: vi.fn(async () => undefined) }));
vi.mock('./service', async (orig) => ({ ...(await orig<typeof import('./service')>()), updateFromSaved: mocks.update }));
vi.mock('@/features/sync/caseEvents', async (orig) => ({ ...(await orig<object>()), trackFeature: mocks.track, trackJourneyMark: vi.fn(), trackJourneyOwner: vi.fn(), trackJourneyStageAdd: vi.fn(), trackJourneyCompleted: vi.fn() }));
vi.mock('@/ui/overlays', async (orig) => ({ ...(await orig<typeof import('@/ui/overlays')>()), toast: mocks.toast }));
// The dialog itself is tested on its own: here only whether it is asked to open.
vi.mock('./PatientPageDialog', () => ({ PatientPageDialog: ({ open }: { open: boolean }) => (open ? <div role="dialog" data-testid="pp-dialog-stub">Your patient's page</div> : null) }));

import { PatientPageHost, PatientPageButton } from './ui';
import { usePagePrompt, usePatientPageUi } from './store';
import { contentFor, loadPageWording, savedChoices } from './build';
import { hashOfContent } from './content';
import { pageBrand } from './settings';
import { needsUpdate } from './service';

vi.setConfig({ testTimeout: 30000 });

let root: Root | null = null;
let host: HTMLElement | null = null;
let userId = '';
let n = 0;
const patientPageAction = vi.fn<(c: CaseRecord) => void>();
const actions: CaseActions = { duplicate: vi.fn(), template: vi.fn(), trash: vi.fn(), patientPage: patientPageAction };

let cycle = false; // the earlier ten steps, except where a test says otherwise
const flag = (patientPage: boolean) => useAppConfig.setState({ config: { globalFeatures: { ...DEFAULT_GLOBAL_FEATURES, patientPage, cycle } } as never });
const settle = (ms = 60) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const q = (sel: string) => document.body.querySelector<HTMLElement>(sel);

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  };
  (Element.prototype as unknown as { scrollIntoView: () => void }).scrollIntoView = () => undefined;
});
beforeEach(async () => {
  userId = `pp-entry-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  document.documentElement.dir = 'ltr';
  useSession.setState({ online: true, licence: null });
  useSettings.setState({ ...DEFAULT_SETTINGS, loaded: true, clinic: 'Smile Clinic', clinicWhatsApp: '+201001234567' });
  flag(true);
  Object.values(mocks).forEach((m) => m.mockReset());
  mocks.update.mockResolvedValue({});
  patientPageAction.mockReset();
  usePatientPageUi.setState({ open: false });
  usePagePrompt.setState({ caseId: null });
});
afterEach(async () => {
  dismissAllConfirms();
  await act(async () => root?.unmount());
  host?.remove();
  document.body.innerHTML = '';
  root = host = null;
  useAppConfig.setState({ config: null });
  useEditor.setState({ c: null, photos: [], past: [], future: [], save: 'idle' });
  closeUserDb();
  await deleteUserDb(userId);
});

const sp = getSpecialty('ortho');
function orthoCase(): CaseRecord {
  const c = blankCase(sp);
  c.steps = { '0': [{ text: 'Extractions', hl: false }, { text: 'Bond upper', hl: false }], '1': [{ text: 'Space closure', hl: false }], '2': [] };
  c.problem = { '0': [{ text: 'Mouth breather', hl: false }] };
  return c;
}
/** The page of a case as it was last sent: its fingerprint is that of the case right now (nothing changed since). */
async function sentPage(c: CaseRecord): Promise<CasePatientPage> {
  const page: CasePatientPage = { id: 'AAAAAAAAAAAAAAAA', key: 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8', lang: 'ar', photoIds: [], showName: false, say: {}, createdAt: Date.now(), updatedAt: Date.now(), hash: '', auto: false };
  page.hash = hashOfContent(contentFor(c, sp, await loadPageWording(c), savedChoices(page), [], pageBrand()));
  return page;
}
async function mount(node: React.ReactNode, path = '/cases/x/steps') {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<MemoryRouter initialEntries={[path]}>{node}</MemoryRouter>));
  await settle();
}
const putCase = (c: CaseRecord) => useEditor.setState({ c, photos: [], past: [], future: [], save: 'saved', loading: false, missing: false });

async function openMenu(trigger: Element) {
  await act(async () => void trigger.dispatchEvent(new MouseEvent('pointerdown', { button: 0, ctrlKey: false, bubbles: true })));
  await settle(30);
}
const menuItems = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
const item = (label: string | RegExp) => menuItems().find((i) => (typeof label === 'string' ? i.textContent === label : label.test(i.textContent ?? '')));

describe('the library card menu', () => {
  it('offers "Patient page" and opens the editor on it', async () => {
    const c = orthoCase();
    await mount(<CaseCard c={c} actions={actions} />);
    await openMenu(host!.querySelector('button[aria-label="More"]')!);
    expect(item('Patient page')).toBeDefined();
    await act(async () => item('Patient page')!.click());
    expect(patientPageAction).toHaveBeenCalledWith(c);
  });

  it('is the same in the list rows', async () => {
    await mount(<CaseRow c={orthoCase()} actions={actions} />);
    await openMenu(host!.querySelector('button[aria-label="More"]')!);
    expect(item('Patient page')).toBeDefined();
  });

  it('is left out when the owner switched the patient page off for everyone', async () => {
    flag(false);
    await mount(<CaseCard c={orthoCase()} actions={actions} />);
    await openMenu(host!.querySelector('button[aria-label="More"]')!);
    expect(menuItems().length).toBeGreaterThan(0);
    expect(item('Patient page')).toBeUndefined();
  });

  it('is left out where the screen offers no such action', async () => {
    await mount(<CaseCard c={orthoCase()} actions={{ duplicate: vi.fn(), template: vi.fn(), trash: vi.fn() }} />);
    await openMenu(host!.querySelector('button[aria-label="More"]')!);
    expect(item('Patient page')).toBeUndefined();
  });
});

describe('the editor: the case menu and the journey step', () => {
  it('the case menu has "Patient page" for every case (no export needed) and it opens the dialog', async () => {
    const c = orthoCase();
    expect(c.exportedAt).toBeNull();
    putCase(c);
    await mount(<><CaseMenu /><PatientPageHost /></>);
    await openMenu(host!.querySelector('button')!);
    expect(item('Patient page')).toBeDefined();
    await act(async () => item('Patient page')!.click());
    await settle();
    expect(usePatientPageUi.getState().open).toBe(true);
    expect(q('[data-testid="pp-dialog-stub"]')).not.toBeNull();
  });

  it('the case menu has no "Patient page" when the feature is off', async () => {
    flag(false);
    putCase(orthoCase());
    await mount(<CaseMenu />);
    await openMenu(host!.querySelector('button')!);
    expect(menuItems().some((i) => /Patient page/.test(i.textContent ?? ''))).toBe(false);
  });

  it('the journey step has the button; it opens the dialog', async () => {
    putCase(orthoCase());
    await mount(<><JourneyStep /><PatientPageHost /></>);
    const button = q('[data-testid="pp-open"]')!;
    expect(button.textContent).toBe('Patient page');
    expect(q('[data-testid="pp-dot"]')).toBeNull();
    await act(async () => button.click());
    expect(q('[data-testid="pp-dialog-stub"]')).not.toBeNull();
  });

  it('the journey step has no button when the feature is off, and the dialog never opens', async () => {
    flag(false);
    putCase(orthoCase());
    await mount(<><JourneyStep /><PatientPageHost /></>, '/cases/x/steps?patientPage=1');
    expect(q('[data-testid="pp-open"]')).toBeNull();
    expect(q('[data-testid="pp-dialog-stub"]')).toBeNull();
    expect(usePatientPageUi.getState().open).toBe(false);
  });

  it('shows a small dot while the page has changes that were not sent, and not otherwise', async () => {
    const c = orthoCase();
    c.patientPage = await sentPage(c);
    putCase(c);
    await mount(<JourneyStep />);
    expect(q('[data-testid="pp-open"]')!.hasAttribute('data-stale')).toBe(false);
    expect(q('[data-testid="pp-dot"]')).toBeNull();
    // a change to what the patient would read
    await act(async () => void useEditor.getState().update((d) => void (d.problem['0'] = [...d.problem['0']!, { text: 'Gingivitis', hl: false }])));
    await settle();
    expect(q('[data-testid="pp-dot"]')).not.toBeNull();
    expect(q('[data-testid="pp-open"]')!.getAttribute('aria-label')).toBe('Patient page (changes not sent yet)');
  });

  it('`?patientPage=1` opens the dialog once on arrival and cleans the address', async () => {
    putCase(orthoCase());
    let seen = '';
    const Probe = () => {
      seen = useLocation().search;
      return null;
    };
    await mount(
      <Routes>
        <Route
          path="/cases/:id/:step?"
          element={
            <>
              <PatientPageHost />
              <Probe />
            </>
          }
        />
      </Routes>,
      '/cases/x/steps?patientPage=1&keep=1',
    );
    expect(q('[data-testid="pp-dialog-stub"]')).not.toBeNull();
    expect(seen).toBe('?keep=1');
  });
});

describe('the library action and "Change specialty"', () => {
  it('the library opens the editor on the journey with the dialog asked for', async () => {
    let seen = '';
    const Probe = () => {
      const l = useLocation();
      seen = l.pathname + l.search;
      return null;
    };
    const Act = () => {
      const a = useCaseActions();
      return (
        <button type="button" data-testid="go" onClick={() => a.patientPage?.({ id: 'abc123' } as CaseRecord)}>
          go
        </button>
      );
    };
    await mount(
      <>
        <Act />
        <Probe />
      </>,
    );
    await act(async () => q('[data-testid="go"]')!.click());
    expect(seen).toBe('/cases/abc123/steps?patientPage=1');
  });

  it('with the connected flow on it opens the Track chapter instead (the treatment steps now live there)', async () => {
    cycle = true;
    flag(true);
    let seen = '';
    const Probe = () => {
      const l = useLocation();
      seen = l.pathname + l.search;
      return null;
    };
    const Act = () => {
      const a = useCaseActions();
      return (
        <button type="button" data-testid="go" onClick={() => a.patientPage?.({ id: 'abc123' } as CaseRecord)}>
          go
        </button>
      );
    };
    await mount(
      <>
        <Act />
        <Probe />
      </>,
    );
    await act(async () => q('[data-testid="go"]')!.click());
    expect(seen).toBe('/cases/abc123/track?patientPage=1');
    cycle = false;
  });

  it('changing the specialty keeps the page (and its key) but the content has changed, so it is "not sent yet"', async () => {
    const c = orthoCase();
    c.patientPage = await sentPage(c);
    putCase(c);
    await mount(<CaseMenu />);
    expect(await needsUpdate(useEditor.getState().c!, [])).toBe(false);
    await openMenu(host!.querySelector('button')!);
    await act(async () => item('Change specialty')!.click());
    await settle(80);
    const endo = [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((b) => /Endodontics/.test(b.textContent ?? ''))!;
    await act(async () => endo.click());
    await settle(250);
    const after = useEditor.getState().c!;
    expect(after.specialty).toBe('endo');
    expect(after.patientPage).toEqual(c.patientPage);
    expect(await needsUpdate(after, [])).toBe(true);
  });
});

describe('"Update the patient\'s page?" after a step is done', () => {
  const dones = () => [...document.querySelectorAll<HTMLButtonElement>('[data-stage="p:0"] [data-chip-status]')];
  const bar = () => q('[data-testid="pp-bar"]');

  async function show(withPage = true) {
    const c = orthoCase();
    if (withPage) c.patientPage = await sentPage(c);
    putCase(c);
    await mount(<><JourneyStep /><ConfirmHost /></>);
  }

  it('is not there until a step is marked done', async () => {
    await show();
    expect(bar()).toBeNull();
  });

  it('asks, never sends by itself, and Update sends with what the page already has', async () => {
    await show();
    await act(async () => dones()[0]!.click());
    await settle();
    expect(bar()!.textContent).toContain("Update the patient's page?");
    expect(bar()!.textContent).toContain('You marked a step as done. Your patient does not see it yet.');
    expect(bar()!.getAttribute('role')).toBe('status');
    expect(bar()!.closest('[role="dialog"]')).toBeNull();
    expect(mocks.update).not.toHaveBeenCalled();
    await act(async () => q('[data-testid="pp-bar-update"]')!.click());
    await settle();
    expect(mocks.update).toHaveBeenCalledTimes(1);
    expect(mocks.update.mock.calls[0]![0].patientPage.id).toBe('AAAAAAAAAAAAAAAA');
    expect(mocks.toast).toHaveBeenCalledWith("The patient's page is updated", { tone: 'ok' });
    expect(bar()).toBeNull();
  });

  it('"Later" puts it away until the next step is done', async () => {
    await show();
    await act(async () => dones()[0]!.click());
    await settle();
    expect(bar()).not.toBeNull();
    await act(async () => q('[data-testid="pp-bar-later"]')!.click());
    expect(bar()).toBeNull();
    expect(mocks.update).not.toHaveBeenCalled();
    // another change that is not "a step done" does not bring it back ...
    await act(async () => void useEditor.getState().update((d) => void (d.problem['0'] = [...d.problem['0']!, { text: 'Gingivitis', hl: false }])));
    await settle();
    expect(bar()).toBeNull();
    // ... the next step done does
    await act(async () => dones()[1]!.click());
    await settle();
    expect(bar()).not.toBeNull();
  });

  it('a case without a patient page is never asked', async () => {
    await show(false);
    await act(async () => dones()[0]!.click());
    await settle();
    expect(bar()).toBeNull();
  });

  it('marking a step as skipped or planned again does not ask', async () => {
    await show();
    await act(async () => dones()[0]!.click());
    await settle();
    await act(async () => q('[data-testid="pp-bar-later"]')!.click());
    await act(async () => dones()[0]!.click()); // done -> skipped
    await settle();
    expect(bar()).toBeNull();
  });

  it('asks nothing when the owner switched the patient page off', async () => {
    flag(false);
    await show();
    await act(async () => dones()[0]!.click());
    await settle();
    expect(bar()).toBeNull();
  });

  it('a failed update says so, keeps the question and nothing is lost', async () => {
    mocks.update.mockRejectedValueOnce(new Error('offline'));
    await show();
    await act(async () => dones()[0]!.click());
    await settle();
    await act(async () => q('[data-testid="pp-bar-update"]')!.click());
    await settle();
    expect(mocks.toast).toHaveBeenCalledWith("The page could not be updated. Open 'Patient page' to try again.", { tone: 'error' });
    expect(bar()).not.toBeNull();
  });

  it('offline: Update cannot be pressed', async () => {
    await show();
    await act(async () => dones()[0]!.click());
    await settle();
    await act(async () => void useSession.setState({ online: false }));
    expect((q('[data-testid="pp-bar-update"]') as HTMLButtonElement).disabled).toBe(true);
  });

  it('is written in Arabic for an Arabic app', async () => {
    await i18n.changeLanguage('ar');
    await show();
    await act(async () => dones()[0]!.click());
    await settle();
    expect(bar()!.textContent).toContain('تحديث صفحة المريض؟');
    expect(bar()!.textContent).toContain('لاحقًا');
  });
});

describe('the button on its own', () => {
  it('renders nothing when off', async () => {
    flag(false);
    putCase(orthoCase());
    await mount(<PatientPageButton />);
    expect(q('[data-testid="pp-open"]')).toBeNull();
  });
});
