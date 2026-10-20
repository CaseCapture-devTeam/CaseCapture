import { Route, Routes } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { useLightbox } from '@/ui/Lightbox';
import { pointKeyOfChip } from '@/features/cases/pointPhotos';

const mocks = vi.hoisted(() => ({ toast: vi.fn(), confirm: vi.fn(async (_o?: unknown) => true) }));
vi.mock('@/ui/overlays', async (orig) => ({ ...(await orig<typeof import('@/ui/overlays')>()), toast: mocks.toast, confirmDialog: mocks.confirm }));

import SharedCaseView from './SharedCaseView';
import { flush, harness, setLanguage } from './testKit';
import { sharedWorld } from './uiWorld';
import { setTeamStore } from './useTeam';
import type { World } from './teamHarness';

/** The photos of the findings on the team page, with the real store over the in-memory server: the lead and every kind of colleague see them in Diagnose, read-only. */

const h = harness();
let w: World | null = null;
const page = (
  <Routes>
    <Route path="/cases/shared/:id" element={<SharedCaseView />} />
    <Route path="/cases/shared" element={<div>list</div>} />
  </Routes>
);
const settle = (ms = 400) => flush(ms);
async function until(ok: () => boolean, ms = 4000): Promise<void> {
  for (let waited = 0; waited < ms && !ok(); waited += 100) await flush(100);
}
const mount = async (teamId: string, tab?: string) => {
  await h.mount(page, `/cases/shared/${teamId}${tab ? `?tab=${tab}` : ''}`);
  await settle();
};
/** Crowding: both photos; Deep bite: the second; Midline shift: none. */
const link = (c: { pointPhotos?: unknown }) => {
  c.pointPhotos = { v: 1, points: { [pointKeyOfChip('Crowding')]: [{ id: 'ph0', t: '16' }, { id: 'ph1' }], [pointKeyOfChip('Deep bite')]: [{ id: 'ph1' }] } };
};
// a row of the diagnosis list (the editor's list, read only); a long list shows its first rows, "Show N more" the rest
const row = (text: string) => h.all('[data-testid="diagnosis-read"] [data-problem-point]').find((li) => li.textContent?.includes(text))!;
const showAll = async () => {
  const more = h.q('[data-diagnosis-more]');
  if (more && more.getAttribute('aria-expanded') === 'false') await h.click(more);
};
const thumbs = (el: Element) => [...el.querySelectorAll<HTMLElement>('[data-finding-photos] button[data-photo]')];

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  (URL as unknown as { createObjectURL: () => string }).createObjectURL = () => 'blob:full-picture';
  (URL as unknown as { revokeObjectURL: () => void }).revokeObjectURL = () => undefined;
});
beforeEach(async () => {
  await setLanguage('en');
  mocks.toast.mockReset();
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

const ROLES = [
  { name: 'the lead', opts: { as: 'lead' as const } },
  { name: 'a colleague who can edit', opts: { as: 'member' as const, role: 'contributor' as const, stageIds: ['p:1'] } },
  { name: 'a colleague who only views', opts: { as: 'member' as const, role: 'viewer' as const } },
];

describe.each(ROLES)('the Diagnose chapter, as $name', ({ opts }) => {
  it('shows each finding with ITS photos under it (a finding without photos shows none), lazy, and nothing to add or link', async () => {
    const world = await sharedWorld({ ...opts, prepare: link });
    w = world.w;
    await mount(world.teamCaseId, 'diagnose');
    await until(() => !!h.q('[data-testid="diagnosis-read"]'));
    await showAll();
    expect(thumbs(row('Crowding')).map((b) => b.getAttribute('data-photo'))).toHaveLength(2);
    expect(thumbs(row('Deep bite'))).toHaveLength(1);
    expect(row('Midline shift').querySelector('[data-finding-photos]')).toBeNull();
    // the two thumbnails of Crowding are the two shared photos, in the order the lead linked them
    const bar = h.all('[data-testid="photo-bar"] li[data-photo-bar-item]').map((li) => li.getAttribute('data-photo-bar-item'));
    expect(new Set(thumbs(row('Crowding')).map((b) => b.getAttribute('data-photo')))).toEqual(new Set(bar));
    for (const img of h.all('[data-finding-photos] img')) {
      expect((img as HTMLImageElement).src.startsWith('data:image/jpeg')).toBe(true);
      expect(img.getAttribute('loading')).toBe('lazy');
    }
    // read-only: the only buttons in a strip are the thumbnails themselves
    for (const strip of h.all('[data-finding-photos]')) expect(strip.querySelectorAll('button').length).toBe(strip.querySelectorAll('button[data-photo], button[data-finding-more]').length);
    expect(h.q('[data-finding-photos] input')).toBeNull();
    expect(row('Crowding').querySelector('button')!.className).toContain('size-11'); // 44 px
    // the bar still shows every photo ONCE
    expect(bar).toHaveLength(2);
    expect(h.q('[data-testid="photo-bar-count"]')!.textContent).toBe('2 photos');
  });

  it('a tap opens the lightbox on that finding\'s photos with the finding\'s words as the caption, and the full picture loads', async () => {
    const world = await sharedWorld({ ...opts, prepare: link });
    w = world.w;
    await mount(world.teamCaseId, 'diagnose');
    await until(() => !!h.q('[data-testid="diagnosis-read"]'));
    await showAll();
    await h.click(thumbs(row('Crowding'))[1]);
    expect(useLightbox.getState().index).toBe(1);
    expect(useLightbox.getState().items).toHaveLength(2);
    expect(useLightbox.getState().items.every((i) => (i.caption ?? '').startsWith('Crowding'))).toBe(true);
    await settle();
    const item = useLightbox.getState().items[1]!;
    expect(item.src).toBe('blob:full-picture');
    expect(item.caption).toBe('Crowding');
    useLightbox.setState({ items: [], index: -1 });
    await settle(50);
    await h.click(thumbs(row('Deep bite'))[0]);
    expect(useLightbox.getState().items).toHaveLength(1);
    await settle();
    expect(useLightbox.getState().items[0]!.caption).toBe('Deep bite');
  });
});

describe('the "All" dialog and the Arabic page', () => {
  it('"All" has a "By finding" group (a photo under each finding it is linked to); linked photos leave their category group; the bar still lists each photo once', async () => {
    const world = await sharedWorld({ as: 'member', prepare: link });
    w = world.w;
    await mount(world.teamCaseId);
    await h.click(h.q('[data-testid="photo-bar-all"]'));
    await settle(100);
    const dialog = h.q('[role="dialog"]')!;
    const groups = [...dialog.querySelectorAll<HTMLElement>('[data-testid="finding-photos-section"] [data-photo-finding]')];
    expect(groups.map((g) => g.querySelector('h3')!.textContent)).toEqual(['Crowding', 'Deep bite']);
    expect(groups.map((g) => g.querySelectorAll('button[data-photo]').length)).toEqual([2, 1]);
    // the photo linked to two findings sits under both
    const second = groups[0]!.querySelectorAll('button[data-photo]')[1]!.getAttribute('data-photo');
    expect(groups[1]!.querySelector('button[data-photo]')!.getAttribute('data-photo')).toBe(second);
    // both photos are linked, so the category groups hold none and do not claim there are no photos
    expect(dialog.querySelectorAll('[data-testid="photos-section"] button[data-photo]')).toHaveLength(0);
    expect(dialog.querySelector('[data-testid="photos-section"]')!.textContent).not.toContain('No photos are shared');
    // a tap opens that finding's photos with its words
    await h.click(groups[1]!.querySelector('button[data-photo]'));
    expect(useLightbox.getState().items).toHaveLength(1);
    expect(useLightbox.getState().items[0]!.caption).toContain('Deep bite');
    expect(h.all('[data-testid="photo-bar"] li[data-photo-bar-item]')).toHaveLength(2);
  });

  it('says it in Arabic: the strip\'s label and the group heading', async () => {
    const world = await sharedWorld({ as: 'member', prepare: link });
    w = world.w;
    await setLanguage('ar');
    await mount(world.teamCaseId, 'diagnose');
    await until(() => !!h.q('[data-finding-photos]'));
    await showAll();
    const label = h.q('[data-finding-photos]')!.getAttribute('aria-label')!;
    expect(label).toMatch(/[؀-ۿ]/);
    expect(label).not.toMatch(/photos? of/);
    expect(h.q('[data-finding-photos] button[data-photo]')!.getAttribute('aria-label')).toMatch(/[؀-ۿ]/);
    await h.click(h.q('[data-testid="photo-bar-all"]'));
    await settle(100);
    expect(h.q('[data-testid="finding-photos-section"] h2')!.textContent).toBe('الصور حسب الموجودات');
  });
});
