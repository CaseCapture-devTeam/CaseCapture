import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { getSpecialty } from '@/app/stores';
import type { PhotoRecord } from '@/domain/types';
import { thumbKey } from '@/features/photos/tiny';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { CaseCard, CaseRow, type CaseActions } from './CaseCard';
import { blankCase } from './repo';

// Every picture address is made from the size of the Blob it is for, so the test can tell the stored thumbnail (2000) from the display copy (300).
vi.mock('@/lib/hooks', async (orig) => ({
  ...(await orig<typeof import('@/lib/hooks')>()),
  objectUrl: (b?: { size: number }) => (b ? `blob:${b.size}` : undefined),
}));

let root: Root | null = null;
let host: HTMLElement | null = null;
let userId = '';
let n = 0;
const actions: CaseActions = { duplicate: vi.fn(), template: vi.fn(), trash: vi.fn() };

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  userId = `case-card-tiny-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = host = null;
  closeUserDb();
  await deleteUserDb(userId);
});

async function show(node: React.ReactNode) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<MemoryRouter>{node}</MemoryRouter>));
  await act(async () => void (await new Promise((r) => setTimeout(r, 60))));
}

const pic = (size: number) => ({ size, type: 'image/jpeg' }) as unknown as Blob;
const row = (caseId: string, over: Partial<PhotoRecord> = {}): PhotoRecord => {
  const base = { id: `${caseId}-p0`, caseId, name: 'p0.jpg', category: 'extraoral', order: 0, cover: false, w: 4, h: 3, blob: pic(900), thumb: pic(2000), mime: 'image/jpeg', createdAt: 1, updatedAt: 1 };
  return { ...base, ...over };
};
/** The small display copy of a photo, kept in its own table. */
const putCopy = (p: PhotoRecord, of = thumbKey(p)) => db.photoTiny.put({ id: p.id, bytes: new ArrayBuffer(300), type: 'image/jpeg', of });

describe('the cover picture of a case card', () => {
  for (const [name, el] of [
    ['card', (c: ReturnType<typeof blankCase>) => <CaseCard c={c} actions={actions} />],
    ['row', (c: ReturnType<typeof blankCase>) => <CaseRow c={c} actions={actions} />],
  ] as const) {
    it(`the ${name} draws the small copy kept in the photo row when there is one`, async () => {
      URL.createObjectURL = vi.fn((b: Blob) => `blob:${b.size}`);
      const c = blankCase(getSpecialty('endo'));
      await db.cases.add(c);
      const p = row(c.id);
      await db.photos.put(p);
      await putCopy(p);
      await show(el(c));
      expect(host!.querySelector('img')?.getAttribute('src')).toBe('blob:300');
    });

    it(`the ${name} draws the stored thumbnail when the copy is missing, or belongs to another thumbnail`, async () => {
      const c = blankCase(getSpecialty('endo'));
      await db.cases.add(c);
      await db.photos.put(row(c.id));
      await show(el(c));
      expect(host!.querySelector('img')?.getAttribute('src')).toBe('blob:2000');
      await act(async () => root?.unmount());
      host?.remove();
      // a copy of a thumbnail that has since been replaced is not used
      await putCopy(row(c.id), '1:image/jpeg:4x3');
      await show(el(c));
      expect(host!.querySelector('img')?.getAttribute('src')).toBe('blob:2000');
    });
  }

  it('a card already on screen picks up the copy when the background filler makes it', async () => {
    URL.createObjectURL = vi.fn((b: Blob) => `blob:${b.size}`);
    const c = blankCase(getSpecialty('endo'));
    await db.cases.add(c);
    const p = row(c.id);
    await db.photos.put(p);
    await show(<CaseCard c={c} actions={actions} />);
    expect(host!.querySelector('img')?.getAttribute('src')).toBe('blob:2000');
    await putCopy(p);
    await act(async () => void (await new Promise((r) => setTimeout(r, 100))));
    expect(host!.querySelector('img')?.getAttribute('src')).toBe('blob:300');
  });

  it('a chosen hero photo is drawn from its copy too', async () => {
    URL.createObjectURL = vi.fn((b: Blob) => `blob:${b.size}`);
    const c = { ...blankCase(getSpecialty('endo')), heroId: 'hero' };
    await db.cases.add(c);
    const hero = row(c.id, { id: 'hero', order: 1, thumb: pic(1500) });
    await db.photos.bulkPut([row(c.id), hero]);
    await putCopy(hero);
    await show(<CaseCard c={c} actions={actions} />);
    expect(host!.querySelector('img')?.getAttribute('src')).toBe('blob:300');
  });
});
