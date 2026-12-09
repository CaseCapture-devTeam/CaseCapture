import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { webcrypto } from 'node:crypto';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PatientPageDto } from '@casecapture/shared';
import i18n from '@/i18n';
import { getSpecialty, useEditor, useSettings, DEFAULT_SETTINGS } from '@/app/stores';
import { useSession } from '@/features/auth/session';
import { api } from '@/features/auth/api';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { fixtureCase } from '@/features/export/preview/fixtures';
import { photoCategoriesFor } from '@/features/specialties/catalog';
import { saveCase } from '@/features/cases/repo';
import { putCaseRow } from '@/features/team/cache';
import { sealJsonText } from '@/features/team/crypto';
import { forgetImportedKeys, importTeamKey } from '@/features/team/keys';
import type { CaseRecord, PhotoRecord } from '@/domain/types';
import { decryptHtml, importKey } from '@/features/share/crypto';

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  update: vi.fn(),
  list: vi.fn(),
  stop: vi.fn(),
  toast: vi.fn(),
  confirm: vi.fn(async () => true),
  copy: vi.fn(async () => true),
  track: vi.fn(async () => undefined),
}));
vi.mock('./api', async (orig) => ({ ...(await orig<typeof import('./api')>()), createPatientPage: mocks.create, updatePatientPage: mocks.update, listPatientPages: mocks.list, stopPatientPage: mocks.stop }));
vi.mock('@/features/drive/fullPhotos', async (orig) => ({ ...(await orig<typeof import('@/features/drive/fullPhotos')>()), ensureFullPhotos: async () => undefined }));
vi.mock('@/features/sync/caseEvents', async (orig) => ({ ...(await orig<typeof import('@/features/sync/caseEvents')>()), trackFeature: mocks.track }));
vi.mock('@/ui/overlays', async (orig) => ({ ...(await orig<typeof import('@/ui/overlays')>()), toast: mocks.toast, confirmDialog: mocks.confirm }));
// Pictures read back from the test database are not the page's own Blob class, so the one place that turns a picture into text is replaced.
vi.mock('@/features/photos/service', async (orig) => ({ ...(await orig<typeof import('@/features/photos/service')>()), blobToDataUrl: async () => 'data:image/jpeg;base64,AAAA' }));
vi.mock('@/features/export/deliver', async (orig) => ({ ...(await orig<typeof import('@/features/export/deliver')>()), copyText: mocks.copy }));

import { PatientPageDialog } from './PatientPageDialog';

vi.setConfig({ testTimeout: 30000 });

const ID = 'AAAAAAAAAAAAAAAA';
const dto = (over: Partial<PatientPageDto> = {}): PatientPageDto => ({ id: ID, createdAt: Date.now() - 1000, updatedAt: Date.now() - 1000, endsAt: Date.now() + 80 * 86_400_000, size: 5000, openCount: 0, lastOpenedAt: null, alive: true, ...over });

let root: Root | null = null;
let host: HTMLElement | null = null;
let userId = '';
let n = 0;
let c: CaseRecord;
let photos: PhotoRecord[];
const onOpenChange = vi.fn();
let sentBodies: Uint8Array[] = [];

const settle = (ms = 40) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const body = () => document.body.textContent ?? '';
const q = (sel: string) => document.body.querySelector<HTMLElement>(sel);
const all = (sel: string) => [...document.body.querySelectorAll<HTMLElement>(sel)];
const click = (el: Element | null | undefined) => act(async () => void (el as HTMLElement).click());
const btn = (label: string | RegExp) => all('button, a').find((b) => (typeof label === 'string' ? (b.textContent ?? '').trim() === label : label.test(b.textContent ?? ''))) as HTMLButtonElement | undefined;

/** The editor holds the case, as in the app; the dialog reads it from there. */
async function render(open = true) {
  // A dialog opened again later finds the case as the editor holds it now (with the page that was made).
  if (!useEditor.getState().c) useEditor.setState({ c, photos, past: [], future: [], save: 'saved', loading: false, missing: false });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  const Live = () => {
    const live = useEditor((s) => s.c)!;
    return <PatientPageDialog open={open} onOpenChange={onOpenChange} c={live} sp={getSpecialty(live.specialty)} photos={photos} />;
  };
  await act(async () => root!.render(<Live />));
  await settle(80);
}

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  };
  URL.createObjectURL = vi.fn(() => 'blob:ui');
});

beforeEach(async () => {
  vi.stubGlobal('crypto', webcrypto);
  userId = `pp-dialog-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  document.documentElement.dir = 'ltr';
  Object.values(mocks).forEach((m) => 'mockReset' in m && m.mockReset());
  sentBodies = [];
  mocks.create.mockImplementation(async (bytes: Uint8Array) => {
    sentBodies.push(bytes);
    return dto();
  });
  mocks.update.mockImplementation(async (_id: string, bytes: Uint8Array) => {
    sentBodies.push(bytes);
    return dto({ updatedAt: Date.now() });
  });
  mocks.list.mockImplementation(async () => ({ items: [], max: 3 }));
  mocks.stop.mockImplementation(async () => true);
  mocks.confirm.mockImplementation(async () => true);
  mocks.copy.mockImplementation(async () => true);
  // The first page of a case is paid for first: the server's answer here is "one of your free first pages".
  vi.spyOn(api, 'charge').mockResolvedValue({ source: 'free_page', charged: 0, alreadyCharged: false, cycle: 1, reason: 'first', chargedAt: 1_800_000_000_000, licence: 'fresh', freePagesLeft: 1 });
  useSession.setState({ online: true, licence: null, applyLicence: vi.fn(async () => undefined) } as never);
  useSettings.setState({ ...DEFAULT_SETTINGS, loaded: true, clinic: 'Smile Clinic', doctor: 'Hassan', clinicWhatsApp: '+201001234567' });

  // An orthodontic case with problems, a plan, steps and five photos: a cover, a before, an after, and two others.
  const f = fixtureCase('ortho', { photoCount: 5 });
  c = f.c;
  c.patient.name = 'Mona Hassan Ali';
  c.problem = { '0': [{ text: 'Mouth breather', hl: false }, { text: 'Typed by the dentist only', hl: false }] };
  c.plan = [{ id: 'a', label: 'Appliance', values: ['Roth'] }];
  c.steps = { '0': [{ text: 'Extractions', hl: false }, { text: 'Bond upper', hl: false }], '1': [{ text: 'Space closure', hl: false }], '2': [] };
  const cats = photoCategoriesFor(f.sp);
  const cat = (kind: string) => cats.find((x) => x.kind === kind)!.id;
  photos = f.photos;
  photos[0]!.category = cat('intra'); // not a face photo: a new page ticks every photo, and a face photo asks for the patient's agreement first (the face tests make it one)
  photos[1]!.category = cat('intra');
  photos[1]!.cover = true;
  photos[2]!.category = cat('final');
  photos[3]!.category = cat('intra');
  photos[4]!.category = cat('opg');
  photos.forEach((p, i) => {
    p.cover = i === 1;
    p.blob = new Blob(['not-a-real-jpeg'], { type: 'image/jpeg' });
    p.thumb = new Blob(['thumb'], { type: 'image/jpeg' });
  });
  c.heroId = photos[1]!.id;
  c.beforeIds = [photos[3]!.id]; // the pair is the dentist's own choice: an intra-oral "before" (not the face) and the final photo
  c.afterIds = [photos[2]!.id];
  await saveCase(c);
  await db.photos.bulkAdd(photos.map((p) => ({ ...p, caseId: c.id })));
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  host?.remove();
  root = host = null;
  document.body.innerHTML = '';
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  useEditor.setState({ c: null, photos: [], past: [], future: [], save: 'idle' });
  await i18n.changeLanguage('en');
  closeUserDb();
  await deleteUserDb(userId);
});

const create = () => q('[data-testid="pp-create"]') as HTMLButtonElement;

const TEAM_ID = 'BBBBBBBBBBBBBBBB';
const TEAM_KEY = 'ICEiIyQlJicoKSorLC0uLzAxMjM0NTY3ODk6Ozw9Pj8';

/** The case is shared with Dr Mona (she edits the second stage) and Dr Omar (a viewer); this device keeps the roster. */
async function share(withColleagues = true) {
  forgetImportedKeys();
  c.team = { id: TEAM_ID, key: TEAM_KEY, showPatient: false, allowExport: true, sharedAt: 1, publishedAt: 1, hash: '', appliedSeq: 0 };
  c.steps = { '0': [{ text: 'Extractions', hl: false }], '1': [{ text: 'Space closure', hl: false }], '2': [] };
  await saveCase(c);
  const k = await importTeamKey(TEAM_KEY);
  await putCaseRow({
    id: TEAM_ID,
    role: 'lead',
    roster: [
      { userId: 'u-lead', name: 'Hassan Ali', specialty: 'ortho', role: 'lead', stageGrant: null, joinedAt: 1, removedAt: null },
      ...(withColleagues
        ? [
            { userId: 'u-mona', name: 'Mona Fathy', specialty: 'endo', role: 'contributor', stageGrant: await sealJsonText({ stageIds: ['p:1'] }, k), joinedAt: 2, removedAt: null },
            { userId: 'u-omar', name: 'Omar Khaled', specialty: null, role: 'viewer', stageGrant: null, joinedAt: 3, removedAt: null },
          ]
        : []),
    ],
  });
}

describe('Patient page: "Show the treatment team"', () => {
  const sent = async () => decryptHtml(sentBodies[0]!, await importKey(useEditor.getState().c!.patientPage!.key));
  const frameDoc = async () => {
    await click(q('[data-testid="pp-preview-toggle"]'));
    await settle(60);
    return (q('[data-testid="pp-preview-frame"]') as HTMLIFrameElement).getAttribute('srcdoc')!;
  };

  it('has no switch for a case that is not shared, or shared with nobody yet', async () => {
    await render();
    expect(q('#pp-show-team')).toBeNull();
    await act(async () => root!.unmount());
    host?.remove();
    useEditor.setState({ c: null });
    await share(false);
    await render();
    await settle(80);
    expect(q('#pp-show-team')).toBeNull();
  });

  it('is off by default: the preview and the page that is sent name nobody, and the case stores nothing extra', async () => {
    await share();
    await render();
    await settle(80);
    await click(btn('English'));
    expect(q('#pp-show-team')!.getAttribute('aria-checked')).toBe('false');
    expect(await frameDoc()).not.toContain('Mona Fathy');
    await click(q('[data-testid="pp-preview-toggle"]'));
    await click(create());
    await settle(200);
    const html = await sent();
    expect(html).not.toContain('Mona Fathy');
    expect(html).not.toContain('Your treatment team');
    expect('team' in useEditor.getState().c!.patientPage!).toBe(false);
  });

  it('switched on, the section shows in the preview and the page that is sent, and the case remembers it', async () => {
    await share();
    await render();
    await settle(80);
    await click(btn('English'));
    await click(q('#pp-show-team'));
    expect(q('#pp-show-team')!.getAttribute('aria-checked')).toBe('true');
    const preview = await frameDoc();
    for (const t of ['Your treatment team', 'Dr Hassan Ali', 'Dr Mona Fathy', 'Dr Omar Khaled', 'Your dentist', 'Specialist']) expect(preview, t).toContain(t);
    expect(preview).toMatch(/Stages: [^<]+/);
    expect(preview).not.toContain('<script');
    await click(q('[data-testid="pp-preview-toggle"]'));
    await click(create());
    await settle(200);
    const html = await sent();
    expect(html).toContain('Dr Mona Fathy');
    expect(html).not.toContain('<script');
    expect(useEditor.getState().c!.patientPage!.team).toBe(true);
  });

  it('a page made with the team opens with the switch on; one without the field opens with it off', async () => {
    await share();
    c.patientPage = { id: ID, key: 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8', lang: 'en', photoIds: [], showName: false, say: {}, team: true, createdAt: 1, updatedAt: 2, hash: 'h' };
    await saveCase(c);
    await render();
    await settle(80);
    expect(q('#pp-show-team')!.getAttribute('aria-checked')).toBe('true');
    await act(async () => root!.unmount());
    host?.remove();
    document.body.innerHTML = '';
    useEditor.setState({ c: null });
    const { team: _old, ...older } = c.patientPage;
    void _old;
    c.patientPage = older;
    await saveCase(c);
    await render();
    await settle(80);
    expect(q('#pp-show-team')!.getAttribute('aria-checked')).toBe('false');
  });

  it('is written in Arabic, with no raw key left on the screen', async () => {
    await share();
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    await render();
    await settle(80);
    expect(body()).toContain('إظهار فريق العلاج');
    expect(body()).not.toContain('patientPage.showTeam');
    expect(body()).not.toContain('{{');
    await click(q('#pp-show-team'));
    const preview = await frameDoc();
    expect(preview).toContain('فريق علاجك');
    expect(preview).toContain('د. Mona Fathy');
    expect(preview).toContain('المراحل:');
    document.documentElement.dir = 'ltr';
  });
});
