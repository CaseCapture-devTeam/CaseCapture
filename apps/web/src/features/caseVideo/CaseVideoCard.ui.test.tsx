import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LicenceClaims } from '@casecapture/shared';
import i18n from '@/i18n';
import { getSpecialty, useEditor } from '@/app/stores';
import { useSession } from '@/features/auth/session';
import { makeCase, makePhoto } from '@/features/drive/fakeDrive';
import { photoCategoriesFor } from '@/features/specialties/catalog';
import type { CaseRecord, PhotoRecord } from '@/domain/types';
import { CaseVideoPanel } from './CaseVideoCard';

/** The card on the export page: states, price line, the steps of making it, Arabic. The engine and the server are replaced; what is under test is what the dentist sees and what gets asked. */

const mocks = vi.hoisted(() => ({
  charge: vi.fn(),
  commit: vi.fn(),
  make: vi.fn(),
  track: vi.fn(),
  full: vi.fn(),
  unreadable: vi.fn(),
  run: vi.fn(),
  canShare: { value: false },
}));
vi.mock('@/features/sync/onlineCharge', () => ({ ensureVideoCharged: mocks.charge }));
vi.mock('./commit', () => ({ commitVideoCharge: mocks.commit }));
vi.mock('./make', () => ({ makeVideoOfCase: mocks.make }));
vi.mock('@/features/sync/caseEvents', () => ({ trackFeature: mocks.track }));
vi.mock('@/features/drive/fullPhotos', () => ({ ensureFullPhotos: mocks.full }));
vi.mock('@/features/photos/health/probe', () => ({ unreadableOf: mocks.unreadable }));
vi.mock('@/features/photos/health/signal', () => ({ requestHealthCheck: vi.fn() }));
vi.mock('@/features/export/deliver', async (orig) => ({
  ...(await orig<typeof import('@/features/export/deliver')>()),
  detectPlatform: () => ({ os: 'desktop', browser: 'chromium', standalone: false, inApp: null, canShareFile: () => mocks.canShare.value, canShareFiles: () => false, canSavePicker: false, canPickFolder: false }),
  runAction: mocks.run,
}));
vi.setConfig({ testTimeout: 20000 });

let root: Root | null = null;
let host: HTMLElement | null = null;
let online = true;
let progress: ((p: { phase: string; fraction: number; secondsLeft: number | null; paused: boolean }) => void) | null = null;
let release: ((v: unknown) => void) | null = null;

const sp = getSpecialty('cosmetic');
const cats = photoCategoriesFor(sp);
const faceCat = cats.find((c) => c.kind === 'face')!.id;
const intraCat = cats.find((c) => c.kind === 'intra')!.id;

function seed(over: Partial<CaseRecord> = {}, photoCats: [string, string] = [intraCat, intraCat]) {
  const photos: PhotoRecord[] = [makePhoto('c1', 0, { category: photoCats[0] }), makePhoto('c1', 1, { category: photoCats[1] })];
  const c = makeCase('c1', 5000, { specialty: 'cosmetic', beforeIds: [photos[0]!.id], afterIds: [photos[1]!.id], ...over });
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
  await act(async () => root!.render(<CaseVideoPanel c={c} sp={sp} photos={photos} />));
}
const settle = (ms = 30) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const q = (id: string) => host!.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const make = () => q('cv-make') as HTMLButtonElement | null;
const text = () => host!.textContent ?? '';

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  online = true;
  vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => online);
  await i18n.changeLanguage('en');
  for (const m of [mocks.charge, mocks.commit, mocks.make, mocks.track, mocks.full, mocks.unreadable, mocks.run]) m.mockReset();
  mocks.charge.mockResolvedValue({ ok: true, syncId: 's', charge: { ok: true, chargedAt: 123, alreadyCharged: false, source: 'free_video', cycle: 1, reason: 'first' } });
  mocks.commit.mockResolvedValue(undefined);
  mocks.full.mockResolvedValue(undefined);
  mocks.unreadable.mockResolvedValue([]);
  mocks.run.mockResolvedValue({ how: 'downloaded' });
  mocks.canShare.value = false;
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
    resume = async () => undefined;
    close = async () => undefined;
  };
  useSession.setState({ licence: licence() } as never);
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  host?.remove();
  document.body.innerHTML = '';
  root = host = null;
  useEditor.setState({ c: null, photos: [] });
  vi.restoreAllMocks();
});

describe('what the card says before anything is made', () => {
  it('shows the shape (Story selected), the music switch (on), the price line and "Make the video"', async () => {
    const { c, photos } = seed();
    await render(c, photos);
    expect(text()).toContain('Case video for social media');
    expect(host!.querySelector('[role="radio"][aria-checked="true"]')?.textContent).toBe('Story');
    expect(q('cv-shape-hint')!.textContent).toContain('9:16');
    expect(host!.querySelector('#cv-music')!.getAttribute('aria-checked')).toBe('true');
    expect(q('cv-cost')!.textContent).toContain('Your first video is free');
    expect(make()!.textContent).toBe('Make the video');
    expect(make()!.disabled).toBe(false);
    expect(mocks.charge).not.toHaveBeenCalled();
  });

  it('says what the second video costs: one case from the plan, one extra case, or one credit', async () => {
    const { c, photos } = seed();
    useSession.setState({ licence: licence({ videos: { free: 1, freeLeft: 0 } }) } as never);
    await render(c, photos);
    expect(q('cv-cost')!.textContent).toContain('Uses 1 case from your plan (7 left)');
    await act(async () => root!.unmount());
    useSession.setState({ licence: licence({ videos: { free: 1, freeLeft: 0 }, quota: quota(10), wallet: { balance: 1000, pricePerCase: 500, enabled: true } }) } as never);
    await render(c, photos);
    expect(q('cv-cost')!.textContent).toMatch(/1 credit/);
  });

  it('says nothing is left, with the recharge choice, when no allowance covers it', async () => {
    const { c, photos } = seed();
    useSession.setState({ licence: licence({ videos: { free: 1, freeLeft: 0 }, quota: quota(10), wallet: { balance: 0, pricePerCase: 500, enabled: true } }) } as never);
    await render(c, photos);
    expect(q('out-of-cases')!.textContent).toContain('You have no cases left. Recharge to make this video.');
    expect(make()!.disabled).toBe(true);
  });

  it('says making it again is free once the case is paid for, and that the sample is free and marked', async () => {
    const paid = seed({ videoCharge: { chargedAt: 5 } });
    await render(paid.c, paid.photos);
    expect(q('cv-cost')!.getAttribute('data-cost')).toBe('paid');
    expect(q('cv-cost')!.textContent).toContain('already paid for');
    await act(async () => root!.unmount());
    const sample = seed({ sample: { v: 1, at: 1, story: 'cosmetic' } as never });
    await render(sample.c, sample.photos);
    expect(q('cv-cost')!.getAttribute('data-cost')).toBe('sample');
    expect(q('cv-cost')!.textContent).toContain('SAMPLE');
  });

  it('a case without a before and an after photo says what is missing and offers no button', async () => {
    const f = seed({ beforeIds: [], afterIds: [] });
    f.photos.forEach((p) => (p.category = 'unused'));
    await render(f.c, f.photos);
    expect(q('cv-missing')!.getAttribute('data-missing')).toBe('both');
    expect(q('cv-missing')!.textContent).toContain('“before” photo and an “after” photo');
    expect(make()).toBeNull();
    await act(async () => root!.unmount());
    const g = seed({ afterIds: [] });
    g.photos[1]!.category = 'unused';
    await render(g.c, g.photos);
    expect(q('cv-missing')!.getAttribute('data-missing')).toBe('after');
  });

  it('the first make of a case needs a connection: offline it says so and the button waits; a paid case makes again offline', async () => {
    online = false;
    const { c, photos } = seed();
    await render(c, photos);
    expect(q('cv-offline')!.textContent).toContain('Connect to the internet');
    expect(make()!.disabled).toBe(true);
    await act(async () => root!.unmount());
    const paid = seed({ videoCharge: { chargedAt: 5 } });
    await render(paid.c, paid.photos);
    expect(make()!.disabled).toBe(false);
  });
});

describe('making the video', () => {
  it('asks the server to count it, keeps the answer on the case, makes the story with the music, shows honest progress, then the player', async () => {
    const { c, photos } = seed();
    await render(c, photos);
    await act(async () => make()!.click());
    await settle();
    expect(mocks.charge).toHaveBeenCalledTimes(1);
    expect(mocks.commit).toHaveBeenCalledWith('c1', { chargedAt: 123 });
    expect(mocks.make).toHaveBeenCalledTimes(1);
    const args = mocks.make.mock.calls[0]![0] as { format: string; lang: string; audio: unknown; photos: PhotoRecord[] };
    expect([args.format, args.lang]).toEqual(['story', 'en']);
    expect(args.audio).not.toBeNull();
    // working: the keep-open note, a progress bar, and a Cancel button
    expect(q('cv-working')).not.toBeNull();
    expect(q('cv-keep-open')!.textContent).toBe('Keep this screen open while the video is made.');
    await act(async () => progress!({ phase: 'record', fraction: 0.55, secondsLeft: 11.2, paused: false }));
    expect(q('cv-working')!.textContent).toContain('About 12 seconds left');
    expect(host!.querySelector('[role="progressbar"]')!.getAttribute('aria-valuenow')).toBe('55');
    await act(async () => progress!({ phase: 'record', fraction: 0.4, secondsLeft: null, paused: true }));
    expect(q('cv-keep-open')!.textContent).toContain('Paused');
    await act(async () => release!(null));
    await settle();
    expect(q('cv-done')).not.toBeNull();
    expect(q('cv-player')!.getAttribute('src')).toBe('blob:video-1#t=2.2');
    expect(q('cv-details')!.textContent).toBe('24 s · 5 KB · Story');
    expect(q('cv-webm')).toBeNull();
    expect(mocks.track).toHaveBeenCalledWith('case_video_made', 'cosmetic');
  });

  it('with the music off, the film is silent (no audio context is made)', async () => {
    const { c, photos } = seed();
    await render(c, photos);
    await act(async () => host!.querySelector<HTMLButtonElement>('#cv-music')!.click());
    expect(host!.querySelector('#cv-music')!.getAttribute('aria-checked')).toBe('false');
    await act(async () => make()!.click());
    await settle();
    expect((mocks.make.mock.calls[0]![0] as { audio: unknown }).audio).toBeNull();
  });

  it('makes the square when it is chosen', async () => {
    const { c, photos } = seed();
    await render(c, photos);
    await act(async () => [...host!.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find((b) => b.textContent === 'Square')!.click());
    expect(q('cv-shape-hint')!.textContent).toContain('1:1');
    await act(async () => make()!.click());
    await settle();
    expect((mocks.make.mock.calls[0]![0] as { format: string }).format).toBe('square');
  });

  it('a case that is already paid for asks the server nothing new and writes no charge memory again', async () => {
    mocks.charge.mockResolvedValue({ ok: true, syncId: 's', charge: null });
    const { c, photos } = seed({ videoCharge: { chargedAt: 5 } });
    await render(c, photos);
    await act(async () => make()!.click());
    await settle();
    expect(mocks.commit).not.toHaveBeenCalled();
    expect(mocks.make).toHaveBeenCalledTimes(1);
  });

  it('the sample is made free: no charge is asked, nothing is counted, and no event is sent', async () => {
    const { c, photos } = seed({ sample: { v: 1, at: 1, story: 'cosmetic' } as never });
    await render(c, photos);
    await act(async () => make()!.click());
    await settle();
    await act(async () => release!(null));
    await settle();
    expect(mocks.charge).not.toHaveBeenCalled();
    expect(mocks.commit).not.toHaveBeenCalled();
    expect(mocks.track).not.toHaveBeenCalled();
    expect(q('cv-done')).not.toBeNull();
  });

  it('Cancel stops it and says nothing was lost', async () => {
    const { c, photos } = seed();
    mocks.make.mockImplementation(
      (o: { signal: AbortSignal }) =>
        new Promise((_, reject) => {
          o.signal.addEventListener('abort', () => reject(Object.assign(new Error('x'), { code: 'cancelled' })));
        }),
    );
    await render(c, photos);
    await act(async () => make()!.click());
    await settle();
    await act(async () => q('cv-cancel')!.click());
    await settle();
    expect(q('cv-cancelled')!.textContent).toBe('The video was cancelled. Nothing was lost.');
    expect(make()).not.toBeNull();
  });
});

describe('a face photo asks for the consent reminder first', () => {
  it('shows it before anything is asked or made; Cancel leaves everything as it was; Continue makes the video', async () => {
    const { c, photos } = seed({}, [faceCat, intraCat]);
    await render(c, photos);
    await act(async () => make()!.click());
    await settle();
    expect(document.body.querySelector('[role="dialog"]')!.textContent).toContain('Make sure your patient agreed before sharing their photos.');
    expect(mocks.charge).not.toHaveBeenCalled();
    await act(async () => [...document.body.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((b) => b.textContent === 'Cancel')!.click());
    await settle();
    expect(mocks.make).not.toHaveBeenCalled();
    await act(async () => make()!.click());
    await settle();
    await act(async () => document.body.querySelector<HTMLButtonElement>('[data-testid="cv-consent-continue"]')!.click());
    await settle();
    expect(mocks.make).toHaveBeenCalledTimes(1);
  });

  it('is not asked for pictures of the mouth only, nor for the sample', async () => {
    const { c, photos } = seed();
    await render(c, photos);
    await act(async () => make()!.click());
    await settle();
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    expect(mocks.make).toHaveBeenCalled();
  });
});

describe('when something goes wrong', () => {
  it('offline at the moment of counting: says so, nothing was made', async () => {
    mocks.charge.mockResolvedValue({ ok: false, why: 'offline' });
    const { c, photos } = seed();
    await render(c, photos);
    await act(async () => make()!.click());
    await settle();
    expect(q('cv-problem')!.getAttribute('data-problem')).toBe('offline');
    expect(mocks.make).not.toHaveBeenCalled();
  });

  it('no allowance (402): the "nothing is left" card with the recharge button, nothing was made', async () => {
    mocks.charge.mockResolvedValue({ ok: false, why: 'no_allowance', reason: 'trial_exhausted' });
    const { c, photos } = seed();
    await render(c, photos);
    await act(async () => make()!.click());
    await settle();
    expect(q('out-of-cases')!.textContent).toContain('You have used all your free trial cases. Recharge to make this video.');
    expect(mocks.make).not.toHaveBeenCalled();
  });

  it('a server problem says nothing was charged and offers Try again', async () => {
    mocks.charge.mockResolvedValue({ ok: false, why: 'error', code: 'x' });
    const { c, photos } = seed();
    await render(c, photos);
    await act(async () => make()!.click());
    await settle();
    expect(q('cv-problem')!.textContent).toContain('Nothing was charged');
    expect(q('cv-problem')!.textContent).toContain('Try again');
  });

  it('a film that fails after the case was counted says that trying again is free', async () => {
    mocks.make.mockRejectedValue(Object.assign(new Error('x'), { code: 'recorder_failed' }));
    const { c, photos } = seed();
    await render(c, photos);
    await act(async () => make()!.click());
    await settle();
    expect(q('cv-problem')!.getAttribute('data-problem')).toBe('failed');
    expect(q('cv-problem')!.textContent).toContain('already counted, so trying again is free');
  });

  it('a browser that cannot record says which browsers can, with no Try again', async () => {
    mocks.make.mockRejectedValue(Object.assign(new Error('x'), { code: 'unsupported' }));
    const { c, photos } = seed();
    await render(c, photos);
    await act(async () => make()!.click());
    await settle();
    expect(q('cv-problem')!.textContent).toContain('Chrome, Edge or Safari');
    expect(q('cv-problem')!.textContent).not.toContain('Try again');
  });

  it('pictures that cannot be read stop it before anything is counted', async () => {
    mocks.unreadable.mockResolvedValue([{ id: 'x' }]);
    const { c, photos } = seed();
    await render(c, photos);
    await act(async () => make()!.click());
    await settle();
    expect(q('cv-problem')!.getAttribute('data-problem')).toBe('pictures_unreadable');
    expect(mocks.charge).not.toHaveBeenCalled();
  });
});

describe('the finished video', () => {
  async function done(container: 'mp4' | 'webm' = 'mp4') {
    mocks.make.mockResolvedValue({ blob: new Blob(['x'.repeat(2048)], { type: `video/${container}` }), mime: `video/${container}`, container, width: 1080, height: 1920, seconds: 20, bytes: 2048, music: true, format: 'story' });
    const { c, photos } = seed();
    await render(c, photos);
    await act(async () => make()!.click());
    await settle();
  }

  it('offers Save, and Share where the phone has a share sheet for a file, and says what happened', async () => {
    await done();
    expect(q('cv-share')).toBeNull();
    expect(q('cv-save')).not.toBeNull();
    await act(async () => q('cv-save')!.click());
    await settle();
    expect(mocks.run).toHaveBeenCalledWith('download', expect.objectContaining({ name: expect.stringMatching(/^CaseCapture_case_video_cosmetic_\d{8}\.mp4$/) }));
    expect(q('cv-line')!.textContent).toContain('Downloaded');
    expect(mocks.track).toHaveBeenCalledWith('case_video_shared', 'cosmetic');
  });

  it('with a share sheet that takes the file, Share is the main button', async () => {
    mocks.canShare.value = true;
    mocks.run.mockResolvedValue({ how: 'shared' });
    await done();
    expect(q('cv-share')).not.toBeNull();
    await act(async () => q('cv-share')!.click());
    await settle();
    expect(mocks.run).toHaveBeenCalledWith('share', expect.anything());
    expect(q('cv-line')!.textContent).toBe('Shared.');
  });

  it('a cancelled or failed share is not counted as shared', async () => {
    mocks.canShare.value = true;
    mocks.run.mockResolvedValue({ how: 'cancelled' });
    await done();
    mocks.track.mockClear();
    await act(async () => q('cv-share')!.click());
    await settle();
    expect(mocks.track).not.toHaveBeenCalledWith('case_video_shared', expect.anything());
  });

  it('a WebM file comes with the plain warning that WhatsApp may not play it', async () => {
    await done('webm');
    expect(q('cv-webm')!.textContent).toContain('WhatsApp may not play it');
  });

  it('the file name has no patient in it: the specialty and the day', async () => {
    await done();
    await act(async () => q('cv-save')!.click());
    const file = mocks.run.mock.calls[0]![1] as { name: string };
    expect(file.name).not.toMatch(/Ali|patient/i);
  });

  it('"Make another shape" goes back to the choices', async () => {
    await done();
    await act(async () => q('cv-another')!.click());
    expect(make()).not.toBeNull();
    expect(q('cv-done')).toBeNull();
  });
});

describe('Arabic', () => {
  it('speaks Arabic, makes the film in Arabic, and keeps the controls usable', async () => {
    await i18n.changeLanguage('ar');
    const { c, photos } = seed();
    await render(c, photos);
    expect(text()).toContain('فيديو الحالة لوسائل التواصل');
    expect(q('cv-cost')!.textContent).toContain('أول فيديو لك مجاني');
    expect(make()!.textContent).toBe('اصنع الفيديو');
    await act(async () => make()!.click());
    await settle();
    expect((mocks.make.mock.calls[0]![0] as { lang: string }).lang).toBe('ar');
    await act(async () => progress!({ phase: 'record', fraction: 0.5, secondsLeft: 12, paused: false }));
    expect(q('cv-keep-open')!.textContent).toContain('أبقِ هذه الشاشة مفتوحة');
    await act(async () => release!(null));
    await settle();
    expect(q('cv-done')!.textContent).toContain('فيديوك جاهز');
    await i18n.changeLanguage('en');
  });
});
