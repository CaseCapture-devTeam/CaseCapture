import { Route, Routes } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { db, openUserDb } from '@/storage/db';
import { useLightbox } from '@/ui/Lightbox';
import { useSession } from '@/features/auth/session';
import { DEFAULT_GLOBAL_FEATURES } from '@casecapture/shared';
import { useAppConfig } from '@/features/appconfig/store';

const mocks = vi.hoisted(() => ({ toast: vi.fn(), confirm: vi.fn(async (_o?: unknown) => true), exportCase: vi.fn() }));
vi.mock('@/ui/overlays', async (orig) => ({ ...(await orig<typeof import('@/ui/overlays')>()), toast: mocks.toast, confirmDialog: mocks.confirm }));
vi.mock('./export/memberExport', () => ({ exportSharedCase: mocks.exportCase }));

import SharedCaseView from './SharedCaseView';
import { NAME_MARKER } from './teamHarness';
import { flush, harness, setLanguage, wrapStore } from './testKit';
import { sharedWorld, signInAs } from './uiWorld';
import { setTeamStore } from './useTeam';
import type { World } from './teamHarness';

const h = harness();
let w: World | null = null;
const page = (
  <Routes>
    <Route path="/cases/shared/:id" element={<SharedCaseView />} />
    <Route path="/cases/shared" element={<div data-where="list">list</div>} />
  </Routes>
);
const settle = (ms = 400) => flush(ms);
/** Wait (in small steps) until something shows, for at most 4 s: a screen that loads from a database is never exactly on time. */
async function until(ok: () => boolean, ms = 4000): Promise<void> {
  for (let waited = 0; waited < ms && !ok(); waited += 100) await flush(100);
}
/** Opens the page on a tab (the address carries it: `?tab=diagnose`), the way a link to that tab would. */
const mount = async (teamId: string, tab?: string) => {
  await h.mount(page, `/cases/shared/${teamId}${tab ? `?tab=${tab}` : ''}`);
  await settle();
};

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  (URL as unknown as { createObjectURL: () => string }).createObjectURL = () => 'blob:full-picture';
  (URL as unknown as { revokeObjectURL: () => void }).revokeObjectURL = () => undefined;
});
beforeEach(async () => {
  await setLanguage('en');
  mocks.toast.mockReset();
  mocks.confirm.mockReset();
  mocks.confirm.mockImplementation(async () => true);
  mocks.exportCase.mockReset();
  useLightbox.setState({ items: [], index: -1 });
});
afterEach(async () => {
  await h.unmount();
  setTeamStore(null);
  await w?.cleanup();
  w = null;
  useLightbox.setState({ items: [], index: -1 });
  await setLanguage('en');
});

describe('a shared case, as a colleague sees it (real store)', () => {
  it('shows the header: title, who leads, the role, the team, when it was last worked on, and Leave', async () => {
    const world = await sharedWorld({ as: 'member', role: 'contributor', stageIds: ['p:1'] });
    w = world.w;
    await world.w.as(world.lead, () => world.lead.store.append(world.teamCaseId, { id: 'cmt000000001', at: Date.now(), by: { userId: world.lead.userId, name: world.lead.name }, type: 'comment', stageId: 'p:0', text: 'hi' }));
    await openUserDb(world.col.dbId);
    await mount(world.teamCaseId);
    expect(h.q('h1')!.textContent).toContain('Endodontics');
    expect(h.body()).toContain('Led by Dr. Lead');
    expect(h.body()).toContain('Can edit');
    expect(h.q('[data-testid="updated"]')!.textContent).toMatch(/^Updated /);
    expect(h.q('[data-testid="leave-case"]')!.textContent).toBe('Leave this case');
    expect(h.q('[data-testid="manage-sharing"]')).toBeNull();
    expect(h.body()).not.toMatch(/sample|demo|google/i);
  });

  it('groups the photos by the lead\'s categories, opens the preview in the lightbox at once and loads the full picture', async () => {
    const world = await sharedWorld({ as: 'member' });
    w = world.w;
    await mount(world.teamCaseId, 'photos');
    const tiles = h.all('[data-testid="photos-section"] button[data-photo]');
    expect(tiles).toHaveLength(2);
    expect(tiles.every((b) => b.getAttribute('aria-label')!.includes('Tap to open'))).toBe(true);
    expect(h.all('[data-testid="photos-section"] img').every((i) => (i as HTMLImageElement).src.startsWith('data:image/jpeg'))).toBe(true);
    await h.click(tiles[1]);
    const items = useLightbox.getState().items;
    expect(useLightbox.getState().index).toBe(1);
    expect(items).toHaveLength(2);
    await settle();
    expect(useLightbox.getState().items[1]!.src).toBe('blob:full-picture');
    expect(useLightbox.getState().items[1]!.caption).not.toContain('Loading');
  });

  it('says so in the lightbox when the full picture cannot be loaded, and keeps the preview', async () => {
    const world = await sharedWorld({ as: 'member' });
    w = world.w;
    setTeamStore(
      wrapStore(world.col.store, {
        photo: async () => {
          throw new Error('x');
        },
      }),
    );
    await mount(world.teamCaseId, 'photos');
    await h.click(h.all('[data-testid="photos-section"] button[data-photo]')[0]);
    await settle();
    const item = useLightbox.getState().items[0]!;
    expect(item.src).toMatch(/^data:image\/jpeg/);
    expect(item.caption).toContain('could not be loaded');
    useSession.setState({ online: false });
    await h.click(h.all('[data-testid="photos-section"] button[data-photo]')[1]);
    await settle();
    expect(useLightbox.getState().items[1]!.caption).toContain('You are offline');
  });

  it('shows the patient block ONLY when the lead shares it, and otherwise nothing of the patient at all', async () => {
    const hidden = await sharedWorld({ as: 'member', showPatient: false });
    w = hidden.w;
    await mount(hidden.teamCaseId, 'diagnose');
    expect(h.q('[data-testid="patient-hidden"]')!.textContent).toBe('Patient details are not shared.');
    expect(h.q('[data-testid="patient-block"]')).toBeNull();
    expect(h.body()).not.toContain(NAME_MARKER);
    expect(h.body()).not.toContain('F-1');
    await h.unmount();
    await w.cleanup();
    const shown = await sharedWorld({ as: 'member', showPatient: true });
    w = shown.w;
    await mount(shown.teamCaseId, 'diagnose');
    expect(h.q('[data-testid="patient-block"]')!.textContent).toContain(NAME_MARKER);
    expect(h.q('[data-testid="patient-block"]')!.textContent).toContain('F-1');
    expect(h.q('[data-testid="patient-hidden"]')).toBeNull();
  });

  it('shows the diagnosis (the editor\'s list), the clinical records (a fold) and the treatment plan (Plan), read only', async () => {
    const world = await sharedWorld({ as: 'member' });
    w = world.w;
    await mount(world.teamCaseId, 'diagnose');
    await settle(600);
    // a long list shows its first rows; "Show N more" shows the rest
    await h.click(h.q('[data-diagnosis-more]'));
    const diagnosis = h.q('[data-testid="diagnosis-read"]')!;
    expect(diagnosis.textContent).toContain('Deep bite');
    // the key finding that is urgent has the red star (its word is there for a screen reader)
    expect(diagnosis.textContent).toContain('Key point, urgent');
    expect(diagnosis.querySelectorAll('li').length).toBeGreaterThan(2);
    // the clinical records are one folded block: open it to read the tables
    await h.openFolds('[data-testid="clinical-read"]');
    await settle(300);
    const tools = h.q('[data-testid="clinical-tools"]');
    expect(tools).not.toBeNull();
    expect(tools!.querySelectorAll('table').length).toBeGreaterThan(0);
    // Nothing on these sections can be edited.
    const sections = ['diagnosis-read', 'clinical-tools'].map((x) => h.q(`[data-testid="${x}"]`)!);
    for (const s of sections) expect(s.querySelectorAll('input, textarea, select, [contenteditable]').length).toBe(0);
    expect(h.q('[data-testid="treatment-plan"]')).toBeNull(); // the plan is its own chapter
    await h.click(h.q('[data-testid="team-tab-plan"]'));
    await settle(300);
    expect(h.q('[data-testid="treatment-plan"]')!.querySelectorAll('dt').length).toBeGreaterThan(0);
    expect(h.q('[data-testid="treatment-plan"]')!.querySelectorAll('input, textarea, select, [contenteditable]').length).toBe(0);
    // Pictures of charts are images, and stay left to right.
    for (const img of tools!.querySelectorAll('img')) expect(img.getAttribute('dir')).toBe('ltr');
  });

  it('a viewer reads only: no tick, no add photo, no suggestion', async () => {
    const world = await sharedWorld({ as: 'member', role: 'viewer' });
    w = world.w;
    await mount(world.teamCaseId, 'track');
    expect(h.body()).toContain('Can only view');
    expect(h.all('[data-step] button')).toHaveLength(0);
    expect(h.btn(/Add a photo to/)).toBeUndefined();
    expect(h.btn('Suggest a change')).toBeUndefined();
  });

  it('a contributor ticks and adds photos only on the stage they own, and cannot decide', async () => {
    const world = await sharedWorld({ as: 'member', role: 'contributor', stageIds: ['p:1'] });
    w = world.w;
    await mount(world.teamCaseId, 'track');
    expect(h.all('[data-stage="p:1"] [data-step] button').length).toBeGreaterThan(0);
    expect(h.all('[data-stage="p:0"] [data-step] button')).toHaveLength(0);
    const adds = h.all('[data-stage] button').filter((b) => (b.getAttribute('aria-label') ?? '').startsWith('Add a photo to'));
    expect(adds).toHaveLength(1);
    expect(h.btn('Accept')).toBeUndefined();
  });

  it('adds a photo to an owned stage: choose the step and when, send it, and it shows at once as "waiting for the lead\'s device"', async () => {
    const world = await sharedWorld({ as: 'member', role: 'contributor', stageIds: ['p:1'] });
    w = world.w;
    await mount(world.teamCaseId, 'track');
    const add = h.all('[data-stage] button').find((b) => (b.getAttribute('aria-label') ?? '').startsWith('Add a photo to'))!;
    await h.click(add);
    await settle(100);
    expect((h.q('[data-testid="addphoto-send"]') as HTMLButtonElement).disabled).toBe(true);
    const input = h.q('[data-testid="addphoto-files"]') as HTMLInputElement;
    const file = new File(['PHOTOBYTES'], 'a.jpg', { type: 'image/jpeg' });
    await act(async () => {
      Object.defineProperty(input, 'files', { value: [file], configurable: true });
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await h.click(h.btn('After'));
    await h.click(h.q('[data-testid="addphoto-send"]'));
    await settle(1200);
    expect(mocks.toast.mock.calls.some((x) => String(x[0]).includes('Waiting for Dr. Lead'))).toBe(true);
    expect(w.server.peek(world.teamCaseId)!.entries.some((e) => e.kind === 'photo')).toBe(true);
    await until(() => !!h.q('[data-stage="p:1"] [data-waiting]'));
    const note = h.q('[data-stage="p:1"] [data-waiting]');
    expect(note!.textContent).toBe('Sent · waiting for Dr. Lead’s device');
  });

  it('gives focus back to the Add photo button when the sheet is closed', async () => {
    const world = await sharedWorld({ as: 'member', role: 'contributor', stageIds: ['p:1'] });
    w = world.w;
    await mount(world.teamCaseId, 'track');
    const add = h.all('[data-stage] button').find((b) => (b.getAttribute('aria-label') ?? '').startsWith('Add a photo to'))!;
    await act(async () => add.focus());
    await h.click(add);
    await settle(200);
    expect(h.q('[role="dialog"]')).not.toBeNull();
    await act(async () => void document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    await settle(400);
    expect(h.q('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(add);
  });

  it('says plainly that adding a photo needs a connection', async () => {
    const world = await sharedWorld({ as: 'member', role: 'contributor', stageIds: ['p:1'] });
    w = world.w;
    await mount(world.teamCaseId, 'track');
    useSession.setState({ online: false });
    await h.click(h.all('[data-stage] button').find((b) => (b.getAttribute('aria-label') ?? '').startsWith('Add a photo to'))!);
    await settle(100);
    expect(h.q('[data-testid="addphoto-offline"]')!.textContent).toContain('needs a connection');
    expect((h.q('[data-testid="addphoto-send"]') as HTMLButtonElement).disabled).toBe(true);
  });

  it('Leave asks, takes the colleague off the case, and goes back to the list', async () => {
    const world = await sharedWorld({ as: 'member' });
    w = world.w;
    await mount(world.teamCaseId);
    await h.click(h.q('[data-testid="leave-case"]'));
    await settle(200);
    expect((mocks.confirm.mock.calls[0]![0] as { title: string }).title).toBe('Leave this case?');
    expect(h.q('[data-where="list"]')).not.toBeNull();
    expect(world.w.server.peek(world.teamCaseId)!.members.find((m) => m.userId === world.col.userId)!.removedAt).not.toBeNull();
  });

  it('a case the lead stopped shows a calm "no longer shared" page', async () => {
    const world = await sharedWorld({ as: 'member' });
    w = world.w;
    await world.w.as(world.lead, () => world.lead.store.stop(world.c.id));
    await openUserDb(world.col.dbId);
    await mount(world.teamCaseId);
    expect(h.body()).toContain('This case is no longer shared');
    expect(h.btn('Shared with me')!.getAttribute('href')).toBe('/cases/shared');
    expect(await db.teamCases.get(world.teamCaseId)).toBeUndefined();
  });

  it('a case this device has no key for says how to unlock it', async () => {
    const world = await sharedWorld({ as: 'member' });
    w = world.w;
    const { dropAllTeam } = await import('./cache');
    await dropAllTeam();
    await mount(world.teamCaseId);
    expect(h.body()).toContain('Waiting for Dr. Lead’s app to open once. The case opens here by itself.');
    expect(h.body()).toContain('Have an invite link? Open it on this device.');
  });
});

describe('export by a colleague', () => {
  beforeEach(() => {
    useAppConfig.setState({ config: { globalFeatures: { ...DEFAULT_GLOBAL_FEATURES, teams: true } } as never, loaded: true });
  });

  it('is offered when the lead allows it, with the cost line and the formats', async () => {
    const world = await sharedWorld({ as: 'member', allowExport: true });
    w = world.w;
    await mount(world.teamCaseId);
    const sec = h.q('[data-testid="export-section"]')!;
    expect(sec.textContent).toContain('Export this case');
    expect(sec.textContent).toContain('PowerPoint');
    expect(sec.textContent).toContain('PDF');
    expect(h.q('[data-testid="export-go"]')).not.toBeNull();
  });

  it('is replaced by a quiet line when the lead switched it off, and the lead does not see it at all', async () => {
    const off = await sharedWorld({ as: 'member', allowExport: false });
    w = off.w;
    await mount(off.teamCaseId);
    expect(h.q('[data-testid="export-go"]')).toBeNull();
    expect(h.q('[data-testid="export-off"]')!.textContent).toBe('The lead has switched export off for this case.');
    await h.unmount();
    await w.cleanup();
    const lead = await sharedWorld({ as: 'lead', allowExport: true });
    w = lead.w;
    await mount(lead.teamCaseId);
    expect(h.q('[data-testid="export-section"]')).toBeNull();
    expect(h.q('[data-testid="export-off"]')).toBeNull();
  });

  it('shows the files with the normal result rows, and says how many were made', async () => {
    mocks.exportCase.mockResolvedValue({ ok: true, charged: true, stories: [], errors: [], files: [{ format: 'pdf', name: 'case.pdf', mime: 'application/pdf', data: new Blob(['x'], { type: 'application/pdf' }) }] });
    const world = await sharedWorld({ as: 'member' });
    w = world.w;
    await mount(world.teamCaseId);
    await h.click(h.q('[data-testid="export-go"]'));
    await settle(200);
    expect(mocks.exportCase).toHaveBeenCalledWith(world.teamCaseId, ['pptx'], expect.objectContaining({ lang: 'en' }));
    expect(h.q('[data-testid="export-section"]')!.textContent).toContain('case.pdf');
  });

  it.each([
    ['offline', { ok: false, why: 'offline' }, 'Connect to the internet to export. Nothing was charged.'],
    ['not_allowed', { ok: false, why: 'not_allowed' }, 'The lead has switched export off for this case.'],
    ['gone', { ok: false, why: 'gone' }, 'This case is no longer shared with you.'],
    ['locked', { ok: false, why: 'locked' }, 'Open your invite link on this device to export this case.'],
    ['error (charged)', { ok: false, why: 'error', charged: true }, 'Your case was already counted, so trying again is free.'],
    ['error (free)', { ok: false, why: 'error', charged: false }, 'Nothing was charged.'],
    ['no allowance', { ok: false, why: 'no_allowance', reason: 'limit_reached' }, 'You have no credits left to export this. Recharge to continue.'],
  ])('says it in plain words when the export is refused: %s', async (_n, res, words) => {
    mocks.exportCase.mockResolvedValue(res);
    const world = await sharedWorld({ as: 'member' });
    w = world.w;
    await mount(world.teamCaseId);
    await h.click(h.q('[data-testid="export-go"]'));
    await settle(150);
    expect(h.q('[data-testid="export-problem"]')!.textContent).toContain(words);
  });

  it('asks for at least one format', async () => {
    const world = await sharedWorld({ as: 'member' });
    w = world.w;
    await mount(world.teamCaseId);
    await h.click(h.q('[data-testid="export-section"] input[type="checkbox"]'));
    await h.click(h.q('[data-testid="export-go"]'));
    expect(h.q('[data-testid="export-section"]')!.textContent).toContain('Choose at least one format.');
    expect(mocks.exportCase).not.toHaveBeenCalled();
  });
});

describe('the lead\'s view of the shared case', () => {
  it('has Manage sharing, which opens the team dialog, and no Leave', async () => {
    const world = await sharedWorld({ as: 'lead' });
    w = world.w;
    await mount(world.teamCaseId);
    expect(h.q('[data-testid="leave-case"]')).toBeNull();
    await h.click(h.q('[data-testid="manage-sharing"]'));
    await settle(300);
    expect(h.q('[role="dialog"] h2')!.textContent).toBe('Team on this case');
  });

  it('decides on a colleague\'s suggestion and the real case changes', async () => {
    const world = await sharedWorld({ as: 'lead', role: 'contributor', stageIds: ['p:1'] });
    w = world.w;
    await world.w.as(world.col, () =>
      world.col.store.append(world.teamCaseId, {
        id: 'prp000000001',
        at: Date.now(),
        by: { userId: world.col.userId, name: world.col.name },
        type: 'proposal',
        proposalId: 'prop00000001',
        target: { kind: 'stage_steps', stageId: 'p:1' },
        change: { add: ['Add the apex locator'] },
        reason: 'Needed for working length',
      }),
    );
    await openUserDb(world.lead.dbId);
    await mount(world.teamCaseId);
    expect(h.body()).toContain('Needed for working length');
    await h.click(h.btn('Accept'));
    await settle(500);
    const saved = await db.cases.get(world.c.id);
    expect(JSON.stringify(saved!.steps)).toContain('Add the apex locator');
  });
});

describe('a locked case page', () => {
  it('the lead who shared from another device is told so and can stop sharing; the page goes back to the list', async () => {
    const world = await sharedWorld({ as: 'lead' });
    w = world.w;
    const second = world.w.device(world.lead);
    await openUserDb(second.dbId);
    signInAs(second);
    await mount(world.teamCaseId);
    await until(() => h.body().includes('shared from another device'));
    expect(h.body()).toContain('A case you shared from another device');
    expect(h.body()).not.toContain('Open your invite link');
    await h.click(h.btn('Stop sharing'));
    await settle(500);
    expect(mocks.toast).toHaveBeenCalledWith('Sharing stopped', { tone: 'ok' });
    expect(world.w.server.peek(world.teamCaseId)).toBeNull();
    expect(h.q('[data-where="list"]')).not.toBeNull();
  });

  it('a colleague gets the "almost ready" sentence and the link line, and no Stop sharing button', async () => {
    const world = await sharedWorld({ as: 'member' });
    w = world.w;
    await openUserDb(world.col.dbId);
    const { dropAllTeam } = await import('./cache');
    await dropAllTeam();
    await mount(world.teamCaseId);
    await until(() => h.body().includes('Waiting for Dr. Lead’s app'));
    expect(h.body()).toContain('Waiting for Dr. Lead’s app to open once. The case opens here by itself.');
    expect(h.body()).toContain('Have an invite link? Open it on this device.');
    expect(h.body()).toContain('A case from Dr. Lead');
    expect(h.btn('Stop sharing')).toBeUndefined();
  });
});

describe('Arabic and right to left', () => {
  it('reads in Arabic with every new label translated', async () => {
    await setLanguage('ar');
    const world = await sharedWorld({ as: 'member', role: 'contributor', stageIds: ['p:1'], showPatient: false });
    w = world.w;
    await mount(world.teamCaseId);
    expect(h.body()).toContain('تصدير هذه الحالة');
    await h.unmount();
    await mount(world.teamCaseId, 'diagnose');
    await settle(500);
    expect(h.body()).toContain('بيانات المريض غير مشتركة.');
    expect(h.body()).toContain('السجلات');
    await h.openFolds('[data-testid="clinical-read"]');
    await settle(300);
    expect(h.body()).not.toMatch(/\{\{|team\./);
    expect(h.q('[data-testid="clinical-tools"] img')?.getAttribute('dir') ?? 'ltr').toBe('ltr');
    // The tables of the clinical tools are written in the reader's language, not in the language of the lead's export settings.
    const heads = [...document.querySelectorAll('[data-testid="clinical-tools"] thead th')].map((x) => x.textContent ?? '');
    expect(heads.length).toBeGreaterThan(0);
    expect(heads.some((x) => /[؀-ۿ]/.test(x))).toBe(true);
  });
});

describe('the photo bar and the lead\'s way back to his own case (real store)', () => {
  it('stays under the case box on every tab, counts the pictures, and a tap opens the lightbox among all of them', async () => {
    const world = await sharedWorld({ as: 'member' });
    w = world.w;
    await mount(world.teamCaseId);
    for (const tab of ['overview', 'diagnose', 'plan', 'track', 'activity']) {
      await h.click(h.q(`[data-testid="team-tab-${tab}"]`));
      await settle(50);
      expect(h.q('[data-testid="photo-bar-count"]')!.textContent).toBe('2 photos');
      // directly under the case box, above the chain row
      const bar = h.q('[data-testid="photo-bar"]')!;
      expect(bar.previousElementSibling).toBe(h.q('[data-testid="team-header"]'));
      expect(bar.nextElementSibling!.querySelector('[role="tablist"]')).not.toBeNull();
    }
    const tiles = h.all('[data-testid="photo-bar"] button[data-photo]');
    expect(tiles).toHaveLength(2);
    await h.click(tiles[1]);
    expect(useLightbox.getState().index).toBe(1);
    expect(useLightbox.getState().items).toHaveLength(2);
    await settle();
    expect(useLightbox.getState().items[1]!.src).toBe('blob:full-picture');
  });

  it('"All" opens the full grouped grid in a dialog, and its pictures open the lightbox too', async () => {
    const world = await sharedWorld({ as: 'member' });
    w = world.w;
    await mount(world.teamCaseId);
    expect(h.q('[role="dialog"]')).toBeNull();
    await h.click(h.q('[data-testid="photo-bar-all"]'));
    await settle(100);
    const grid = h.q('[role="dialog"] [data-testid="photos-section"]')!;
    expect(grid).not.toBeNull();
    const tiles = [...grid.querySelectorAll<HTMLElement>('button[data-photo]')];
    expect(tiles).toHaveLength(2);
    await h.click(tiles[0]);
    expect(useLightbox.getState().index).toBe(0);
  });

  it('gives the lead a quiet "Edit in my case" link to the same chapter of his own case, and nobody else', async () => {
    const world = await sharedWorld({ as: 'lead' });
    w = world.w;
    await mount(world.teamCaseId);
    expect(h.q('[data-testid="edit-in-my-case"]')).toBeNull(); // the Overview is not a chapter
    for (const chapter of ['diagnose', 'plan', 'track']) {
      await h.click(h.q(`[data-testid="team-tab-${chapter}"]`));
      await until(() => !!h.q('[data-testid="edit-in-my-case"]'));
      const link = h.q('[data-testid="edit-in-my-case"]')!;
      expect(link.getAttribute('href')).toBe(`/cases/${world.c.id}/${chapter}`);
      expect(link.textContent).toBe('Edit in my case');
      expect(link.className).toContain('min-h-11');
    }
    await h.unmount();
    await w.cleanup();
    const member = await sharedWorld({ as: 'member' });
    w = member.w;
    await mount(member.teamCaseId, 'plan');
    expect(h.q('[data-testid="edit-in-my-case"]')).toBeNull();
  });

  it('shows a colleague who owns a stage a camera tile at the end of the bar, which opens the add-photo sheet for that stage', async () => {
    const world = await sharedWorld({ as: 'member', role: 'contributor', stageIds: ['p:1'] });
    w = world.w;
    await mount(world.teamCaseId);
    await h.click(h.q('[data-testid="photo-bar-add"]'));
    await settle(100);
    expect(h.q('[role="dialog"]')).not.toBeNull();
  });
});
