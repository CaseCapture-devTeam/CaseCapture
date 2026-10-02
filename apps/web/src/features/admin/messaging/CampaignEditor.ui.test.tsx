import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { ApiError } from '@/features/auth/api';

const m = {
  segmentsList: vi.fn(),
  segmentsPreview: vi.fn(),
  campaignsList: vi.fn(),
  campaignsGet: vi.fn(),
  create: vi.fn(),
  patch: vi.fn(),
  activate: vi.fn(),
  pause: vi.fn(),
};
vi.mock('../api', () => ({
  adminApi: {
    messaging: {
      segments: { list: (...a: unknown[]) => m.segmentsList(...a), preview: (...a: unknown[]) => m.segmentsPreview(...a) },
      campaigns: { list: (...a: unknown[]) => m.campaignsList(...a), get: (...a: unknown[]) => m.campaignsGet(...a), create: (...a: unknown[]) => m.create(...a), patch: (...a: unknown[]) => m.patch(...a), activate: (...a: unknown[]) => m.activate(...a), pause: (...a: unknown[]) => m.pause(...a) },
    },
  },
}));

import { ToastHost } from '@/ui/overlays';
import { CampaignEditor } from './CampaignEditor';
import { CUSTOM_ID, GIFT_ENDED, PAUSED, SEGMENTS, builtinId, campaign } from './testFixtures';

let root: Root | null = null;
let host: HTMLElement | null = null;
const realMatchMedia = window.matchMedia;
const onClose = vi.fn();

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  Object.values(m).forEach((f) => f.mockReset());
  onClose.mockReset();
  m.segmentsList.mockResolvedValue(SEGMENTS);
  m.campaignsList.mockResolvedValue({ items: [], pricePerCase: 1000 });
  m.segmentsPreview.mockImplementation(async (input: { segmentId?: string }) => (input.segmentId === CUSTOM_ID ? { count: 23, sample: [] } : input.segmentId ? { count: 5, sample: [] } : { count: 120, sample: [] }));
  await i18n.changeLanguage('en');
  setWide(true);
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  window.matchMedia = realMatchMedia;
  document.body.innerHTML = '';
});

function setWide(wide: boolean) {
  window.matchMedia = ((query: string) => ({ matches: wide && query.includes('min-width'), media: query, onchange: null, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false })) as typeof window.matchMedia;
}
async function show(props: { id?: string | null; prefill?: string; owner?: boolean; lang?: string } = {}) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter>
        <CampaignEditor id={props.id ?? null} prefillSegment={props.prefill ?? ''} lang={props.lang ?? 'en'} isOwner={props.owner ?? true} onClose={onClose} />
        <ToastHost />
      </MemoryRouter>,
    ),
  );
  await settle();
}
const settle = (ms = 250) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const norm = (s: string | null | undefined) => (s ?? '').replace(/\u00a0/g, ' ');
const text = () => norm(host!.textContent);
const byId = <T extends HTMLElement>(id: string) => host!.querySelector<T>(`#${id}`)!;
const find = (label: RegExp, selector = 'button') => [...host!.querySelectorAll<HTMLElement>(selector)].find((b) => label.test(b.textContent ?? '') || label.test(b.getAttribute('aria-label') ?? ''));
async function write(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  await act(async () => {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function pick(el: HTMLSelectElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
}
const click = async (el: HTMLElement | undefined) => {
  expect(el).toBeDefined();
  await act(async () => el!.click());
};
async function fillMessage() {
  await write(byId('f-name'), 'Spring offer');
  await write(byId('f-title-en'), 'Hello doctor');
  await write(byId('f-title-ar'), 'مرحبا دكتور');
  await write(byId('f-body-en'), 'Recharge today');
  await write(byId('f-body-ar'), 'اشحن اليوم');
}
const cost = () => norm(host!.querySelector('[data-cost-line]')?.textContent);

describe('campaign form: the live preview', () => {
  it('shows the real dentist banner, with placeholders first and then what is typed, as the dentist would see it', async () => {
    await show();
    const preview = host!.querySelector('[data-campaign-preview]')!;
    expect(preview.querySelector('[data-announcement-banner]')).not.toBeNull();
    expect(preview.textContent).toContain('Your title');
    await write(byId('f-title-en'), 'Spring offer');
    await write(byId('f-body-en'), 'Recharge today');
    expect(preview.textContent).toContain('Spring offer');
    expect(preview.textContent).toContain('Recharge today');
    // dismissible: the banner has its close button; switch it off and it is gone
    expect(preview.querySelector('button[aria-label="Dismiss this message"]')).not.toBeNull();
    await click(byId('f-dismissible'));
    expect(preview.querySelector('button[aria-label="Dismiss this message"]')).toBeNull();
  });

  it('shows the Arabic version, right to left, with the Arabic text and a pop-up when asked for one', async () => {
    await show();
    await write(byId('f-title-ar'), 'عرض الربيع');
    await click(find(/Preview in Arabic/, 'button[role="radio"]'));
    const banner = host!.querySelector('[data-campaign-preview] [data-announcement-banner]')!;
    expect(banner.getAttribute('dir')).toBe('rtl');
    expect(banner.textContent).toContain('عرض الربيع');
    // pop-up
    await click(find(/^Pop-up$/, 'button[role="radio"]'));
    const preview = host!.querySelector('[data-campaign-preview]')!;
    expect(preview.querySelector('[data-announcement-banner]')).toBeNull();
    expect(preview.textContent).toContain('عرض الربيع');
    expect(preview.textContent).toContain('فهمت');
    expect(preview.querySelector('[dir="rtl"]')).not.toBeNull();
  });

  it('draws the button the dentist will see: the standard wording or the owner\'s own', async () => {
    await show();
    await pick(byId('f-cta'), 'recharge');
    expect(host!.querySelector('[data-campaign-preview]')!.textContent).toContain('Recharge');
    await write(byId('f-label-en'), 'Top up now');
    await write(byId('f-label-ar'), 'اشحن الآن');
    expect(host!.querySelector('[data-campaign-preview]')!.textContent).toContain('Top up now');
  });

  it('on a phone the preview sits inside the form (one copy), on a wide screen it sits beside it (one copy)', async () => {
    setWide(false);
    await show();
    expect(host!.querySelectorAll('[data-campaign-preview]')).toHaveLength(1);
    act(() => root?.unmount());
    host?.remove();
    setWide(true);
    await show();
    expect(host!.querySelectorAll('[data-campaign-preview]')).toHaveLength(1);
  });
});

describe('campaign form: audience', () => {
  it('says how many dentists the audience reaches now, for everyone and for a chosen segment', async () => {
    await show();
    expect(text()).toContain('This reaches 120 dentists now');
    await pick(byId('f-segment'), CUSTOM_ID);
    await settle();
    expect(text()).toContain('This reaches 23 dentists now');
    await pick(byId('f-segment'), builtinId(2));
    await settle();
    expect(text()).toContain('This reaches 5 dentists now');
  });

  it('the two groups of dentists who do not open the app are shown but cannot be chosen (they are WhatsApp lists)', async () => {
    await show();
    const options = [...byId<HTMLSelectElement>('f-segment').options];
    const quiet = options.find((o) => o.value === builtinId(5))!;
    const never = options.find((o) => o.value === builtinId(6))!;
    expect(quiet.disabled).toBe(true);
    expect(never.disabled).toBe(true);
    expect(quiet.textContent).toContain('(not in the app)');
    expect(options.find((o) => o.value === builtinId(1))!.disabled).toBe(false);
  });

  it('?segment=<Insights opportunity id> starts with that group chosen', async () => {
    await show({ prefill: 'one_credit_left' });
    expect(byId<HTMLSelectElement>('f-segment').value).toBe(builtinId(4));
    const options = [...byId<HTMLSelectElement>('f-segment').options].map((o) => o.textContent);
    expect(options[0]).toBe('Everyone');
    expect(options).toContain('One credit or less left');
    expect(options).toContain('Quiet for two weeks (not in the app)');
    expect(options).toContain('Cairo orthodontists');
  });
});

describe('campaign form: gift cost line', () => {
  async function gift() {
    await show();
    await click(find(/^Gift$/, 'button[role="radio"]'));
  }

  it('says "Up to 23 dentists × 1 case = up to EGP 230 of free cases"', async () => {
    await gift();
    await pick(byId('f-segment'), CUSTOM_ID);
    await settle();
    await write(byId('f-credits'), '1');
    await write(byId('f-cap'), '50');
    expect(cost()).toBe('Up to 23 dentists × 1 case = up to EGP 230 of free cases');
  });

  it('is limited by the cap, and counts every credit', async () => {
    await gift();
    await pick(byId('f-segment'), CUSTOM_ID);
    await settle();
    await write(byId('f-credits'), '2');
    await write(byId('f-cap'), '10');
    expect(cost()).toBe('Up to 10 dentists × 2 cases = up to EGP 200 of free cases');
  });

  it('uses the singular for one dentist or one case, and everyone when no segment is chosen', async () => {
    await gift();
    await write(byId('f-cap'), '1');
    await write(byId('f-credits'), '1');
    expect(cost()).toBe('Up to 1 dentist × 1 case = up to EGP 10 of free cases');
    await write(byId('f-cap'), '500');
    expect(cost()).toBe('Up to 120 dentists × 1 case = up to EGP 1,200 of free cases');
  });

  it('asks for credits and a limit, in plain words, before saving a gift', async () => {
    await gift();
    await fillMessage();
    await write(byId('f-credits'), '0');
    await write(byId('f-cap'), '');
    await click(find(/Save draft/));
    expect(m.create).not.toHaveBeenCalled();
    expect(text()).toContain('A gift needs at least 1 credit per dentist.');
    expect(text()).toContain('A gift needs a limit on how many dentists can get it.');
  });

  it('says so when the wallet has no price (credits switched off)', async () => {
    m.campaignsList.mockResolvedValue({ items: [], pricePerCase: 0 });
    await gift();
    expect(cost()).toContain('Turn the wallet on in Settings');
  });

  it('Arabic: the cost line reads naturally, with Arabic digits', async () => {
    await i18n.changeLanguage('ar');
    await show({ lang: 'ar' });
    await click(find(/^هدية$/, 'button[role="radio"]'));
    await pick(byId('f-segment'), CUSTOM_ID);
    await settle();
    await write(byId('f-credits'), '2');
    await write(byId('f-cap'), '10');
    expect(cost()).toContain('حتى ١٠ أطباء × حالتين = حتى');
    expect(cost()).toContain('من الحالات المجانية');
    await write(byId('f-cap'), '3');
    await write(byId('f-credits'), '1');
    expect(cost()).toContain('حتى ٣ أطباء × حالة واحدة');
    expect(text()).not.toMatch(/console\.messaging/);
  });
});

describe('campaign form: who may do what', () => {
  it('a non-owner cannot choose Gift (the choice does nothing and says why)', async () => {
    await show({ owner: false });
    await click(find(/Gift/, 'button[role="radio"]'));
    expect(byId('f-credits')).toBeNull();
    expect(find(/Gift/, 'button[role="radio"]')!.getAttribute('aria-label')).toBe('Gift (only the owner can create one)');
  });

  it('a non-owner opening an existing gift sees it locked, with a sentence about the owner', async () => {
    m.campaignsGet.mockResolvedValue({ ...GIFT_ENDED, status: 'paused' });
    await show({ id: GIFT_ENDED.id, owner: false });
    expect(text()).toContain('Only the owner can create or change a gift campaign.');
    expect(find(/Save draft/)!.hasAttribute('disabled')).toBe(true);
  });

  it('a live campaign is read-only until paused, and can be paused from the form', async () => {
    const live = campaign({ id: '11111111-0000-4000-8000-0000000000aa', name: 'Live one', status: 'active' });
    m.campaignsGet.mockResolvedValue(live);
    m.pause.mockResolvedValue({ ...live, status: 'paused' });
    await show({ id: live.id });
    expect(text()).toContain('This campaign is live, so it can’t be edited.');
    expect(byId('f-name').closest('fieldset')!.hasAttribute('disabled')).toBe(true);
    await click(find(/^Pause$/));
    await settle();
    expect(m.pause).toHaveBeenCalledWith(live.id);
    expect(text()).toContain('Paused');
  });

  it('an ended campaign cannot be edited at all', async () => {
    m.campaignsGet.mockResolvedValue({ ...PAUSED, status: 'ended' });
    await show({ id: PAUSED.id });
    expect(text()).toContain('This campaign has ended');
    expect(find(/Save draft/)!.hasAttribute('disabled')).toBe(true);
  });
});

describe('campaign form: validation and saving', () => {
  it('says what is wrong, next to the field, and sends nothing', async () => {
    await show();
    await click(find(/Save draft/));
    expect(m.create).not.toHaveBeenCalled();
    expect(text()).toContain('Enter a name (up to 80 characters).');
    expect(text()).toContain('Write a title (up to 80 characters).');
    expect(text()).toContain('Write a message (up to 600 characters).');
    expect(byId('f-name').getAttribute('aria-invalid')).toBe('true');
    expect(host!.querySelectorAll('[role="alert"]').length).toBeGreaterThan(3);
  });

  it('a link button needs an https address and both button texts', async () => {
    await show();
    await fillMessage();
    await pick(byId('f-cta'), 'link');
    await write(byId('f-url'), 'javascript:alert(1)');
    await click(find(/Save draft/));
    expect(text()).toContain('Enter a full link starting with https://');
    expect(text()).toContain('Write the button text in both languages');
    expect(m.create).not.toHaveBeenCalled();
    await write(byId('f-url'), 'http://example.com');
    expect(text()).toContain('Enter a full link starting with https://');
    await write(byId('f-url'), 'https://example.com/offer');
    await write(byId('f-label-en'), 'Open');
    await write(byId('f-label-ar'), 'افتح');
    m.create.mockResolvedValue(campaign({ id: '33333333-0000-4000-8000-000000000001' }));
    await click(find(/Save draft/));
    await settle();
    expect(m.create).toHaveBeenCalledTimes(1);
    expect(m.create.mock.calls[0]![0].content.cta).toEqual({ kind: 'link', labelEn: 'Open', labelAr: 'افتح', url: 'https://example.com/offer' });
  });

  it('start and end dates: a date is needed when "On a date" is chosen, and the end must follow the start', async () => {
    await show();
    await fillMessage();
    await click(find(/^On a date$/, 'button[role="radio"]'));
    await click(find(/^Start$/)); // (a different button: nothing happens to the dates)
    await click(find(/Save draft/));
    expect(text()).toContain('Choose a date and time.');
    const radios = [...host!.querySelectorAll<HTMLElement>('button[role="radio"]')].filter((b) => b.textContent === 'On a date');
    // the first group is the start, the second the end
    await click(radios[1]);
    await write(host!.querySelectorAll<HTMLInputElement>('input[type="datetime-local"]')[0]!, '2030-01-02T10:00');
    await write(host!.querySelectorAll<HTMLInputElement>('input[type="datetime-local"]')[1]!, '2030-01-01T10:00');
    await click(find(/Save draft/));
    expect(text()).toContain('The end must come after the start.');
  });

  it('saves a valid draft with exactly what was typed, then shows it as a saved draft', async () => {
    await show();
    await fillMessage();
    await pick(byId('f-segment'), CUSTOM_ID);
    await pick(byId('f-cta'), 'plans');
    m.create.mockResolvedValue(campaign({ id: '33333333-0000-4000-8000-000000000002', name: 'Spring offer', segment: { id: CUSTOM_ID, name: 'Cairo orthodontists', builtinId: null } }));
    await click(find(/Save draft/));
    await settle();
    expect(m.create).toHaveBeenCalledWith({
      kind: 'announcement',
      name: 'Spring offer',
      segmentId: CUSTOM_ID,
      content: { display: 'banner', titleEn: 'Hello doctor', titleAr: 'مرحبا دكتور', bodyEn: 'Recharge today', bodyAr: 'اشحن اليوم', cta: { kind: 'plans' }, dismissible: true },
      giftCredits: 0,
      maxRecipients: null,
      startsAt: null,
      endsAt: null,
    });
    expect(text()).toContain('Draft saved');
    // saving again edits the same campaign
    m.patch.mockResolvedValue(campaign({ id: '33333333-0000-4000-8000-000000000002', name: 'Spring offer v2' }));
    await write(byId('f-name'), 'Spring offer v2');
    await click(find(/Save draft/));
    await settle();
    expect(m.patch).toHaveBeenCalledTimes(1);
    expect(m.patch.mock.calls[0]![0]).toBe('33333333-0000-4000-8000-000000000002');
    expect(m.patch.mock.calls[0]![1]).not.toHaveProperty('kind');
    expect(m.create).toHaveBeenCalledTimes(1);
  });

  it('shows the server\'s own field answers next to the fields, and a general sentence', async () => {
    await show();
    await fillMessage();
    m.create.mockRejectedValue(new ApiError(422, 'validation_failed', 'x', { 'content.titleEn': 'title_invalid', segmentId: 'segment_invalid' }));
    await click(find(/Save draft/));
    await settle();
    expect(text()).toContain('Write a title (up to 80 characters).');
    expect(text()).toContain('This segment is not available.');
    expect(text()).toContain('Please check the highlighted fields.');
    m.create.mockRejectedValue(new ApiError(403, 'owner_required', 'x'));
    await click(find(/Save draft/));
    await settle();
    expect(text()).toContain('Only an owner can do this.');
  });

  it('loads an existing draft into the form and saves changes to it', async () => {
    const draft = campaign({ id: '44444444-0000-4000-8000-000000000001', name: 'My draft', content: { display: 'popup', titleEn: 'T', titleAr: 'ع', bodyEn: 'B', bodyAr: 'ن', dismissible: false } });
    m.campaignsGet.mockResolvedValue(draft);
    m.patch.mockResolvedValue(draft);
    await show({ id: draft.id });
    expect(byId<HTMLInputElement>('f-name').value).toBe('My draft');
    expect(byId<HTMLInputElement>('f-title-ar').value).toBe('ع');
    expect(byId<HTMLInputElement>('f-title-ar').getAttribute('dir')).toBe('rtl');
    expect(host!.querySelector('[data-campaign-preview]')!.textContent).toContain('T');
    await click(find(/Save draft/));
    await settle();
    expect(m.patch).toHaveBeenCalledWith(draft.id, expect.objectContaining({ name: 'My draft', giftCredits: 0 }));
  });
});

describe('campaign form: starting', () => {
  it('saves, asks "Start … now?" with who gets it, and starts it on confirm', async () => {
    await show();
    await fillMessage();
    await pick(byId('f-segment'), CUSTOM_ID);
    const saved = campaign({ id: '55555555-0000-4000-8000-000000000001', name: 'Spring offer', segment: { id: CUSTOM_ID, name: 'Cairo orthodontists', builtinId: null } });
    m.create.mockResolvedValue(saved);
    m.activate.mockResolvedValue({ ...saved, status: 'active' });
    await click(find(/^Start$/));
    await settle();
    expect(m.create).toHaveBeenCalledTimes(1);
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain('Start “Spring offer” now?');
    expect(dialog.textContent).toContain('“Cairo orthodontists”');
    expect(m.activate).not.toHaveBeenCalled();
    await click([...dialog.querySelectorAll<HTMLElement>('button')].find((b) => b.textContent === 'Start'));
    await settle();
    expect(m.activate).toHaveBeenCalledWith(saved.id);
    expect(onClose).toHaveBeenCalled();
  });

  it('does not ask (or start anything) while the form has problems', async () => {
    await show();
    await click(find(/^Start$/));
    await settle();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(m.create).not.toHaveBeenCalled();
  });

  it('a gift\'s question says the most it can cost', async () => {
    await show();
    await click(find(/^Gift$/, 'button[role="radio"]'));
    await fillMessage();
    await pick(byId('f-segment'), CUSTOM_ID);
    await settle();
    await write(byId('f-credits'), '2');
    await write(byId('f-cap'), '10');
    const saved = campaign({ id: '55555555-0000-4000-8000-000000000002', kind: 'gift', giftCredits: 2, maxRecipients: 10, segment: { id: CUSTOM_ID, name: 'Cairo orthodontists', builtinId: null } });
    m.create.mockResolvedValue(saved);
    await click(find(/^Start$/));
    await settle();
    const dialog = norm(document.querySelector('[role="dialog"]')!.textContent);
    expect(dialog).toContain('2 free credits');
    expect(dialog).toContain('up to EGP 200');
  });
});

describe('campaign form: Arabic and touch', () => {
  it('the whole form is in Arabic, with Arabic fields typed right to left', async () => {
    await i18n.changeLanguage('ar');
    await show({ lang: 'ar' });
    expect(text()).toContain('حملة جديدة');
    expect(text()).toContain('من يستلمها');
    expect(text()).toContain('الرسالة');
    expect(text()).toContain('ما يراه الطبيب');
    expect(byId('f-title-en').getAttribute('dir')).toBe('ltr');
    expect(byId('f-title-ar').getAttribute('dir')).toBe('rtl');
    expect(text()).not.toMatch(/console\.messaging/);
    await click(find(/حفظ المسودة/));
    expect(text()).toContain('اكتب عنوانًا');
  });

  it('every control is at least 44px tall on touch screens', async () => {
    await show();
    for (const el of host!.querySelectorAll('input:not([type="hidden"]):not([type="checkbox"]), select, textarea')) {
      if (el.tagName === 'TEXTAREA') continue;
      expect(el.className, el.outerHTML.slice(0, 80)).toMatch(/h-11|pointer-coarse:h-11|min-h-11/);
    }
  });
});
