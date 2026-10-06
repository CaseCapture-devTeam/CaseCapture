import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import type { CaseRecord } from '@/domain/types';

const mocks = vi.hoisted(() => ({ toast: vi.fn(), confirm: vi.fn(async () => true) }));
vi.mock('@/ui/overlays', async (orig) => ({ ...(await orig<typeof import('@/ui/overlays')>()), toast: mocks.toast, confirmDialog: mocks.confirm }));

import { InviteDialog } from './InviteDialog';
import { flush, harness, plugSampleStore, resetTeamTest, setLanguage, setTeams, wrapStore } from './testKit';
import { setTeamStore } from './useTeam';

const h = harness();
let c: CaseRecord;

const dialog = () => h.q('[role="dialog"]')!;
const open = async () => {
  await h.mount(<InviteDialog open onOpenChange={() => undefined} c={c} />);
  await flush(40);
};

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await setLanguage('en');
  setTeams(true);
  plugSampleStore();
  c = { ...blankCase(getSpecialty('endo')), id: 'own-case-1' };
  c.steps = { '0': [{ text: 'Access cavity', hl: false }] };
  mocks.toast.mockReset();
  mocks.confirm.mockReset();
  mocks.confirm.mockImplementation(async () => true);
});
afterEach(async () => {
  await h.unmount();
  resetTeamTest();
  await setLanguage('en');
});

describe('Invite a colleague', () => {
  it('says what it is, the plain truth about the link, and the consent reminder', async () => {
    await open();
    const text = dialog().textContent ?? '';
    expect(text).toContain('Invite a colleague');
    expect(text).toContain('They need a CaseCapture account.');
    expect(text).toContain('Anyone with this link can open the case, including in Google Drive itself. You can switch sharing off at any time.');
    expect(text).toContain("If this case has photos of a patient's face, make sure the patient agreed to share them with colleagues.");
  });

  it('offers Can view and Can edit, and Can edit by default', async () => {
    await open();
    const seg = h.all('[role="dialog"] button').filter((b) => ['Can view', 'Can edit'].includes((b.textContent ?? '').trim()));
    expect(seg.map((b) => b.textContent)).toEqual(['Can view', 'Can edit']);
    expect(dialog().textContent).toContain('They can tick the steps of their own stages');
    await h.click(seg[0]);
    expect(dialog().textContent).toContain('They can follow the journey and read the comments.');
  });

  it('lets a colleague who can edit own stages of this case (multi-select), and not a viewer', async () => {
    await open();
    const boxes = () => h.all('[role="dialog"] input[type="checkbox"]');
    expect(h.body()).toContain('Stages they own');
    expect(h.all('[role="dialog"] fieldset label').map((l) => l.textContent)).toEqual(['Access & disinfection', 'Cleaning & shaping', 'Obturation & restore']);
    await h.click(boxes()[0]);
    await h.click(boxes()[2]);
    expect(boxes().map((b) => (b as HTMLInputElement).checked)).toEqual([true, false, true]);
    await h.click(boxes()[0]);
    expect(boxes().map((b) => (b as HTMLInputElement).checked)).toEqual([false, false, true]);
    await h.click(h.btn('Can view'));
    expect(h.body()).not.toContain('Stages they own');
  });

  it('has no working invite button: a calm notice and a demo link that is switched off', async () => {
    await open();
    expect(dialog().textContent).toContain('Team sharing is being prepared. This is a preview.');
    expect(h.btn(/^(Send|Create|Invite)/i)).toBeUndefined();
    const link = h.q('[role="dialog"] input[readonly]') as HTMLInputElement;
    expect(link.disabled).toBe(true);
    expect(link.value.endsWith('/j/sample')).toBe(true);
    expect(h.q('[role="dialog"] [role="status"]')!.textContent).toContain('This is a preview.');
  });

  it('lists the colleagues (sample) with their role, and Remove takes one off after asking', async () => {
    await open();
    const rows = () => h.all('[role="dialog"] section li');
    expect(rows().map((r) => r.textContent)).toEqual(['DSDr. Sara AdelCan edit', 'DODr. Omar NabilCan view']);
    expect(dialog().textContent).toContain('Sample');
    await h.click(h.btn('Remove Dr. Omar Nabil'));
    await flush();
    expect(mocks.confirm).toHaveBeenCalledWith(expect.objectContaining({ title: 'Remove Dr. Omar Nabil?', danger: true }));
    expect(rows().map((r) => r.textContent)).toEqual(['DSDr. Sara AdelCan edit']);
    expect(mocks.toast).toHaveBeenCalledWith('Dr. Omar Nabil was removed', { tone: 'ok' });
  });

  it('keeps everyone when the question is answered No', async () => {
    mocks.confirm.mockImplementation(async () => false);
    await open();
    await h.click(h.btn('Remove Dr. Sara Adel'));
    await flush();
    expect(h.all('[role="dialog"] section li')).toHaveLength(2);
  });

  it('says so when a removal cannot be saved', async () => {
    setTeamStore(wrapStore(plugSampleStore().store, { revoke: () => Promise.reject(new Error('x')) }));
    await open();
    await h.click(h.btn('Remove Dr. Sara Adel'));
    await flush();
    expect(h.all('[role="dialog"] section li')).toHaveLength(2);
    expect(mocks.toast).toHaveBeenCalledWith('That could not be saved. Please try again.', { tone: 'error' });
  });

  it('shows an empty list, a loading state and an error with a retry', async () => {
    setTeamStore(wrapStore(plugSampleStore().store, { listMembers: async () => [] }));
    await open();
    expect(dialog().textContent).toContain('Nobody has been invited yet.');
    await h.unmount();

    setTeamStore(wrapStore(plugSampleStore().store, { listMembers: () => new Promise(() => undefined) }));
    await open();
    expect(h.q('[role="dialog"] [role="status"][aria-busy="true"]')).not.toBeNull();
    await h.unmount();

    let fail = true;
    const { store } = plugSampleStore();
    setTeamStore(wrapStore(store, { listMembers: (id) => (fail ? Promise.reject(new Error('x')) : store.listMembers(id)) }));
    await open();
    expect(dialog().textContent).toContain('The shared cases could not be loaded.');
    fail = false;
    await h.click(h.btn('Try again'));
    await flush();
    expect(h.all('[role="dialog"] section li')).toHaveLength(2);
  });

  it('reads in Arabic', async () => {
    await setLanguage('ar');
    await open();
    expect(document.documentElement.dir).toBe('rtl');
    const text = dialog().textContent ?? '';
    expect(text).toContain('دعوة زميل');
    expect(text).toContain('مشاركة الفريق قيد التحضير. هذه معاينة.');
    expect(text).toContain('يستطيع أي شخص لديه هذا الرابط فتح الحالة');
    expect(h.btn('إزالة Dr. Sara Adel')).toBeDefined();
  });
});
