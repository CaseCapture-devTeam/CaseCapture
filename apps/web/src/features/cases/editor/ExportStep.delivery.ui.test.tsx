import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { DEFAULT_SETTINGS, useEditor, useSettings } from '@/app/stores';
import type { GeneratedFile } from '@/features/export/generate';
import { isBusy } from '@/app/busy';
import { loadKept, dropAllKept, KEPT_PREFIX } from '@/features/export/kept';
import { releaseAll } from '@/features/export/deliver';
import * as fullPhotos from '@/features/drive/fullPhotos';
import { useSession } from '@/features/auth/session';
import { makeCase, makePhoto, pic } from '@/features/drive/fakeDrive';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { ExportStep } from './ExportStep';

const mocks = vi.hoisted(() => ({
  generateFiles: vi.fn(),
  authorise: vi.fn(),
  snapshot: vi.fn(),
  toast: vi.fn(),
}));
vi.mock('@/features/sync/caseEvents', async (orig) => ({ ...(await orig<typeof import('@/features/sync/caseEvents')>()), trackCaseExported: vi.fn(async () => undefined), trackStatusChanged: vi.fn(async () => undefined) }));
vi.mock('@/features/export/generate', async (orig) => ({ ...(await orig<typeof import('@/features/export/generate')>()), generateFiles: mocks.generateFiles }));
vi.mock('@/features/sync/onlineCharge', () => ({ authoriseExport: mocks.authorise }));
vi.mock('@/features/cases/repo', async (orig) => ({ ...(await orig<typeof import('@/features/cases/repo')>()), snapshot: (...a: unknown[]) => mocks.snapshot(...a) }));
vi.mock('@/features/engagement/exportMoments', () => ({ celebrateExport: vi.fn(async () => undefined) }));
vi.mock('@/ui/overlays', async (orig) => ({ ...(await orig<typeof import('@/ui/overlays')>()), toast: mocks.toast, confirmDialog: vi.fn(async () => true) }));

vi.setConfig({ testTimeout: 20000 });

const FACEBOOK_IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/450.0.0.0.0]';
const FACEBOOK_ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/450.0.0.38.109;]';
const gen = (format: 'pptx' | 'pdf'): GeneratedFile => ({ format, name: `Ali_CaseCapture.${format}`, mime: `application/x-${format}`, data: pic(3000, `application/x-${format}`) });

let root: Root | null = null;
let host: HTMLElement | null = null;
let userId: string;
let n = 0;
let clicked: string[] = [];

async function seed() {
  const c = makeCase('c1', 5000, { patient: { ...makeCase('x').patient, name: 'Ali' }, output: { ...makeCase('x').output, formats: ['pptx', 'pdf'] } });
  await db.cases.put(c);
  await db.photos.bulkPut([makePhoto('c1', 0)]);
  useEditor.setState({ c, photos: await db.photos.toArray(), loading: false, missing: false });
}
async function render() {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<MemoryRouter><ExportStep /></MemoryRouter>));
}
async function unmount() {
  await act(async () => root!.unmount());
  host!.remove();
  root = host = null;
}
const settle = (ms = 40) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const buttons = () => [...host!.querySelectorAll('button')];
const byText = (label: string) => buttons().find((b) => (b.textContent ?? '').trim() === label);
const generate = () => buttons().find((b) => b.className.includes('w-full') && b.className.includes('h-12')) as HTMLButtonElement;
const text = () => host!.textContent ?? '';
const generateNow = async () => {
  await act(async () => generate().click());
  await settle(150);
};
const setUserAgent = (ua: string) => Object.defineProperty(navigator, 'userAgent', { value: ua, configurable: true });

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  userId = `export-delivery-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  clicked = [];
  mocks.generateFiles.mockReset();
  mocks.generateFiles.mockImplementation(async () => ({ files: [gen('pptx'), gen('pdf')], errors: [] }));
  mocks.authorise.mockReset();
  mocks.authorise.mockImplementation(async () => ({ ok: true as const, charge: null }));
  mocks.snapshot.mockReset();
  mocks.snapshot.mockImplementation(async () => undefined);
  mocks.toast.mockReset();
  useSession.setState({ licence: null, online: true });
  useSettings.setState({ ...DEFAULT_SETTINGS, loaded: true });
  URL.createObjectURL = vi.fn(() => `blob:x-${++n}`);
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    clicked.push(this.download);
  });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  host?.remove();
  root = host = null;
  delete (navigator as { userAgent?: string }).userAgent;
  releaseAll();
  await dropAllKept();
  useEditor.setState({ c: null, photos: [] });
  vi.restoreAllMocks();
  closeUserDb();
  await deleteUserDb(userId);
});

describe('the app does not update itself during an export', () => {
  it('the export counts as a long job from the tap until the files are ready (and after a failure)', async () => {
    const seen: boolean[] = [];
    mocks.generateFiles.mockImplementationOnce(async () => {
      seen.push(isBusy());
      return { files: [gen('pptx')], errors: [] };
    });
    await seed();
    await render();
    await generateNow();
    expect(seen).toEqual([true]);
    expect(isBusy()).toBe(false);
    mocks.generateFiles.mockImplementationOnce(async () => {
      seen.push(isBusy());
      throw new Error('boom');
    });
    await generateNow();
    expect(seen).toEqual([true, true]);
    expect(isBusy()).toBe(false);
  });
});

describe('the browser inside another app', () => {
  it('warns BEFORE Generate: no charge, no building, until "Export anyway"', async () => {
    setUserAgent(FACEBOOK_IOS);
    await seed();
    await render();
    const guard = host!.querySelector('[data-testid="in-app-guard"]')!;
    expect(guard.textContent).toContain('This is the browser inside Facebook. Files cannot be saved here.');
    expect(guard.textContent).toContain('Open in Safari');
    expect(generate().disabled).toBe(true);
    await act(async () => generate().click());
    await settle(100);
    expect(mocks.authorise).not.toHaveBeenCalled();
    expect(mocks.generateFiles).not.toHaveBeenCalled();

    await act(async () => byText('Export anyway')!.click());
    expect(host!.querySelector('[data-testid="in-app-guard"]')).toBeNull();
    expect(generate().disabled).toBe(false);
    await generateNow();
    expect(mocks.authorise).toHaveBeenCalledTimes(1);
    expect(mocks.generateFiles).toHaveBeenCalledTimes(1);
    expect(text()).toContain('Your files are ready');
  });

  it('gives short steps for Android, and "Copy link" puts the address on the clipboard', async () => {
    setUserAgent(FACEBOOK_ANDROID);
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await seed();
    await render();
    const guard = host!.querySelector('[data-testid="in-app-guard"]')!;
    expect(guard.textContent).toContain('Open in Chrome');
    await act(async () => byText('Copy link')!.click());
    await settle();
    expect(writeText).toHaveBeenCalledWith(window.location.href);
    expect(guard.querySelector('[role="status"]')!.textContent).toContain('Link copied');
    delete (navigator as { clipboard?: unknown }).clipboard;
  });

  it('a normal browser sees no warning at all', async () => {
    await seed();
    await render();
    expect(host!.querySelector('[data-testid="in-app-guard"]')).toBeNull();
    expect(generate().disabled).toBe(false);
  });

  it('speaks Arabic', async () => {
    setUserAgent(FACEBOOK_ANDROID);
    await i18n.changeLanguage('ar');
    await seed();
    await render();
    expect(host!.querySelector('[data-testid="in-app-guard"]')!.textContent).toContain('هذا هو المتصفح الموجود داخل فيسبوك');
  });
});

describe('when the files cannot be made', () => {
  it('a build that throws shows a plain card with Retry; nothing was charged and it says so', async () => {
    mocks.generateFiles.mockRejectedValueOnce(new Error('out of memory'));
    await seed();
    await render();
    await generateNow();
    // no licence card = nothing to charge
    const card = host!.querySelector('[data-testid="make-error"]')!;
    expect(card.textContent).toContain('The files could not be made');
    expect(card.textContent).toContain('Nothing was charged. Try again.');
    expect(card.getAttribute('role')).toBe('alert');
    expect(text()).not.toContain('Your files are ready');
    await act(async () => byText('Try again')!.click());
    await settle(150);
    expect(mocks.generateFiles).toHaveBeenCalledTimes(2);
    expect(host!.querySelector('[data-testid="make-error"]')).toBeNull();
    expect(text()).toContain('Your files are ready');
  });

  it('a failure before anything was charged says nothing was charged', async () => {
    mocks.authorise.mockRejectedValueOnce(new Error('network exploded'));
    await seed();
    await render();
    await generateNow();
    expect(host!.querySelector('[data-testid="make-error"]')!.textContent).toContain('Nothing was charged. Try again.');
    expect(mocks.generateFiles).not.toHaveBeenCalled();
  });

  it('once the charge is saved, the card says the case is already counted', async () => {
    mocks.authorise.mockImplementation(async () => ({ ok: true as const, charge: { cycle: 1, reason: 'first', chargedAt: Date.now(), alreadyCharged: false, source: 'plan' } }));
    mocks.generateFiles.mockRejectedValueOnce(new Error('boom'));
    await seed();
    await render();
    await generateNow();
    expect(host!.querySelector('[data-testid="make-error"]')!.textContent).toContain('This case is already counted, so trying again is free.');
    expect((await db.cases.get('c1'))?.charge?.cycle).toBe(1);
  });

  it('every format failing is the same card (with each format\'s own message as before)', async () => {
    mocks.generateFiles.mockImplementationOnce(async () => ({ files: [], errors: [{ format: 'pptx', message: 'bad' }, { format: 'pdf', message: 'worse' }] }));
    await seed();
    await render();
    await generateNow();
    expect(host!.querySelector('[data-testid="make-error"]')).toBeTruthy();
    expect(mocks.toast).toHaveBeenCalledTimes(2);
  });
});

describe('finished files are never thrown away', () => {
  it('a snapshot that fails (storage full) keeps the files on screen and kept', async () => {
    mocks.snapshot.mockRejectedValue(Object.assign(new Error('full'), { name: 'QuotaExceededError' }));
    await seed();
    await render();
    await generateNow();
    expect(text()).toContain('Your files are ready');
    expect(host!.querySelector('[data-testid="make-error"]')).toBeNull();
    expect(host!.querySelectorAll('[data-file]')).toHaveLength(2);
    expect((await loadKept('c1'))?.files).toHaveLength(2);
  });

  it('the files are on screen and kept BEFORE the version is saved', async () => {
    let keptWhenSnapshotRan: number | null = null;
    mocks.snapshot.mockImplementation(async () => {
      keptWhenSnapshotRan = (await loadKept('c1'))?.files.length ?? 0;
      expect(host!.querySelectorAll('[data-file]')).toHaveLength(2);
    });
    await seed();
    await render();
    await generateNow();
    expect(keptWhenSnapshotRan).toBe(2);
  });

  it('leaving the step and coming back (or a reload) shows the files again, with no new export', async () => {
    await seed();
    await render();
    await generateNow();
    expect(mocks.generateFiles).toHaveBeenCalledTimes(1);
    await unmount();
    mocks.authorise.mockClear();
    await render();
    await settle(150);
    expect(text()).toContain('Your files are ready');
    expect(host!.querySelectorAll('[data-file]')).toHaveLength(2);
    expect(host!.querySelector('[data-testid="results-stale"]')).toBeNull();
    expect(mocks.generateFiles).toHaveBeenCalledTimes(1);
    expect(mocks.authorise).not.toHaveBeenCalled();
  });

  it('files made before the last changes say so', async () => {
    await seed();
    await render();
    await generateNow();
    expect(host!.querySelector('[data-testid="results-stale"]')).toBeNull(); // the export's own bookkeeping is not a change
    await act(async () => {
      useEditor.getState().update((d) => {
        d.patient.name = 'Ali Hassan';
      });
    });
    await settle(60);
    expect(host!.querySelector('[data-testid="results-stale"]')!.textContent).toContain('before your last changes');
    await unmount();
    await render();
    await settle(150);
    expect(host!.querySelector('[data-testid="results-stale"]')).toBeTruthy();
  });

  it('a device that refuses to keep them still exports, and says the files only stay while the page is open', async () => {
    const real = db.kv.put.bind(db.kv);
    vi.spyOn(db.kv, 'put').mockImplementation(((row: { key: string }) => (row.key.startsWith(KEPT_PREFIX) ? Promise.reject(new Error('full')) : real(row as never))) as never);
    await seed();
    await render();
    await generateNow();
    expect(text()).toContain('Your files are ready');
    expect(text()).toContain('only kept while this page stays open');
  });

  it('"shared" is only written down when a file really left the app', async () => {
    await seed();
    await render();
    await generateNow();
    expect(useEditor.getState().c?.sharedAt).toBeFalsy();
    const primary = host!.querySelector<HTMLButtonElement>('[data-file="pdf"] button[data-primary-action]')!;
    expect(primary.dataset.primaryAction).toBe('download');
    await act(async () => primary.click());
    await settle();
    expect(clicked).toEqual(['Ali_CaseCapture.pdf']);
    expect(useEditor.getState().c?.sharedAt).toBeTruthy();
  });
});

describe('"made before your last changes" never shows after a fresh export', () => {
  const stale = () => host!.querySelector('[data-testid="results-stale"]');
  const edit = async (fn: (d: ReturnType<typeof useEditor.getState>['c'] & object) => void) => {
    await act(async () => {
      useEditor.getState().update((d) => fn(d));
    });
    await settle(80);
  };

  it('the bookkeeping of a paid export (charge fields, resolved design, status) is not a change', async () => {
    mocks.authorise.mockImplementation(async () => ({ ok: true as const, charge: { cycle: 1, reason: 'first', chargedAt: Date.now(), alreadyCharged: false, source: 'plan' } }));
    await seed();
    await render();
    await generateNow();
    expect(host!.querySelectorAll('[data-file]')).toHaveLength(2);
    expect(useEditor.getState().c?.charge?.cycle).toBe(1);
    expect(useEditor.getState().c?.exportedAt).toBeTruthy();
    expect(stale()).toBeNull();
    await settle(900); // the editor's own save has come and gone
    expect(stale()).toBeNull();
  });

  it('Google Drive photos completed to full size during the export are not a change', async () => {
    await seed();
    // the step starts with small placeholders; the download that Generate waits for hands back full-size records
    const placeholders = (await db.photos.toArray()).map((p) => ({ ...p, pending: true, blob: new Blob(['t']) }));
    await db.photos.bulkPut(placeholders);
    useEditor.setState({ photos: placeholders });
    await render();
    vi.spyOn(fullPhotos, 'ensureFullPhotos').mockImplementation(async () => {
      await db.photos.toCollection().modify((p) => {
        p.pending = false;
        p.blob = new Blob(['f'.repeat(9000)]);
      });
    });
    await generateNow();
    expect(host!.querySelectorAll('[data-file]')).toHaveLength(2);
    expect(useEditor.getState().photos.every((p) => !p.pending)).toBe(true);
    expect(stale()).toBeNull();
    // and the same after coming back (the kept files are read again and compared with the photos in the database)
    await unmount();
    await render();
    await settle(150);
    expect(host!.querySelectorAll('[data-file]')).toHaveLength(2);
    expect(stale()).toBeNull();
  });

  it('after a reload with no edits the files are not old; after a plan change or a new style they are', async () => {
    await seed();
    await render();
    await generateNow();
    await unmount();
    await render();
    await settle(150);
    expect(host!.querySelectorAll('[data-file]')).toHaveLength(2);
    expect(stale()).toBeNull();
    await edit((d) => {
      d.plan = [{ id: 'p1', label: 'Plan', values: ['A new crown'] }];
    });
    expect(stale()).toBeTruthy();
    // undoing the change makes them current again
    await edit((d) => {
      d.plan = [];
    });
    await unmount();
    await render();
    await settle(150);
    await edit((d) => {
      d.output.style = 'dark';
    });
    expect(stale()).toBeTruthy();
  });

  it('a change made while the files were being built shows the note', async () => {
    mocks.generateFiles.mockImplementationOnce(async () => {
      useEditor.getState().update((d) => {
        d.patient.name = 'Ali Hassan';
      });
      return { files: [gen('pptx'), gen('pdf')], errors: [] };
    });
    await seed();
    await render();
    await generateNow();
    await settle(80);
    expect(stale()).toBeTruthy();
  });
});
