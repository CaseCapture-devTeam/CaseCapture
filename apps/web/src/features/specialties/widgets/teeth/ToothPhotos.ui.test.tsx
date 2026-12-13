import { act, useState } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { getSpecialty, useEditor } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { db, deleteUserDb, kvDelete, kvSet, openUserDb } from '@/storage/db';
import { usePhotoHealth } from '@/features/photos/health/store';
import type { PhotoRecord } from '@/domain/types';
import { ToothChart } from '../ToothChart';
import { ToothPlanChart } from '../ToothPlanChart';
import { $, $$, button, chooseBySearch, click, mount, setupDom, unmount } from '../ui.testkit';
import { resetUsageCache } from './usage';

const events = vi.hoisted(() => ({ trackPointPhotoAdd: vi.fn(), trackPointPhotoPick: vi.fn() }));
vi.mock('@/features/sync/caseEvents', async (orig) => ({ ...(await orig<object>()), ...events }));
const svc = vi.hoisted(() => ({ addPhotos: vi.fn() }));
vi.mock('@/features/photos/service', async (orig) => ({ ...(await orig<typeof import('@/features/photos/service')>()), ...svc }));
vi.mock('@/lib/hooks', async (orig) => ({ ...(await orig<typeof import('@/lib/hooks')>()), objectUrl: (b?: object) => (b ? 'blob:thumb' : undefined) }));

vi.setConfig({ testTimeout: 20000 });

function Harness() {
  const [v, setV] = useState<unknown>(undefined);
  return <ToothChart value={v} onChange={setV} specialty="endo" />;
}

const tooth = (fdi: string) => $<SVGGElement>(`[data-fdi="${fdi}"]`)!;
const popup = () => $('[data-tooth-popup]');
const panel = () => $('[data-chart-panel]')!;
const ctrl = (fdi: string) => act(() => void tooth(fdi).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true })));
const media = (match: (q: string) => boolean) => {
  window.matchMedia = ((q: string) => ({ matches: match(q), media: q, onchange: null, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false })) as typeof window.matchMedia;
};
const wide = (q: string) => q.includes('min-width');
const photosRow = () => $('[data-tooth-photos]');
const cameraFor = (id: string) => $<HTMLButtonElement>(`[data-tooth-photo="${id}"]`);
const sheet = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"][data-state="open"]')].find((d) => d.querySelector('[data-point-photo-sheet]'));
const settle = (ms = 40) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const photo = (id: string, caseId: string, over: Partial<PhotoRecord> = {}): PhotoRecord =>
  ({ id, caseId, name: `${id}.jpg`, category: 'intraoral', order: 1, cover: false, w: 4, h: 3, blob: new Blob(['x']), thumb: new Blob(['x']), mime: 'image/jpeg', createdAt: 1, updatedAt: 1, ...over }) as PhotoRecord;

const openCase = () => {
  const c = blankCase(getSpecialty('endo'));
  useEditor.setState({ c, photos: [], past: [], future: [], save: 'saved', loading: false, missing: false });
  return c;
};
const files = async (list: File[]) => {
  const input = sheet()!.querySelector<HTMLInputElement>('[data-point-files]')!;
  await act(async () => {
    Object.defineProperty(input, 'files', { value: list, configurable: true });
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 40));
  });
};

beforeAll(async () => {
  setupDom();
  await openUserDb('tooth-photos-test');
});
afterAll(() => deleteUserDb('tooth-photos-test'));
beforeEach(async () => {
  media(wide);
  await kvSet('pref.toothNumbering', 'FDI');
  await kvDelete('teeth.usage.findings');
  resetUsageCache();
  await i18n.changeLanguage('en');
  document.documentElement.dir = 'ltr';
  URL.createObjectURL = () => 'blob:picker';
  URL.revokeObjectURL = () => undefined;
  usePhotoHealth.setState({ state: 'ok' });
  Object.values(events).forEach((f) => f.mockReset());
  svc.addPhotos.mockReset();
});
afterEach(() => {
  unmount();
  media(() => false);
  useEditor.setState({ c: null, photos: [], past: [], future: [], save: 'idle' });
});

describe('the camera of a finding in the tooth pop-up', () => {
  it('is not there outside the case editor (no case is open)', () => {
    mount(<Harness />);
    click(tooth('16'));
    expect(popup()).not.toBeNull();
    expect(photosRow()).toBeNull();
  });

  it('is always there with the same height: it says in words that there is no finding yet, and the finding\'s button appears the moment it is chosen', () => {
    openCase();
    mount(<Harness />);
    click(tooth('16'));
    expect(photosRow()!.querySelector('[data-tooth-photos-none]')).not.toBeNull();
    const box = () => photosRow()!.querySelector<HTMLElement>('.min-h-11')!;
    expect(box()).not.toBeNull();
    chooseBySearch(panel(), 'Caries');
    expect(photosRow()!.querySelector('[data-tooth-photos-none]')).toBeNull();
    expect(box()).not.toBeNull(); // the row kept its box
    expect($$('[data-tooth-photo]')).toHaveLength(1);
    expect(cameraFor('caries')!.getAttribute('aria-label')).toBe('Caries: add a photo');
    expect(cameraFor('caries')!.className).toContain('min-h-11');
    // the row never wraps (it scrolls sideways), so choosing more findings cannot push what is below it
    expect(photosRow()!.querySelector('ul')!.className).toContain('overflow-x-auto');
    expect(photosRow()!.querySelector('ul')!.className).not.toContain('flex-wrap');
  });

  it('opens the sheet for that finding with the tooth, keeps the pop-up open, and attaches the new photo', async () => {
    const c = openCase();
    mount(<Harness />);
    click(tooth('16'));
    chooseBySearch(panel(), 'Caries');
    click(cameraFor('caries'));
    await settle();
    expect(sheet()!.textContent).toContain('Add a photo to');
    expect(sheet()!.textContent).toContain('Caries');
    expect(sheet()!.textContent).toContain('Tooth 16');
    expect(popup()).not.toBeNull();
    svc.addPhotos.mockImplementation(async () => {
      const rec = photo('f1', c.id, { category: 'diagnosis' });
      await db.photos.add(rec);
      useEditor.setState({ photos: [rec] });
      return [rec];
    });
    await files([new File(['x'], 'tooth.jpg', { type: 'image/jpeg' })]);
    await settle(60);
    expect(svc.addPhotos.mock.calls[0]![5]).toEqual({ category: 'diagnosis' });
    expect(useEditor.getState().c!.pointPhotos).toEqual({ v: 1, points: { 'i:teeth|caries': [{ id: 'f1', t: '16' }] } });
    expect(sheet()).toBeUndefined();
    expect(popup()).not.toBeNull(); // the pop-up stayed open all along
    expect(cameraFor('caries')!.getAttribute('data-count')).toBe('1');
    expect(cameraFor('caries')!.getAttribute('aria-label')).toBe('Caries: add a photo (1 photo)');
  });

  it('several teeth selected: the photo is attached to the finding with no tooth', async () => {
    const c = openCase();
    mount(<Harness />);
    click(tooth('16'));
    ctrl('26');
    chooseBySearch(panel(), 'Caries');
    click(cameraFor('caries'));
    await settle();
    expect(sheet()!.textContent).not.toContain('Tooth 16');
    svc.addPhotos.mockImplementation(async () => {
      const rec = photo('f2', c.id, { category: 'diagnosis' });
      await db.photos.add(rec);
      useEditor.setState({ photos: [rec] });
      return [rec];
    });
    await files([new File(['x'], 'two.jpg', { type: 'image/jpeg' })]);
    await settle(60);
    expect(useEditor.getState().c!.pointPhotos!.points['i:teeth|caries']).toEqual([{ id: 'f2' }]);
  });

  it('on a phone the pop-up is a bottom sheet and the camera opens its own sheet over it', async () => {
    openCase();
    media(() => false);
    mount(<Harness />);
    click(tooth('16'));
    chooseBySearch(panel(), 'Caries');
    click(cameraFor('caries'));
    await settle();
    expect(sheet()).toBeDefined();
    expect(button('Camera or files', sheet()!)).toBeTruthy();
  });

  it('says when this device cannot open pictures', async () => {
    openCase();
    mount(<Harness />);
    click(tooth('16'));
    chooseBySearch(panel(), 'Caries');
    usePhotoHealth.setState({ state: 'stuck' });
    click(cameraFor('caries'));
    await settle();
    expect(sheet()!.querySelector('[data-point-stuck]')).not.toBeNull();
    expect(svc.addPhotos).not.toHaveBeenCalled();
  });

  describe('a finding that is one row for each tooth chosen on its own', () => {
    /** Caries on 16 and 46, chosen one by one (no groups): two rows of the diagnosis. */
    const oneByOne = { formatVersion: 1, system: 'FDI', dentition: 'permanent', teeth: { '16': { status: ['caries'] }, '46': { status: ['caries'] } } };
    function RowsHarness({ initial }: { initial: unknown }) {
      const [v, setV] = useState<unknown>(initial);
      return <ToothChart value={v} onChange={setV} specialty="endo" />;
    }

    it('the camera of a tooth is the camera of ITS row: the photo goes to that row, with the tooth', async () => {
      const c = openCase();
      mount(<RowsHarness initial={oneByOne} />);
      click(tooth('46'));
      expect($$('[data-tooth-photo]').map((b) => b.getAttribute('data-tooth-photo'))).toEqual(['caries@46']);
      // one row for the tooth: the button is named by the finding alone
      expect(cameraFor('caries@46')!.getAttribute('aria-label')).toBe('Caries: add a photo');
      click(cameraFor('caries@46'));
      await settle();
      expect(sheet()!.textContent).toContain('Tooth 46');
      svc.addPhotos.mockImplementation(async () => {
        const rec = photo('f3', c.id, { category: 'diagnosis' });
        await db.photos.add(rec);
        useEditor.setState({ photos: [rec] });
        return [rec];
      });
      await files([new File(['x'], 'lower.jpg', { type: 'image/jpeg' })]);
      await settle(60);
      expect(useEditor.getState().c!.pointPhotos).toEqual({ v: 1, points: { 'i:teeth|caries@46': [{ id: 'f3', t: '46' }] } });
      expect(cameraFor('caries@46')!.getAttribute('data-count')).toBe('1');
    });

    it('two teeth of two rows selected: one camera for each row, with its teeth after the name', () => {
      openCase();
      mount(<RowsHarness initial={oneByOne} />);
      click(tooth('16'));
      ctrl('46');
      expect($$('[data-tooth-photo]').map((b) => b.getAttribute('data-tooth-photo'))).toEqual(['caries@16', 'caries@46']);
      expect(cameraFor('caries@16')!.textContent).toContain('16');
      expect(cameraFor('caries@46')!.textContent).toContain('46');
    });

    it('teeth chosen together are one row with one camera', () => {
      openCase();
      mount(<RowsHarness initial={{ ...oneByOne, _groups: { caries: [['16', '46']] } }} />);
      click(tooth('16'));
      ctrl('46');
      expect($$('[data-tooth-photo]').map((b) => b.getAttribute('data-tooth-photo'))).toEqual(['caries']);
    });
  });

  it('is not on the planning chart', () => {
    const c = openCase();
    void c;
    mount(<ToothPlanChart value={undefined} onChange={() => undefined} specialty="endo" />);
    click(tooth('16'));
    expect(popup()).not.toBeNull();
    expect(photosRow()).toBeNull();
  });
});
