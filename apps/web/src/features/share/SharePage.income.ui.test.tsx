import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { useSession } from '@/features/auth/session';

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  pdf: vi.fn(),
  askKey: vi.fn(),
  ask: vi.fn(),
  visit: vi.fn(),
  beacon: vi.fn(),
  importKey: vi.fn(),
  decrypt: vi.fn(),
  decryptBytes: vi.fn(),
  unwrap: vi.fn(),
  lock: vi.fn(),
}));
vi.mock('./api', async (orig) => ({
  ...(await orig<typeof import('./api')>()),
  fetchPublicShare: mocks.fetch,
  fetchPublicSharePdf: mocks.pdf,
  fetchShareAskKey: mocks.askKey,
  postShareAsk: mocks.ask,
  postShareVisit: mocks.visit,
  sendShareBeacon: mocks.beacon,
}));
vi.mock('./crypto', async (orig) => ({ ...(await orig<typeof import('./crypto')>()), hasWebCrypto: () => true, importKey: mocks.importKey, decryptHtml: mocks.decrypt, decryptBytes: mocks.decryptBytes }));
vi.mock('./pwLock', () => ({ unwrapKeyWithPassword: mocks.unwrap, wrapKeyWithPassword: vi.fn() }));
vi.mock('./leads', async (orig) => ({ ...(await orig<typeof import('./leads')>()), lockQuestion: mocks.lock }));
vi.mock('@/features/team/device', () => ({ boxBytesFor: vi.fn() }));

import SharePage from './SharePage';
import { clinicMetas, doctorMeta } from './visit';

vi.setConfig({ testTimeout: 20000 });

const ID = 'AbCdEfGhIjKlMnOp';
const KEY = 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
const PW_BOX = `v1.310000.${'a'.repeat(22)}.${'b'.repeat(86)}`;
const LOGO = 'data:image/png;base64,iVBORw0KGgo=';
const pageWith = (metas: string) => `<!doctype html><html><head><meta charset="utf-8">${metas}</head><body><h1>Case</h1></body></html>`;
const CLINIC = pageWith(doctorMeta('Sara Hassan') + doctorMeta('سارة حسن', 'ar') + clinicMetas({ name: 'Noor Dental', logo: LOGO, primary: '#0f5c4d', accent: '#f2c14e', specialty: 'Orthodontics', specialtyAr: 'تقويم الأسنان', city: 'Cairo', pro: true, ask: true }));

let root: Root | null = null;
let host: HTMLElement | null = null;

async function render(path: string) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/s/:id" element={<SharePage />} />
          <Route path="/dr/:handle/:slug" element={<SharePage />} />
        </Routes>
      </MemoryRouter>,
    ),
  );
  await settle();
}
const settle = (ms = 30) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const q = (sel: string) => document.body.querySelector<HTMLElement>(sel);
const text = () => document.body.textContent ?? '';
const click = (el: Element | null | undefined) => act(async () => void (el as HTMLElement).click());
const view = () => q('[data-share-view]')!.getAttribute('data-share-view');
const setValue = async (el: HTMLInputElement | HTMLTextAreaElement, value: string) => {
  await act(async () => {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
};

/** What the server's headers say about the link. */
const serves = (info: { id?: string; pwBox?: string; hasPdf?: boolean }) =>
  mocks.fetch.mockImplementation(async (_ref: unknown, _p: unknown, onInfo?: (i: unknown) => void) => {
    onInfo?.({ id: info.id ?? ID, pwBox: info.pwBox ?? null, hasPdf: info.hasPdf ?? false });
    return new Uint8Array([1, 2, 3]);
  });

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  sessionStorage.clear();
  Object.values(mocks).forEach((m) => m.mockReset());
  serves({});
  mocks.importKey.mockImplementation(async () => ({}) as CryptoKey);
  mocks.decrypt.mockImplementation(async () => pageWith(''));
  mocks.decryptBytes.mockImplementation(async () => new Uint8Array([37, 80, 68, 70]));
  mocks.askKey.mockImplementation(async () => null);
  mocks.pdf.mockImplementation(async () => new Uint8Array([7, 7]));
  mocks.ask.mockImplementation(async () => 'sent');
  mocks.lock.mockImplementation(async () => `${'A'.repeat(342)}.${'B'.repeat(60)}`);
  useSession.setState({ status: 'signedOut', licence: null });
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  host?.remove();
  root = host = null;
  document.body.innerHTML = '';
  sessionStorage.clear();
  await i18n.changeLanguage('en');
});

describe('a Pro clinic link', () => {
  it('opens under the product bar, with the dentist\'s identity card added to it: logo, name, clinic, specialty, city and the Pro chip; no booking button', async () => {
    mocks.decrypt.mockImplementation(async () => CLINIC);
    await render(`/s/${ID}#${KEY}`);
    expect(view()).toBe('ready');
    const bar = q('header[data-share-bar]')!;
    // the sign-up bar of the product is still all there: it is the growth loop and never goes away
    expect(bar.className).toContain('backdrop-blur');
    expect(bar.querySelector('a[data-share-cta]')!.getAttribute('href')).toBe(`/register?src=share&sh=${ID}`);
    expect(bar.querySelector('a[data-share-how]')!.getAttribute('href')).toBe('/how-it-works');
    expect(q('a[data-share-cta]')).not.toBeNull();
    expect(bar.querySelector('svg')).not.toBeNull(); // the CaseCapture logo
    // the card sits in the banner's slot of that bar
    expect(bar.querySelector('[data-share-banner]')).toBeNull();
    const slot = bar.querySelector('[data-share-clinic-slot]')!;
    expect(slot.querySelector('[data-share-clinic-name]')!.textContent).toBe('Dr. Sara Hassan');
    expect(slot.querySelector('[data-share-clinic-sub]')!.textContent).toBe('Noor Dental · Orthodontics · Cairo');
    expect((slot.querySelector('[data-share-clinic-logo]') as HTMLImageElement).src).toBe(LOGO);
    // the small Pro chip: a membership mark, never "verified"
    const chip = slot.querySelector('[data-share-pro]')!;
    expect(chip.textContent).toContain('Pro');
    expect(chip.getAttribute('title')).toBe('CaseCapture Pro member');
    expect(chip.textContent).toContain('CaseCapture Pro member');
    expect(chip.textContent?.toLowerCase()).not.toContain('verified');
    // a shared case goes from dentist to dentist: no booking, no WhatsApp chat, no duplicate "Made with"
    expect(q('[data-share-book]')).toBeNull();
    expect(q('a[href*="wa.me"]')).toBeNull();
    expect(q('[data-share-clinic-bar]')).toBeNull();
    expect(q('[data-share-made-with]')).toBeNull();
  });

  it('English even when this browser once chose Arabic: the card shows the English specialty and the chip says it in English', async () => {
    localStorage.setItem('cc.linkLang', 'ar'); // an old saved choice: no longer applies to the shared case
    mocks.decrypt.mockImplementation(async () => CLINIC);
    await render(`/s/${ID}#${KEY}`);
    expect(q('[data-share-clinic-sub]')!.textContent).toContain('Orthodontics');
    expect(q('[data-share-pro]')!.getAttribute('title')).toBe('CaseCapture Pro member');
  });

  it('an old page built only in Arabic: the card shows the Arabic specialty and the chip says it in Arabic', async () => {
    mocks.decrypt.mockImplementation(async () => CLINIC.replace('<html', '<html lang="ar" dir="rtl"'));
    await render(`/s/${ID}#${KEY}`);
    expect(q('[data-share-clinic-sub]')!.textContent).toContain('تقويم الأسنان');
    expect(q('[data-share-pro]')!.getAttribute('title')).toBe('عضو CaseCapture Pro');
  });

  it('on a phone the card is ONE line of the bar (logo with a Pro badge, the name); a tap opens the whole card; no second row; the case page keeps no top row of its own', async () => {
    mocks.decrypt.mockImplementation(async () => CLINIC);
    await render(`/s/${ID}#${KEY}`);
    expect(q('[data-share-clinic-row]')).toBeNull(); // the old slim second row is gone
    const phone = q('[data-share-clinic-slot-phone]')!;
    expect(phone.className).toContain('md:hidden');
    const trigger = phone.querySelector<HTMLButtonElement>('[data-share-clinic-phone]')!;
    expect(trigger.querySelector('[data-share-clinic-name]')!.textContent).toBe('Dr. Sara Hassan');
    expect(trigger.className).toContain('h-11'); // a 44 px tap target
    expect(trigger.querySelector('[data-share-pro-badge]')).not.toBeNull(); // the Pro mark rides on the logo's corner
    expect(trigger.textContent).toContain('CaseCapture Pro member'); // for a screen reader
    // the frame: the case page's own top row (clinic and "Presented by") is taken away, and the sections need room for the bar only
    const srcdoc = q('iframe')!.getAttribute('srcdoc')!;
    expect(srcdoc).toContain('.topbar{display:none!important}');
    expect(srcdoc).not.toContain(`${56 + 40}px + env(safe-area-inset-top`);
    // a tap opens the card in a small pop-up: name, clinic, specialty, city, the Pro chip
    await click(trigger);
    const pop = document.querySelector('[data-share-clinic-pop]')!;
    expect(pop).not.toBeNull();
    expect(pop.querySelector('[data-share-clinic-name]')!.textContent).toBe('Dr. Sara Hassan');
    expect(pop.querySelector('[data-share-clinic-sub]')!.textContent).toBe('Noor Dental · Orthodontics · Cairo');
    expect(pop.querySelector('[data-share-pro]')).not.toBeNull();
    // the bar steps aside while a picture is open
    const bar = q('header[data-share-bar]')!;
    const f = q('iframe') as HTMLIFrameElement;
    const say = (data: unknown) => act(() => void window.dispatchEvent(new MessageEvent('message', { data, source: f.contentWindow as MessageEventSource })));
    say({ t: 'cc-lb', on: true });
    expect(bar.hasAttribute('data-hidden')).toBe(true);
    expect(bar.className).toContain('pointer-events-none');
    say({ t: 'cc-lb', on: false });
    expect(bar.hasAttribute('data-hidden')).toBe(false);
  });

  it('the bar is ONE 56 px row: the card never grows a second row, the small mark gives way under 380 px, and up to 1024 px the mark stands in for the long name', async () => {
    mocks.decrypt.mockImplementation(async () => CLINIC);
    await render(`/s/${ID}#${KEY}`);
    const bar = q('header[data-share-bar]')!;
    expect((bar.firstElementChild as HTMLElement).className).toContain('h-14');
    const marks = Array.from(bar.querySelectorAll('svg[aria-label="CaseCapture"]'));
    expect(marks.map((m) => m.getAttribute('class')).join(' ')).toContain('max-[379px]:hidden');
    expect(marks.map((m) => m.getAttribute('class')).join(' ')).toContain('max-lg:hidden');
  });

  it('a link whose clinic is called what the dentist is called does not write the name twice: the second line is only the specialty and the city', async () => {
    mocks.decrypt.mockImplementation(async () => pageWith(doctorMeta('Sara Hassan') + clinicMetas({ name: 'Sara Hassan', specialty: 'Orthodontics', city: 'Cairo', pro: true })));
    await render(`/s/${ID}#${KEY}`);
    const slot = q('[data-share-clinic-slot]')!;
    expect(slot.querySelector('[data-share-clinic-name]')!.textContent).toBe('Dr. Sara Hassan');
    expect(slot.querySelector('[data-share-clinic-sub]')!.textContent).toBe('Orthodontics · Cairo');
  });

  it('the taps still count: Create your free account reports "signup" and goes to the sign-up page of this link', async () => {
    mocks.decrypt.mockImplementation(async () => CLINIC);
    await render(`/s/${ID}#${KEY}`);
    const cta = q('a[data-share-cta]') as HTMLAnchorElement;
    await click(cta);
    expect(JSON.stringify(mocks.beacon.mock.calls)).toContain('signup');
  });

  it('a Basic page (no clinic tags) keeps the plain bar: no identity card, no row, no chip', async () => {
    await render(`/s/${ID}#${KEY}`);
    expect(q('[data-share-clinic-slot]')).toBeNull();
    expect(q('[data-share-clinic-slot-phone]')).toBeNull();
    expect(q('[data-share-pro]')).toBeNull();
    expect(q('[data-share-banner]')).not.toBeNull();
    expect(q('a[data-share-cta]')).not.toBeNull();
    expect(q('iframe')!.getAttribute('srcdoc')).not.toContain('.topbar{display:none!important}'); // a link with no card keeps the case page's own top row
  });

  it('a card with only a name: no second line, no chip when the page has no Pro tag', async () => {
    mocks.decrypt.mockImplementation(async () => pageWith(clinicMetas({ name: 'Noor Dental' })));
    await render(`/s/${ID}#${KEY}`);
    expect(q('[data-share-clinic-name]')!.textContent).toBe('Noor Dental');
    expect(q('[data-share-clinic-sub]')).toBeNull();
    expect(q('[data-share-pro]')).toBeNull();
    expect(q('a[data-share-cta]')).not.toBeNull();
  });

  it('the card, the city and the name are in no request: only the id and the usual taps go to the server', async () => {
    mocks.decrypt.mockImplementation(async () => CLINIC);
    await render(`/s/${ID}#${KEY}`);
    const sent = JSON.stringify([mocks.visit.mock.calls, mocks.beacon.mock.calls]);
    for (const secret of ['Noor', 'Cairo', 'Sara', LOGO, KEY]) expect(sent).not.toContain(secret);
  });
});

describe('the readable address', () => {
  it('/dr/<handle>/<name> opens the same page; the link id comes from the answer and is what the visit and the beacons use', async () => {
    serves({ id: 'REALIDREALIDREAL' });
    await render(`/dr/yousef/class-ii-case#${KEY}`);
    expect(view()).toBe('ready');
    expect(mocks.fetch).toHaveBeenCalledWith({ handle: 'yousef', slug: 'class-ii-case' }, expect.any(Function), expect.any(Function));
    expect(mocks.visit.mock.calls[0]![0]).toBe('REALIDREALIDREAL');
  });

  it('a name that is not a name is "no longer shared" without asking the server', async () => {
    await render(`/dr/yousef/Bad_Name#${KEY}`);
    expect(view()).toBe('gone');
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it('a dead link says so', async () => {
    mocks.fetch.mockResolvedValue('gone');
    await render(`/dr/yousef/class-ii-case#${KEY}`);
    expect(view()).toBe('gone');
  });
});

describe('a link with a password', () => {
  beforeEach(() => serves({ pwBox: PW_BOX }));

  it('without the key part the page is fetched and the password is asked; the wrong one says so, the right one opens the case', async () => {
    mocks.unwrap.mockImplementation(async (_box: string, pw: string) => (pw === 'secret1' ? KEY : null));
    await render(`/s/${ID}`);
    expect(view()).toBe('password');
    expect(q('[data-share-password]')).not.toBeNull();
    await setValue(q('[data-share-password-input]') as HTMLInputElement, 'nope');
    await click(q('[data-share-password] button[type="submit"]'));
    await settle();
    expect(q('[data-share-password-wrong]')!.textContent).toBe('That is not the password. Try again.');
    expect(view()).toBe('password');
    await setValue(q('[data-share-password-input]') as HTMLInputElement, 'secret1');
    await click(q('[data-share-password] button[type="submit"]'));
    await settle();
    expect(view()).toBe('ready');
    expect(mocks.unwrap).toHaveBeenLastCalledWith(PW_BOX, 'secret1');
    expect(mocks.importKey).toHaveBeenCalledWith(KEY);
    expect(mocks.visit).toHaveBeenCalledTimes(1); // counted once the case is shown
  });

  it('the password and the key are in no request', async () => {
    mocks.unwrap.mockImplementation(async () => KEY);
    await render(`/s/${ID}`);
    await setValue(q('[data-share-password-input]') as HTMLInputElement, 'secret1');
    await click(q('[data-share-password] button[type="submit"]'));
    await settle();
    const sent = JSON.stringify([mocks.visit.mock.calls, mocks.beacon.mock.calls, mocks.fetch.mock.calls.map((c) => c[0])]);
    expect(sent).not.toContain('secret1');
    expect(sent).not.toContain(KEY);
  });

  it('the form is English even when this browser once chose Arabic', async () => {
    localStorage.setItem('cc.linkLang', 'ar'); // an old saved choice: no longer applies to the shared case
    await render(`/s/${ID}`);
    expect(text()).toContain('This case is protected');
    expect(text()).not.toContain('هذه الحالة محمية');
  });

  it('with the key in the address (an old copy) the page opens at once, and Forward gives the address WITHOUT the key', async () => {
    await render(`/s/${ID}#${KEY}`);
    expect(view()).toBe('ready');
    await click(q('[data-share-forward]'));
    expect(document.body.textContent).not.toContain(KEY);
  });
});

describe('Ask the doctor', () => {
  beforeEach(() => {
    mocks.decrypt.mockImplementation(async () => CLINIC);
    mocks.askKey.mockImplementation(async () => 'K'.repeat(400));
  });

  it('shows the button when the link can take questions, and sends the question LOCKED, then counts the tap', async () => {
    await render(`/s/${ID}#${KEY}`);
    const button = q('[data-share-ask]')!;
    expect(button.textContent).toBe('Discuss'); // the action never repeats the name (the card says who it is); the form's title does
    await click(button);
    await setValue(q('[data-share-ask-question]') as HTMLTextAreaElement, 'Is it painful?');
    await setValue(q('[data-share-ask-phone]') as HTMLInputElement, '+20 10 1234 5678');
    await click(q('[data-share-ask-consent]'));
    await click(q('[data-share-ask-send]'));
    await settle();
    expect(mocks.lock).toHaveBeenCalledWith({ v: 1, q: 'Is it painful?', phone: '+201012345678', consent: true, at: expect.any(Number) }, 'K'.repeat(400), expect.any(Function));
    // only the locked text went to the server
    expect(mocks.ask).toHaveBeenCalledWith(ID, expect.any(String), `${'A'.repeat(342)}.${'B'.repeat(60)}`);
    expect(JSON.stringify(mocks.ask.mock.calls)).not.toContain('painful');
    expect(q('[data-share-ask-sent]')).not.toBeNull();
    expect(mocks.beacon.mock.calls.some((c) => (c[1] as { cta?: string }).cta === 'ask')).toBe(true);
  });

  it('needs the question, the number and the tick: nothing is sent without them', async () => {
    await render(`/s/${ID}#${KEY}`);
    await click(q('[data-share-ask]'));
    await click(q('[data-share-ask-send]'));
    await settle();
    expect(mocks.lock).not.toHaveBeenCalled();
    expect(text()).toContain('Please write your question');
    await setValue(q('[data-share-ask-question]') as HTMLTextAreaElement, 'Hi');
    await click(q('[data-share-ask-send]'));
    await settle();
    expect(mocks.ask).not.toHaveBeenCalled();
  });

  it('no button when the link cannot take questions (no key from the server)', async () => {
    mocks.askKey.mockImplementation(async () => null);
    await render(`/s/${ID}#${KEY}`);
    expect(q('[data-share-ask]')).toBeNull();
  });

  it('a refusal or a network failure is said in plain words, in Arabic too (an old page built only in Arabic)', async () => {
    mocks.decrypt.mockImplementation(async () => CLINIC.replace('<html', '<html lang="ar" dir="rtl"'));
    mocks.ask.mockImplementation(async () => 'failed');
    await render(`/s/${ID}#${KEY}`);
    await click(q('[data-share-ask]'));
    await setValue(q('[data-share-ask-question]') as HTMLTextAreaElement, 'سؤال');
    await setValue(q('[data-share-ask-phone]') as HTMLInputElement, '+20 10 1234 5678');
    await click(q('[data-share-ask-consent]'));
    await click(q('[data-share-ask-send]'));
    await settle();
    expect(text()).toContain('تعذّر إرسال السؤال');
  });
});

describe('Download this case (PDF)', () => {
  it('shows only when the link has a PDF; fetches it, opens it with the page key and saves it, and counts the tap', async () => {
    serves({ hasPdf: true });
    const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:pdf');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    await render(`/s/${ID}#${KEY}`);
    const button = q('[data-share-download]')!;
    expect(button.textContent).toBe('Save PDF');
    expect(button.getAttribute('aria-label')).toBe('Save this case as PDF');
    await act(async () => void button.click());
    await settle();
    expect(mocks.pdf).toHaveBeenCalledWith(ID);
    expect(mocks.decryptBytes).toHaveBeenCalledWith(new Uint8Array([7, 7]), expect.anything());
    expect(create).toHaveBeenCalled();
    expect(click).toHaveBeenCalled();
    expect(mocks.beacon.mock.calls.some((c) => (c[1] as { cta?: string }).cta === 'download')).toBe(true);
  });

  it('no button without a PDF; a failure is said', async () => {
    await render(`/s/${ID}#${KEY}`);
    expect(q('[data-share-download]')).toBeNull();
    await act(async () => root!.unmount());
    host!.remove();
    sessionStorage.clear(); // the page kept for a refresh would hide what the server says now
    serves({ hasPdf: true });
    mocks.pdf.mockResolvedValue('gone');
    await render(`/s/${ID}#${KEY}`);
    await act(async () => void q('[data-share-download]')!.click());
    await settle();
    expect(q('[data-share-download-error]')!.textContent).toContain('could not be downloaded');
  });
});

describe('what the page reports about the visit', () => {
  it('the beacon says what kind of screen it is and the picture group opened full screen, once', async () => {
    mocks.decrypt.mockImplementation(async () => pageWith(''));
    await render(`/s/${ID}#${KEY}`);
    const frame = document.querySelector('iframe')!;
    await act(async () => void window.dispatchEvent(new MessageEvent('message', { data: { t: 'cc-lb', on: true, label: 'Frontal smile' }, source: frame.contentWindow as MessageEventSource })));
    await act(async () => void window.dispatchEvent(new Event('pagehide')));
    const bodies = mocks.beacon.mock.calls.map((c) => c[1] as { device?: string; zoomed?: string[] });
    expect(bodies.some((b) => b.zoomed?.[0] === 'Frontal smile')).toBe(true);
    expect(bodies.every((b) => b.device === 'pc')).toBe(true);
    // told once: a later beacon carries none
    await act(async () => void window.dispatchEvent(new Event('pagehide')));
    expect(bodies.filter((b) => b.zoomed).length).toBe(1);
  });
});
