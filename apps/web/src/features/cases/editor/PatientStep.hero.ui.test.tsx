import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { getSpecialty, useEditor } from '@/app/stores';
import type { CaseRecord, PhotoRecord } from '@/domain/types';
import { blankCase } from '@/features/cases/repo';
import { photoCategoriesFor } from '@/features/specialties/catalog';
import { PatientStep } from './PatientStep';

vi.mock('@/lib/hooks', async (orig) => ({ ...(await orig<typeof import('@/lib/hooks')>()), objectUrl: (b?: { size: number }) => (b ? `blob:${b.size}` : undefined) }));
vi.mock('@/features/sync/caseEvents', () => ({ trackFeature: vi.fn(), trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackStatusChanged: vi.fn() }));

const pic = (size: number) => ({ size, type: 'image/jpeg' }) as unknown as Blob;
const cats = photoCategoriesFor(getSpecialty('endo'));
const photo = (n: number, over: Partial<PhotoRecord> = {}): PhotoRecord => ({
  id: `p${n}`, caseId: 'c1', name: `photo${n}.jpg`, category: cats[0]!.id, order: n, cover: false, w: 4, h: 3,
  blob: pic(100 + n), thumb: pic(10 + n), mime: 'image/jpeg', createdAt: 1, updatedAt: 1, ...over,
});

let root: Root | null = null;
let host: HTMLElement | null = null;
const revoked: string[] = [];

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  URL.createObjectURL = vi.fn((b: Blob) => `pick:${(b as unknown as { size: number }).size}`);
  URL.revokeObjectURL = vi.fn((u: string) => void revoked.push(u));
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  revoked.length = 0;
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  host?.remove();
  root = host = null;
  useEditor.setState({ c: null, photos: [], past: [], future: [] });
  await i18n.changeLanguage('en');
});

function Where() {
  return <i data-testid="where">{useLocation().pathname}</i>;
}
async function show(photos: PhotoRecord[], over: Partial<CaseRecord> = {}) {
  const c: CaseRecord = { ...blankCase(getSpecialty('endo')), id: 'c1', ...over };
  useEditor.setState({ c, photos, loading: false, missing: false, save: 'idle', past: [], future: [], flush: async () => undefined });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter initialEntries={['/cases/c1/patient']}>
        <Routes>
          <Route path="/cases/:id/:step" element={<PatientStep />} />
        </Routes>
        <Where />
      </MemoryRouter>,
    ),
  );
  await settle();
}
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 80))));
const q = (sel: string) => [...document.body.querySelectorAll<HTMLElement>(sel)];
const button = (label: string, within: ParentNode = document.body) =>
  [...within.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.getAttribute('aria-label') === label || b.textContent?.trim() === label);
const click = async (el: HTMLElement | undefined) => {
  if (!el) throw new Error('nothing to click');
  await act(async () => el.dispatchEvent(new MouseEvent('click', { bubbles: true })));
  await settle();
};
const dialog = () => document.body.querySelector<HTMLElement>('[role=dialog]');
const gone = async () => {
  for (let i = 0; i < 40 && dialog(); i++) await act(async () => void (await new Promise((r) => setTimeout(r, 50))));
};
const tile = (n: number) => button(`photo${n}.jpg, ${cats[0]!.label}`, dialog()!)!;
const heroId = () => useEditor.getState().c!.heroId;

describe('the "photo beside the name" box on the Patient step', () => {
  it('shows the chosen photo, and sits before the name field (the start side)', async () => {
    await show([photo(0), photo(1)], { heroId: 'p1' });
    const box = button('Change the photo beside the name: photo1.jpg')!;
    expect(box).toBeTruthy();
    expect(box.querySelector('img')!.getAttribute('src')).toBe('blob:11');
    expect(box.className).toContain('size-20'); // 80px
    const name = document.getElementById('p-name')!;
    expect(box.compareDocumentPosition(name) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(document.body.textContent).toContain('Photo beside the name');
  });

  it('with no photo chosen it is a dashed "Add photo" box', async () => {
    await show([photo(0)]);
    const box = button('Add a photo beside the name')!;
    expect(box.textContent).toContain('Add photo');
    expect(box.className).toContain('border-dashed');
  });

  it('tap, choose: sets the photo (one tap, the picker closes), and Undo takes it back', async () => {
    await show([photo(0), photo(1)]);
    await click(button('Add a photo beside the name'));
    const d = dialog()!;
    expect(d.textContent).toContain('Photo beside the name');
    expect(d.querySelectorAll('button[aria-pressed]').length).toBeGreaterThanOrEqual(2);
    await click(tile(1));
    expect(heroId()).toBe('p1');
    await gone();
    expect(dialog()).toBeNull();
    expect(button('Change the photo beside the name: photo1.jpg')).toBeTruthy();
    act(() => useEditor.getState().undo());
    await settle();
    expect(heroId()).toBeNull();
    expect(button('Add a photo beside the name')).toBeTruthy();
  });

  it('changes to another photo, with the current one marked in the picker', async () => {
    await show([photo(0), photo(1)], { heroId: 'p0' });
    await click(button('Change the photo beside the name: photo0.jpg'));
    expect(tile(0).getAttribute('aria-pressed')).toBe('true');
    expect(tile(1).getAttribute('aria-pressed')).toBe('false');
    await click(tile(1));
    expect(heroId()).toBe('p1');
    act(() => useEditor.getState().undo());
    expect(heroId()).toBe('p0');
  });

  it('"No photo" clears it', async () => {
    await show([photo(0), photo(1)], { heroId: 'p0' });
    await click(button('Change the photo beside the name: photo0.jpg'));
    await click(button('No photo', dialog()!));
    expect(heroId()).toBeNull();
  });

  it('Cancel leaves it as it was, and the picker pictures are released', async () => {
    await show([photo(0), photo(1)], { heroId: 'p0' });
    await click(button('Change the photo beside the name: photo0.jpg'));
    await click(button('Cancel', dialog()!));
    expect(heroId()).toBe('p0');
    expect(revoked.sort()).toEqual(['pick:10', 'pick:11']);
  });

  it('with no photos in the case it says "Add photos first" and leads to the Photos step', async () => {
    await show([]);
    const box = button('Add photos first: go to the Photos step')!;
    expect(box.textContent).toContain('Add photos first');
    await click(box);
    expect(document.querySelector('[data-testid=where]')!.textContent).toBe('/cases/c1/photos');
  });

  it('still works when the patient name and file number are locked', async () => {
    await show([photo(0), photo(1)], { countedAt: 1234 });
    const name = document.getElementById('p-name') as HTMLInputElement;
    expect(name.readOnly).toBe(true);
    await click(button('Add a photo beside the name'));
    await click(tile(0));
    expect(heroId()).toBe('p0');
  });

  it('a photo that no longer exists is treated as none', async () => {
    await show([photo(0)], { heroId: 'gone' });
    expect(button('Add a photo beside the name')).toBeTruthy();
  });

  it('works in Arabic, mirrored: the box leads the name field on the right', async () => {
    await i18n.changeLanguage('ar');
    document.documentElement.setAttribute('dir', 'rtl');
    try {
      await show([photo(0), photo(1)], { heroId: 'p1' });
      const box = button('تغيير الصورة بجانب الاسم: photo1.jpg')!;
      expect(box).toBeTruthy();
      expect(document.body.textContent).toContain('الصورة بجانب الاسم');
      const name = document.getElementById('p-name')!;
      expect(box.compareDocumentPosition(name) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy(); // first in reading order = the right-hand side
      await click(box);
      expect(dialog()!.textContent).toContain('الصورة بجانب الاسم');
      expect(button('بدون صورة', dialog()!)).toBeTruthy();
      await click(tile0Ar());
      expect(heroId()).toBe('p0');
    } finally {
      document.documentElement.removeAttribute('dir');
    }
  });
});

function tile0Ar() {
  return q('[role=dialog] button[aria-pressed]').find((b) => (b.getAttribute('aria-label') ?? '').startsWith('photo0.jpg'))!;
}
