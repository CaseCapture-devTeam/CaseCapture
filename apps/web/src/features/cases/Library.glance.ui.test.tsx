import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { db, closeUserDb, openUserDb } from '@/storage/db';
import { getSpecialty } from '@/app/stores';
import { useSession } from '@/features/auth/session';
import { glanceKey, readGlance, writeGlance } from '@/storage/glance';
import { blankCase } from './repo';
import Library from './Library';

/** The Library never says "No cases yet" (and never stays blank) while its first read is still going: it shows the last known list, or grey cards. */
let root: Root | null = null;
let host: HTMLElement | null = null;
const DB = 'casecapture_library-glance';

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  useSession.setState({ online: true });
  await openUserDb('library-glance');
  await db.cases.clear();
  localStorage.removeItem(glanceKey(DB));
});
afterEach(() => {
  vi.restoreAllMocks();
  act(() => root?.unmount());
  closeUserDb();
  host?.remove();
  root = host = null;
  localStorage.removeItem(glanceKey(DB));
});

const mount = async () => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<MemoryRouter initialEntries={['/cases']}><Library /></MemoryRouter>));
};
const pause = (ms: number) => act(async () => new Promise<void>((r) => setTimeout(r, ms)));

/** Holds the Library's first read until `release()`. */
function slowRead() {
  let release!: () => void;
  const gate = new Promise<void>((ok) => (release = ok));
  const real = db.cases.toArray.bind(db.cases);
  vi.spyOn(db.cases, 'toArray').mockImplementation((async () => {
    await gate;
    return real();
  }) as never);
  return release;
}

describe('Cases page while the first read is still going', () => {
  it('shows the last known list, a loading line and no empty state, then the real list', async () => {
    const mine = { ...blankCase(getSpecialty('endo')), id: 'real-1', updatedAt: 500 };
    mine.patient = { ...mine.patient, name: 'Sara Real' };
    await db.cases.add(mine);
    writeGlance(DB, [
      { id: 'real-1', name: 'Sara Real', specialty: 'endo', status: 'draft', updatedAt: 500 },
      { id: 'real-2', name: 'Omar Known', specialty: 'ortho', status: 'active', updatedAt: 400 },
    ]);
    const release = slowRead();
    await mount();
    await pause(80);

    expect(host!.querySelector('[data-loading-cases]')?.textContent).toContain('Loading your cases');
    expect([...host!.querySelectorAll('[data-glance-case]')].map((a) => a.getAttribute('href'))).toEqual(['/cases/real-1', '/cases/real-2']);
    expect(host!.textContent).toContain('Omar Known');
    expect(host!.textContent).not.toContain('No cases yet');
    expect(host!.querySelector('h1')).toBeTruthy();

    await act(async () => release());
    await pause(150);
    expect(host!.querySelector('[data-cases-loading]')).toBeNull();
    expect(host!.querySelector('[data-glance-case]')).toBeNull();
    expect(host!.textContent).toContain('Sara Real');
    expect(host!.textContent).not.toContain('Omar Known');
    // The real list is remembered for the next start.
    expect(readGlance(DB).map((c) => c.id)).toEqual(['real-1']);
  });

  it('with no last known list it shows grey cards and the loading line, never "No cases yet"', async () => {
    const release = slowRead();
    await mount();
    await pause(80);
    expect(host!.querySelector('[data-loading-cases]')).toBeTruthy();
    expect(host!.querySelectorAll('[data-case-skeleton]').length).toBeGreaterThan(0);
    expect(host!.textContent).not.toContain('No cases yet');
    await act(async () => release());
    await pause(150);
    // Now the read has finished and there really are none.
    expect(host!.textContent).toContain('No cases yet');
    expect(host!.querySelector('[data-cases-loading]')).toBeNull();
  });

  it('in the trash the last known list is not used (it holds no trashed cases): grey cards while loading', async () => {
    writeGlance(DB, [{ id: 'real-2', name: 'Omar Known', specialty: 'ortho', status: 'active', updatedAt: 400 }]);
    const release = slowRead();
    await mount();
    await pause(40);
    const trashButton = [...host!.querySelectorAll('button')].find((b) => /^Trash$/i.test(b.textContent ?? ''))!;
    await act(async () => trashButton.click());
    expect(host!.querySelector('[data-glance-case]')).toBeNull();
    expect(host!.querySelectorAll('[data-case-skeleton]').length).toBeGreaterThan(0);
    await act(async () => release());
  });
});
