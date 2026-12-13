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
import { addStage, cycleMark, setAddedSteps, setOwner, setStepFor, setStepTeeth, writeJourney } from '@/features/cases/journey';
import { saveCase } from '@/features/cases/repo';
import { pointKeyOfChip } from '@/features/cases/pointPhotos';
import type { CaseRecord, PhotoRecord } from '@/domain/types';
import { decryptHtml, importKey } from '@/features/share/crypto';
import { copyOf } from './testKit';
import { useAutoStatus } from '@/features/pages/autoStatus';

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  update: vi.fn(),
  list: vi.fn(),
  stop: vi.fn(),
  known: vi.fn(),
  toast: vi.fn(),
  confirm: vi.fn(async () => true),
  copy: vi.fn(async () => true),
  track: vi.fn(async () => undefined),
  sendPreview: vi.fn(async (_o: unknown) => 'sent'),
}));
vi.mock('./api', async (orig) => ({ ...(await orig<typeof import('./api')>()), createPatientPage: mocks.create, updatePatientPage: mocks.update, listPatientPages: mocks.list, stopPatientPage: mocks.stop, pageForCase: mocks.known }));
vi.mock('@/features/agreement/agreement', () => ({ ensureAgreement: async () => true, recordAgreement: async () => undefined }));
vi.mock('@/features/drive/fullPhotos', async (orig) => ({ ...(await orig<typeof import('@/features/drive/fullPhotos')>()), ensureFullPhotos: async () => undefined }));
vi.mock('@/features/chatPreview/sync', async (orig) => ({ ...(await orig<typeof import('@/features/chatPreview/sync')>()), sendPreview: mocks.sendPreview }));
vi.mock('@/features/sync/caseEvents', async (orig) => ({ ...(await orig<typeof import('@/features/sync/caseEvents')>()), trackFeature: mocks.track }));
vi.mock('@/ui/overlays', async (orig) => ({ ...(await orig<typeof import('@/ui/overlays')>()), toast: mocks.toast, confirmDialog: mocks.confirm }));
// Pictures read back from the test database are not the page's own Blob class, so the one place that turns a picture into text is replaced.
vi.mock('@/features/photos/service', async (orig) => ({ ...(await orig<typeof import('@/features/photos/service')>()), blobToDataUrl: async () => 'data:image/jpeg;base64,AAAA' }));
vi.mock('@/features/export/deliver', async (orig) => ({ ...(await orig<typeof import('@/features/export/deliver')>()), copyText: mocks.copy }));

import { PatientPageDialog } from './PatientPageDialog';
import { PatientPageError } from './api';
import { NO_PREVIEW_PHOTO } from '@/features/chatPreview/model';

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
const type = async (el: HTMLInputElement | HTMLTextAreaElement, value: string) => {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
};

/** The editor holds the case, as in the app; the dialog reads it from there. */
async function render(open = true) {
  if (root) await act(async () => root!.unmount());
  host?.remove();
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
  mocks.known.mockImplementation(async () => null); // the case has no page on the server unless a test says so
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
  photos[0]!.category = cat('intra'); // not a face photo: a new page ticks every photo (the face tests make it one)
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
const update = () => q('[data-testid="pp-update"]') as HTMLButtonElement;
const lineTexts = () => all('[data-testid="pp-line-text"]').map((e) => e.textContent);
/** The words under a photo's tile (where else the patient sees it). */
const labelOf = (id: string) => q(`[data-photo-id="${id}"]`)!.closest('li')!.querySelector('[data-testid="pp-photo-label"]')!.textContent ?? '';
const pressed = () => all('[data-testid="pp-photos"] button').filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.dataset.photoId);

describe('Patient page: the choices for a new page', () => {
  it('has no language to choose for the page: the patient switches it on the page itself', async () => {
    await render();
    expect(body()).not.toContain('Language of the page');
    expect(q('#pp-lang-label')).toBeNull();
    // the only language switch is the one that chooses which words to read here (a view, not a setting)
    expect(all('[role="radio"]').map((r) => r.textContent)).toEqual(['English', 'العربية']);
    expect(q('[data-testid="pp-review-lang"]')!.textContent).toContain('Show the words in');
  });

  it('opens in English, WITH the first name (the owner\'s default for a new page), with every photo of the case ticked', async () => {
    await render();
    expect(body()).toContain("Your patient's page");
    // English is the language shown first in the list of words
    const radios = all('[role="radio"]');
    expect(radios.map((r) => [r.textContent, r.getAttribute('aria-checked')])).toEqual([
      ['English', 'true'],
      ['العربية', 'false'],
    ]);
    expect(q('#pp-show-name')!.getAttribute('aria-checked')).toBe('true');
    expect(pressed()).toEqual(photos.map((p) => p.id));
    expect(q('[data-testid="pp-photo-count"]')!.textContent).toBe('5 photos on the page');
    expect(body()).toContain('A photo linked to a problem or a step shows with it. The others show first, in this order.');
    expect(body()).toContain('Works for 90 days after the last update, or until you stop it.');
    expect(body()).toContain('Only the locked page reaches our server, so we cannot read it.');
    // the clinic's number is known, so no warning about a missing button
    expect(q('[data-testid="pp-whatsapp-saved"]')!.textContent).toBe('+201001234567');
    expect(create().disabled).toBe(false);
  });

  it('lists what the patient will read, in English first, and flags the line with no plain twin; the review switch shows the Arabic words in the Arabic direction', async () => {
    await render();
    const texts = lineTexts();
    expect(texts.some((t) => /breathe through your mouth/.test(t ?? ''))).toBe(true);
    expect(texts).toContain('Typed by the dentist only');
    const typed = all('[data-line]').find((li) => li.textContent?.includes('Typed by the dentist only'))!;
    expect(typed.querySelector('[data-testid="pp-own-flag"]')!.textContent).toBe('Your own words');
    const twin = all('[data-line]').find((li) => li.textContent?.includes('breathe'))!;
    expect(twin.querySelector('[data-testid="pp-own-flag"]')).toBeNull();
    // the lines are shown in the language and direction being reviewed, whatever the app's
    expect(twin.querySelector('p')!.getAttribute('dir')).toBe('ltr');
    expect(twin.querySelector('p')!.getAttribute('lang')).toBe('en');
    // switching the review to Arabic rewrites the list, right to left
    await click(btn('العربية'));
    expect(lineTexts()).toContain('التنفس يكون غالبا من الفم بدل الأنف');
    const arabic = all('[data-line]').find((li) => li.textContent?.includes('التنفس'))!;
    expect(arabic.querySelector('p')!.getAttribute('dir')).toBe('rtl');
    expect(arabic.querySelector('p')!.getAttribute('lang')).toBe('ar');
    expect(arabic.querySelector('[data-testid="pp-own-flag"]')).toBeNull();
    // the chip the dentist typed has no twin in either language: it is flagged in both, as typed
    expect(lineTexts()).toContain('Typed by the dentist only');
    expect(all('[data-line]').find((li) => li.textContent?.includes('Typed by the dentist only'))!.querySelector('[data-testid="pp-own-flag"]')).not.toBeNull();
    // back to English
    await click(btn('English'));
    expect(lineTexts().some((t) => /breathe through your mouth/.test(t ?? ''))).toBe(true);
  });

  it('shows the findings in their own group, "Also noted", after the problems; a flip moves a line between the groups and its reworded words stay', async () => {
    c.problem = { '0': [{ text: 'Mouth breather', hl: false }], '3': [{ text: 'Straight profile', hl: false }] };
    await saveCase(c);
    await render();
    const group = () => q('[data-also-noted]');
    expect(group()).not.toBeNull();
    expect(group()!.textContent).toContain('face is straight');
    expect(q('[data-review-lang]')!.textContent).toContain('Also noted');
    expect(body()).toContain('Also noted');
    // the problem is not in that group, the finding is not worded as a problem
    expect(group()!.textContent).not.toContain('breathe');
    // the group comes after the problems
    const text = q('[data-review-lang]')!.textContent ?? '';
    expect(text.indexOf('breathe')).toBeLessThan(text.indexOf('Also noted'));
    // flipped to a problem by the dentist: the group is gone and the line sits with the problems
    await act(async () => {
      useEditor.getState().update((d) => {
        d.pointKinds = { v: 1, k: { 'c:straight profile': 'p' } };
      });
    });
    await settle(80);
    expect(group()).toBeNull();
    expect(q('[data-review-lang]')!.textContent).toContain('face is straight');
    // the group's title is in the app's language like the others; the lines are reviewed in the language chosen
    await act(async () => {
      useEditor.getState().update((d) => {
        d.pointKinds = { v: 1, k: { 'c:straight profile': 'f' } };
      });
    });
    await settle(80);
    await click(btn('العربية'));
    expect(group()!.textContent).toContain('يبدو الوجه من الجانب مستقيما ومتوازنا');
  });

  it('lets the dentist reword any line, shows it as edited, and resets it', async () => {
    await render();
    await click(btn('العربية'));
    const row = () => all('[data-line]').find((li) => li.dataset.line === 'f:mouth breather')!;
    await click(row().querySelector('[data-testid="pp-line-edit"]'));
    const input = row().querySelector<HTMLTextAreaElement>('[data-testid="pp-line-input"]')!;
    expect(input.value).toBe('التنفس يكون غالبا من الفم بدل الأنف');
    expect(input.getAttribute('dir')).toBe('rtl');
    await type(input, 'تتنفس من فمك');
    await click(row().querySelector('[data-testid="pp-line-save"]'));
    expect(row().querySelector('[data-testid="pp-line-text"]')!.textContent).toBe('تتنفس من فمك');
    expect(row().textContent).toContain('Edited');
    expect(row().dataset.source).toBe('edited');
    // reset restores the automatic words
    await click(row().querySelector('[data-testid="pp-line-edit"]'));
    await click(row().querySelector('[data-testid="pp-line-reset"]'));
    expect(row().querySelector('[data-testid="pp-line-text"]')!.textContent).toBe('التنفس يكون غالبا من الفم بدل الأنف');
    expect(row().dataset.source).toBe('plain');
  });

  it('a line reworded in one language is not reworded in the other, and each language keeps its own wording until the page is sent', async () => {
    await render();
    const row = () => all('[data-line]').find((li) => li.dataset.line === 'f:mouth breather')!;
    const text = () => row().querySelector('[data-testid="pp-line-text"]')!.textContent;
    const autoEn = text();
    // reword in Arabic
    await click(btn('العربية'));
    const autoAr = text();
    await click(row().querySelector('[data-testid="pp-line-edit"]'));
    await type(row().querySelector<HTMLTextAreaElement>('[data-testid="pp-line-input"]')!, 'كلمات عربية جديدة');
    await click(row().querySelector('[data-testid="pp-line-save"]'));
    expect(text()).toBe('كلمات عربية جديدة');
    expect(row().dataset.source).toBe('edited');
    // English is untouched: same words, not marked edited, and nothing to reset
    await click(btn('English'));
    expect(text()).toBe(autoEn);
    expect(row().dataset.source).toBe('plain');
    expect(row().textContent).not.toContain('Edited');
    // reword in English as well, then reset the Arabic one: the English wording stays
    await click(row().querySelector('[data-testid="pp-line-edit"]'));
    await type(row().querySelector<HTMLTextAreaElement>('[data-testid="pp-line-input"]')!, 'English edit');
    await click(row().querySelector('[data-testid="pp-line-save"]'));
    await click(btn('العربية'));
    expect(text()).toBe('كلمات عربية جديدة');
    await click(row().querySelector('[data-testid="pp-line-edit"]'));
    await click(row().querySelector('[data-testid="pp-line-reset"]'));
    expect(text()).toBe(autoAr);
    await click(btn('English'));
    expect(text()).toBe('English edit');
    expect(row().dataset.source).toBe('edited');
  });

  it('switching the review language closes an open editor, so a half-typed line never lands in the other language', async () => {
    await render();
    const row = () => all('[data-line]').find((li) => li.dataset.line === 'f:mouth breather')!;
    await click(row().querySelector('[data-testid="pp-line-edit"]'));
    expect(row().querySelector('[data-testid="pp-line-input"]')).not.toBeNull();
    await click(btn('العربية'));
    expect(all('[data-testid="pp-line-input"]')).toHaveLength(0);
  });

  it('words typed equal to the automatic ones are no edit', async () => {
    await render();
    const row = () => all('[data-line]').find((li) => li.dataset.line === 'f:mouth breather')!;
    await click(row().querySelector('[data-testid="pp-line-edit"]'));
    await click(row().querySelector('[data-testid="pp-line-save"]'));
    expect(row().dataset.source).toBe('plain');
  });

  it('the preview is the real page, in a frame that cannot run code', async () => {
    await render();
    expect(q('[data-testid="pp-preview-frame"]')).toBeNull();
    await click(q('[data-testid="pp-preview-toggle"]'));
    await settle(60);
    const frame = q('[data-testid="pp-preview-frame"]') as HTMLIFrameElement;
    expect(frame.getAttribute('sandbox')).toBe('allow-popups allow-popups-to-escape-sandbox');
    expect(frame.getAttribute('sandbox')).not.toContain('allow-scripts');
    const doc = frame.getAttribute('srcdoc')!;
    // the real page: both languages and the patient's own switch
    expect(doc).toContain('<html lang="en" dir="ltr">');
    expect(doc).toContain('<div class="L L-ar" lang="ar" dir="rtl">');
    expect(doc).toContain('<label for="lg-ar" lang="ar">العربية</label>');
    expect(doc).toContain('التنفس يكون غالبا من الفم بدل الأنف');
    expect(doc).toMatch(/breathe through your mouth/);
    expect(doc).not.toMatch(/<script/i);
    // the first name only, never the family name
    expect(doc).toContain('Mona');
    expect(doc).not.toContain('Hassan Ali');
    await click(q('[data-testid="pp-preview-toggle"]'));
    expect(q('[data-testid="pp-preview-frame"]')).toBeNull();
  });

  it('a face photo needs no per-case tick: the page can be made at once', async () => {
    photos[0]!.category = photoCategoriesFor(getSpecialty('ortho')).find((x) => x.kind === 'face')!.id; // every photo is ticked, so the face photo is ticked from the start
    await render();
    expect(q('[data-testid="pp-consent"]')).toBeNull();
    expect(body()).not.toContain('Make sure your patient agreed');
    expect(create().disabled).toBe(false);
  });

  it('the next visit is bound to the case', async () => {
    await render();
    await type(q('#pp-next-visit') as HTMLInputElement, '2027-01-05');
    expect(useEditor.getState().c!.journey?.nextVisit).toBe('2027-01-05');
  });

  it('asks for the clinic number when there is none, and saves it', async () => {
    useSettings.setState({ clinicWhatsApp: '' });
    await render();
    expect(body()).toContain("Patients tap 'I have a question' to reach you on WhatsApp.");
    expect(body()).toContain("Without a number the 'I have a question' button is left off the page.");
    expect(q('[data-testid="pp-whatsapp-saved"]')).toBeNull();
    await type(q('#pp-whatsapp') as HTMLInputElement, '0100 123 4567');
    await click(btn('Save number'));
    expect(useSettings.getState().clinicWhatsApp).toBe('+201001234567');
  });
});

describe('Patient page: the chat preview (the card a chat app shows)', () => {
  it('offers every photo of the case, with the most fitting one already picked by itself; "No photo" can still be chosen', async () => {
    await render();
    expect(q('[data-testid="chat-preview-block"]')).not.toBeNull();
    const offered = all('[data-testid="chat-preview-photo"]').map((e) => e.getAttribute('data-photo-id'));
    // all five photos of the case, the final photo and the X-ray too
    expect(offered).toEqual(photos.map((p) => p.id));
    // a photo is picked by itself (the owner's default, 2026-11-27), not "No photo"
    expect(q('[data-testid="chat-preview-none"]')!.getAttribute('aria-pressed')).toBe('false');
    expect(all('[data-testid="chat-preview-photo"][aria-pressed="true"]')).toHaveLength(1);
    expect(q('[data-testid="chat-preview-consent"]')).toBeNull();
    await click(q('[data-testid="chat-preview-none"]'));
    expect(q('[data-testid="chat-preview-none"]')!.getAttribute('aria-pressed')).toBe('true');
    await click(q('[data-testid="chat-preview-photo"]'));
    expect(q('[data-testid="chat-preview-consent"]')).toBeNull();
    expect(body()).toContain('Your choice is used the next time you create or update the link.');
  });

  it('Create keeps the automatic pick on the case and sends the card with the page; "No photo" is kept as a choice and never picked over again', async () => {
    await render();
    await click(create());
    await settle(200);
    expect(mocks.sendPreview).toHaveBeenCalledTimes(1);
    expect(mocks.sendPreview).toHaveBeenCalledWith(expect.objectContaining({ kind: 'patient', id: ID, showName: true }));
    expect(photos.map((p) => p.id)).toContain(useEditor.getState().c!.previewPhoto!.id);
  });

  it('after the dentist chose "No photo", the dialog opens with no photo again (his choice is not overruled)', async () => {
    await render();
    await click(q('[data-testid="chat-preview-none"]'));
    await click(create());
    await settle(200);
    expect(useEditor.getState().c!.previewPhoto!.id).toBe(NO_PREVIEW_PHOTO);
    await render();
    expect(q('[data-testid="chat-preview-none"]')!.getAttribute('aria-pressed')).toBe('true');
  });

  it('a pick is kept on the case (the photo and when it was picked, no tick) before the page is sent', async () => {
    await render();
    await click(q('[data-testid="chat-preview-photo"]'));
    await click(create());
    await settle(200);
    const kept = useEditor.getState().c!.previewPhoto;
    expect(kept).toEqual({ id: photos[0]!.id, at: expect.any(Number) });
    // the card is sent with the case as it holds the choice by then
    const sent = mocks.sendPreview.mock.calls[0]![0] as { c: CaseRecord };
    expect(sent.c.previewPhoto).toEqual(kept);
  });


  it('the first name is in the card words only when the page shows the name', async () => {
    await render();
    // shown by default: (on a patient page the name is in the ribbon on the picture and in the message that goes with the link)
    expect(q('[data-testid="chat-preview-message"]')!.textContent).toContain('Hi Mona,');
    expect(q('[data-testid="chat-preview-block"]')!.textContent).not.toContain('Hassan Ali');
    await click(q('#pp-show-name'));
    expect(q('[data-testid="chat-preview-block"]')!.textContent).not.toContain('Mona');
    await click(q('#pp-show-name'));
    expect(q('[data-testid="chat-preview-message"]')!.textContent).toContain('Hi Mona,');
  });
});

describe('Patient page: stages from other specialties and labels with no plain twin', () => {
  const withEndoStage = () => {
    const withStage = structuredClone(c);
    let j = addStage(undefined, getSpecialty('endo'), { newId: () => 'e1', title: 'Endodontics' });
    j = setAddedSteps(j, 'x:e1', [{ text: 'Local anesthesia', hl: false }, { text: 'Access cavity', hl: false }]);
    withStage.journey = j;
    c = withStage;
  };
  const row = (key: string) => all('[data-line]').find((li) => li.dataset.line === key)!;

  it('lists the steps of an added stage in plain Arabic, and names the stage after its specialty', async () => {
    withEndoStage();
    await render();
    await click(btn('العربية'));
    expect(row('t:x:e1').querySelector('[data-testid="pp-line-text"]')!.textContent).toBe('علاج الجذور');
    expect(row('s:x:e1|local anesthesia').querySelector('[data-testid="pp-line-text"]')!.textContent).toBe('تخدير المنطقة ليكون العلاج مريحا');
    expect(row('s:x:e1|local anesthesia').querySelector('[data-testid="pp-own-flag"]')).toBeNull();
    expect(row('s:x:e1|access cavity').dataset.source).toBe('plain');
    // the stages of the case itself are twinned as well, so only the dentist's typed chip is flagged
    expect(all('[data-testid="pp-own-flag"]')).toHaveLength(1);
    // and in English
    await click(btn('English'));
    expect(row('t:x:e1').querySelector('[data-testid="pp-line-text"]')!.textContent).toBe('Endodontics');
    expect(row('s:x:e1|local anesthesia').querySelector('[data-testid="pp-line-text"]')!.textContent).toBe('Numbing the area so the treatment is comfortable');
  });

  it('has no plan group: the plan rows of the case are neither listed nor on the preview of the page, in either language', async () => {
    c = structuredClone(c);
    c.plan = [{ id: 'z', label: 'My own row', values: ['Roth'] }];
    await render();
    const noPlan = () => {
      expect(all('[data-line]').filter((li) => /^(pg|p):/.test(li.dataset.line ?? ''))).toEqual([]);
      expect(all('[data-testid="pp-read"] h4').map((h) => h.textContent)).not.toContain('Your plan');
      expect(all('[data-testid="pp-read"] h4').map((h) => h.textContent)).not.toContain('خطتك');
    };
    noPlan();
    await click(q('[data-testid="pp-preview-toggle"]'));
    await settle(60);
    const doc = (q('[data-testid="pp-preview-frame"]') as HTMLIFrameElement).getAttribute('srcdoc')!;
    expect(doc).not.toContain('h-plan');
    expect(doc).not.toContain('class="group"');
    expect(doc).not.toContain('My own row');
    expect(doc).toContain('id="en-h-found"');
    expect(doc).toContain('id="ar-h-found"');
    await click(btn('العربية'));
    noPlan();
  });
});

describe('Patient page: making and sending it', () => {
  it('Create uploads only unreadable bytes and shows the link, kept inside the case', async () => {
    await render();
    await click(create());
    await settle(200);
    expect(mocks.create).toHaveBeenCalledTimes(1);
    const bytes = sentBodies[0]!;
    expect([...bytes.slice(0, 4)]).toEqual([0x43, 0x43, 0x53, 0x31]);
    for (const secret of ['<html', 'Mouth breather', 'Typed by the dentist only', 'Mona', 'Smile Clinic', 'wa.me']) expect(Buffer.from(bytes).includes(Buffer.from(secret))).toBe(false);
    const page = useEditor.getState().c!.patientPage!;
    // the page has no language of its own now: `lang` is only kept for an older app version, and the wording is kept per language
    expect(page).toMatchObject({ id: ID, lang: 'en', showName: true, say: {}, sayBy: { en: {}, ar: {} } });
    expect(page.photoIds).toHaveLength(5);
    // with the key the bytes open into the page, which is built with English checked (the viewer moves the mark to the language it was sent in) and holds the Arabic copy too
    const html = await decryptHtml(bytes, await importKey(page.key));
    expect(html).toContain('<html lang="en" dir="ltr">');
    expect(html).toContain('<div class="L L-ar" lang="ar" dir="rtl">');
    // the first name is inside the ENCRYPTED page (the uploaded bytes above never carry it), the family name never
    expect(html).toContain('Mona');
    expect(html).not.toContain('Hassan Ali');
    // the link card
    expect(body()).toContain("The patient's page is ready");
    const url = q('[data-testid="pp-url"]') as HTMLInputElement;
    expect(url.value).toBe(`${window.location.origin}/p/${ID}#${page.key}&l=en`);
    expect(url.getAttribute('dir')).toBe('ltr');
    const wa = q('[data-testid="pp-whatsapp"]') as HTMLAnchorElement;
    expect(wa.href).toContain('https://wa.me/?text=');
    expect(decodeURIComponent(wa.href)).toContain(`/p/${ID}#${page.key}`);
    // the message is written in the dentist's own language (the app's): the page has both
    expect(decodeURIComponent(wa.href)).toContain('Dr. Sara Hassan (Smile Clinic) prepared a private page for your treatment.');
    expect(mocks.track).toHaveBeenCalledWith('patient_page_create', 'ortho');
    // now it is an update dialog
    expect(update()).not.toBeNull();
    expect(q('[data-testid="pp-create"]')).toBeNull();
  });

  it('Copy copies the link and counts a "send"', async () => {
    await render();
    await click(create());
    await settle(200);
    await click(btn('Copy'));
    expect(mocks.copy).toHaveBeenCalledWith(expect.stringContaining(`/p/${ID}#`));
    expect(mocks.toast).toHaveBeenCalledWith('Link copied', { tone: 'ok' });
    expect(mocks.track).toHaveBeenCalledWith('patient_page_send', 'ortho');
  });

  it('reaching the limit says how many live pages are allowed', async () => {
    mocks.create.mockRejectedValueOnce(new PatientPageError('limit'));
    mocks.list.mockResolvedValue({ items: [], max: 3 });
    await render();
    await click(create());
    await settle(150);
    expect(q('[data-testid="pp-problem"]')!.dataset.problem).toBe('limit');
    expect(body()).toContain('You have reached 3 live patient pages. Stop one you no longer need.');
    expect(useEditor.getState().c!.patientPage).toBeUndefined();
  });

  it('a page that is too large says so', async () => {
    mocks.create.mockRejectedValueOnce(new PatientPageError('too_large'));
    await render();
    await click(create());
    await settle(150);
    expect(body()).toContain('The page is too large to send');
  });

  it('a network failure offers to try again', async () => {
    mocks.create.mockRejectedValueOnce(new TypeError('network down'));
    await render();
    await click(create());
    await settle(150);
    expect(q('[data-testid="pp-problem"]')!.dataset.problem).toBe('failed');
    await click(btn('Try again'));
    await settle(150);
    expect(useEditor.getState().c!.patientPage?.id).toBe(ID);
  });

  it('offline: nothing can be made, and it says why', async () => {
    useSession.setState({ online: false });
    await render();
    expect(create().disabled).toBe(true);
    expect(q('[data-testid="pp-offline"]')!.textContent).toBe('Making or updating the page needs the internet.');
  });
});

describe('Patient page: a page that exists', () => {
  async function withPage(over: { openCount?: number; list?: PatientPageDto[] } = {}) {
    await render();
    await click(create());
    await settle(200);
    mocks.list.mockImplementation(async () => ({ items: over.list ?? [dto({ openCount: over.openCount ?? 3, updatedAt: Date.now() })], max: 3 }));
    // close and open again, as the dentist does on the next visit
    await act(async () => root!.unmount());
    host!.remove();
    document.body.innerHTML = '';
    mocks.create.mockClear();
    await render();
  }

  it('keeps the open count fresh: asks again every 30 seconds and when the window gets the focus, keeps what it shows when an ask fails, and stops when closed', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      await withPage({ openCount: 0 });
      expect(q('[data-testid="pp-opened"]')!.textContent).toBe('Not opened yet');
      expect(q('[data-testid="pp-opened"]')!.getAttribute('data-opened')).toBe('false');
      const calls = () => mocks.list.mock.calls.length;
      const first = calls();
      mocks.list.mockImplementation(async () => ({ items: [dto({ openCount: 1, updatedAt: Date.now() })], max: 3 }));
      await act(async () => void vi.advanceTimersByTime(30_000));
      await settle();
      expect(calls()).toBe(first + 1);
      expect(q('[data-testid="pp-opened"]')!.textContent).toBe('Opened once');
      mocks.list.mockImplementation(async () => ({ items: [dto({ openCount: 5, updatedAt: Date.now() })], max: 3 }));
      act(() => void window.dispatchEvent(new Event('focus')));
      await settle();
      expect(q('[data-testid="pp-opened"]')!.textContent).toBe('Opened 5 times');
      mocks.list.mockImplementation(async () => {
        throw new TypeError('network down');
      });
      await act(async () => void vi.advanceTimersByTime(30_000));
      await settle();
      expect(q('[data-testid="pp-opened"]')!.textContent).toBe('Opened 5 times');
      await act(async () => root!.unmount());
      host!.remove();
      root = host = null;
      const closed = calls();
      await act(async () => void vi.advanceTimersByTime(120_000));
      expect(calls()).toBe(closed);
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows the link, when it works until and how often it was opened, from the server', async () => {
    await withPage({ openCount: 3 });
    expect(q('[data-testid="pp-link-card"]')).not.toBeNull();
    const status = q('[data-testid="pp-status"]')!.textContent!;
    expect(status).toMatch(/^Updated /);
    expect(status).toContain('works until');
    expect(q('[data-testid="pp-opened"]')!.textContent).toBe('Opened 3 times');
    expect(q('[data-testid="pp-opened"]')!.querySelector('svg')).not.toBeNull();
    // the settings of the page are restored; the words being reviewed start from English again (a view, not a setting)
    expect(all('[role="radio"]').find((r) => r.getAttribute('aria-checked') === 'true')!.textContent).toBe('English');
    expect(update()).not.toBeNull();
  });

  it('with no changes there is no notice; after a step is done it says "Changes not sent yet"', async () => {
    await withPage();
    expect(q('[data-testid="pp-changes"]')).toBeNull();
    useEditor.getState().update((d) => writeJourney(d, cycleMark(d.journey, 'p:0', 'Extractions', 5)));
    await settle(60);
    expect(q('[data-testid="pp-changes"]')!.textContent).toContain('Changes not sent yet');
  });

  it('Update sends over the same page and the same key, and says so', async () => {
    await withPage();
    const before = useEditor.getState().c!.patientPage!;
    useEditor.getState().update((d) => writeJourney(d, cycleMark(d.journey, 'p:0', 'Extractions', 5)));
    await settle(60);
    await click(update());
    await settle(200);
    expect(mocks.update).toHaveBeenCalledWith(ID, expect.any(Uint8Array), expect.objectContaining({ caseRef: expect.any(String) }));
    expect(mocks.create).not.toHaveBeenCalled();
    expect(useEditor.getState().c!.patientPage!.key).toBe(before.key);
    expect(mocks.toast).toHaveBeenCalledWith("The patient's page is updated", { tone: 'ok' });
    expect(q('[data-testid="pp-changes"]')).toBeNull();
    expect(mocks.track).toHaveBeenCalledWith('patient_page_update', 'ortho');
  });

  it('"Keep this page up to date by itself" is on, says when the page was last updated, and the changes notice says it goes out by itself', async () => {
    await withPage();
    const sw = q('#pp-auto')!;
    expect(sw.getAttribute('aria-checked')).toBe('true');
    expect(body()).toContain('Keep this page up to date by itself');
    expect(q('[data-testid="patient-auto-status"]')!.textContent).toMatch(/^Updates by itself · last updated /);
    useEditor.getState().update((d) => writeJourney(d, cycleMark(d.journey, 'p:0', 'Extractions', 5)));
    await settle(60);
    expect(q('[data-testid="pp-changes"]')!.textContent).toContain('goes out by itself');
    expect(q('[data-testid="pp-changes"]')!.textContent).not.toContain('minute');
  });

  it('the changes notice and the status line show the updater’s live countdown, then the send, then "sent" (never a stale guess)', async () => {
    await withPage();
    const caseId = useEditor.getState().c!.id;
    useEditor.getState().update((d) => writeJourney(d, cycleMark(d.journey, 'p:0', 'Extractions', 5)));
    await settle(60);
    useAutoStatus.getState().setDue(caseId, Date.now() + 12_000);
    await settle(30);
    expect(q('[data-testid="pp-changes"]')!.textContent).toMatch(/Sending in 1[12] s… Or tap Update to send it now\./);
    expect(q('[data-testid="patient-auto-status"]')!.textContent).toMatch(/^Updates by itself · sending in 1[12] s…$/);
    useAutoStatus.getState().setDue(caseId, null);
    useAutoStatus.getState().setKind('patient', caseId, { s: 'sending' });
    await settle(30);
    expect(q('[data-testid="pp-changes"]')!.textContent).toContain('Sending…');
    expect(q('[data-testid="patient-auto-status"]')!.textContent).toBe('Updates by itself · sending…');
    useAutoStatus.getState().setKind('patient', caseId, { s: 'blocked', why: 'too_large' });
    await settle(30);
    expect(q('[data-testid="patient-auto-status"]')!.textContent).toContain('too big');
    useAutoStatus.getState().clear();
  });

  it('switching it off is saved on the case at once, survives an Update, is said in plain words, and the old notice comes back', async () => {
    await withPage();
    await click(q('#pp-auto'));
    await settle(80);
    expect(useEditor.getState().c!.patientPage!.auto).toBe(false);
    expect(q('#pp-auto')!.getAttribute('aria-checked')).toBe('false');
    expect(q('[data-testid="patient-auto-status"]')!.textContent).toContain('Off. Tap Update');
    useEditor.getState().update((d) => writeJourney(d, cycleMark(d.journey, 'p:0', 'Extractions', 5)));
    await settle(60);
    expect(q('[data-testid="pp-changes"]')!.textContent).toContain('Tap Update so your patient sees it');
    await click(update());
    await settle(200);
    expect(useEditor.getState().c!.patientPage!.auto).toBe(false);
    // and on again
    await click(q('#pp-auto'));
    await settle(80);
    expect(useEditor.getState().c!.patientPage!.auto).toBeUndefined();
  });

  it('has no such switch before a page exists', async () => {
    await render();
    expect(q('#pp-auto')).toBeNull();
  });

  it('a page the server no longer has says so, and Update makes a new page with a new link', async () => {
    await withPage({ list: [] });
    expect(q('[data-testid="pp-gone"]')!.textContent).toContain('This page is no longer available');
    const old = useEditor.getState().c!.patientPage!;
    mocks.update.mockRejectedValueOnce(new PatientPageError('gone'));
    mocks.create.mockImplementationOnce(async () => dto({ id: 'BBBBBBBBBBBBBBBB' }));
    await click(update());
    await settle(250);
    const page = useEditor.getState().c!.patientPage!;
    expect(page.id).toBe('BBBBBBBBBBBBBBBB');
    expect(page.key).not.toBe(old.key);
    expect(body()).toContain('This is a new link. The old one no longer works. Send the new link to your patient.');
  });

  it('Stop asks first, then stops the page and takes it off the case', async () => {
    await withPage();
    mocks.confirm.mockResolvedValueOnce(false);
    await click(q('[data-testid="pp-stop"]'));
    await settle(60);
    expect(mocks.stop).not.toHaveBeenCalled();
    expect(useEditor.getState().c!.patientPage).toBeDefined();
    await click(q('[data-testid="pp-stop"]'));
    await settle(150);
    expect(mocks.confirm).toHaveBeenLastCalledWith(expect.objectContaining({ title: 'Switch the page off?', body: 'Your patient cannot open it while it is off. The link stays the same when you switch it on again.', danger: true }));
    expect(mocks.stop).toHaveBeenCalledWith(ID);
    expect(mocks.toast).toHaveBeenCalledWith('Page switched off', { tone: 'ok' });
    // The page, its link and its key stay on the case, marked off.
    expect(useEditor.getState().c!.patientPage).toMatchObject({ id: ID, stoppedAt: expect.any(Number) });
  });

  it('a page that cannot be stopped stays, and says so', async () => {
    await withPage();
    mocks.stop.mockRejectedValueOnce(new TypeError('offline'));
    await click(q('[data-testid="pp-stop"]'));
    await settle(150);
    expect(useEditor.getState().c!.patientPage).toBeDefined();
    expect(mocks.toast).toHaveBeenCalledWith('The page could not be switched off. Check your connection and try again.', { tone: 'error' });
  });

  it('without the server (offline) the end is worked out on the device', async () => {
    await withPage();
    useSession.setState({ online: false });
    await act(async () => root!.unmount());
    document.body.innerHTML = '';
    await render();
    expect(q('[data-testid="pp-status"]')!.textContent).toContain('works until');
    expect(q('[data-testid="pp-status"]')!.textContent).not.toContain('opened');
    expect(update().disabled).toBe(true);
    expect(q('[data-testid="pp-stop"]')).toHaveProperty('disabled', true);
  });
});

describe('Patient page: in Arabic', () => {
  it('is written in Arabic and laid out right to left', async () => {
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    await render();
    expect(body()).toContain('صفحة مريضك');
    expect(body()).toContain('ما سيقرؤه المريض');
    expect(body()).toContain('إنشاء صفحة المريض');
    expect(q('[data-testid="pp-photo-count"]')!.textContent).toBe('5 صور في الصفحة');
    // the lines of the page keep the direction of the words being reviewed (English first), not the app's
    expect(all('[data-testid="pp-line-text"]')[0]!.getAttribute('dir')).toBe('ltr');
    expect(q('[data-testid="pp-review-lang"]')!.textContent).toContain('اعرض الكلمات بـ');
    document.documentElement.dir = 'ltr';
  });

  it('the words reviewed are independent of the app language: English words and then Arabic words, from an Arabic app', async () => {
    await i18n.changeLanguage('ar');
    await render();
    const mouth = () => all('[data-line]').find((li) => li.dataset.line === 'f:mouth breather')!.querySelector('p')!;
    expect(mouth().getAttribute('dir')).toBe('ltr');
    expect(mouth().textContent).toMatch(/breathe through your mouth/);
    await click(btn('العربية'));
    expect(mouth().getAttribute('dir')).toBe('rtl');
    expect(mouth().textContent).toBe('التنفس يكون غالبا من الفم بدل الأنف');
  });

  it('sends the WhatsApp message to the patient in the dentist\'s language, an Arabic app giving an Arabic message', async () => {
    await i18n.changeLanguage('ar');
    await render();
    await click(create());
    await settle(200);
    const wa = q('[data-testid="pp-whatsapp"]') as HTMLAnchorElement;
    expect(decodeURIComponent(wa.href)).toContain('السلام عليكم');
    // the link inside the message (and the one on screen) carries the dentist's language after the key, so the page opens in Arabic
    expect(decodeURIComponent(wa.href)).toMatch(new RegExp(`/p/${ID}#[A-Za-z0-9_-]{43}&l=ar`));
    expect((q('[data-testid="pp-url"]') as HTMLInputElement).value).toMatch(/&l=ar$/);
  });
});

describe('Patient page: photos put on steps', () => {
  /** The case gets two more pictures and three of its photos on steps: a before (photo 4), a during and an after, all on step 1. */
  async function onSteps() {
    const extra = [5, 6].map((k) => ({ ...photos[3]!, id: `${photos[3]!.id}-s${k}`, name: `step-${k}.jpg`, category: 'steps', order: k, cover: false, caseId: c.id }));
    photos.push(...extra);
    await db.photos.bulkAdd(extra);
    c.journey = { v: 1, photos: { 'p:0|extractions': [{ id: photos[4]!.id, r: 'b' }, { id: extra[0]!.id, r: 'd' }, { id: extra[1]!.id, r: 'a' }] } };
    await saveCase(c);
    return extra;
  }

  it('says under each photo of a step the step and what it shows there, and a photo of no step says nothing', async () => {
    const extra = await onSteps();
    await render();
    expect(labelOf(photos[4]!.id)).toBe('Step: Extractions (before)');
    expect(labelOf(extra[0]!.id)).toBe('Step: Extractions (during)');
    expect(labelOf(extra[1]!.id)).toBe('Step: Extractions (after)');
    expect(labelOf(photos[1]!.id)).toBe('');
    // the label is also in the name of the tile, for a screen reader
    expect(q(`[data-photo-id="${extra[1]!.id}"]`)!.getAttribute('aria-label')).toContain('Step: Extractions (after)');
  });

  it('a new page starts with every photo ticked, the one taken during a step too', async () => {
    const extra = await onSteps();
    await render();
    const ticked = all('[data-photo-id][aria-pressed="true"]:not([data-testid="chat-preview-photo"])').map((b) => b.dataset.photoId);
    expect(ticked).toEqual(photos.map((p) => p.id));
    expect(ticked).toContain(extra[0]!.id);
    expect(q('[data-testid="pp-photo-count"]')!.textContent).toBe('7 photos on the page');
    // a tap unticks the one taken during the step
    await click(q(`[data-photo-id="${extra[0]!.id}"]:not([data-testid="chat-preview-photo"])`));
    expect(q(`[data-photo-id="${extra[0]!.id}"]:not([data-testid="chat-preview-photo"])`)!.getAttribute('aria-pressed')).toBe('false');
    expect(q('[data-testid="pp-photo-count"]')!.textContent).toBe('6 photos on the page');
  });

  it('the page shows them under their step and not again in the general group, and the page that is sent has each picture once', async () => {
    const extra = await onSteps();
    await render();
    await click(create());
    await settle(200);
    const page = useEditor.getState().c!.patientPage!;
    expect(page.photoIds).toEqual(photos.map((p) => p.id));
    const html = await decryptHtml(sentBodies[0]!, await importKey(page.key));
    expect(html).not.toContain('<script');
    // each picture is written once; each copy shows it through <use>, with its own words
    expect(html.match(/data:image\/jpeg/g)).toHaveLength(page.photoIds.length);
    expect(html.match(/<symbol /g)).toHaveLength(page.photoIds.length);
    for (const [lang, before, after, during] of [['en', 'Before', 'After', 'During treatment'], ['ar', 'قبل', 'بعد', 'أثناء العلاج']] as const) {
      const copy = copyOf(html, lang);
      const step = copy.slice(copy.indexOf('<li class="step'), copy.indexOf('</ul>', copy.indexOf('<li class="step')));
      expect(step).toContain('<div class="sp">');
      expect((step.match(/<use /g) ?? []).length).toBe(3);
      expect(step).toContain(`<figcaption>${before}</figcaption>`);
      expect(step).toContain(`<figcaption>${after}</figcaption>`);
      expect(step).toContain(`<figcaption>${during}</figcaption>`);
      // the general group at the top of "What we found" holds the four photos of no step, not the three that are under their step
      const found = copy.slice(copy.indexOf(`id="${lang}-h-found"`), copy.indexOf('</section>', copy.indexOf(`id="${lang}-h-found"`)));
      expect((found.match(/<use /g) ?? []).length).toBe(photos.length - 3);
    }
    expect(extra).toHaveLength(2);
  });

  it('a page that already exists keeps the photos it was made with: nothing new is ticked for it', async () => {
    const extra = await onSteps();
    c.patientPage = { id: ID, key: 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8', lang: 'ar', photoIds: [photos[1]!.id], showName: false, say: {}, createdAt: 1, updatedAt: 2, hash: 'h' };
    await saveCase(c);
    await render();
    const ticked = all('[data-photo-id][aria-pressed="true"]:not([data-testid="chat-preview-photo"])').map((b) => b.dataset.photoId);
    expect(ticked).toEqual([photos[1]!.id]);
    expect(ticked).not.toContain(extra[1]!.id);
  });
});

describe('Patient page: "Your teeth"', () => {
  const withTeeth = async () => {
    c.widgets = { teeth: { formatVersion: 1, system: 'FDI', dentition: 'permanent', teeth: { '16': { status: ['caries.deep'] } } }, teethPlan: { formatVersion: 1, teeth: { '16': { plan: ['rct'] }, '26': { plan: ['crown'] } } } };
    c.journey = setStepTeeth(cycleMark(undefined, 'p:0', 'Extractions', 5), 'p:0', 'Extractions', ['16']);
    await saveCase(c);
  };
  const sent = async () => decryptHtml(sentBodies[0]!, await importKey(useEditor.getState().c!.patientPage!.key));

  it('names the switch "Show the mouth map" with a hint that says what on and off do, in English and in Arabic', async () => {
    await withTeeth();
    await i18n.changeLanguage('en');
    await render();
    const label = () => q('#pp-show-teeth')!.closest('div')!.parentElement!.textContent ?? '';
    expect(label()).toContain('Show the mouth map');
    expect(label()).toContain('On: the patient sees their teeth, what is done and what is still to do. Off: the page shows the steps only.');
    expect(body()).not.toContain('Show the teeth chart');
    await act(async () => root!.unmount());
    host!.remove();
    root = null;
    host = null;
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    await render();
    expect(label()).toContain('إظهار خريطة الفم');
    expect(label()).toContain('مفعل: يرى المريض أسنانه وما تم وما بقي. معطل: تعرض الصفحة الخطوات فقط.');
    expect(body()).not.toContain('patientPage.');
    expect(body()).not.toContain('{{');
    document.documentElement.dir = 'ltr';
  });

  it('has no teeth group and no switch for a case without teeth', async () => {
    await render();
    expect(q('#pp-show-teeth')).toBeNull();
    expect(q('[data-tooth]')).toBeNull();
  });

  it('lists each tooth with its found and planned lines, editable like the others, and a switch that is on', async () => {
    await withTeeth();
    await i18n.changeLanguage('en');
    await render();
    expect(q('#pp-show-teeth')!.getAttribute('aria-checked')).toBe('true');
    expect(all('[data-testid="pp-tooth-title"]').map((e) => e.textContent)).toEqual(['Tooth 16 · Upper right first molar', 'Tooth 26 · Upper left first molar']);
    expect(lineTexts()).toEqual(expect.arrayContaining(['A cavity in the tooth · deep', 'Root canal treatment to save the tooth', 'A crown (cap) to protect the tooth']));
    const row = () => all('[data-line]').find((li) => li.dataset.line === 'tooth:16:p:rct')!;
    await click(row().querySelector('[data-testid="pp-line-edit"]'));
    await type(row().querySelector<HTMLTextAreaElement>('[data-testid="pp-line-input"]')!, 'We will keep this tooth');
    await click(row().querySelector('[data-testid="pp-line-save"]'));
    expect(row().dataset.source).toBe('edited');
    expect(row().querySelector('[data-testid="pp-line-text"]')!.textContent).toBe('We will keep this tooth');
  });

  it('puts the teeth section on the page that is sent, with the reworded line, and stores nothing extra when it is on', async () => {
    await withTeeth();
    await render();
    await click(create());
    await settle(200);
    const html = await sent();
    for (const lang of ['en', 'ar']) {
      expect(html).toContain(`id="${lang}-h-teeth"`);
      expect(html).toContain(`<div id="${lang}-t16" class="tp"`);
    }
    expect(html).toContain('<base href="about:srcdoc">');
    expect('teeth' in useEditor.getState().c!.patientPage!).toBe(false);
  });

  it('"Show the mouth map" off takes the section out of the list and of the page, and is remembered as teeth: false', async () => {
    await withTeeth();
    await render();
    await click(q('#pp-show-teeth'));
    expect(q('#pp-show-teeth')!.getAttribute('aria-checked')).toBe('false');
    expect(q('[data-tooth]')).toBeNull();
    await click(create());
    await settle(200);
    const html = await sent();
    expect(html).not.toContain('h-teeth');
    expect(html).not.toContain('<base');
    expect(useEditor.getState().c!.patientPage!.teeth).toBe(false);
  });

  it('a page made without the chart opens with the switch off, and can be switched on again', async () => {
    await withTeeth();
    c.patientPage = { id: ID, key: 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8', lang: 'ar', photoIds: [], showName: false, say: {}, teeth: false, createdAt: 1, updatedAt: 2, hash: 'h' };
    await saveCase(c);
    await render();
    expect(q('#pp-show-teeth')!.getAttribute('aria-checked')).toBe('false');
    await click(q('#pp-show-teeth'));
    expect(q('[data-tooth]')).not.toBeNull();
  });

  it('writes the tooth lines in the language and direction being reviewed', async () => {
    await withTeeth();
    await render();
    const english = q('[data-testid="pp-tooth-title"]')!;
    expect(english.getAttribute('dir')).toBe('ltr');
    expect(english.textContent).toMatch(/16 · .*molar/i);
    expect(lineTexts()).toContain('Root canal treatment to save the tooth');
    await click(btn('العربية'));
    const title = q('[data-testid="pp-tooth-title"]')!;
    expect(title.getAttribute('dir')).toBe('rtl');
    expect(title.textContent).toMatch(/16 · .*الرحى الأولى/);
    expect(lineTexts()).toContain('علاج العصب للحفاظ على السن');
  });

  it('a tooth line reworded in Arabic is sent in the Arabic copy only', async () => {
    await withTeeth();
    await render();
    await click(btn('العربية'));
    const row = () => all('[data-line]').find((li) => li.dataset.line === 'tooth:16:p:rct')!;
    await click(row().querySelector('[data-testid="pp-line-edit"]'));
    await type(row().querySelector<HTMLTextAreaElement>('[data-testid="pp-line-input"]')!, 'سنحافظ على هذا السن');
    await click(row().querySelector('[data-testid="pp-line-save"]'));
    await click(create());
    await settle(200);
    const html = await sent();
    expect(copyOf(html, 'ar')).toContain('سنحافظ على هذا السن');
    expect(copyOf(html, 'en')).not.toContain('سنحافظ على هذا السن');
    expect(copyOf(html, 'en')).toContain('Root canal treatment to save the tooth');
    expect(useEditor.getState().c!.patientPage!.sayBy).toEqual({ en: {}, ar: { 'tooth:16:p:rct': 'سنحافظ على هذا السن' } });
    expect(useEditor.getState().c!.patientPage!.say).toEqual({});
  });
});

describe('Patient page: a group of teeth', () => {
  const UPPER = ['18', '17', '16', '15', '14', '13', '12', '11', '21', '22', '23', '24', '25', '26', '27', '28'];
  const withGroup = async () => {
    c.widgets = { teethPlan: { formatVersion: 1, teeth: Object.fromEntries(UPPER.map((f) => [f, { plan: ['whitening'] }])) } };
    await saveCase(c);
  };
  const sent = async () => decryptHtml(sentBodies[0]!, await importKey(useEditor.getState().c!.patientPage!.key));

  it('lists the arch as ONE entry that can be reworded, and no tooth under it', async () => {
    await withGroup();
    await i18n.changeLanguage('en');
    await render();
    expect(all('[data-group]').map((e) => e.dataset.group)).toEqual(['upper']);
    expect(q('[data-tooth]')).toBeNull();
    const row = () => all('[data-line]').find((li) => li.dataset.line === 'group:upper')!;
    expect(row().querySelector('[data-testid="pp-line-text"]')!.textContent).toBe('Your upper teeth');
    expect(all('[data-line]').some((li) => li.dataset.line === 'group:upper:p:whitening')).toBe(true);
    await click(row().querySelector('[data-testid="pp-line-edit"]'));
    await type(row().querySelector<HTMLTextAreaElement>('[data-testid="pp-line-input"]')!, 'Your top teeth');
    await click(row().querySelector('[data-testid="pp-line-save"]'));
    await click(create());
    await settle(200);
    const html = await sent();
    expect(copyOf(html, 'en')).toContain('Your top teeth');
    expect(copyOf(html, 'en')).not.toMatch(/id="en-tdd"/);
    expect(copyOf(html, 'ar')).toContain('أسنانك العلوية');
    expect(useEditor.getState().c!.patientPage!.sayBy).toEqual({ en: { 'group:upper': 'Your top teeth' }, ar: {} });
  });

  it('reads the group lines in Arabic when Arabic is the language being reviewed', async () => {
    await withGroup();
    await render();
    await click(btn('العربية'));
    const row = all('[data-line]').find((li) => li.dataset.line === 'group:upper')!;
    expect(row.querySelector('[data-testid="pp-line-text"]')!.textContent).toBe('أسنانك العلوية');
  });
});

describe('Patient page: "Show the specialists\' names"', () => {
  const withOwner = async () => {
    c.journey = setOwner(undefined, 'p:1', 'Dr. Khaled');
    await saveCase(c);
  };
  const sent = async () => decryptHtml(sentBodies[0]!, await importKey(useEditor.getState().c!.patientPage!.key));
  const frameDoc = async () => {
    await click(q('[data-testid="pp-preview-toggle"]'));
    await settle(60);
    return (q('[data-testid="pp-preview-frame"]') as HTMLIFrameElement).getAttribute('srcdoc')!;
  };
  const noteTexts = () => all('[data-testid="pp-line-text"]').map((e) => e.closest('li')?.textContent ?? '');

  it('has no switch when no stage has a specialist', async () => {
    await render();
    expect(q('#pp-show-specialists')).toBeNull();
  });

  it('is off by default, and the preview and the list of what the patient will read name nobody', async () => {
    await withOwner();
    await render();
    await click(btn('English'));
    expect(q('#pp-show-specialists')!.getAttribute('aria-checked')).toBe('false');
    expect(noteTexts().some((t) => t.includes('Dr. Khaled'))).toBe(false);
    expect(await frameDoc()).not.toContain('Khaled');
  });

  it('switched on, the name shows in the list and the preview, and the page that is sent has it and the case remembers it', async () => {
    await withOwner();
    await render();
    await click(btn('English'));
    await click(q('#pp-show-specialists'));
    expect(q('#pp-show-specialists')!.getAttribute('aria-checked')).toBe('true');
    expect(noteTexts().some((t) => t.includes('Dr. Khaled'))).toBe(true);
    expect(await frameDoc()).toContain('with <bdi translate="no">Dr. Khaled</bdi>');
    await click(q('[data-testid="pp-preview-toggle"]'));
    await click(create());
    await settle(200);
    expect(await sent()).toContain('with <bdi translate="no">Dr. Khaled</bdi>');
    expect(useEditor.getState().c!.patientPage!.specialists).toBe(true);
  });

  it('left off, the page that is sent names nobody and the case stores nothing extra', async () => {
    await withOwner();
    await render();
    await click(create());
    await settle(200);
    expect(await sent()).not.toContain('Khaled');
    expect('specialists' in useEditor.getState().c!.patientPage!).toBe(false);
  });

  it('a page made with the names opens with the switch on; a page without the field (an older page) opens with it off', async () => {
    await withOwner();
    c.patientPage = { id: ID, key: 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8', lang: 'en', photoIds: [], showName: false, say: {}, specialists: true, createdAt: 1, updatedAt: 2, hash: 'h' };
    await saveCase(c);
    await render();
    expect(q('#pp-show-specialists')!.getAttribute('aria-checked')).toBe('true');
    expect(await frameDoc()).toContain('with <bdi translate="no">Dr. Khaled</bdi>');
    await act(async () => root!.unmount());
    host?.remove();
    document.body.innerHTML = '';
    useEditor.setState({ c: null });
    const { specialists: _old, ...older } = c.patientPage;
    void _old;
    c.patientPage = older;
    await saveCase(c);
    await render();
    expect(q('#pp-show-specialists')!.getAttribute('aria-checked')).toBe('false');
    expect(await frameDoc()).not.toContain('Khaled');
  });

  it('is written in Arabic, with no raw key left on the screen', async () => {
    await withOwner();
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    await render();
    expect(body()).toContain('إظهار أسماء الأخصائيين');
    expect(body()).toContain('مع د. …');
    expect(body()).not.toContain('patientPage.showSpecialists');
    expect(body()).not.toContain('{{');
    await click(q('#pp-show-specialists'));
    expect(await frameDoc()).toContain('مع <bdi translate="no">Dr. Khaled</bdi>');
    document.documentElement.dir = 'ltr';
  });
});

describe('Patient page: photos of the findings', () => {
  /** Tooth 16 has a deep cavity (a point of the diagnosis) and a planned root canal; three photos are linked to the cavity (photo 0 was taken for tooth 16), the cover among them. */
  const withFindings = async () => {
    c.widgets = { teeth: { formatVersion: 1, system: 'FDI', dentition: 'permanent', teeth: { '16': { status: ['caries.deep'] } } }, teethPlan: { formatVersion: 1, teeth: { '16': { plan: ['rct'] } } } };
    c.pointPhotos = { v: 1, points: { 'i:teeth|caries.deep': [{ id: photos[4]!.id }, { id: photos[0]!.id, t: '16' }, { id: photos[1]!.id }] } };
    await saveCase(c);
  };
  const tile = (id: string) => q(`[data-testid="pp-photos"] [data-photo-id="${id}"]`)!;
  /** Tooth 16's sheet in one copy of the page (the only sheet: it ends where its section ends). */
  const sheetOf = (html: string, lang: 'en' | 'ar') => copyOf(html, lang).split(`<div id="${lang}-t16" class="tp"`)[1]!.split('</section>')[0]!;
  const frameDoc = async () => {
    await click(q('[data-testid="pp-preview-toggle"]'));
    await settle(80);
    return (q('[data-testid="pp-preview-frame"]') as HTMLIFrameElement).getAttribute('srcdoc')!;
  };

  it('every photo is ticked, the linked ones too, and each says under its tile the finding it is shown under', async () => {
    await withFindings();
    await render();
    expect(pressed()).toEqual(photos.map((p) => p.id));
    expect(q('[data-testid="pp-photo-count"]')!.textContent).toBe('5 photos on the page');
    for (const id of [photos[4]!.id, photos[0]!.id, photos[1]!.id]) expect(labelOf(id)).toMatch(/^With: Caries.*16$/);
    // a photo linked to nothing says nothing
    expect(labelOf(photos[2]!.id)).toBe('');
    expect(labelOf(photos[3]!.id)).toBe('');
    // there is one grid, and none of the old lists
    expect(all('[data-testid="pp-photos"]')).toHaveLength(1);
    expect(q('[data-testid="pp-photos-by-finding"]')).toBeNull();
    expect(q('[data-testid="pp-photos-by-step"]')).toBeNull();
  });

  it('says the tooth a photo was taken for: its own tooth, else the teeth of the finding', async () => {
    await withFindings();
    c.widgets = { teeth: { formatVersion: 1, system: 'FDI', dentition: 'permanent', teeth: { '16': { status: ['caries.deep'] }, '26': { status: ['caries.deep'] } }, _groups: { 'caries.deep': [['16', '26']] } }, teethPlan: { formatVersion: 1, teeth: { '16': { plan: ['rct'] } } } };
    await saveCase(c);
    await render();
    // the finding's own words name its teeth; the tooth a photo was taken for is added only when the words do not say that one tooth
    expect(labelOf(photos[4]!.id)).toMatch(/^With: Caries.*16, 26$/);
    expect(labelOf(photos[0]!.id)).toMatch(/^With: Caries.*16, 26 · 16$/);
  });

  it('a typed key finding with a photo says "With: …" under the tile, and its new line is listed in "What the patient will read"; a photo of nothing says nothing', async () => {
    c.findings = [{ text: 'Suspected fracture', flag: true }];
    c.pointPhotos = { v: 1, points: { [pointKeyOfChip('Suspected fracture')]: [{ id: photos[2]!.id }] } };
    await saveCase(c);
    await render();
    expect(labelOf(photos[2]!.id)).toBe('With: Suspected fracture');
    expect(labelOf(photos[3]!.id)).toBe('');
    expect(all('[data-line]').some((li) => li.textContent?.includes('Suspected fracture'))).toBe(true);
  });

  it('a photo linked to a problem AND on a step says both, the step first', async () => {
    c.findings = [{ text: 'Suspected fracture', flag: true }];
    c.pointPhotos = { v: 1, points: { [pointKeyOfChip('Suspected fracture')]: [{ id: photos[4]!.id }] } };
    c.journey = { v: 1, photos: { 'p:0|extractions': [{ id: photos[4]!.id, r: 'b' }] } };
    await saveCase(c);
    await render();
    expect(labelOf(photos[4]!.id)).toBe('Step: Extractions (before) · With: Suspected fracture');
  });

  it('a photo is shown in the story of its tooth AND under its finding; unticking it takes it off both, and the choice is remembered with the page', async () => {
    await withFindings();
    await render();
    const doc = await frameDoc();
    expect(sheetOf(doc, 'en').match(/<use /g)).toHaveLength(3);
    // five pictures, each written once
    expect(doc.match(/<symbol /g)).toHaveLength(5);
    await click(tile(photos[4]!.id));
    expect(q('[data-testid="pp-photo-count"]')!.textContent).toBe('4 photos on the page');
    await click(create());
    await settle(200);
    const page = useEditor.getState().c!.patientPage!;
    expect(page.photoIds).not.toContain(photos[4]!.id);
    expect(page.photoIds).toHaveLength(4);
    const html = await decryptHtml(sentBodies[0]!, await importKey(page.key));
    expect(html).not.toContain('<script');
    for (const lang of ['en', 'ar'] as const) expect(sheetOf(html, lang).match(/<use /g)).toHaveLength(2);
    expect(html.match(/data:image\/jpeg/g)).toHaveLength(page.photoIds.length);
    // opened again: the choice is still there (what was unticked stays unticked)
    await act(async () => root!.unmount());
    host!.remove();
    root = host = null;
    document.body.innerHTML = '';
    await render();
    expect(tile(photos[4]!.id).getAttribute('aria-pressed')).toBe('false');
    expect(tile(photos[0]!.id).getAttribute('aria-pressed')).toBe('true');
  });

  it('a face photo among them needs no tick, like any other', async () => {
    photos[0]!.category = photoCategoriesFor(getSpecialty('ortho')).find((x) => x.kind === 'face')!.id;
    await withFindings();
    await render();
    expect(q('[data-testid="pp-consent"]')).toBeNull();
    expect(create().disabled).toBe(false);
  });

  it('reads in Arabic, right to left, with no raw key on the screen', async () => {
    await withFindings();
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    await render();
    expect(labelOf(photos[0]!.id)).toContain('16');
    expect(labelOf(photos[0]!.id).startsWith('مع:')).toBe(true);
    expect(q('#pp-photos-title')!.textContent).toBe('الصور في الصفحة');
    expect(body()).toContain('الصورة المرتبطة بمشكلة أو بخطوة تظهر معها، وتظهر الباقية أولا بهذا الترتيب.');
    expect(body()).not.toContain('patientPage.');
    expect(body()).not.toContain('{{');
    document.documentElement.dir = 'ltr';
  });
});

describe('Patient page: the order and the words under the photos', () => {
  /** Two more pictures; one on each of the first two steps (Extractions: p:0, Space closure: p:1). */
  async function onTwoSteps() {
    const extra = [5, 6].map((k) => ({ ...photos[3]!, id: `${photos[3]!.id}-w${k}`, name: `where-${k}.jpg`, category: 'steps', order: k, cover: false, caseId: c.id }));
    photos.push(...extra);
    await db.photos.bulkAdd(extra);
    c.journey = { v: 1, photos: { 'p:0|extractions': [{ id: extra[0]!.id, r: 'b' }], 'p:1|space closure': [{ id: extra[1]!.id, r: 'a' }] } };
    await saveCase(c);
    return extra;
  }
  const tile = (id: string) => q(`[data-testid="pp-photos"] [data-photo-id="${id}"]`)!;
  const openMenu = async (n: number) => {
    await act(async () => void q(`[data-testid="pp-photos"] li:nth-child(${n}) [data-testid="pp-photo-menu"]`)!.dispatchEvent(new MouseEvent('pointerdown', { button: 0, ctrlKey: false, bubbles: true })));
    await settle(60);
  };
  const menuItem = (label: string) => all('[role="menuitem"]').find((m) => m.textContent === label);
  const orderNow = () => all('[data-testid="pp-photos"] [data-photo-id]').map((b) => b.dataset.photoId);

  it('says under a photo on a step the step and what it shows there; a photo linked to nothing says nothing', async () => {
    const extra = await onTwoSteps();
    await render();
    expect(labelOf(extra[0]!.id)).toBe('Step: Extractions (before)');
    expect(labelOf(extra[1]!.id)).toBe('Step: Space closure (after)');
    expect(labelOf(photos[1]!.id)).toBe('');
    expect(pressed()).toEqual(photos.map((p) => p.id));
  });

  it('says it in Arabic, right to left, with no raw key on the screen', async () => {
    const extra = await onTwoSteps();
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    await render();
    expect(labelOf(extra[0]!.id)).toBe('الخطوة: Extractions (قبل)');
    expect(body()).not.toContain('patientPage.photos');
    expect(body()).not.toContain('{{');
    document.documentElement.dir = 'ltr';
  });

  it('numbers the ticked photos in the order of the page, and Move later / Move earlier change the order that is sent', async () => {
    await render();
    const ids = photos.map((p) => p.id);
    expect(orderNow()).toEqual(ids);
    // the first photo moves one place later, from its own menu
    await openMenu(1);
    await click(menuItem('Move later'));
    await settle(60);
    expect(orderNow()).toEqual([ids[1], ids[0], ...ids.slice(2)]);
    // the last one moves earlier
    await openMenu(5);
    await click(menuItem('Move earlier'));
    await settle(60);
    expect(orderNow()).toEqual([ids[1], ids[0], ids[2], ids[4], ids[3]]);
    await click(create());
    await settle(200);
    expect(useEditor.getState().c!.patientPage!.photoIds).toEqual([ids[1], ids[0], ids[2], ids[4], ids[3]]);
  });

  it('the first photo cannot move earlier and the last cannot move later', async () => {
    await render();
    await openMenu(1);
    expect(menuItem('Move earlier')!.hasAttribute('data-disabled')).toBe(true);
    expect(menuItem('Move later')!.hasAttribute('data-disabled')).toBe(false);
  });

  it('Alt+Arrow moves the focused photo, an unticked photo goes to the end of the ticked ones, and ticking again puts it last', async () => {
    await render();
    const ids = photos.map((p) => p.id);
    await act(async () => void tile(ids[2]!).dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', altKey: true, bubbles: true })));
    expect(orderNow()).toEqual([ids[0], ids[2], ids[1], ids[3], ids[4]]);
    // untick the first: it leaves the numbered ones and stays at the end of the grid, dimmed
    await click(tile(ids[0]!));
    expect(orderNow()).toEqual([ids[2], ids[1], ids[3], ids[4], ids[0]]);
    expect(tile(ids[0]!).getAttribute('aria-pressed')).toBe('false');
    expect(q('[data-testid="pp-photo-count"]')!.textContent).toBe('4 photos on the page');
    await click(tile(ids[0]!));
    expect(orderNow()).toEqual([ids[2], ids[1], ids[3], ids[4], ids[0]]);
    expect(tile(ids[0]!).getAttribute('aria-pressed')).toBe('true');
  });

  it('a page that was made keeps its photos and its order; nothing new is ticked for it', async () => {
    const ids = photos.map((p) => p.id);
    c.patientPage = { id: ID, key: 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8', lang: 'ar', photoIds: [ids[3]!, ids[1]!], showName: false, say: {}, createdAt: 1, updatedAt: 2, hash: 'h' };
    await saveCase(c);
    await render();
    expect(pressed()).toEqual([ids[3], ids[1]]);
    expect(orderNow()).toEqual([ids[3], ids[1], ids[0], ids[2], ids[4]]);
  });
});

describe('Patient page: "Show what each step is for"', () => {
  const frameDoc = async () => {
    await click(q('[data-testid="pp-preview-toggle"]'));
    await settle(60);
    return (q('[data-testid="pp-preview-frame"]') as HTMLIFrameElement).getAttribute('srcdoc')!;
  };
  const linked = async () => {
    c.widgets = {};
    c.journey = setStepFor(setStepFor(undefined, 'p:0', 'Extractions', ['c:mouth breather']), 'p:0', 'Bond upper', ['*']);
    await saveCase(c);
  };

  it('is a switch of the case (the same one the export screen has), off at first: the preview names no problem under a step', async () => {
    await linked();
    await render();
    expect(q('#pp-show-for')!.getAttribute('aria-checked')).toBe('false');
    expect(body()).toContain('Show what each step is for');
    expect(await frameDoc()).not.toContain('for your whole treatment');
  });

  it('switched on, the preview says it under the steps in plain words, and the case remembers it in its journey', async () => {
    await linked();
    await render();
    await click(q('#pp-show-for'));
    expect(q('#pp-show-for')!.getAttribute('aria-checked')).toBe('true');
    expect(useEditor.getState().c!.journey!.showFor).toBe(true);
    const doc = await frameDoc();
    expect(doc).toContain('for your whole treatment');
    expect(doc).toContain('class="for"');
  });

  it('is not offered for a case with no steps, and is written in Arabic', async () => {
    c.steps = { '0': [], '1': [], '2': [] };
    await saveCase(c);
    await render();
    expect(q('#pp-show-for')).toBeNull();
    await act(async () => root!.unmount());
    host?.remove();
    document.body.innerHTML = '';
    useEditor.setState({ c: null });
    await linked();
    c.steps = { '0': [{ text: 'Extractions', hl: false }, { text: 'Bond upper', hl: false }], '1': [], '2': [] };
    await saveCase(c);
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    await render();
    expect(body()).toContain('إظهار سبب كل خطوة');
    document.documentElement.dir = 'ltr';
  });
});
