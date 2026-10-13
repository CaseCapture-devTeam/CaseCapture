import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Route, Routes } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { getSpecialty } from '@/app/stores';
import { pointKeyOfChip } from '@/features/cases/pointPhotos';
import { photoCategoriesFor } from '@/features/specialties/catalog';
import type { PointPhotos } from '@/domain/types';
import type { SharedPhoto } from '../store';
import { FindingsRead, ProblemListRead } from '../view/clinical';
import { findingGroups, findingPhotoLookup } from './findingLookup';
import { PhotosPanel } from './Panels';
import type { PageData } from './ctx';
import { flush, harness, plugSampleStore, resetTeamTest, setLanguage, setTeams } from '../testKit';
import SharedCaseView from '../SharedCaseView';

/** The photos of the findings: the strip under a finding (first 3 and "+n", waiting and missing previews), the lookup by words, the "All" dialog's grouping, and the sample case. */

const sp = getSpecialty('endo');
const cats = photoCategoriesFor(sp);
const photo = (id: string, over: Partial<SharedPhoto> = {}): SharedPhoto => ({ id, blobId: `b-${id}`, w: 4, h: 3, category: cats[1]!.id, thumb: 'data:image/jpeg;base64,AAAA', ...over });
const links = (points: PointPhotos['points']): PointPhotos => ({ v: 1, points });
const body = (over: Record<string, unknown> = {}) => ({ findings: [{ text: 'Crowding', flag: true }, { text: 'Deep bite', flag: false }], problem: { '0': [{ text: 'Pulp necrosis', hl: false }, { text: 'Pain', hl: true }] }, ...over }) as never;

let root: Root | null = null;
let host: HTMLElement | null = null;
async function mount(node: React.ReactNode) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(node));
}
const q = (sel: string) => document.body.querySelector<HTMLElement>(sel);
const all = (sel: string) => [...document.body.querySelectorAll<HTMLElement>(sel)];
const click = (el: Element | null) => act(async () => void (el as HTMLElement).click());

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  document.body.innerHTML = '';
  root = host = null;
  await i18n.changeLanguage('en');
});

describe('the lookup by words', () => {
  it('finds a finding\'s photos by its words (any case), only those in the shared set, each once, in the order they were linked', () => {
    const photos = [photo('a'), photo('b'), photo('c')];
    const pp = links({ [pointKeyOfChip('Crowding')]: [{ id: 'c' }, { id: 'ghost' }, { id: 'a' }, { id: 'c' }] });
    const lookup = findingPhotoLookup(pp, photos);
    expect(lookup.of('CROWDING ').map((p) => p.id)).toEqual(['c', 'a']);
    expect(lookup.of('Deep bite')).toEqual([]);
    expect(lookup.any).toBe(true);
    expect(findingPhotoLookup(undefined, photos).any).toBe(false);
  });

  it('lists the findings that have photos in the order of the Diagnose chapter: key findings, then the problem chips; the same words once', () => {
    const photos = [photo('a'), photo('b')];
    const pp = links({ [pointKeyOfChip('Pain')]: [{ id: 'b' }], [pointKeyOfChip('Crowding')]: [{ id: 'a' }, { id: 'b' }], [pointKeyOfChip('Deep bite')]: [{ id: 'ghost' }] });
    const groups = findingGroups(body({ problem: { '0': [{ text: 'Pain', hl: false }, { text: 'crowding', hl: false }] } }), sp, findingPhotoLookup(pp, photos));
    expect(groups.map((g) => [g.text, g.photos.map((p) => p.id)])).toEqual([
      ['Crowding', ['a', 'b']],
      ['Pain', ['b']],
    ]);
    expect(findingGroups(body(), sp, findingPhotoLookup(undefined, photos))).toEqual([]);
  });
});

describe('the strip under a finding', () => {
  const five = ['a', 'b', 'c', 'd', 'e'].map((id) => photo(id));
  const actions = () => ({ openPhoto: vi.fn(), waitingNote: vi.fn((p: SharedPhoto) => (p.waiting ? 'Waiting for the lead' : undefined)) });

  it('shows the first three and "+n", each a 44 px button; a tap opens the lightbox on THIS finding\'s list with its words', async () => {
    const a = actions();
    const lookup = findingPhotoLookup(links({ [pointKeyOfChip('Crowding')]: five.map((p) => ({ id: p.id })) }), five);
    await mount(<FindingsRead body={body()} photos={{ lookup, actions: a }} />);
    const li = all('[data-testid="findings"] li')[0]!;
    const tiles = [...li.querySelectorAll<HTMLElement>('button[data-photo]')];
    expect(tiles.map((t) => t.dataset.photo)).toEqual(['a', 'b', 'c']);
    expect(tiles.every((t) => t.className.includes('size-11'))).toBe(true);
    const more = li.querySelector<HTMLElement>('[data-finding-more]')!;
    expect(more.textContent).toBe('+2');
    expect(more.getAttribute('aria-label')).toBe('Show all 5 photos of: Crowding');
    expect(li.querySelector('[data-finding-photos]')!.getAttribute('aria-label')).toBe('5 photos of: Crowding');
    expect(tiles[1]!.getAttribute('aria-label')).toBe('Crowding, photo 2 of 5. Tap to open.');
    await click(tiles[1]!);
    expect(a.openPhoto).toHaveBeenLastCalledWith(five, 1, 'Crowding');
    await click(more);
    expect(a.openPhoto).toHaveBeenLastCalledWith(five, 3, 'Crowding');
    // a finding without photos has no strip at all
    expect(all('[data-testid="findings"] li')[1]!.querySelector('[data-finding-photos]')).toBeNull();
  });

  it('three photos or fewer have no "+n"; a missing preview shows an icon (never a broken image); a photo waiting for the lead keeps its mark', async () => {
    const a = actions();
    const list = [photo('a', { thumb: '' }), photo('b', { waiting: true }), photo('c')];
    const lookup = findingPhotoLookup(links({ [pointKeyOfChip('Crowding')]: list.map((p) => ({ id: p.id })) }), list);
    await mount(<FindingsRead body={body()} photos={{ lookup, actions: a }} />);
    expect(q('[data-finding-more]')).toBeNull();
    const [t0, t1, t2] = all('[data-finding-photos] button[data-photo]');
    expect(t0!.querySelector('img')).toBeNull();
    expect(t0!.querySelector('svg')).not.toBeNull();
    expect(t1!.hasAttribute('data-waiting')).toBe(true);
    expect(t1!.getAttribute('aria-label')).toContain('Waiting for the lead');
    expect(t2!.querySelector('img')!.getAttribute('loading')).toBe('lazy');
    expect(t2!.querySelector('img')!.getAttribute('alt')).toBe('');
  });

  it('puts the strip under a problem chip, keeps the chip a pill, and leaves a chip with no photos exactly as it was', async () => {
    const a = actions();
    const list = [photo('a'), photo('b')];
    const lookup = findingPhotoLookup(links({ [pointKeyOfChip('Pain')]: list.map((p) => ({ id: p.id })) }), list);
    await mount(<ProblemListRead body={body()} sp={sp} photos={{ lookup, actions: a }} />);
    const lis = all('[data-testid="problem-list"] li').filter((li) => !li.closest('[data-finding-photos]'));
    const pain = lis.find((li) => li.textContent?.includes('Pain'))!;
    expect(pain.querySelectorAll('[data-finding-photos] button[data-photo]')).toHaveLength(2);
    const necrosis = lis.find((li) => li.textContent?.includes('Pulp necrosis'))!;
    expect(necrosis.querySelector('[data-finding-photos]')).toBeNull();
    expect(necrosis.className).toContain('rounded-full');
    await click(pain.querySelector('button[data-photo]'));
    expect(a.openPhoto).toHaveBeenLastCalledWith(list, 0, 'Pain');
  });

  it('draws nothing extra when no photo props are given (the page before this feature)', async () => {
    await mount(
      <>
        <FindingsRead body={body()} />
        <ProblemListRead body={body()} sp={sp} />
      </>,
    );
    expect(q('[data-finding-photos]')).toBeNull();
    expect(all('[data-testid="findings"] li')).toHaveLength(2);
  });

  it('is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    const a = actions();
    const lookup = findingPhotoLookup(links({ [pointKeyOfChip('Crowding')]: five.map((p) => ({ id: p.id })) }), five);
    await mount(<FindingsRead body={body()} photos={{ lookup, actions: a }} />);
    expect(q('[data-finding-photos]')!.getAttribute('aria-label')).toMatch(/[؀-ۿ]/);
    expect(q('[data-finding-more]')!.getAttribute('aria-label')).toMatch(/[؀-ۿ]/);
    expect(q('[data-finding-more]')!.getAttribute('aria-label')).toContain('Crowding');
  });
});

describe('the "All" dialog', () => {
  function data(photos: SharedPhoto[], pp: PointPhotos | undefined, over: Partial<PageData['actions']> = {}): PageData {
    return {
      c: { photos, specialty: sp, body: { beforeIds: [], afterIds: [], findings: [{ text: 'Crowding', flag: false }], problem: {} }, pointPhotos: pp },
      view: { journey: { stages: [] } },
      say: (text: string) => text,
      actions: { openPhoto: vi.fn(), waitingNote: () => undefined, ...over },
    } as unknown as PageData;
  }
  const photos = [photo('x1', { category: cats[1]!.id }), photo('d1', { category: 'diagnosis' }), photo('d2', { category: 'diagnosis' }), photo('x2', { category: cats[1]!.id })];

  it('keeps an unlinked diagnosis photo under "Diagnosis photos" and moves a linked one under its finding; the other categories lose only what is linked', async () => {
    const d = data(photos, links({ [pointKeyOfChip('Crowding')]: [{ id: 'd2' }, { id: 'x2' }] }));
    await mount(<PhotosPanel data={d} />);
    const diag = q('[data-photo-group="diagnosis"]')!;
    expect(diag.querySelector('h3')!.textContent).toBe('Diagnosis photos');
    expect([...diag.querySelectorAll<HTMLElement>('button[data-photo]')].map((b) => b.dataset.photo)).toEqual(['d1']);
    const cat = q(`[data-photo-group="${cats[1]!.id}"]`)!;
    expect([...cat.querySelectorAll<HTMLElement>('button[data-photo]')].map((b) => b.dataset.photo)).toEqual(['x1']);
    const byFinding = q('[data-testid="finding-photos-section"]')!;
    expect(byFinding.querySelector('h2')!.textContent).toBe('Photos by finding');
    expect([...byFinding.querySelectorAll<HTMLElement>('button[data-photo]')].map((b) => b.dataset.photo)).toEqual(['d2', 'x2']);
    // each photo is listed once in the grid sections above it, and the lightbox of the grid holds only those
    await click(byFinding.querySelector('button[data-photo]'));
    expect((d.actions.openPhoto as ReturnType<typeof vi.fn>).mock.calls.at(-1)![2]).toBe('Crowding');
    expect((d.actions.openPhoto as ReturnType<typeof vi.fn>).mock.calls.at(-1)![0].map((p: SharedPhoto) => p.id)).toEqual(['d2', 'x2']);
  });

  it('with no links the dialog is what it was: no "By finding" section, every photo in its category', async () => {
    await mount(<PhotosPanel data={data(photos, undefined)} />);
    expect(q('[data-testid="finding-photos-section"]')).toBeNull();
    expect(all('[data-testid="photos-section"] button[data-photo]')).toHaveLength(4);
    expect(q('[data-photo-group="diagnosis"]')!.querySelectorAll('button[data-photo]')).toHaveLength(2);
  });

  it('names the bucket and the section in Arabic', async () => {
    await i18n.changeLanguage('ar');
    await mount(<PhotosPanel data={data(photos, links({ [pointKeyOfChip('Crowding')]: [{ id: 'd2' }] }))} />);
    expect(q('[data-photo-group="diagnosis"] h3')!.textContent).toBe('صور التشخيص');
    expect(q('[data-testid="finding-photos-section"] h2')!.textContent).toBe('الصور حسب الموجودات');
  });

  it('a link to a photo that is not shared adds nothing (and the "no photos" line only shows when there really are none)', async () => {
    await mount(<PhotosPanel data={data([], links({ [pointKeyOfChip('Crowding')]: [{ id: 'ghost' }] }))} />);
    expect(q('[data-testid="finding-photos-section"]')).toBeNull();
    expect(q('[data-testid="photos-section"]')!.textContent).toContain('No photos are shared');
  });
});

describe('the sample (demo) shared case', () => {
  const h = harness();
  beforeEach(async () => {
    await setLanguage('en');
    setTeams(true);
    plugSampleStore();
  });
  afterEach(async () => {
    await h.unmount();
    resetTeamTest();
    await setLanguage('en');
  });

  it('keeps working with no such data: no strips in Diagnose and no "By finding" in the photos', async () => {
    await h.mount(
      <Routes>
        <Route path="/cases/shared/:id" element={<SharedCaseView />} />
      </Routes>,
      '/cases/shared/sample-1?tab=diagnose',
    );
    await flush(200);
    expect(h.q('[data-testid="diagnose-panel"]')).not.toBeNull();
    expect(h.q('[data-finding-photos]')).toBeNull();
    expect(h.q('[data-testid="finding-photos-section"]')).toBeNull();
  });
});

describe("the lead's split of the problem list", () => {
  const split = () => body({ findings: [], problem: { '0': [{ text: 'Pulp necrosis', hl: false }, { text: 'Normal apical tissues', hl: false }] } });

  it('with no findings named, every chip is in its column as it always was', async () => {
    await mount(<ProblemListRead body={split()} sp={sp} />);
    expect(q('[data-testid="problem-list"]')!.textContent).toContain('Normal apical tissues');
    expect(q('[data-testid="problem-list-noted"]')).toBeNull();
  });

  it('a chip the lead named as a finding comes out of the columns and sits quietly after them under "Findings · 1", with its photos', async () => {
    const a = { openPhoto: vi.fn(), waitingNote: vi.fn(() => undefined) };
    const list = [photo('a')];
    const lookup = findingPhotoLookup(links({ [pointKeyOfChip('Normal apical tissues')]: [{ id: 'a' }] }), list);
    await mount(<ProblemListRead body={split()} sp={sp} findingWords={['normal apical TISSUES']} photos={{ lookup, actions: a }} />);
    expect(q('[data-testid="problem-list"]')!.textContent).not.toContain('Normal apical tissues');
    expect(q('[data-testid="problem-list"]')!.textContent).toContain('Pulp necrosis');
    const noted = q('[data-testid="problem-list-noted"]')!;
    expect(noted.textContent).toContain('Findings · 1');
    expect(noted.textContent).toContain('Normal apical tissues');
    expect(noted.querySelectorAll('button[data-photo]')).toHaveLength(1);
  });

  it('when every chip is a finding there are no columns, only the findings, worded in Arabic in an Arabic app', async () => {
    await i18n.changeLanguage('ar');
    await mount(<ProblemListRead body={split()} sp={sp} findingWords={['Pulp necrosis', 'Normal apical tissues']} />);
    expect(q('[data-testid="problem-list"]')!.children).toHaveLength(0);
    expect(q('[data-testid="problem-list-noted"]')!.textContent).toContain('الملاحظات · 2');
  });
});
