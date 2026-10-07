import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_GLOBAL_FEATURES } from '@casecapture/shared';
import i18n from '@/i18n';
import { DEFAULT_SETTINGS, getSpecialty, useEditor, useSettings } from '@/app/stores';
import { useAppConfig } from '@/features/appconfig/store';
import { useSession } from '@/features/auth/session';
import { closeUserDb, deleteUserDb, openUserDb } from '@/storage/db';
import type { CasePatientPage, CaseRecord } from '@/domain/types';
import { blankCase } from '@/features/cases/repo';
import { cycleMark, setStepTeeth } from '@/features/cases/journey';
import { ToothStateControl } from '@/features/cases/editor/ToothStateControl';
import { setToothFinished, tapStep } from '@/features/cases/editor/journeyActions';

const mocks = vi.hoisted(() => ({ update: vi.fn(), toast: vi.fn() }));
vi.mock('./service', async (orig) => ({ ...(await orig<typeof import('./service')>()), updateFromSaved: mocks.update }));
vi.mock('@/features/sync/caseEvents', async (orig) => ({ ...(await orig<object>()), trackFeature: vi.fn(), trackJourneyMark: vi.fn(), trackJourneyCompleted: vi.fn() }));
vi.mock('@/ui/overlays', async (orig) => ({ ...(await orig<typeof import('@/ui/overlays')>()), toast: mocks.toast }));
vi.mock('./PatientPageDialog', () => ({ PatientPageDialog: () => null }));

import { PatientPageUpdateBar } from './ui';
import { usePagePrompt, usePatientPageUi } from './store';
import { contentFor, loadPageWording } from './build';
import { hashOfContent } from './content';
import { pageBrand } from './settings';

vi.setConfig({ testTimeout: 30000 });

let root: Root | null = null;
let host: HTMLElement | null = null;
let userId = '';
let n = 0;
const settle = (ms = 80) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const q = (sel: string) => document.body.querySelector<HTMLElement>(sel);
const qa = (sel: string) => [...document.body.querySelectorAll<HTMLElement>(sel)];
const flag = (patientPage: boolean) => useAppConfig.setState({ config: { globalFeatures: { ...DEFAULT_GLOBAL_FEATURES, patientPage } } as never });
const sp = getSpecialty('ortho');

/** A tab the bar may open before it knows the address (phones refuse a tab opened after a wait); the test reads where it was sent. */
const fakeTab = () => ({ closed: false, opener: {} as unknown, location: { href: '' }, close: vi.fn() });
let open: ReturnType<typeof vi.spyOn>;
let tab: ReturnType<typeof fakeTab>;
/** Where WhatsApp was sent, wherever it was opened. */
const whatsapp = (): string | undefined => {
  const direct = (open.mock.calls as unknown[][]).map((a) => String(a[0])).find((u) => u.startsWith('https://wa.me/'));
  return direct ?? (tab.location.href.startsWith('https://wa.me/') ? tab.location.href : undefined);
};
const message = (): string => decodeURIComponent(whatsapp()!.split('?text=')[1]!);

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  userId = `pp-tell-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  document.documentElement.dir = 'ltr';
  useSession.setState({ online: true, licence: null });
  useSettings.setState({ ...DEFAULT_SETTINGS, loaded: true, clinic: 'Smile Clinic', clinicWhatsApp: '+201001234567' });
  flag(true);
  mocks.update.mockReset();
  mocks.toast.mockReset();
  tab = fakeTab();
  open = vi.spyOn(window, 'open').mockImplementation(((url?: string) => (url === 'about:blank' ? tab : null)) as never);
  usePatientPageUi.setState({ open: false });
  usePagePrompt.setState({ caseId: null, reason: { kind: 'step' } });
});
afterEach(async () => {
  vi.restoreAllMocks();
  await act(async () => root?.unmount());
  host?.remove();
  document.body.innerHTML = '';
  root = host = null;
  useAppConfig.setState({ config: null });
  useEditor.setState({ c: null, photos: [], past: [], future: [], save: 'idle' });
  closeUserDb();
  await deleteUserDb(userId);
});

/** Ortho case: step "Space closure" (stage 2) is about tooth 16 and step "Extractions" (stage 1) about 18 and 28. */
function aCase(over: Partial<CaseRecord> = {}): CaseRecord {
  const c = blankCase(sp);
  c.steps = { '0': [{ text: 'Extractions', hl: false }, { text: 'Bond upper', hl: false }], '1': [{ text: 'Space closure', hl: false }], '2': [] };
  c.patient.name = 'Mona Hassan';
  let j = setStepTeeth(undefined, 'p:1', 'Space closure', ['16']);
  j = setStepTeeth(j, 'p:0', 'Extractions', ['18', '28']);
  c.journey = j;
  return Object.assign(c, over);
}
/** The page as it was last sent (its fingerprint is the case's right now). */
async function pageFor(c: CaseRecord, over: Partial<CasePatientPage> = {}): Promise<CasePatientPage> {
  const page: CasePatientPage = { id: 'AAAAAAAAAAAAAAAA', key: 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8', lang: 'en', photoIds: [], showName: false, say: {}, createdAt: Date.now(), updatedAt: Date.now(), hash: '', ...over };
  page.hash = hashOfContent(contentFor(c, sp, await loadPageWording(c), page, [], pageBrand()));
  return page;
}
const putCase = (c: CaseRecord) => useEditor.setState({ c, photos: [], past: [], future: [], save: 'saved', loading: false, missing: false });
async function mount(node: React.ReactNode) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<MemoryRouter>{node}</MemoryRouter>));
  await settle();
}
const bar = () => q('[data-testid="pp-bar"]');
const planOf = () => useEditor.getState().c!.widgets.teethPlan as Record<string, unknown> | undefined;
const tap = (stageId: string, text: string) => act(async () => void tapStep(i18n.t.bind(i18n) as never, stageId, text));

describe('ToothStateControl', () => {
  it('renders nothing when no case is open', async () => {
    await mount(<ToothStateControl fdi="16" />);
    expect(q('[data-testid="tooth-state-control"]')).toBeNull();
  });

  it('a tooth that is not finished offers "Mark finished": one undoable update, and the bar is armed for that tooth', async () => {
    putCase(aCase());
    await mount(<ToothStateControl fdi="16" />);
    expect(q('[data-testid="tooth-state-toggle"]')!.textContent).toBe('Mark finished');
    expect(q('[data-testid="tooth-state-follow"]')).toBeNull();
    const past = useEditor.getState().past.length;
    await act(async () => q('[data-testid="tooth-state-toggle"]')!.click());
    expect(planOf()).toMatchObject({ formatVersion: 1, teeth: {}, _state: { '16': 'done' } });
    expect(useEditor.getState().past.length).toBe(past + 1);
    expect(usePagePrompt.getState()).toMatchObject({ caseId: useEditor.getState().c!.id, reason: { kind: 'tooth', fdi: '16', count: 1 } });
    // the dentist's correction is on: the opposite action, and a quiet way back
    expect(q('[data-testid="tooth-state-toggle"]')!.textContent).toBe('Not finished yet');
    expect(q('[data-testid="tooth-state-follow"]')!.textContent).toContain('Follow the steps');
    expect(q('[data-testid="tooth-state-follow"]')!.getAttribute('title')).toBe('Set by you');
    // one Undo takes the whole change back
    await act(async () => void useEditor.getState().undo());
    expect(useEditor.getState().past.length).toBe(past);
    expect(planOf()?._state).toBeUndefined();
    expect(q('[data-testid="tooth-state-toggle"]')!.textContent).toBe('Mark finished');
  });

  it('a tooth finished by its steps offers "Not finished yet" (says it is open), and "Follow the steps" gives it back to the steps', async () => {
    const c = aCase();
    c.journey = cycleMark(c.journey, 'p:1', 'Space closure', 1);
    putCase(c);
    await mount(<ToothStateControl fdi="16" />);
    expect(q('[data-testid="tooth-state-toggle"]')!.textContent).toBe('Not finished yet');
    expect(q('[data-testid="tooth-state-follow"]')).toBeNull();
    await act(async () => q('[data-testid="tooth-state-toggle"]')!.click());
    expect(planOf()?._state).toEqual({ '16': 'open' });
    expect(usePagePrompt.getState().caseId).toBeNull(); // un-finishing a tooth tells nobody anything
    expect(q('[data-testid="tooth-state-toggle"]')!.textContent).toBe('Mark finished');
    await act(async () => q('[data-testid="tooth-state-follow"]')!.click());
    expect(planOf()?._state).toBeUndefined();
    expect(q('[data-testid="tooth-state-toggle"]')!.textContent).toBe('Not finished yet');
    expect(q('[data-testid="tooth-state-follow"]')).toBeNull();
  });

  it('is written in Arabic for an Arabic app', async () => {
    await i18n.changeLanguage('ar');
    putCase(aCase());
    await mount(<ToothStateControl fdi="16" />);
    expect(q('[data-testid="tooth-state-toggle"]')!.textContent).toBe('تحديد كمكتمل');
    await act(async () => q('[data-testid="tooth-state-toggle"]')!.click());
    expect(q('[data-testid="tooth-state-toggle"]')!.textContent).toBe('لم يكتمل بعد');
    expect(q('[data-testid="tooth-state-follow"]')!.textContent).toContain('حسب الخطوات');
    expect(q('[data-testid="tooth-state-follow"]')!.getAttribute('title')).toBe('حدّدته أنت');
  });

  it('taking the correction off a case that never had a chart writes nothing', async () => {
    putCase(aCase());
    const past = useEditor.getState().past.length;
    act(() => setToothFinished('16', null));
    expect(planOf()).toBeUndefined();
    expect(useEditor.getState().past.length).toBe(past);
  });
});

describe('tapStep says what it finished', () => {
  const armed = () => usePagePrompt.getState();

  it('one tooth: its steps are all ticked', async () => {
    const c = aCase();
    c.patientPage = await pageFor(c);
    putCase(c);
    await tap('p:1', 'Space closure');
    expect(armed().caseId).toBe(c.id);
    expect(armed().reason).toEqual({ kind: 'tooth', fdi: '16', count: 1 });
  });

  it('several teeth at once: the first in chart order, and how many', async () => {
    const c = aCase();
    c.patientPage = await pageFor(c);
    putCase(c);
    await tap('p:0', 'Extractions');
    expect(armed().reason).toEqual({ kind: 'tooth', fdi: '18', count: 2 });
  });

  it('a whole stage, when no tooth finished with it', async () => {
    const c = aCase();
    c.journey = setStepTeeth(c.journey, 'p:1', 'Space closure', []);
    c.patientPage = await pageFor(c);
    putCase(c);
    await tap('p:1', 'Space closure');
    expect(armed().reason).toEqual({ kind: 'stage', stageId: 'p:1' });
  });

  it('a plain step: today\'s prompt, only on a case with a page', async () => {
    const c = aCase();
    c.journey = setStepTeeth(setStepTeeth(c.journey, 'p:0', 'Bond upper', []), 'p:0', 'Extractions', []);
    c.patientPage = await pageFor(c);
    putCase(c);
    await tap('p:0', 'Bond upper');
    expect(armed().reason).toEqual({ kind: 'step' });
    expect(armed().caseId).toBe(c.id);
    usePagePrompt.getState().disarm();
    const bare = { ...c };
    delete bare.patientPage;
    putCase(bare);
    await tap('p:0', 'Extractions');
    expect(armed().caseId).toBeNull(); // no page: a plain step asks nothing
  });

  it('a case without a page is still told about a finished tooth (the bar then offers to make the page)', async () => {
    const c = aCase();
    putCase(c);
    await tap('p:1', 'Space closure');
    expect(armed().caseId).toBe(c.id);
    expect(armed().reason).toMatchObject({ kind: 'tooth', fdi: '16' });
  });

  it('a tooth the dentist reopened is not "finished" again by its last step', async () => {
    const c = aCase();
    c.patientPage = await pageFor(c);
    putCase(c);
    act(() => setToothFinished('16', 'open'));
    usePagePrompt.getState().disarm();
    await tap('p:1', 'Space closure');
    expect(armed().reason).toEqual({ kind: 'stage', stageId: 'p:1' }); // the stage is done, the tooth stays open
  });
});

describe('the bar: "Tell the patient"', () => {
  /** A case with a sent page, then the dentist marks tooth 16 finished by hand: the page is out of date and the bar is armed for the tooth. */
  async function staleTooth(pageOver: Partial<CasePatientPage> = {}, caseOver: Partial<CaseRecord> = {}) {
    const c = aCase(caseOver);
    c.patientPage = await pageFor(c, pageOver);
    putCase(c);
    mocks.update.mockImplementation(async () => ({ page: useEditor.getState().c!.patientPage! }));
    await mount(
      <>
        <ToothStateControl fdi="16" />
        <PatientPageUpdateBar />
      </>,
    );
    await act(async () => q('[data-testid="tooth-state-toggle"]')!.click());
    await settle();
    return c;
  }

  it('says which tooth is finished, with the three buttons, and does nothing by itself', async () => {
    await staleTooth();
    expect(bar()!.textContent).toContain('Tooth 16 is finished');
    expect(bar()!.textContent).toContain('Update the page and send your patient a friendly message on WhatsApp.');
    expect(['Tell the patient', 'Update the page only', 'Later'].every((l) => qa('[data-testid="pp-bar"] button').some((b) => b.textContent?.trim() === l))).toBe(true);
    expect(mocks.update).not.toHaveBeenCalled();
    expect(whatsapp()).toBeUndefined();
  });

  it('"Tell the patient" updates the page, then opens WhatsApp (the chat picker) with the friendly message and the page link', async () => {
    const c = await staleTooth();
    await act(async () => q('[data-testid="pp-bar-tell"]')!.click());
    await settle();
    expect(mocks.update).toHaveBeenCalledTimes(1);
    expect(whatsapp()).toMatch(/^https:\/\/wa\.me\/\?text=/);
    expect(message()).toBe(`Good news: the treatment of your upper right first molar is finished. You can see your progress here:\n${window.location.origin}/p/AAAAAAAAAAAAAAAA#${c.patientPage!.key}`);
    expect(bar()).toBeNull();
    expect(usePagePrompt.getState().caseId).toBeNull();
  });

  it("with the patient's number it opens that chat, and the first name only when the page shows it", async () => {
    await staleTooth({ showName: true }, { patient: { name: 'Mona Hassan', age: '', dob: '', gender: '', cc: '', fileNo: '', phone: '01012345678' } });
    await act(async () => q('[data-testid="pp-bar-tell"]')!.click());
    await settle();
    expect(whatsapp()).toMatch(/^https:\/\/wa\.me\/201012345678\?text=/);
    expect(message()).toMatch(/^Good news, Mona: /);
    expect(message()).not.toContain('Hassan');
  });

  it("is written in the page's language, not the app's", async () => {
    await i18n.changeLanguage('ar');
    await staleTooth({ lang: 'en' });
    expect(bar()!.textContent).toContain('اكتمل علاج السن 16');
    expect(q('[data-testid="pp-bar-tell"]')!.textContent).toBe('أخبر المريض');
    await act(async () => q('[data-testid="pp-bar-tell"]')!.click());
    await settle();
    expect(message()).toMatch(/^Good news: the treatment of your upper right first molar/);
  });

  it('an Arabic page gets an Arabic message', async () => {
    await staleTooth({ lang: 'ar' });
    await act(async () => q('[data-testid="pp-bar-tell"]')!.click());
    await settle();
    expect(message()).toMatch(/^خبر سار: اكتمل علاج /);
  });

  it('"Update the page only" updates and opens no chat', async () => {
    await staleTooth();
    await act(async () => q('[data-testid="pp-bar-update"]')!.click());
    await settle();
    expect(mocks.update).toHaveBeenCalledTimes(1);
    expect(whatsapp()).toBeUndefined();
    expect(mocks.toast).toHaveBeenCalledWith("The patient's page is updated", { tone: 'ok' });
    expect(bar()).toBeNull();
  });

  it('a failed update says so, opens no chat, closes the tab it had ready, and keeps the question', async () => {
    await staleTooth();
    mocks.update.mockRejectedValueOnce(new Error('offline'));
    await act(async () => q('[data-testid="pp-bar-tell"]')!.click());
    await settle();
    expect(mocks.toast).toHaveBeenCalledWith("The page could not be updated. Open 'Patient page' to try again.", { tone: 'error' });
    expect(whatsapp()).toBeUndefined();
    expect(tab.close).toHaveBeenCalled();
    expect(bar()).not.toBeNull();
  });

  it('"Later" puts it away', async () => {
    await staleTooth();
    await act(async () => q('[data-testid="pp-bar-later"]')!.click());
    expect(bar()).toBeNull();
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it('when the page already shows it, Tell the patient only opens WhatsApp (no update, no "update only")', async () => {
    const c = aCase();
    c.patientPage = await pageFor(c);
    putCase(c);
    await mount(<PatientPageUpdateBar />);
    act(() => usePagePrompt.getState().arm(c.id, { kind: 'tooth', fdi: '16', count: 1 }));
    await settle();
    expect(bar()!.textContent).toContain('The page already shows it.');
    expect(q('[data-testid="pp-bar-update"]')).toBeNull();
    await act(async () => q('[data-testid="pp-bar-tell"]')!.click());
    await settle();
    expect(mocks.update).not.toHaveBeenCalled();
    expect(whatsapp()).toMatch(/^https:\/\/wa\.me\//);
  });

  it('several teeth: one bar that counts them, one message', async () => {
    const c = aCase();
    c.patientPage = await pageFor(c);
    putCase(c);
    mocks.update.mockImplementation(async () => ({ page: useEditor.getState().c!.patientPage! }));
    await mount(<PatientPageUpdateBar />);
    await tap('p:0', 'Extractions');
    await settle();
    expect(bar()!.textContent).toContain('2 teeth are finished');
    await act(async () => q('[data-testid="pp-bar-tell"]')!.click());
    await settle();
    expect(message()).toContain('the treatment of 2 of your teeth is finished');
  });

  it('a finished stage is named the way the patient page words it', async () => {
    const c = aCase();
    c.journey = setStepTeeth(c.journey, 'p:1', 'Space closure', []);
    c.patientPage = await pageFor(c);
    putCase(c);
    mocks.update.mockImplementation(async () => ({ page: useEditor.getState().c!.patientPage! }));
    await mount(<PatientPageUpdateBar />);
    await tap('p:1', 'Space closure');
    await settle();
    const stage = useEditor.getState().c!;
    expect(bar()!.textContent).toMatch(/^.*is finished/);
    await act(async () => q('[data-testid="pp-bar-tell"]')!.click());
    await settle();
    expect(message()).toMatch(/^Good news: this part of your treatment is finished: .+\. You can see your progress here:\n/);
    expect(stage.id).toBe(c.id);
  });

  it('with no page yet it offers to make one, and a plain step asks nothing', async () => {
    const c = aCase();
    putCase(c);
    await mount(<PatientPageUpdateBar />);
    act(() => usePagePrompt.getState().arm(c.id, { kind: 'step' }));
    await settle();
    expect(bar()).toBeNull();
    act(() => usePagePrompt.getState().arm(c.id, { kind: 'tooth', fdi: '16', count: 1 }));
    await settle();
    expect(bar()!.textContent).toContain('Tooth 16 is finished');
    expect(bar()!.textContent).toContain('Your patient can follow the progress on their own page.');
    expect(q('[data-testid="pp-bar-tell"]')).toBeNull();
    expect(q('[data-testid="pp-bar-make"]')!.textContent).toBe("Make the patient's page");
    await act(async () => q('[data-testid="pp-bar-make"]')!.click());
    expect(usePatientPageUi.getState().open).toBe(true);
    expect(bar()).toBeNull();
  });

  it('is never there when the owner switched the patient page off', async () => {
    flag(false);
    const c = aCase();
    putCase(c);
    await mount(<PatientPageUpdateBar />);
    act(() => usePagePrompt.getState().arm(c.id, { kind: 'tooth', fdi: '16', count: 1 }));
    await settle();
    expect(bar()).toBeNull();
  });

  it('two bars mounted at once never show twice', async () => {
    const c = aCase();
    putCase(c);
    await mount(
      <>
        <PatientPageUpdateBar />
        <PatientPageUpdateBar />
      </>,
    );
    act(() => usePagePrompt.getState().arm(c.id, { kind: 'tooth', fdi: '16', count: 1 }));
    await settle();
    expect(qa('[data-testid="pp-bar"]')).toHaveLength(1);
  });

  it('offline: a stale page cannot be updated, so Tell the patient waits', async () => {
    await staleTooth();
    await act(async () => void useSession.setState({ online: false }));
    expect((q('[data-testid="pp-bar-tell"]') as HTMLButtonElement).disabled).toBe(true);
    expect((q('[data-testid="pp-bar-update"]') as HTMLButtonElement).disabled).toBe(true);
  });
});
