import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LicenceClaims } from '@casecapture/shared';
import i18n from '@/i18n';
import { getSpecialty, useEditor } from '@/app/stores';
import { useSession } from '@/features/auth/session';
import { makeCase, makePhoto } from '@/features/drive/fakeDrive';
import { photoCategoriesFor } from '@/features/specialties/catalog';
import { leaksPatient } from '@/features/portfolio/build';
import { storyboardTexts } from '@/features/export/video/storyboard';
import { AR_INPUT, EN_INPUT, STORY_INPUT, STORY_INPUT_AR } from '@/features/export/video/testKit';
import type { Storyboard } from '@/features/export/video/types';
import type { CaseRecord, PhotoRecord } from '@/domain/types';
import StudioDialog from './StudioDialog';

/**
 * The case video studio, as the dentist meets it: opening, every choice changing the film, the lines and photos, what is remembered, the price, the steps of making the video,
 * Arabic. The engine, the preview's drawing, the server and the sound are replaced; what is under test is what the dentist sees and what gets asked.
 */

const mocks = vi.hoisted(() => ({
  charge: vi.fn(),
  clean: vi.fn(),
  commit: vi.fn(),
  commitClean: vi.fn(),
  commitStudio: vi.fn(),
  make: vi.fn(),
  kit: vi.fn(),
  track: vi.fn(),
  full: vi.fn(),
  unreadable: vi.fn(),
  run: vi.fn(),
  show: vi.fn(),
  paint: vi.fn(),
  synth: vi.fn(),
  loadHello: vi.fn(),
  keepHello: vi.fn(),
  dropHello: vi.fn(),
  canShare: { value: false },
  agree: vi.fn(async (_t?: unknown) => true),
}));
vi.mock('@/features/sync/onlineCharge', () => ({ ensureVideoCharged: mocks.charge, ensureVideoCleanCharged: mocks.clean }));
vi.mock('@/features/agreement/agreement', () => ({ ensureAgreement: mocks.agree, recordAgreement: async () => undefined }));
vi.mock('../hello/store', () => ({ loadHello: mocks.loadHello, keepHello: mocks.keepHello, dropHello: mocks.dropHello, clipOfRow: (r: unknown) => r }));
vi.mock('../commit', () => ({ commitVideoCharge: mocks.commit, commitVideoCleanCharge: mocks.commitClean, commitVideoStudio: mocks.commitStudio }));
vi.mock('../make', async (orig) => ({ ...(await orig<typeof import('../make')>()), loadStoryKit: mocks.kit, makeVideoOfCase: mocks.make }));
vi.mock('@/features/sync/caseEvents', () => ({ trackFeature: mocks.track }));
const reportVideoFailed = vi.hoisted(() => vi.fn());
vi.mock('@/features/issues/reporting', () => ({ reportVideoFailed }));
vi.mock('@/features/drive/fullPhotos', () => ({ ensureFullPhotos: mocks.full }));
vi.mock('@/features/photos/health/probe', () => ({ unreadableOf: mocks.unreadable }));
vi.mock('@/features/photos/health/signal', () => ({ requestHealthCheck: vi.fn() }));
vi.mock('@/features/export/video/preview', () => ({
  createPreview: () => ({ show: mocks.show, paint: mocks.paint, dispose: vi.fn(), duration: 30, ready: true }),
}));
vi.mock('@/features/export/video/music', () => ({ synthesizeAsync: mocks.synth }));
vi.mock('@/features/export/deliver', async (orig) => ({
  ...(await orig<typeof import('@/features/export/deliver')>()),
  detectPlatform: () => ({ os: 'desktop', browser: 'chromium', standalone: false, inApp: null, canShareFile: () => mocks.canShare.value, canShareFiles: () => false, canSavePicker: false, canPickFolder: false }),
  runAction: mocks.run,
}));
vi.setConfig({ testTimeout: 30000 });

let root: Root | null = null;
let host: HTMLElement | null = null;
let online = true;
let progress: ((p: { phase: string; fraction: number; secondsLeft: number | null; paused: boolean }) => void) | null = null;
let release: ((v: unknown) => void) | null = null;

const sp = getSpecialty('cosmetic');
const cats = photoCategoriesFor(sp);
const faceCat = cats.find((c) => c.kind === 'face')!.id;
const intraCat = cats.find((c) => c.kind === 'intra')!.id;
const PATIENT = { name: 'Mona Hassan', age: '31', dob: '', gender: '', cc: '', fileNo: 'FILE-84217' };

/** A case with a before and an after photo, plus a picture for every id the made-up film knows. */
function seed(over: Partial<CaseRecord> = {}, photoCats: [string, string] = [intraCat, intraCat]) {
  const base: PhotoRecord[] = [makePhoto('c1', 0, { category: photoCats[0] }), makePhoto('c1', 1, { category: photoCats[1] })];
  const known = Object.keys(EN_INPUT.pics).map((id, i) => makePhoto('c1', 10 + i, { id, category: intraCat }));
  const photos = [...base, ...known];
  const c = makeCase('c1', 5000, { specialty: 'cosmetic', beforeIds: [base[0]!.id], afterIds: [base[1]!.id], patient: PATIENT, ...over });
  useEditor.setState({ c, photos, loading: false, missing: false, refreshPhotos: async () => undefined } as never);
  return { c, photos };
}
const quota = (used: number) => ({ isTrial: false, monthlyLimit: 10, usedThisPeriod: used, bonusRemaining: 0, trialLimit: 1, trialUsed: 0, period: 'month', periodStart: 0, periodEnd: 9_999_999_999_999 });
const licence = (over: Record<string, unknown> = {}): LicenceClaims =>
  ({ quota: quota(2), wallet: { balance: 0, pricePerCase: 500, enabled: true }, videos: { free: 1, freeLeft: 1 }, ...over }) as unknown as LicenceClaims;

async function render(c: CaseRecord, photos: PhotoRecord[]) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<StudioDialog open onOpenChange={() => undefined} c={c} sp={sp} photos={photos} />));
  await settle();
}
const settle = (ms = 40) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const q = (id: string) => document.body.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const all = (sel: string) => [...document.body.querySelectorAll<HTMLElement>(sel)];
const make = () => q('cv-make') as HTMLButtonElement | null;
const text = () => document.body.textContent ?? '';
const click = async (el: HTMLElement | null) => {
  expect(el, 'element to click').not.toBeNull();
  await act(async () => el!.click());
  await settle(20);
};
const typeInto = async (el: HTMLElement, value: string) => {
  await act(async () => {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
};
/** The storyboard the preview was last given: what the film will be. */
const shown = () => mocks.show.mock.calls.at(-1)![0] as Storyboard;
const scene = <K extends Storyboard['scenes'][number]['kind']>(kind: K, n = 0) => shown().scenes.filter((s) => s.kind === kind)[n] as Extract<Storyboard['scenes'][number], { kind: K }>;
const openTab = (id: 'look' | 'words' | 'photos') => click(q(`tab-${id}`));
const menuItem = (label: string) => all('[role="menuitem"]').find((m) => m.textContent === label);

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  online = true;
  vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => online);
  vi.stubGlobal('requestAnimationFrame', () => 0);
  await i18n.changeLanguage('en');
  for (const m of [mocks.charge, mocks.clean, mocks.commit, mocks.commitClean, mocks.commitStudio, mocks.make, mocks.kit, mocks.track, mocks.full, mocks.unreadable, mocks.run, mocks.show, mocks.paint, mocks.synth, mocks.loadHello, mocks.keepHello, mocks.dropHello]) m.mockReset();
  mocks.agree.mockReset();
  mocks.agree.mockResolvedValue(true);
  mocks.loadHello.mockResolvedValue(null);
  mocks.keepHello.mockResolvedValue(true);
  mocks.dropHello.mockResolvedValue(undefined);
  mocks.charge.mockResolvedValue({ ok: true, syncId: 's', charge: { ok: true, chargedAt: 123, alreadyCharged: false, source: 'free_video', cycle: 1, reason: 'first' } });
  mocks.clean.mockResolvedValue({ ok: true, syncId: 's', charge: { ok: true, chargedAt: 456, alreadyCharged: false, source: 'plan', cycle: 1, reason: 'first' } });
  mocks.commit.mockResolvedValue(undefined);
  mocks.commitClean.mockResolvedValue(undefined);
  mocks.commitStudio.mockResolvedValue(undefined);
  mocks.full.mockResolvedValue(undefined);
  mocks.unreadable.mockResolvedValue([]);
  mocks.run.mockResolvedValue({ how: 'downloaded' });
  mocks.show.mockResolvedValue(undefined);
  mocks.canShare.value = false;
  mocks.kit.mockImplementation(async (o: { c: CaseRecord; lang: 'en' | 'ar' }) => ({ input: o.lang === 'ar' ? AR_INPUT : EN_INPUT, logo: null, isSafe: (t: string) => !leaksPatient(t, o.c.patient), lang: o.lang, sample: !!o.c.sample }));
  progress = null;
  release = null;
  mocks.make.mockImplementation(
    (o: { onProgress?: typeof progress; format: string }) =>
      new Promise((resolve) => {
        progress = o.onProgress ?? null;
        release = () => resolve({ blob: new Blob(['x'.repeat(5000)], { type: 'video/mp4' }), mime: 'video/mp4;codecs=avc1', container: 'mp4', width: 1080, height: 1920, seconds: 24.3, bytes: 5000, music: true, format: o.format });
      }),
  );
  URL.createObjectURL = vi.fn(() => 'blob:video-1');
  URL.revokeObjectURL = vi.fn();
  (window as unknown as { AudioContext: unknown }).AudioContext = class {
    state = 'running';
    destination = {};
    resume = async () => undefined;
    close = async () => undefined;
    createBuffer = () => ({ copyToChannel: () => undefined });
    createBufferSource = () => ({ connect: () => undefined, start: () => undefined, stop: () => undefined, buffer: null });
  };
  useSession.setState({ licence: licence() } as never);
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  host?.remove();
  document.body.innerHTML = '';
  root = host = null;
  useEditor.setState({ c: null, photos: [] });
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('opening the studio', () => {
  it('shows the preview, the three tabs, and the defaults: a story, the clean look, calm music, short, the CaseCapture line on', async () => {
    const { c, photos } = seed();
    await render(c, photos);
    expect(text()).toContain('Case video studio');
    expect(q('studio-preview')).not.toBeNull();
    expect(all('[role="tab"]').map((t) => t.textContent)).toEqual(['Look', 'Words', 'Photos']);
    expect(all('[role="tab"]').find((t) => t.getAttribute('aria-selected') === 'true')!.textContent).toBe('Look');
    const on = (id: string) => q(id)!.getAttribute('aria-checked');
    expect([on('shape-story'), on('style-clean'), on('mood-calm')]).toEqual(['true', 'true', 'true']);
    expect(document.querySelector('#vs-brand-switch')!.getAttribute('aria-checked')).toBe('true');
    expect(make()!.textContent).toBe('Make the video');
    expect(make()!.disabled).toBe(false);
    expect(mocks.charge).not.toHaveBeenCalled();
    expect(mocks.commitStudio).not.toHaveBeenCalled();
    expect(shown().format).toBe('story');
    expect(shown().style).toBe('clean');
  });

  it('says it is opening while the case is being read, then shows the choices', async () => {
    let done: (() => void) | null = null;
    mocks.kit.mockImplementation(() => new Promise((resolve) => (done = () => resolve({ input: EN_INPUT, logo: null, isSafe: () => true, lang: 'en', sample: false }))));
    const { c, photos } = seed();
    await render(c, photos);
    expect(q('studio-loading')!.textContent).toContain('Opening the studio');
    expect(make()!.disabled).toBe(true);
    await act(async () => done!());
    await settle();
    expect(q('studio-loading')).toBeNull();
    expect(q('studio-look')).not.toBeNull();
    expect(make()!.disabled).toBe(false);
  });

  it('says what could not be read, with Try again, if the case cannot be turned into a film', async () => {
    mocks.kit.mockRejectedValueOnce(new Error('x'));
    const { c, photos } = seed();
    await render(c, photos);
    expect(q('studio-error')!.textContent).toContain('could not be opened');
    await click(q('studio-error')!.querySelector('button'));
    expect(q('studio-look')).not.toBeNull();
  });

  it('a case without a before and an after photo says what is missing and offers no tabs and no button', async () => {
    const f = seed({ beforeIds: [], afterIds: [] });
    f.photos.forEach((p) => (p.category = 'unused'));
    await render(f.c, f.photos);
    expect(q('cv-missing')!.getAttribute('data-missing')).toBe('both');
    expect(q('cv-missing')!.textContent).toContain('“before” photo and an “after” photo');
    expect(make()).toBeNull();
    expect(all('[role="tab"]')).toHaveLength(0);
  });

  it('sends one "studio opened" event for a case, and none for the sample', async () => {
    const { c, photos } = seed();
    await render(c, photos);
    expect(mocks.track.mock.calls.filter((a) => a[0] === 'case_video_studio_open')).toEqual([['case_video_studio_open', 'cosmetic']]);
    await act(async () => root!.unmount());
    root = null;
    document.body.innerHTML = '';
    mocks.track.mockClear();
    const s = seed({ sample: { v: 1, at: 1, story: 'cosmetic' } as never });
    await render(s.c, s.photos);
    expect(mocks.track).not.toHaveBeenCalled();
  });
});

describe('every choice changes the film', () => {
  it('the shape: story, square and wide each make their own size', async () => {
    const { c, photos } = seed();
    await render(c, photos);
    await click(q('shape-square'));
    expect([shown().format, shown().width, shown().height]).toEqual(['square', 1080, 1080]);
    await click(q('shape-wide'));
    expect([shown().format, shown().width, shown().height]).toEqual(['wide', 1920, 1080]);
    expect(q('shape-wide')!.getAttribute('aria-checked')).toBe('true');
    expect(q('shape-story')!.getAttribute('aria-checked')).toBe('false');
    await click(q('shape-story'));
    expect(shown().format).toBe('story');
  });

  it('the style: eight cards, each with its own live picture and name, and the film takes the chosen look', async () => {
    const { c, photos } = seed();
    await render(c, photos);
    const cards = all('[role="radio"][data-testid^="style-"]');
    expect(cards.map((x) => x.getAttribute('data-testid'))).toEqual(['style-clean', 'style-bold', 'style-elegant', 'style-warm', 'style-words', 'style-journey', 'style-phone', 'style-documentary']);
    expect(cards.slice(4).map((x) => x.querySelector('span.font-bold')?.textContent)).toEqual(['Big moving words', 'Journey map', 'Case inside a phone', 'Documentary']);
    expect(['words', 'journey', 'phone', 'documentary'].map((id) => q(`style-thumb-${id}`)!.getAttribute('data-t'))).toEqual(['slide', 'slide', 'rise', 'fade']);
    for (const id of ['words', 'journey', 'phone', 'documentary'] as const) {
      await click(q(`style-${id}`));
      expect(shown().style).toBe(id);
    }
    expect(cards.slice(0, 4).map((x) => x.textContent)).toEqual(['Clean clinicalLight and calm, like a good clinic.', 'Bold socialBig words, strong colour, quick cuts. Made for Instagram and TikTok.', 'Elegant darkDark, slow and refined, with gold touches.', 'Warm for patientsSoft colours, round shapes and simple words.']);
    expect(['clean', 'bold', 'elegant', 'warm'].map((id) => q(`style-thumb-${id}`)!.getAttribute('data-t'))).toEqual(['fade', 'slide', 'zoom', 'rise']);
    for (const id of ['bold', 'elegant', 'warm', 'clean'] as const) {
      await click(q(`style-${id}`));
      expect(shown().style).toBe(id);
      expect(q(`style-${id}`)!.getAttribute('aria-checked')).toBe('true');
    }
  });

  it('animated characters: a switch (off at first) that puts the cartoon dentist and patient at the start and the end, remembered on the case, and used when the video is made', async () => {
    const { c, photos } = seed();
    await render(c, photos);
    const sw = document.querySelector('#vs-characters-switch') as HTMLElement;
    expect(sw.getAttribute('aria-checked')).toBe('false');
    expect(shown().scenes.some((s) => s.kind === 'cast')).toBe(false);
    await click(sw);
    expect(sw.getAttribute('aria-checked')).toBe('true');
    expect(shown().characters).toBe(true);
    expect(shown().scenes.filter((s) => s.kind === 'cast').map((s) => s.id)).toEqual(['cast-intro', 'cast-outro']);
    // their lines are in the Words tab, to read and to change
    await openTab('words');
    expect(q('scene-cast-intro')).toBeNull();
    await click(q('chapter-open')!.querySelector('button'));
    expect(q('scene-cast-intro')!.textContent).toContain('Can you help me with my smile?');
    await act(async () => void (await new Promise((r) => setTimeout(r, 700))));
    expect(mocks.commitStudio).toHaveBeenCalledWith('c1', expect.objectContaining({ characters: true }));
    await openTab('look');
    await click(make());
    await settle();
    expect(mocks.make.mock.calls[0]![0]).toMatchObject({ characters: true });
  });

  it('your own hello: kept on this device, it is the first part of the film, its length is added, and its sound asks for an audio context even with no music', async () => {
    const row = { caseId: 'c1', blob: new Blob(['clip']), duration: 12, start: 1, end: 7, hasAudio: true, w: 720, h: 1280, at: 1 };
    mocks.loadHello.mockResolvedValue(row);
    const { c, photos } = seed();
    await render(c, photos);
    const board = shown();
    expect(board.scenes[0]!.kind).toBe('hello');
    expect(board.hello).toMatchObject({ seconds: 6 });
    expect(q('hello-attached')!.textContent).toContain('Your hello is at the start of the video (6 s).');
    await click(q('mood-none'));
    await click(make());
    await settle();
    const made = mocks.make.mock.calls[0]![0] as { hello: unknown; audio: unknown };
    expect(made.hello).toMatchObject({ start: 1, end: 7, hasAudio: true });
    expect(made.audio).not.toBeNull();
  });

  it('your own hello: removing it takes it off the film and off this device, and a case without one starts with the clinic card', async () => {
    mocks.loadHello.mockResolvedValue({ caseId: 'c1', blob: new Blob(['clip']), duration: 6, start: 0, end: 6, hasAudio: false, w: 720, h: 1280, at: 1 });
    const { c, photos } = seed();
    await render(c, photos);
    expect(shown().scenes[0]!.kind).toBe('hello');
    await click(q('hello-remove'));
    expect(mocks.dropHello).toHaveBeenCalledWith('c1');
    expect(shown().scenes[0]!.kind).toBe('intro');
    expect(q('hello-record')).not.toBeNull();
  });

  it('the length: short and the full story, with the length each makes', async () => {
    const { c, photos } = seed();
    await render(c, photos);
    const short = shown().duration;
    expect(q('length-result')!.getAttribute('data-seconds')).toBe(String(Math.round(short)));
    expect(q('length-result')!.textContent).toMatch(/^This case makes about \d+ seconds\.$/);
    await click(all('[role="radio"]').find((b) => b.textContent === 'Full story')!);
    expect(shown().length).toBe('full');
    expect(shown().duration).toBeGreaterThan(short);
    expect(shown().duration).toBeLessThanOrEqual(90);
    expect(q('length-result')!.getAttribute('data-seconds')).toBe(String(Math.round(shown().duration)));
  });

  it('the music: five moods; the chosen one is what is made, and "No music" makes a silent film with no sound engine', async () => {
    const { c, photos } = seed();
    await render(c, photos);
    expect(all('[role="radio"][data-testid^="mood-"]').map((x) => x.querySelector('span span')?.textContent ?? x.textContent)).toHaveLength(5);
    await click(q('mood-cinematic'));
    await click(make());
    await settle();
    expect(mocks.make.mock.calls[0]![0]).toMatchObject({ mood: 'cinematic', style: 'clean', length: 'short', format: 'story', brandLine: true });
    expect((mocks.make.mock.calls[0]![0] as { audio: unknown }).audio).not.toBeNull();
    await act(async () => release!(null));
    await settle();
    await click(q('cv-another'));
    await click(q('mood-none'));
    mocks.make.mockClear();
    await click(make());
    await settle();
    expect(mocks.make.mock.calls[0]![0]).toMatchObject({ mood: 'none', audio: null });
  });

  it('each mood has a five second taste: one at a time, a second tap stops it, and a sound that cannot play says so', async () => {
    mocks.synth.mockResolvedValue({ left: new Float32Array(10), right: new Float32Array(10), sampleRate: 44100, seconds: 5, bpm: 90 });
    const { c, photos } = seed();
    await render(c, photos);
    expect(q('listen-none')).toBeNull();
    expect(all('[data-testid^="listen-"]')).toHaveLength(4);
    await click(q('listen-calm'));
    await settle();
    expect(mocks.synth).toHaveBeenCalledWith({ mood: 'calm', duration: 5, cues: [] });
    expect(q('listen-calm')!.getAttribute('aria-pressed')).toBe('true');
    await click(q('listen-uplifting'));
    await settle();
    expect(q('listen-calm')!.getAttribute('aria-pressed')).toBe('false');
    expect(q('listen-uplifting')!.getAttribute('aria-pressed')).toBe('true');
    await click(q('listen-uplifting'));
    expect(q('listen-uplifting')!.getAttribute('aria-pressed')).toBe('false');
    // choosing a taste does not choose the music
    expect(q('mood-calm')!.getAttribute('aria-checked')).toBe('true');
    (window as unknown as { AudioContext: unknown }).AudioContext = undefined;
    await click(q('listen-cinematic'));
    expect(q('listen-failed')!.textContent).toContain('could not be played');
  });
});

describe('"Made with CaseCapture"', () => {
  it('is on by default; switching it off shows "+1 credit for this video" and what pays it, and makes the film without the line', async () => {
    const { c, photos } = seed();
    await render(c, photos);
    expect(q('brand-price')).toBeNull();
    expect(q('cv-clean-cost')).toBeNull();
    expect(scene('card').madeWith).toBe('Made with CaseCapture');
    await click(document.querySelector('#vs-brand-switch') as HTMLElement);
    expect(document.querySelector('#vs-brand-switch')!.getAttribute('aria-checked')).toBe('false');
    expect(q('brand-price')!.textContent).toContain('+1 credit for this video');
    expect(q('brand-price')!.textContent).toContain('You pay once for this case');
    expect(q('cv-clean-cost')!.textContent).toBe('Without the CaseCapture line: +1 credit from your plan (7 left)');
    expect(q('cv-cost')!.textContent).toContain('Your first video is free');
    expect(scene('card').madeWith).toBeNull();
    await click(make());
    await settle();
    expect(mocks.make.mock.calls[0]![0]).toMatchObject({ brandLine: false });
  });

  it('says one credit and its price when the wallet pays, and the free first video does not make it free', async () => {
    useSession.setState({ licence: licence({ quota: quota(10), wallet: { balance: 1000, pricePerCase: 500, enabled: true } }) } as never);
    const { c, photos } = seed();
    await render(c, photos);
    await click(document.querySelector('#vs-brand-switch') as HTMLElement);
    expect(q('cv-clean-cost')!.textContent).toMatch(/\+1 credit \(.*5.*\)/);
    expect(q('cv-cost')!.textContent).toContain('Your first video is free');
  });

  it('with nothing left to pay for it, says so and the video cannot be made until the line is switched back on', async () => {
    useSession.setState({ licence: licence({ quota: quota(10), wallet: { balance: 0, pricePerCase: 500, enabled: true } }) } as never);
    const { c, photos } = seed();
    await render(c, photos);
    expect(make()!.disabled).toBe(false);
    await click(document.querySelector('#vs-brand-switch') as HTMLElement);
    expect(q('brand-blocked')!.textContent).toContain('no credits left to remove the line');
    expect(q('cv-clean-cost')!.getAttribute('data-clean')).toBe('blocked');
    expect(make()!.disabled).toBe(true);
    await click(document.querySelector('#vs-brand-switch') as HTMLElement);
    expect(make()!.disabled).toBe(false);
  });

  it('is charged once when the video is made: the video first, then the line, each remembered on the case; the clean-video event follows', async () => {
    const { c, photos } = seed();
    await render(c, photos);
    await click(document.querySelector('#vs-brand-switch') as HTMLElement);
    await click(make());
    await settle();
    expect(mocks.charge).toHaveBeenCalledTimes(1);
    expect(mocks.clean).toHaveBeenCalledTimes(1);
    expect(mocks.charge.mock.invocationCallOrder[0]).toBeLessThan(mocks.clean.mock.invocationCallOrder[0]!);
    expect(mocks.commit).toHaveBeenCalledWith('c1', { chargedAt: 123 });
    expect(mocks.commitClean).toHaveBeenCalledWith('c1', { chargedAt: 456 });
    expect(mocks.make).toHaveBeenCalledTimes(1);
    await act(async () => release!(null));
    await settle();
    expect(mocks.track).toHaveBeenCalledWith('case_video_made', 'cosmetic');
    expect(mocks.track).toHaveBeenCalledWith('case_video_clean');
    expect(mocks.track).toHaveBeenCalledWith('case_video_style_clean');
  });

  it('with the line on, the line is never asked for, and the style event names the look that was made', async () => {
    const { c, photos } = seed();
    await render(c, photos);
    await click(q('style-warm'));
    await click(make());
    await settle();
    await act(async () => release!(null));
    await settle();
    expect(mocks.clean).not.toHaveBeenCalled();
    expect(mocks.commitClean).not.toHaveBeenCalled();
    expect(mocks.track).toHaveBeenCalledWith('case_video_style_warm');
    expect(mocks.track).not.toHaveBeenCalledWith('case_video_clean');
  });

  it('a case whose line was already removed and paid for says making it again is free and asks nothing', async () => {
    useSession.setState({ licence: licence({ quota: quota(10), wallet: { balance: 0, pricePerCase: 500, enabled: true } }) } as never);
    mocks.clean.mockResolvedValue({ ok: true, syncId: 's', charge: null });
    mocks.charge.mockResolvedValue({ ok: true, syncId: 's', charge: null });
    const { c, photos } = seed({ videoCharge: { chargedAt: 5 }, videoCleanCharge: { chargedAt: 6 }, videoStudio: { at: 3, brandLine: false } });
    await render(c, photos);
    expect(q('brand-paid')!.textContent).toContain('Already removed for this case');
    expect(q('cv-clean-cost')!.getAttribute('data-clean')).toBe('paid');
    expect(make()!.disabled).toBe(false);
    await click(make());
    await settle();
    expect(mocks.commit).not.toHaveBeenCalled();
    expect(mocks.commitClean).not.toHaveBeenCalled();
    expect(mocks.make).toHaveBeenCalledTimes(1);
  });

  it('on the sample case it is free: nothing is charged, nothing is counted, and the film keeps its SAMPLE mark', async () => {
    const { c, photos } = seed({ sample: { v: 1, at: 1, story: 'cosmetic' } as never });
    await render(c, photos);
    await click(document.querySelector('#vs-brand-switch') as HTMLElement);
    expect(q('brand-sample')!.textContent).toContain('Free on the sample case');
    expect(q('cv-clean-cost')!.getAttribute('data-clean')).toBe('sample');
    expect(make()!.disabled).toBe(false);
    await click(make());
    await settle();
    await act(async () => release!(null));
    await settle();
    expect(mocks.charge).not.toHaveBeenCalled();
    expect(mocks.clean).not.toHaveBeenCalled();
    expect(mocks.commit).not.toHaveBeenCalled();
    expect(mocks.track).not.toHaveBeenCalled();
    expect(mocks.make.mock.calls[0]![0]).toMatchObject({ brandLine: false });
    expect(q('cv-done')).not.toBeNull();
  });

  it('offline, the first make of the clean version needs a connection (the button waits); a paid case makes it again offline', async () => {
    online = false;
    const { c, photos } = seed({ videoCharge: { chargedAt: 5 } });
    await render(c, photos);
    expect(make()!.disabled).toBe(false);
    await click(document.querySelector('#vs-brand-switch') as HTMLElement);
    expect(make()!.disabled).toBe(true);
    expect(q('brand-price')!.textContent).toContain('needs a connection');
    await act(async () => root!.unmount());
    root = null;
    document.body.innerHTML = '';
    const paid = seed({ videoCharge: { chargedAt: 5 }, videoCleanCharge: { chargedAt: 6 }, videoStudio: { at: 3, brandLine: false } });
    await render(paid.c, paid.photos);
    expect(make()!.disabled).toBe(false);
  });

  it('a refusal to remove the line after the video was counted says so, offers the free way out, and makes nothing', async () => {
    mocks.clean.mockResolvedValue({ ok: false, why: 'no_allowance', reason: 'limit_reached' });
    const { c, photos } = seed();
    await render(c, photos);
    await click(document.querySelector('#vs-brand-switch') as HTMLElement);
    await click(make());
    await settle();
    expect(mocks.commit).toHaveBeenCalledWith('c1', { chargedAt: 123 });
    expect(q('cv-problem')!.getAttribute('data-problem')).toBe('clean_blocked');
    expect(q('cv-problem')!.textContent).toContain('The video is counted');
    expect(mocks.make).not.toHaveBeenCalled();
    // switched back on, making it again asks nothing new
    mocks.charge.mockResolvedValue({ ok: true, syncId: 's', charge: null });
    await click(document.querySelector('#vs-brand-switch') as HTMLElement);
    await click(make());
    await settle();
    expect(mocks.make).toHaveBeenCalledTimes(1);
  });
});

describe('what the video will say', () => {
  const lineIds = () => ({ finding: scene('findings').items[0]!, plan: scene('plan').items[0]! });
  const openChapter = (id: string) => click(q(`chapter-${id}`)!.querySelector('button'));

  it('lists the story as chapters, closed at first, each saying how many lines it has; the closing card has no switch', async () => {
    const { c, photos } = seed();
    await render(c, photos);
    await openTab('words');
    const ids = all('[data-testid^="chapter-"]').map((x) => x.getAttribute('data-testid')!.replace('chapter-', ''));
    // a chapter that has nothing to say in this film is not listed (the short film has no records gallery)
    expect(ids).toEqual(['open', 'problem', 'findings', 'plan', 'treatment', 'result', 'wipe', 'close']);
    expect(all('[data-testid^="chapter-"]').every((x) => x.getAttribute('data-open') === 'false')).toBe(true);
    expect(q('chapter-findings')!.textContent).toContain('Findings');
    expect(q('chapter-findings')!.textContent).toMatch(/\d+ lines/);
    await openChapter('close');
    expect(q('chapter-close')!.textContent).toContain('always part of the video');
    expect(q('chapter-close')!.querySelector('[role="switch"]')).toBeNull();
    await openChapter('findings');
    expect(q('chapter-findings')!.querySelectorAll('li').length).toBeGreaterThanOrEqual(2);
  });

  it('a line can be switched off and on again: the film loses it and gets it back', async () => {
    const { c, photos } = seed();
    await render(c, photos);
    await openTab('words');
    await openChapter('findings');
    const row = lineIds().finding;
    await click(q(`toggle-${row.id}`));
    expect(scene('findings').items[0]!.on).toBe(false);
    expect(q(`toggle-${row.id}`)!.getAttribute('aria-checked')).toBe('false');
    expect(storyboardTexts(shown())).not.toContain(row.text);
    await click(q(`toggle-${row.id}`));
    expect(scene('findings').items[0]!.on).toBe(true);
    expect(storyboardTexts(shown())).toContain(row.text);
  });

  it('a line can be rewritten in place: Save keeps it, Cancel and Escape do not, and "Your words" can put the original back', async () => {
    const { c, photos } = seed();
    await render(c, photos);
    await openTab('words');
    await openChapter('plan');
    const row = lineIds().plan;
    const original = row.text;
    await click(q(`edit-${row.id}`));
    await typeInto(q('line-input')!, 'A calm, natural result');
    await click(all('button').find((b) => b.textContent === 'Cancel')!);
    expect(scene('plan').items[0]!.text).toBe(original);
    await click(q(`edit-${row.id}`));
    await typeInto(q('line-input')!, 'A calm, natural result');
    await click(q('line-save'));
    expect(scene('plan').items[0]!.text).toBe('A calm, natural result');
    expect(q(`line-${row.id}`)!.textContent).toContain('Your words');
    await click(q(`restore-${row.id}`));
    expect(scene('plan').items[0]!.text).toBe(original);
    await click(q(`edit-${row.id}`));
    await typeInto(q('line-input')!, 'Another try');
    await act(async () => q('line-input')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    expect(q('line-input')).toBeNull();
    expect(scene('plan').items[0]!.text).toBe(original);
  });

  it('Enter saves a line, and the film keeps the dentist’s own words', async () => {
    const { c, photos } = seed();
    await render(c, photos);
    await openTab('words');
    await openChapter('findings');
    const row = lineIds().finding;
    await click(q(`edit-${row.id}`));
    await typeInto(q('line-input')!, 'Worn edges');
    await act(async () => q('line-input')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    expect(scene('findings').items[0]!.text).toBe('Worn edges');
    expect(scene('findings').items[0]!.typed).toBe(true);
  });

  it('a line that would reveal the patient is refused in plain words, and nothing changes', async () => {
    const { c, photos } = seed();
    await render(c, photos);
    await openTab('words');
    await openChapter('findings');
    const row = lineIds().finding;
    const before = shown();
    for (const bad of ['Mona loved her new smile', 'File FILE-84217 is done', 'Call 84217 for details', 'Thanks Hassan']) {
      await click(q(`edit-${row.id}`));
      await typeInto(q('line-input')!, bad);
      await click(q('line-save'));
      expect(q('line-refused')!.textContent).toContain('would show the patient');
      expect(q('line-input')).not.toBeNull();
      expect(scene('findings').items[0]!.text).toBe(row.text);
      await click(all('button').find((b) => b.textContent === 'Cancel')!);
    }
    expect(shown()).toBe(before);
    expect(storyboardTexts(shown()).join(' ')).not.toMatch(/Mona|Hassan|84217/);
    // a safe line is accepted right after
    await click(q(`edit-${row.id}`));
    await typeInto(q('line-input')!, 'Mona loved it');
    await click(q('line-save'));
    await typeInto(q('line-input')!, 'A lovely smile');
    expect(q('line-refused')).toBeNull();
    await click(q('line-save'));
    expect(scene('findings').items[0]!.text).toBe('A lovely smile');
  });

  it('a part can be hidden and shown again, and says it is hidden', async () => {
    const { c, photos } = seed();
    await render(c, photos);
    await openTab('words');
    await openChapter('plan');
    const planScene = scene('plan');
    const planDuration = shown().duration;
    await click(q(`toggle-${planScene.id}`));
    expect(scene('plan').on).toBe(false);
    expect(q(`toggle-${planScene.id}`)!.getAttribute('aria-checked')).toBe('false');
    expect(q(`scene-${planScene.id}`)!.querySelector('li')).toBeNull();
    expect(q('chapter-plan')!.textContent).toContain('Hidden');
    expect(shown().duration).toBeLessThan(planDuration);
    await click(q(`toggle-${planScene.id}`));
    expect(scene('plan').on).toBe(true);
  });

  it('"Start again" puts every line and picture back and says so', async () => {
    const { c, photos } = seed();
    await render(c, photos);
    await openTab('words');
    expect(q('words-reset')).toBeNull();
    await openChapter('findings');
    await click(q(`toggle-${lineIds().finding.id}`));
    expect(q('words-reset')!.textContent).toBe('Start again (1 changes)');
    await click(q('words-reset'));
    expect(scene('findings').items[0]!.on).toBe(true);
    expect(q('words-reset')).toBeNull();
    expect(text()).toContain('Everything is back to how the video was first planned');
  });
});
describe('the photos', () => {
  const stripOf = () => {
    const s = scene('after');
    return { s, ids: s.photos.map((p) => p.id) };
  };
  const order = (ownerId: string) => all(`[data-testid="strip-${ownerId}"] li`).map((li) => li.getAttribute('data-testid')!.replace('ph-', ''));

  it('lists a strip of photos for each chapter that shows some, with the cover and the reveal on top', async () => {
    const { c, photos } = seed();
    await render(c, photos);
    await openTab('photos');
    expect(q('studio-photos')).not.toBeNull();
    expect(q('cover')).not.toBeNull();
    expect(q('wipe-before')!.querySelectorAll('[role="radio"]').length).toBeGreaterThan(1);
    expect(q('wipe-after')!.querySelectorAll('[role="radio"]').length).toBeGreaterThan(1);
    const { s } = stripOf();
    expect(q(`strip-${s.id}`)).not.toBeNull();
    expect(order(s.id)).toEqual(s.photos.map((p) => p.id));
  });

  it('a photo is switched off and on by a tap, and the film follows', async () => {
    const { c, photos } = seed();
    await render(c, photos);
    await openTab('photos');
    const { s } = stripOf();
    const first = s.photos[0]!;
    const tile = () => q(`strip-${s.id}`)!.querySelector<HTMLElement>(`[data-photo-item="${first.id}"]`)!;
    expect(tile().getAttribute('aria-pressed')).toBe('true');
    await click(tile());
    expect(tile().getAttribute('aria-pressed')).toBe('false');
    expect(scene('after').photos[0]!.on).toBe(false);
    await click(tile());
    expect(scene('after').photos[0]!.on).toBe(true);
  });

  it('a photo is moved later and earlier from its menu (the way that needs no dragging), and the film shows them in the new order', async () => {
    const { c, photos } = seed();
    await render(c, photos);
    await openTab('photos');
    const { s } = stripOf();
    const [a, b] = s.photos.map((p) => p.id) as [string, string];
    const open = async (id: string) => {
      await act(async () => void q(`ph-menu-${id}`)!.dispatchEvent(new MouseEvent('pointerdown', { button: 0, ctrlKey: false, bubbles: true })));
      await settle(60);
    };
    await open(a);
    expect(menuItem('Move earlier')!.getAttribute('aria-disabled')).toBe('true');
    await act(async () => menuItem('Move later')!.click());
    await settle(60);
    expect(order(s.id).slice(0, 2)).toEqual([b, a]);
    expect(scene('after').photos.map((p) => p.id).slice(0, 2)).toEqual([b, a]);
    await open(a);
    await act(async () => menuItem('Move earlier')!.click());
    await settle(60);
    expect(order(s.id).slice(0, 2)).toEqual([a, b]);
  });

  it('Alt+Arrow also moves a photo for the keyboard', async () => {
    const { c, photos } = seed();
    await render(c, photos);
    await openTab('photos');
    const { s } = stripOf();
    const [a, b] = s.photos.map((p) => p.id) as [string, string];
    const tile = q(`strip-${s.id}`)!.querySelector<HTMLElement>(`[data-photo-item="${a}"]`)!;
    await act(async () => tile.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', altKey: true, bubbles: true })));
    await settle(30);
    expect(order(s.id).slice(0, 2)).toEqual([b, a]);
  });

  it('the cover is chosen from the case photos, and "No cover" takes it away', async () => {
    const { c, photos } = seed();
    await render(c, photos);
    await openTab('photos');
    expect(q('cover-none')!.getAttribute('aria-checked')).toBe('true');
    expect(scene('intro').cover?.on ?? false).toBe(false);
    await click(q('cover-p-profile'));
    expect(scene('intro').cover!.photoId).toBe('p-profile');
    expect(q('cover-p-profile')!.getAttribute('aria-checked')).toBe('true');
    await click(q('cover-none'));
    expect(scene('intro').cover).toBeNull();
  });

  it('the before and after of the reveal are chosen from the pairs the case has', async () => {
    const { c, photos } = seed();
    await render(c, photos);
    await openTab('photos');
    const pool = shown().wipePool;
    expect(scene('wipe').before.photoId).toBe(pool.before[0]);
    expect(scene('wipe').after.photoId).toBe(pool.after[0]);
    await click(q(`wipe-before-${pool.before[1]}`));
    expect(scene('wipe').before.photoId).toBe(pool.before[1]);
    await click(q(`wipe-after-${pool.after[1]}`));
    expect(scene('wipe').after.photoId).toBe(pool.after[1]);
    expect(q(`wipe-after-${pool.after[1]}`)!.getAttribute('aria-checked')).toBe('true');
    expect(q(`wipe-after-${pool.after[0]}`)!.getAttribute('aria-checked')).toBe('false');
  });
});

describe('what the studio remembers for the case', () => {
  it('saves the choices on the case a moment after they stop changing (one save, not one per tap), and never on a mere opening', async () => {
    const { c, photos } = seed();
    await render(c, photos);
    await settle(700);
    expect(mocks.commitStudio).not.toHaveBeenCalled();
    await click(q('style-bold'));
    await click(q('shape-wide'));
    await click(q('mood-uplifting'));
    expect(mocks.commitStudio).not.toHaveBeenCalled();
    await settle(750);
    expect(mocks.commitStudio).toHaveBeenCalledTimes(1);
    expect(mocks.commitStudio).toHaveBeenCalledWith('c1', expect.objectContaining({ style: 'bold', format: 'wide', mood: 'uplifting', length: 'short', brandLine: true, at: expect.any(Number) }));
  });

  it('saves at once when the studio is closed or a video is made, so nothing is lost', async () => {
    const { c, photos } = seed();
    await render(c, photos);
    await click(q('style-elegant'));
    await click(make());
    await settle();
    expect(mocks.commitStudio).toHaveBeenCalledWith('c1', expect.objectContaining({ style: 'elegant' }));
    await act(async () => release!(null));
    await settle();
    await click(q('cv-another'));
    await click(q('style-warm'));
    await act(async () => root!.unmount());
    root = null;
    expect(mocks.commitStudio).toHaveBeenLastCalledWith('c1', expect.objectContaining({ style: 'warm' }));
  });

  it('reopening shows the same studio: the look, the shape, the music, the length, the line, and the dentist’s own changes', async () => {
    const first = seed();
    await render(first.c, first.photos);
    await openTab('words');
    await click(q('chapter-findings')!.querySelector('button'));
    const row = scene('findings').items[0]!;
    await click(q(`toggle-${row.id}`));
    const remembered = { at: 99, format: 'square' as const, style: 'warm' as const, length: 'full' as const, mood: 'none' as const, brandLine: false, edits: { off: [row.id], text: { [scene('plan').items[0]!.id]: 'My plan line' } } };
    await act(async () => root!.unmount());
    root = null;
    document.body.innerHTML = '';
    mocks.show.mockClear();
    const second = seed({ videoStudio: remembered });
    await render(second.c, second.photos);
    expect([q('shape-square')!.getAttribute('aria-checked'), q('style-warm')!.getAttribute('aria-checked'), q('mood-none')!.getAttribute('aria-checked')]).toEqual(['true', 'true', 'true']);
    expect(all('[role="radio"]').find((b) => b.textContent === 'Full story')!.getAttribute('aria-checked')).toBe('true');
    expect(document.querySelector('#vs-brand-switch')!.getAttribute('aria-checked')).toBe('false');
    expect([shown().format, shown().style, shown().length]).toEqual(['square', 'warm', 'full']);
    expect(scene('findings').items[0]!.on).toBe(false);
    expect(scene('plan').items[0]!.text).toBe('My plan line');
    expect(scene('card').madeWith).toBeNull();
  });

  it('never trusts what it reads: a damaged memory is the defaults, and a saved line that would reveal the patient is not used', async () => {
    const bad = seed({ videoStudio: 'nonsense' as never });
    await render(bad.c, bad.photos);
    expect(q('style-clean')!.getAttribute('aria-checked')).toBe('true');
    await act(async () => root!.unmount());
    root = null;
    document.body.innerHTML = '';
    const planId = 'plan.0';
    const risky = seed({ videoStudio: { at: 9, edits: { text: { [planId]: 'Mona Hassan special', [`${planId}.x`]: 'ok' } } } });
    await render(risky.c, risky.photos);
    expect(storyboardTexts(shown()).join(' ')).not.toMatch(/Mona|Hassan/);
  });

  it('whatever was saved, the closing card cannot be switched off (it carries the clinic and the line)', async () => {
    const first = seed();
    await render(first.c, first.photos);
    const cardId = scene('card').id;
    await act(async () => root!.unmount());
    root = null;
    document.body.innerHTML = '';
    const second = seed({ videoStudio: { at: 9, edits: { off: [cardId] } } });
    await render(second.c, second.photos);
    expect(scene('card').on).toBe(true);
  });
});

describe('making the video', () => {
  it('asks the server to count it, keeps the answer on the case, makes the film with the choices, shows honest progress, then the player', async () => {
    const { c, photos } = seed();
    await render(c, photos);
    await click(q('style-bold'));
    await click(q('shape-square'));
    await click(make());
    await settle();
    expect(mocks.charge).toHaveBeenCalledTimes(1);
    expect(mocks.commit).toHaveBeenCalledWith('c1', { chargedAt: 123 });
    expect(mocks.make).toHaveBeenCalledTimes(1);
    const args = mocks.make.mock.calls[0]![0] as { format: string; lang: string; style: string; edits: unknown; photos: PhotoRecord[] };
    expect([args.format, args.lang, args.style]).toEqual(['square', 'en', 'bold']);
    expect(q('cv-working')).not.toBeNull();
    expect(q('cv-keep-open')!.textContent).toBe('Keep this screen open while the video is made.');
    // the choices are replaced by the progress, and the preview stands still
    expect(q('studio-look')).toBeNull();
    await act(async () => progress!({ phase: 'record', fraction: 0.55, secondsLeft: 11.2, paused: false }));
    expect(q('cv-progress-text')!.textContent).toBe('About 12 seconds left');
    expect(document.querySelector('[role="progressbar"]')!.getAttribute('aria-valuenow')).toBe('55');
    await act(async () => progress!({ phase: 'record', fraction: 0.4, secondsLeft: null, paused: true }));
    expect(q('cv-keep-open')!.textContent).toContain('Paused');
    await act(async () => release!(null));
    await settle();
    expect(q('cv-done')).not.toBeNull();
    expect(q('cv-player')!.getAttribute('src')).toBe('blob:video-1#t=2.2');
    expect(q('cv-details')!.textContent).toBe('24 s · 5 KB · Square');
    expect(q('cv-webm')).toBeNull();
    expect(mocks.track).toHaveBeenCalledWith('case_video_made', 'cosmetic');
  });

  it('hands the dentist’s own changes to the maker', async () => {
    const { c, photos } = seed();
    await render(c, photos);
    await openTab('words');
    await click(q('chapter-findings')!.querySelector('button'));
    const id = scene('findings').items[0]!.id;
    await click(q(`toggle-${id}`));
    await click(make());
    await settle();
    expect((mocks.make.mock.calls[0]![0] as { edits: { off: string[] } }).edits.off).toEqual([id]);
  });

  it('Cancel stops it and says nothing was lost; the studio is still there with every choice', async () => {
    const { c, photos } = seed();
    mocks.make.mockImplementation(
      (o: { signal: AbortSignal }) =>
        new Promise((_, reject) => {
          o.signal.addEventListener('abort', () => reject(Object.assign(new Error('x'), { code: 'cancelled' })));
        }),
    );
    await render(c, photos);
    await click(q('style-elegant'));
    await click(make());
    await settle();
    await click(q('cv-cancel'));
    await settle();
    expect(q('cv-cancelled')!.textContent).toBe('The video was cancelled. Nothing was lost.');
    expect(make()).not.toBeNull();
    expect(q('style-elegant')!.getAttribute('aria-checked')).toBe('true');
  });

  it('"Make another version" comes back to the studio with every choice kept', async () => {
    const { c, photos } = seed();
    await render(c, photos);
    await click(q('style-bold'));
    await click(make());
    await settle();
    await act(async () => release!(null));
    await settle();
    await click(q('cv-another'));
    expect(q('cv-done')).toBeNull();
    expect(make()).not.toBeNull();
    expect(q('style-bold')!.getAttribute('aria-checked')).toBe('true');
    expect(shown().style).toBe('bold');
  });

  it('a case that is already paid for asks the server nothing new', async () => {
    mocks.charge.mockResolvedValue({ ok: true, syncId: 's', charge: null });
    const { c, photos } = seed({ videoCharge: { chargedAt: 5 } });
    await render(c, photos);
    expect(q('cv-cost')!.getAttribute('data-cost')).toBe('paid');
    await click(make());
    await settle();
    expect(mocks.commit).not.toHaveBeenCalled();
    expect(mocks.make).toHaveBeenCalledTimes(1);
  });

  it('says what the video costs: free, one case from the plan, one credit, or nothing left with the recharge choice', async () => {
    const { c, photos } = seed();
    useSession.setState({ licence: licence({ videos: { free: 1, freeLeft: 0 } }) } as never);
    await render(c, photos);
    expect(q('cv-cost')!.textContent).toContain('Uses 1 credit from your plan (7 left)');
    await act(async () => root!.unmount());
    root = null;
    document.body.innerHTML = '';
    useSession.setState({ licence: licence({ videos: { free: 1, freeLeft: 0 }, quota: quota(10), wallet: { balance: 1000, pricePerCase: 500, enabled: true } }) } as never);
    seed();
    await render(c, photos);
    expect(q('cv-cost')!.textContent).toMatch(/1 credit/);
    await act(async () => root!.unmount());
    root = null;
    document.body.innerHTML = '';
    useSession.setState({ licence: licence({ videos: { free: 1, freeLeft: 0 }, quota: quota(10), wallet: { balance: 0, pricePerCase: 500, enabled: true } }) } as never);
    await render(c, photos);
    expect(q('out-of-cases')!.textContent).toContain('You have no credits left. Recharge to make this video.');
    expect(make()!.disabled).toBe(true);
  });

  it('the first make of a case needs a connection: offline it says so and the button waits', async () => {
    online = false;
    const { c, photos } = seed();
    await render(c, photos);
    expect(q('cv-offline')!.textContent).toContain('Connect to the internet');
    expect(make()!.disabled).toBe(true);
  });

  it('a face photo needs no per-case question; an older account that never made the one-time promise is asked once, and a no makes nothing', async () => {
    const { c, photos } = seed({}, [faceCat, intraCat]);
    await render(c, photos);
    await click(make());
    await settle();
    expect(document.body.querySelector('[data-testid="cv-consent-continue"]')).toBeNull();
    expect(mocks.agree).toHaveBeenCalled();
    expect(mocks.make).toHaveBeenCalledTimes(1);
    await act(async () => root!.unmount());
    root = null;
    document.body.innerHTML = '';
    mocks.make.mockClear();
    mocks.charge.mockClear();
    mocks.agree.mockResolvedValueOnce(false);
    await render(c, photos);
    await click(make());
    await settle();
    expect(mocks.make).not.toHaveBeenCalled();
    expect(mocks.charge).not.toHaveBeenCalled();
  });

  it('problems are said in plain words: offline at the count, nothing left, a server problem, a film that fails after counting, a browser that cannot record, pictures that cannot be read', async () => {
    const run = async (setup: () => void) => {
      setup();
      const f = seed();
      await render(f.c, f.photos);
      await click(make());
      await settle();
      const out = q('cv-problem') ?? q('out-of-cases');
      await act(async () => root!.unmount());
      root = null;
      document.body.innerHTML = '';
      return out;
    };
    const offline = await run(() => mocks.charge.mockResolvedValue({ ok: false, why: 'offline' }));
    expect(offline!.getAttribute('data-problem')).toBe('offline');
    const none = await run(() => mocks.charge.mockResolvedValue({ ok: false, why: 'no_allowance', reason: 'trial_exhausted' }));
    expect(none!.textContent).toContain('You have used all your free trial credits');
    const server = await run(() => mocks.charge.mockResolvedValue({ ok: false, why: 'error', code: 'x' }));
    expect(server!.textContent).toContain('Nothing was charged');
    mocks.charge.mockResolvedValue({ ok: true, syncId: 's', charge: { ok: true, chargedAt: 123 } });
    const failed = await run(() => mocks.make.mockRejectedValue(Object.assign(new Error('x'), { code: 'recorder_failed' })));
    expect(failed!.textContent).toContain('Trying again is free: this case’s video is already counted');
    const unsupported = await run(() => mocks.make.mockRejectedValue(Object.assign(new Error('x'), { code: 'unsupported' })));
    expect(unsupported!.textContent).toContain('Chrome, Edge or Safari');
    expect(unsupported!.textContent).not.toContain('Try again');
    mocks.charge.mockClear();
    const unreadable = await run(() => mocks.unreadable.mockResolvedValue([{ id: 'x' }]));
    expect(unreadable!.getAttribute('data-problem')).toBe('pictures_unreadable');
    expect(mocks.charge).not.toHaveBeenCalled();
  });

  it('a film that fails is reported for the maintainers (problem reports): the code, the engine’s own words and whether it was counted; a cancel or an unsupported browser is not', async () => {
    reportVideoFailed.mockClear();
    mocks.charge.mockResolvedValue({ ok: true, syncId: 's', charge: { ok: true, chargedAt: 123 } });
    const run = async (setup: () => void) => {
      setup();
      const f = seed();
      await render(f.c, f.photos);
      await click(make());
      await settle();
      await act(async () => root!.unmount());
      root = null;
      document.body.innerHTML = '';
    };
    await run(() => mocks.make.mockRejectedValue(Object.assign(new Error('EncodingError: no encoder'), { code: 'recorder_failed' })));
    expect(reportVideoFailed).toHaveBeenCalledTimes(1);
    expect(reportVideoFailed.mock.calls[0]![0]).toMatchObject({ code: 'failed', detail: expect.stringContaining('EncodingError'), counted: true, sample: false });
    await run(() => mocks.make.mockRejectedValue(Object.assign(new Error('x'), { code: 'picture_failed' })));
    expect(reportVideoFailed.mock.calls[1]![0]).toMatchObject({ code: 'picture_failed' });
    reportVideoFailed.mockClear();
    await run(() => mocks.make.mockRejectedValue(Object.assign(new Error('x'), { code: 'unsupported' })));
    await run(() => mocks.make.mockRejectedValue(Object.assign(new Error('x'), { code: 'cancelled' })));
    expect(reportVideoFailed).not.toHaveBeenCalled();
  });

  describe('when the film cannot be made', () => {
    const encoderError = () => Object.assign(new Error('EncodingError: x'), { code: 'recorder_failed', name: 'VideoError' });
    const warn = () => vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const fail = async () => {
      mocks.charge.mockResolvedValue({ ok: true, syncId: 's', charge: { ok: true, chargedAt: 123 } });
      const f = seed();
      await render(f.c, f.photos);
      await click(make());
      await settle();
    };

    it('says the new sentence, keeps the real reason folded away, and writes it to the console', async () => {
      const w = warn();
      mocks.make.mockRejectedValue(encoderError());
      await fail();
      const card = q('cv-problem')!;
      expect(card.textContent).toContain('could not be made this time. Trying again is free: this case’s video is already counted.');
      expect(card.textContent).toContain('Trying again uses a different way to make the video.');
      expect(q('cv-problem-detail')).toBeNull();
      expect(q('cv-problem-toggle')!.getAttribute('aria-expanded')).toBe('false');
      await click(q('cv-problem-toggle'));
      expect(q('cv-problem-toggle')!.getAttribute('aria-expanded')).toBe('true');
      expect(q('cv-problem-detail')!.textContent).toBe('EncodingError: x');
      expect(q('cv-problem-detail')!.getAttribute('dir')).toBe('ltr');
      expect(w).toHaveBeenCalledWith('[case video] failed:', 'EncodingError: x');
    });

    it('Try again uses the browser’s recorder; a second failure asks for any way again, and a made video forgets it', async () => {
      warn();
      mocks.make.mockRejectedValue(encoderError());
      await fail();
      expect((mocks.make.mock.calls[0]![0] as { path?: string }).path).toBeUndefined();
      mocks.make.mockRejectedValueOnce(Object.assign(new Error('webcodecs: a; recorder: b'), { code: 'recorder_failed' }));
      await click(all('[data-testid="cv-problem"] button').find((b) => b.textContent === 'Try again')!);
      await settle();
      expect((mocks.make.mock.calls[1]![0] as { path?: string }).path).toBe('recorder');
      await click(q('cv-problem-toggle'));
      expect(q('cv-problem-detail')!.textContent).toBe('webcodecs: a; recorder: b');
      mocks.make.mockResolvedValueOnce({ blob: new Blob(['x'.repeat(2048)], { type: 'video/mp4' }), mime: 'video/mp4', container: 'mp4', width: 1080, height: 1920, seconds: 20, bytes: 2048, music: true, format: 'story' });
      await click(all('[data-testid="cv-problem"] button').find((b) => b.textContent === 'Try again')!);
      await settle();
      expect((mocks.make.mock.calls[2]![0] as { path?: string }).path).toBeUndefined();
      expect(q('cv-done')).not.toBeNull();
    });

    it('says it in Arabic too, with the detail kept left-to-right', async () => {
      warn();
      await i18n.changeLanguage('ar');
      mocks.make.mockRejectedValue(encoderError());
      await fail();
      expect(q('cv-problem')!.textContent).toContain('تعذر صنع الفيديو هذه المرة');
      expect(q('cv-problem')!.textContent).toContain('المحاولة من جديد تستخدم طريقة مختلفة');
      await click(q('cv-problem-toggle'));
      expect(q('cv-problem-toggle')!.textContent).toBe('ما الذي حدث');
      expect(q('cv-problem-detail')!.getAttribute('dir')).toBe('ltr');
      await i18n.changeLanguage('en');
    });
  });
});

describe('the finished video', () => {
  async function done(container: 'mp4' | 'webm' = 'mp4') {
    mocks.make.mockResolvedValue({ blob: new Blob(['x'.repeat(2048)], { type: `video/${container}` }), mime: `video/${container}`, container, width: 1080, height: 1920, seconds: 20, bytes: 2048, music: true, path: 'recorder', bitrate: 7_464_960, format: 'story' });
    const { c, photos } = seed();
    await render(c, photos);
    await click(make());
    await settle();
  }

  it('offers Save, and Share where the phone has a share sheet for a file, and says what happened', async () => {
    await done();
    expect(q('cv-how-line')!.textContent).toBe('Browser recorder · 7.5 Mbps · MP4');
    expect(q('cv-share')).toBeNull();
    await click(q('cv-save'));
    expect(mocks.run).toHaveBeenCalledWith('download', expect.objectContaining({ name: expect.stringMatching(/^CaseCapture_case_video_cosmetic_\d{8}\.mp4$/) }));
    expect(q('cv-line')!.textContent).toContain('Downloaded');
    expect(mocks.track).toHaveBeenCalledWith('case_video_shared', 'cosmetic');
  });

  it('with a share sheet that takes the file, Share is the main button; a cancelled share is not counted as shared', async () => {
    mocks.canShare.value = true;
    mocks.run.mockResolvedValue({ how: 'shared' });
    await done();
    await click(q('cv-share'));
    expect(mocks.run).toHaveBeenCalledWith('share', expect.anything());
    expect(q('cv-line')!.textContent).toBe('Shared.');
    mocks.track.mockClear();
    mocks.run.mockResolvedValue({ how: 'cancelled' });
    await click(q('cv-share'));
    expect(mocks.track).not.toHaveBeenCalledWith('case_video_shared', expect.anything());
  });

  it('a WebM file comes with the plain warning, and the file name has no patient in it', async () => {
    await done('webm');
    expect(q('cv-webm')!.textContent).toContain('WhatsApp may not play it');
    await click(q('cv-save'));
    expect((mocks.run.mock.calls[0]![1] as { name: string }).name).not.toMatch(/Mona|Hassan|patient/i);
  });
});

describe('Arabic', () => {
  it('speaks Arabic from the tabs to the price, makes the film in Arabic, and keeps every control usable', async () => {
    await i18n.changeLanguage('ar');
    const { c, photos } = seed();
    await render(c, photos);
    expect(text()).toContain('استوديو فيديو الحالة');
    expect(all('[role="tab"]').map((t) => t.textContent)).toEqual(['الشكل', 'الكلمات', 'الصور']);
    expect(q('cv-cost')!.textContent).toContain('أول فيديو لك مجاني');
    expect(make()!.textContent).toBe('اصنع الفيديو');
    expect(shown().lang).toBe('ar');
    expect(shown().rtl).toBe(true);
    expect(q('style-clean')!.textContent).toContain('عيادي نظيف');
    await click(document.querySelector('#vs-brand-switch') as HTMLElement);
    expect(q('brand-price')!.textContent).toContain('+1 رصيد لهذا الفيديو');
    expect(q('cv-clean-cost')!.textContent).toContain('بدون سطر CaseCapture');
    await openTab('words');
    await click(q('chapter-findings')!.querySelector('button'));
    expect(q('chapter-findings')!.textContent).toContain('الموجودات');
    await openTab('photos');
    expect(q('studio-photos')!.textContent).toContain('الغلاف');
    await click(make());
    await settle();
    expect((mocks.make.mock.calls[0]![0] as { lang: string }).lang).toBe('ar');
    await act(async () => progress!({ phase: 'record', fraction: 0.5, secondsLeft: 12, paused: false }));
    expect(q('cv-keep-open')!.textContent).toContain('أبق هذه الشاشة مفتوحة');
    await act(async () => release!(null));
    await settle();
    expect(q('cv-done')!.textContent).toContain('فيديوك جاهز');
    await i18n.changeLanguage('en');
  });
});

describe('motion that keeps moving gently', () => {
  const css = readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../styles/index.css'), 'utf8');
  const rule = (selector: string) => css.slice(css.indexOf(selector));

  it('every animated part wears the gentle class, so "less motion" slows it down instead of stopping it', async () => {
    const { c, photos } = seed();
    await render(c, photos);
    for (const id of ['clean', 'bold', 'elegant', 'warm']) expect(q(`style-thumb-${id}`)!.className).toContain('cue-gentle');
    expect(q('studio-look')!.parentElement!.className).toContain('cue-gentle');
    expect(q('studio-look')!.parentElement!.className).toContain('vs-rise');
    await click(make());
    await settle();
    expect(q('cv-working')!.className).toContain('cue-gentle');
    await act(async () => release!(null));
    await settle();
    expect(q('cv-done')!.className).toContain('cue-gentle');
    expect(q('cv-done')!.querySelector('.vs-pop')!.className).toContain('cue-gentle');
  });

  it('the stylesheet gives every studio animation a real duration, with a smaller reach for "less motion" and no switch-off', () => {
    const studio = rule('The case video studio (features/caseVideo/studio)');
    for (const name of ['.vs-rise', '.vs-pop', '.vs-thumb']) expect(studio).toContain(`${name} {`);
    expect(studio).not.toMatch(/animation:\s*none/);
    expect(studio).not.toMatch(/animation-duration:\s*1ms/);
    expect(studio).toMatch(/--cue-d:\s*0\.26s/);
    expect(studio).toMatch(/--cue-d:\s*4\.4s/);
    expect(studio).toMatch(/html\[data-motion='gentle'\] \.vs-rise\s*\{\s*--vs-rise:\s*3px/);
    expect(studio).toMatch(/html\[data-motion='gentle'\] \.vs-thumb\s*\{\s*--vs-d:\s*4px/);
    // the shared gentle rule that gives these animations their slower duration back is still there
    expect(css).toMatch(/\.cue-gentle \*,[\s\S]*animation-duration:\s*calc\(var\(--cue-d, 2\.5s\) \* 1\.6\) !important/);
  });
});

describe('the whole story, tooth by tooth', () => {
  const useStory = () =>
    mocks.kit.mockImplementation(async (o: { c: CaseRecord; lang: 'en' | 'ar' }) => ({ input: o.lang === 'ar' ? STORY_INPUT_AR : STORY_INPUT, logo: null, isSafe: (t: string) => !leaksPatient(t, o.c.patient), lang: o.lang, sample: !!o.c.sample }));
  const openChapter = (id: string) => click(q('chapter-' + id)!.querySelector('button'));
  const radio = (label: string) => all('[role="radio"]').find((b) => b.textContent === label)!;

  it('the length has a third choice, Tooth by tooth, that makes the longest film and says how many tooth chapters it holds', async () => {
    useStory();
    const { c, photos } = seed({ videoStudio: { at: 1, length: 'short' } });
    await render(c, photos);
    expect(all('[role="radio"]').filter((b) => ['Short', 'Full story', 'Tooth by tooth'].includes(b.textContent ?? '')).map((b) => b.textContent)).toEqual(['Short', 'Full story', 'Tooth by tooth']);
    await click(radio('Tooth by tooth'));
    expect(shown().length).toBe('story');
    expect(shown().maxDuration).toBe(180);
    expect(shown().scenes.filter((s) => s.kind === 'tooth')).toHaveLength(3);
    expect(q('length-result')!.getAttribute('data-seconds')).toBe(String(Math.round(shown().duration)));
    expect(q('length-result')!.textContent).toMatch(/^This case makes about \d+ seconds\.$/);
    expect(q('length-story-note')!.textContent).toContain('3 tooth chapters are in this film.');
    // the dentist chose it himself, so the studio does not say it chose it for him
    expect(q('length-story-note')!.textContent).not.toContain('Chosen for you');
    await click(make());
    await settle();
    expect(mocks.make.mock.calls[0]![0]).toMatchObject({ length: 'story' });
  });

  it('a case that has teeth with pictures and no remembered length opens tooth by tooth, and says it chose it', async () => {
    useStory();
    const { c, photos } = seed();
    await render(c, photos);
    expect(radio('Tooth by tooth').getAttribute('aria-checked')).toBe('true');
    expect(shown().length).toBe('story');
    expect(q('length-story-note')!.textContent).toContain('Chosen for you');
    // choosing another length takes the note away
    await click(radio('Short'));
    expect(shown().length).toBe('short');
    expect(q('length-story-note')).toBeNull();
  });

  it('a length the dentist chose before is kept, and a case with no tooth chapter opens short', async () => {
    useStory();
    const { c, photos } = seed({ videoStudio: { at: 1, length: 'full' } });
    await render(c, photos);
    expect(radio('Full story').getAttribute('aria-checked')).toBe('true');
    await act(async () => root!.unmount());
    host?.remove();
    document.body.innerHTML = '';
    mocks.kit.mockImplementation(async (o: { c: CaseRecord; lang: 'en' | 'ar' }) => ({ input: EN_INPUT, logo: null, isSafe: () => true, lang: o.lang, sample: false }));
    const again = seed();
    await render(again.c, again.photos);
    expect(radio('Short').getAttribute('aria-checked')).toBe('true');
    await click(radio('Tooth by tooth'));
    expect(q('length-story-note')!.textContent).toContain('no tooth with pictures');
  });

  it('the Words tab has a chapter for the teeth: each tooth with its five lines, and one switch for the tooth and all its picture pages', async () => {
    useStory();
    const { c, photos } = seed({ videoStudio: { at: 1, length: 'story' } });
    await render(c, photos);
    await openTab('words');
    expect(q('chapter-tooth')!.textContent).toContain('Tooth by tooth');
    await openChapter('tooth');
    const block = q('scene-tooth-1')!;
    expect(block.textContent).toContain('Tooth 16');
    expect(block.textContent).toContain('Caries, deep');
    expect(block.textContent).toContain('Why: It hurts when chewing');
    expect(q('scene-tooth-1-p1')!.textContent).toContain('pictures');
    // a tooth line is edited in place
    await click(q('edit-tooth-1.problem'));
    await typeInto(q('line-input')!, 'A deep cavity under an old filling');
    await click(q('line-save'));
    expect((shown().scenes.find((s) => s.id === 'tooth-1') as Extract<Storyboard['scenes'][number], { kind: 'tooth' }>).problem.text).toBe('A deep cavity under an old filling');
    // one switch hides the tooth and the pages of its pictures
    expect(shown().scenes.find((s) => s.id === 'tooth-1-p1')!.on).toBe(true);
    await click(q('toggle-tooth-1'));
    expect(shown().scenes.find((s) => s.id === 'tooth-1')!.on).toBe(false);
    expect(shown().scenes.find((s) => s.id === 'tooth-1-p1')!.on).toBe(false);
    expect(shown().scenes.find((s) => s.id === 'tooth-1-p2')!.on).toBe(false);
    expect(shown().scenes.find((s) => s.id === 'tooth-2')!.on).toBe(true);
    expect(q('scene-tooth-1')!.getAttribute('data-on')).toBe('false');
    await click(q('toggle-tooth-1'));
    expect(shown().scenes.find((s) => s.id === 'tooth-1-p1')!.on).toBe(true);
  });

  it('a line about a tooth that would reveal the patient is refused', async () => {
    useStory();
    const { c, photos } = seed({ videoStudio: { at: 1, length: 'story' } });
    await render(c, photos);
    await openTab('words');
    await openChapter('tooth');
    await click(q('edit-tooth-1.why'));
    await typeInto(q('line-input')!, 'Why: Mona asked');
    await click(q('line-save'));
    expect(q('line-refused')).not.toBeNull();
    expect(storyboardTexts(shown()).join(' ')).not.toContain('Mona');
  });

  it('the Photos tab lists every picture of every tooth, a strip for each page, named by the tooth, and a tap takes a picture out', async () => {
    useStory();
    const { c, photos } = seed({ videoStudio: { at: 1, length: 'story' } });
    await render(c, photos);
    await openTab('photos');
    const heads = all('[data-testid^="strip-section-tooth-"] h4').map((h) => h.textContent);
    expect(heads).toEqual(['Tooth 16 · Part 1', 'Tooth 16 · Part 2', 'Teeth 24 to 26 · Part 1', 'Tooth 36 · Part 1']);
    expect(all('[data-testid="strip-tooth-1-p1"] li')).toHaveLength(4);
    expect(all('[data-testid="strip-tooth-1-p2"] li')).toHaveLength(1);
    await click(q('strip-tooth-1-p1')!.querySelector('[data-photo-item="tooth-1-p1.photo.2"]') as HTMLElement);
    const page = shown().scenes.find((s) => s.id === 'tooth-1-p1') as Extract<Storyboard['scenes'][number], { kind: 'toothPhotos' }>;
    expect(page.photos[1]!.on).toBe(false);
    expect(shown().photoIds).not.toContain('t16-before');
  });

  it('in Arabic the chapter has its Arabic name and the tooth chapters read right to left', async () => {
    useStory();
    await i18n.changeLanguage('ar');
    const { c, photos } = seed({ videoStudio: { at: 1, length: 'story' } });
    await render(c, photos);
    await openTab('words');
    expect(q('chapter-tooth')!.textContent).toContain('سنا سنا');
    await openChapter('tooth');
    expect(q('scene-tooth-1')!.textContent).toContain('السن 16');
    expect(shown().rtl).toBe(true);
  });
});
