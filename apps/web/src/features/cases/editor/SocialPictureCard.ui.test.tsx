import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { DEFAULT_SETTINGS, useEditor, useSettings } from '@/app/stores';
import { useSession } from '@/features/auth/session';
import { useContent } from '@/features/content/store';
import { releaseAll, type DeliverEnv } from '@/features/export/deliver';
import { fixtureCase } from '@/features/export/preview/fixtures';
import { photoCategoriesFor } from '@/features/specialties/catalog';
import type { SocialPicture } from '@/features/export/social/makeSocialPicture';
import type { LicenceClaims } from '@casecapture/shared';

const mocks = vi.hoisted(() => ({ make: vi.fn(), track: vi.fn(async () => undefined) }));
vi.mock('@/features/export/social/makeSocialPicture', () => ({ makeSocialPicture: mocks.make }));
vi.mock('@/features/sync/caseEvents', async (orig) => ({ ...(await orig<typeof import('@/features/sync/caseEvents')>()), trackFeature: mocks.track }));

import { SocialPictureCard } from './SocialPictureCard';

vi.setConfig({ testTimeout: 20000 });

const UA = {
  android: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36',
  desktopFirefox: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:125.0) Gecko/20100101 Firefox/125.0',
};
interface Fake {
  ua: string;
  shares?: boolean;
  share?: (d: ShareData) => Promise<void>;
  clipboard?: (t: string) => Promise<void>;
}
function fake(o: Fake): DeliverEnv {
  const nav: Record<string, unknown> = { userAgent: o.ua, maxTouchPoints: 0 };
  if (o.shares) {
    nav.canShare = (d: ShareData) => (d.files ?? []).every((f) => f.type === 'image/png');
    nav.share = o.share ?? (async () => undefined);
  }
  if (o.clipboard) nav.clipboard = { writeText: o.clipboard };
  return { navigator: nav, matchMedia: () => ({ matches: false }), document, open: vi.fn() } as never;
}

const picture = (shape: 'square' | 'story', caption = 'Smile makeover\nWhitening\n\nSmile Clinic · Dr. Sara Hassan\n\nEvery patient is different. Book an exam and we will plan yours.'): { pic: SocialPicture } => ({
  pic: {
    shape,
    name: shape === 'square' ? 'Smile_Clinic_post.png' : 'Smile_Clinic_story.png',
    mime: 'image/png',
    data: new Blob(['png'], { type: 'image/png' }),
    width: 1080,
    height: shape === 'square' ? 1080 : 1920,
    copy: { title: 'Smile makeover', subtitle: 'Whitening' },
    caption,
    texts: [],
  },
});

let root: Root | null = null;
let host: HTMLElement | null = null;
let n = 0;
let clicked: string[] = [];

type Fx = ReturnType<typeof fixtureCase>;
/** Which photos are before / after: cosmetic fixture photos: ph0 in the first (face) category, ph3 later. */
async function show(o: { env?: DeliverEnv; mutate?: (f: Fx) => void; lang?: 'en' | 'ar'; onOpenPhotos?: () => void; onDelivered?: () => void; plan?: string } = {}) {
  const f = fixtureCase('cosmetic', { lang: o.lang ?? 'en', photoCount: 6 });
  f.c.casetype = 'Smile makeover';
  f.c.beforeIds = [];
  f.c.afterIds = [];
  o.mutate?.(f);
  useEditor.setState({ c: f.c, photos: f.photos, loading: false, missing: false });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  const { SocialPictureCard: Card } = await import('./SocialPictureCard');
  await act(async () => root!.render(<Card c={f.c} sp={f.sp} photos={f.photos} env={o.env ?? fake({ ua: UA.desktopFirefox })} onOpenPhotos={o.onOpenPhotos} onDelivered={o.onDelivered} />));
  return f;
}
const settle = (ms = 40) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const $ = (id: string) => host!.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const click = async (el: Element | null | undefined) => {
  await act(async () => (el as HTMLElement).click());
  await settle();
};
const buttonWith = (text: string | RegExp, scope: ParentNode = document) =>
  [...scope.querySelectorAll('button')].find((b) => (typeof text === 'string' ? (b.textContent ?? '').includes(text) : text.test(b.textContent ?? ''))) as HTMLButtonElement | undefined;
const makePicture = async () => {
  await click(buttonWith('Make the picture'));
  const confirm = document.querySelector('[data-testid="social-consent-confirm"]');
  if (confirm) await click(confirm);
};
const faceCategory = (f: Fx) => photoCategoriesFor(f.sp).find((c) => c.kind === 'face')!.id;
const mouthCategory = (f: Fx) => photoCategoriesFor(f.sp).find((c) => c.kind === 'intra')!.id;
/** Two mouth photos as the case's pair (no face). */
const mouthPair = (f: Fx) => {
  f.photos[0].category = mouthCategory(f);
  f.photos[3].category = mouthCategory(f);
  f.c.beforeIds = [f.photos[0].id];
  f.c.afterIds = [f.photos[3].id];
};

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  n = 0;
  clicked = [];
  mocks.make.mockReset();
  mocks.make.mockImplementation(async (_c: unknown, _sp: unknown, _p: unknown, o: { shape: 'square' | 'story' }) => picture(o.shape).pic);
  mocks.track.mockClear();
  useSession.setState({ licence: null, online: true });
  useContent.setState({ doc: null });
  useSettings.setState({ ...DEFAULT_SETTINGS, loaded: true, clinic: 'Smile Clinic', logoDataUrl: null, showMadeWith: true });
  URL.createObjectURL = vi.fn(() => `blob:ui-${++n}`);
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    clicked.push(this.download);
  });
  window.matchMedia = ((query: string) => ({ matches: false, media: query, onchange: null, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false })) as typeof window.matchMedia;
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  host?.remove();
  root = host = null;
  document.body.innerHTML = '';
  releaseAll();
  vi.restoreAllMocks();
  useEditor.setState({ c: null, photos: [] });
  await i18n.changeLanguage('en');
});

describe('the card', () => {
  it('shows the title, the line, two real radio tiles (square first) and one button', async () => {
    await show({ mutate: mouthPair });
    expect(host!.textContent).toContain('Picture for social media');
    const radios = [...host!.querySelectorAll<HTMLInputElement>('input[type="radio"]')];
    expect(radios.map((r) => r.value)).toEqual(['square', 'story']);
    expect(radios[0].checked).toBe(true);
    expect(host!.textContent).toContain('Square post');
    expect(host!.textContent).toContain('1080 × 1080');
    expect(host!.textContent).toContain('Story 9:16');
    expect(host!.textContent).toContain('1080 × 1920');
    expect(radios[0].closest('fieldset')?.querySelector('legend')?.textContent).toBe('Shape of the picture');
    expect(buttonWith('Make the picture')).toBeTruthy();
    // a live miniature of the picture in each tile (the real photos), hidden from screen readers
    expect(host!.querySelectorAll('fieldset [aria-hidden="true"] img').length).toBeGreaterThanOrEqual(4);
    expect(host!.textContent).not.toContain('—');
  });

  it('makes the square post from the case pair after consent, with the dentist\'s branding and the Made-with line', async () => {
    const f = await show({ mutate: mouthPair });
    await makePicture();
    expect(mocks.make).toHaveBeenCalledTimes(1);
    const [, , , o] = mocks.make.mock.calls[0];
    expect(o).toMatchObject({ shape: 'square', beforeId: f.photos[0].id, afterId: f.photos[3].id, brand: { clinic: 'Smile Clinic' } });
    expect(o.madeWith.line).toBe('Made with CaseCapture'); // no licence = trial rules: always on
    expect($('social-image')).toBeTruthy();
    expect(host!.textContent).toContain('Your picture is ready.');
    expect(mocks.track).toHaveBeenCalledWith('social_picture', f.c.specialty);
  });

  it('the story tile makes a story', async () => {
    await show({ mutate: mouthPair });
    await click(host!.querySelector('input[value="story"]'));
    await makePicture();
    expect(mocks.make.mock.calls[0][3]).toMatchObject({ shape: 'story' });
    expect(($('social-image') as HTMLImageElement).style.aspectRatio).toBe('1080 / 1920');
  });

  it('Made-with rule: always on the trial, the dentist\'s own switch on a paid plan', async () => {
    const licence = (plan: string) => useSession.setState({ licence: { plan: { id: plan, name: plan, billing: null }, features: { formats: ['pptx'], watermark: false, branding: true, driveBackup: false, templates: true } } as unknown as LicenceClaims });
    licence('trial');
    useSettings.setState({ showMadeWith: false });
    await show({ mutate: mouthPair });
    await makePicture();
    expect(mocks.make.mock.calls[0][3].madeWith).not.toBeNull();
    await act(async () => root!.unmount());
    host!.remove();
    mocks.make.mockClear();
    licence('pro');
    await show({ mutate: mouthPair });
    await makePicture();
    expect(mocks.make.mock.calls[0][3].madeWith).toBeNull();
    await act(async () => root!.unmount());
    host!.remove();
    mocks.make.mockClear();
    useSettings.setState({ showMadeWith: true });
    await show({ mutate: mouthPair });
    await makePicture();
    expect(mocks.make.mock.calls[0][3].madeWith).not.toBeNull();
  });

  it('a plan without branding gets no clinic name or logo on the picture', async () => {
    useSession.setState({ licence: { plan: { id: 'free', name: 'free', billing: null }, features: { formats: ['pptx'], watermark: false, branding: false, driveBackup: false, templates: true } } as unknown as LicenceClaims });
    await show({ mutate: mouthPair });
    await makePicture();
    expect(mocks.make.mock.calls[0][3].brand).toBeUndefined();
  });

  it('a failure is said calmly and the button works again', async () => {
    mocks.make.mockRejectedValueOnce(new Error('boom'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await show({ mutate: mouthPair });
    await makePicture();
    expect($('social-failed')?.textContent).toBe('The picture could not be made. Please try again.');
    expect(buttonWith('Make the picture')!.disabled).toBe(false);
    await makePicture();
    expect($('social-image')).toBeTruthy();
    expect($('social-failed')).toBeNull();
  });

  it('changing the shape after a picture was made takes the old picture away (nothing stale is shared)', async () => {
    await show({ mutate: mouthPair });
    await makePicture();
    expect($('social-image')).toBeTruthy();
    await click(host!.querySelector('input[value="story"]'));
    expect($('social-image')).toBeNull();
  });
});

describe('which photos', () => {
  it('without a pair the dentist chooses a before and an after photo with the photo picker', async () => {
    const f = await show({
      mutate: (x) => {
        x.photos.forEach((p) => (p.category = mouthCategory(x)));
        x.c.beforeIds = [];
        x.c.afterIds = [];
        x.c.heroId = null;
      },
    });
    // there is no final-result photo, so the case has no "after": one place is empty
    expect($('social-need')?.textContent).toMatch(/Choose a before photo and an after photo/);
    expect(buttonWith('Make the picture')!.disabled).toBe(true);
    const slots = [...$('social-slots')!.querySelectorAll('button')];
    expect(slots.length).toBe(2);
    await click(slots[1]);
    const picker = document.querySelector('[role="dialog"]')!;
    expect(picker.textContent).toContain('Choose the after photo');
    await click(picker.querySelector(`button[title="${f.photos[4].name}"]`));
    await click(slots[0]);
    await click(document.querySelector(`[role="dialog"] button[title="${f.photos[1].name}"]`));
    expect(buttonWith('Make the picture')!.disabled).toBe(false);
    await makePicture();
    expect(mocks.make.mock.calls[0][3]).toMatchObject({ beforeId: f.photos[1].id, afterId: f.photos[4].id });
  });

  it('the same photo twice is not accepted', async () => {
    const f = await show({ mutate: mouthPair });
    const slots = [...$('social-slots')!.querySelectorAll('button')];
    await click(slots[1]);
    await click(document.querySelector(`[role="dialog"] button[title="${f.photos[0].name}"]`));
    expect($('social-need')?.textContent).toBe('Choose two different photos.');
    expect(buttonWith('Make the picture')!.disabled).toBe(true);
  });

  it('fewer than two photos: it says what is needed and links to Photos; no make button', async () => {
    const onOpenPhotos = vi.fn();
    await show({
      onOpenPhotos,
      mutate: (x) => {
        x.photos.length = 1;
        x.c.beforeIds = [];
        x.c.afterIds = [];
      },
    });
    expect($('social-need')?.textContent).toContain('add a before photo and an after photo to the case');
    expect(buttonWith('Make the picture')).toBeUndefined();
    await click(buttonWith('Open Photos'));
    expect(onOpenPhotos).toHaveBeenCalledTimes(1);
  });

  it('photos in "Don\'t use" do not count', async () => {
    await show({
      mutate: (x) => {
        x.photos.forEach((p) => (p.category = 'unused'));
        x.c.beforeIds = [];
        x.c.afterIds = [];
      },
    });
    expect($('social-need')?.textContent).toContain('add a before photo and an after photo');
  });
});

describe('the consent reminder for a face', () => {
  const withFace = (x: Fx) => {
    x.photos[0].category = faceCategory(x);
    x.photos[3].category = mouthCategory(x);
    x.c.beforeIds = [x.photos[0].id];
    x.c.afterIds = [x.photos[3].id];
  };
  it('comes BEFORE the picture is made; cancelling makes nothing', async () => {
    await show({ mutate: withFace });
    expect(host!.textContent).toContain('Shows a patient’s face? We remind you about consent before it is made.');
    await click(buttonWith('Make the picture'));
    expect(mocks.make).not.toHaveBeenCalled();
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain('Before you share');
    expect(dialog.textContent).toContain('Make sure your patient agreed before sharing their photos.');
    await click(buttonWith('Cancel', dialog));
    expect(mocks.make).not.toHaveBeenCalled();
    expect($('social-image')).toBeNull();
  });
  it('"My patient agreed" makes the picture', async () => {
    await show({ mutate: withFace });
    await click(buttonWith('Make the picture'));
    await click(buttonWith('My patient agreed', document.querySelector('[role="dialog"]')!));
    expect(mocks.make).toHaveBeenCalledTimes(1);
    expect($('social-image')).toBeTruthy();
  });
  it('either photo being a face is enough (the after photo too)', async () => {
    await show({
      mutate: (x) => {
        x.photos[0].category = mouthCategory(x);
        x.photos[3].category = faceCategory(x);
        x.c.beforeIds = [x.photos[0].id];
        x.c.afterIds = [x.photos[3].id];
      },
    });
    await click(buttonWith('Make the picture'));
    expect(document.querySelector('[role="dialog"]')).toBeTruthy();
    expect(mocks.make).not.toHaveBeenCalled();
  });
  it('two mouth photos also need confirmation before they can be made', async () => {
    await show({ mutate: mouthPair });
    await click(buttonWith('Make the picture'));
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain('Make sure your patient agreed before sharing their photos.');
    await click(buttonWith('Cancel', dialog));
    expect(mocks.make).not.toHaveBeenCalled();
    await click(buttonWith('Make the picture'));
    await click(buttonWith('My patient agreed', document.querySelector('[role="dialog"]')!));
    expect(mocks.make).toHaveBeenCalledTimes(1);
  });
});

describe('save and share', () => {
  it('a phone that can share the file: Share (the system sheet with the picture) and Save', async () => {
    const shared: ShareData[] = [];
    const onDelivered = vi.fn();
    await show({ mutate: mouthPair, onDelivered, env: fake({ ua: UA.android, shares: true, share: async (d) => void shared.push(d) }) });
    await makePicture();
    await click($('social-share'));
    expect(shared).toHaveLength(1);
    expect(shared[0].files?.[0]?.name).toBe('Smile_Clinic_post.png');
    expect(shared[0].files?.[0]?.type).toBe('image/png');
    expect($('social-line')?.textContent).toBe('Shared.');
    expect(onDelivered).toHaveBeenCalledTimes(1);
    expect($('social-save')).toBeTruthy();
  });
  it('a cancelled share sheet is not counted', async () => {
    const onDelivered = vi.fn();
    await show({ mutate: mouthPair, onDelivered, env: fake({ ua: UA.android, shares: true, share: async () => Promise.reject(Object.assign(new Error('x'), { name: 'AbortError' })) }) });
    await makePicture();
    await click($('social-share'));
    expect(onDelivered).not.toHaveBeenCalled();
    expect($('social-line')?.textContent).toContain('Cancelled');
  });
  it('a device that cannot share files: only Save, which downloads the picture', async () => {
    const onDelivered = vi.fn();
    await show({ mutate: mouthPair, onDelivered, env: fake({ ua: UA.desktopFirefox }) });
    await makePicture();
    expect($('social-share')).toBeNull();
    await click($('social-save'));
    expect(clicked).toEqual(['Smile_Clinic_post.png']);
    expect(onDelivered).toHaveBeenCalledTimes(1);
  });
  it('the story is saved under its own name', async () => {
    await show({ mutate: mouthPair });
    await click(host!.querySelector('input[value="story"]'));
    await makePicture();
    await click($('social-save'));
    expect(clicked).toEqual(['Smile_Clinic_story.png']);
  });
});

describe('the caption', () => {
  it('is ready, can be edited, and is copied as it stands', async () => {
    const copied: string[] = [];
    await show({ mutate: mouthPair, env: fake({ ua: UA.desktopFirefox, clipboard: async (t) => void copied.push(t) }) });
    await makePicture();
    const box = $('social-caption') as HTMLTextAreaElement;
    expect(box.value).toContain('Smile makeover');
    expect(box.value).not.toMatch(/Jane|Patient|F-1/);
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
      set.call(box, 'My own words');
      box.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click($('social-copy'));
    expect(copied).toEqual(['My own words']);
    expect($('social-line')?.textContent).toBe('Caption copied.');
  });
  it('says so when the copy did not work', async () => {
    await show({ mutate: mouthPair, env: fake({ ua: UA.desktopFirefox, clipboard: async () => Promise.reject(new Error('no')) }) });
    document.execCommand = vi.fn(() => false);
    await makePicture();
    await click($('social-copy'));
    expect($('social-line')?.textContent).toContain('could not be copied');
  });
});

describe('Arabic', () => {
  it('right to left, Arabic words, no leftover English on the card', async () => {
    await i18n.changeLanguage('ar');
    await show({ mutate: mouthPair, lang: 'ar' });
    const t = host!.textContent ?? '';
    expect(t).toContain('صورة للتواصل الاجتماعي');
    expect(t).toContain('منشور مربع');
    expect(t).toContain('ستوري 9:16');
    expect(buttonWith('إنشاء الصورة')).toBeTruthy();
    expect(t).not.toContain('Picture for social media');
    expect(t).not.toContain('—');
    await click(buttonWith('إنشاء الصورة'));
    const confirm = document.querySelector('[data-testid="social-consent-confirm"]');
    if (confirm) await click(confirm);
    expect(mocks.make.mock.calls[0][3].madeWith.line).toContain('CaseCapture');
    expect(mocks.make.mock.calls[0][3].madeWith.line).not.toBe('Made with CaseCapture'); // the Arabic line
    expect(host!.textContent).toContain('صورتك جاهزة.');
  });
});

describe('exports of the component', () => {
  it('is a real component', () => {
    expect(typeof SocialPictureCard).toBe('function');
  });
});
