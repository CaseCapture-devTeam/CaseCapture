import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { webcrypto } from 'node:crypto';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PATIENT_ANSWER_BOX_RE, type PatientAnswer } from '@casecapture/shared';
import { generateKey, encryptHtml, toBase64Url, type ShareCrypto } from '@/features/share/crypto';
import { openSealedBytes } from '@/features/team/device';
import PatientViewPage from './PatientViewPage';
import { dayOf } from './retention/cards';
import type { RetentionFacts } from './retention/types';

vi.setConfig({ testTimeout: 20000 });

const ID = 'AbCdEfGhIjKlMnOp';
const c = webcrypto as unknown as ShareCrypto;
const DAY = 86_400_000;

/** The facts of a page whose next visit is in 10 days and whose last step was ticked a day ago. */
const facts = (over: Partial<RetentionFacts> = {}): RetentionFacts => ({
  v: 1,
  specialty: 'ortho',
  group: 'ortho',
  clinic: 'Smile Clinic',
  review: 'https://g.page/r/x/review',
  on: { confirm: true, checkin: true, late: true, finished: true, notify: true },
  visit: { date: dayOf(Date.now() + 10 * DAY), time: '16:30' },
  lastVisitAt: Date.now() - DAY,
  visitNo: 2,
  lateAfterWeeks: 5,
  aftercare: { kind: 'extraction', at: Date.now() - DAY },
  finished: null,
  next: 'wire',
  todayDo: { en: [], ar: [] },
  ...over,
});
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const pageWith = (f: RetentionFacts | null): string =>
  `<!doctype html><html lang="en"><head>${f ? `<meta name="cc-retention" content="${esc(JSON.stringify(f))}">` : ''}<title>x</title></head><body>` +
  '<section class="cc" data-cc="visit" data-s="ask" hidden><button data-a="confirm" data-v="yes">Yes</button></section>' +
  '<section class="cc" data-cc="care" data-s="ask" data-day="1" hidden><button data-a="feel" data-v="call">Call me</button></section>' +
  '<section class="cc" data-cc="rate" data-s="ask" hidden><button data-a="rate" data-v="5">5</button></section>' +
  '<section class="cc" data-cc="notify" data-s="ask" hidden>n</section>' +
  '<section class="cc ok" data-cc="done" data-s="x"><a data-a="review_google" href="https://g.page/r/x/review">G</a><a data-a="review_facebook" href="https://www.facebook.com/x/reviews">F</a><button data-a="prompt" data-v="0">p</button></section></body></html>';

let root: Root | null = null;
let host: HTMLElement | null = null;
let calls: { url: string; init: RequestInit | undefined }[] = [];
let bytes: Uint8Array;
let keyB64: string;
let page = pageWith(facts());
let ownerKey: string | null;
let answerOk = true;
let privateKey: CryptoKey;

const settle = (ms = 40) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
async function render(html: string) {
  const { key, keyB64: k } = await generateKey(c);
  keyB64 = k;
  bytes = await encryptHtml(html, key, c);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter initialEntries={[`/p/${ID}#${keyB64}`]}>
        <Routes>
          <Route path="/p/:id" element={<PatientViewPage />} />
        </Routes>
      </MemoryRouter>,
    ),
  );
  await settle(80);
}
const frame = () => host!.querySelector('iframe')!;
const srcdoc = () => frame().getAttribute('srcdoc') ?? '';
/** The frame says something to its parent: a message whose source is the frame's own window (or another one). */
const frameSays = async (data: unknown, source: MessageEventSource | null = frame().contentWindow) => {
  await act(async () => void window.dispatchEvent(new MessageEvent('message', { data, source })));
  await settle(80);
};
const posted = (suffix: string) => calls.filter((x) => x.url.endsWith(suffix));

beforeAll(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const pair = await webcrypto.subtle.generateKey({ name: 'RSA-OAEP', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['encrypt', 'decrypt']);
  privateKey = pair.privateKey;
  ownerKey = toBase64Url(new Uint8Array(await webcrypto.subtle.exportKey('spki', pair.publicKey)));
});
beforeEach(() => {
  vi.stubGlobal('crypto', webcrypto);
  calls = [];
  answerOk = true;
  page = pageWith(facts());
  localStorage.clear();
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      const u = String(url);
      if (u === `/v1/public/patient-page/${ID}`) return new Response(bytes as BodyInit, { status: 200 });
      if (u.endsWith('/owner-key')) return ownerKey ? new Response(JSON.stringify({ publicKey: ownerKey }), { status: 200 }) : new Response('{}', { status: 404 });
      if (u.endsWith('/answer')) return new Response('{"ok":true}', { status: answerOk ? 200 : 503 });
      if (u.endsWith('/visit')) return new Response('{"ok":true}', { status: 200 });
      if (u.endsWith('/beacon')) return new Response(null, { status: 204 });
      return new Response('{}', { status: 404 });
    }),
  );
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  host?.remove();
  root = host = null;
  document.head.querySelectorAll('meta[name="robots"]').forEach((m) => m.remove());
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('a page with the cards that bring the patient back', () => {
  it('runs in a frame that may run its one script but never reach the app, with the due cards revealed', async () => {
    await render(page);
    const sandbox = frame().getAttribute('sandbox')!;
    expect(sandbox).toContain('allow-scripts');
    expect(sandbox).not.toContain('allow-same-origin');
    expect(srcdoc().match(/<script>/g)).toHaveLength(2); // the tap reporter and the read-to-the-end counter
    expect(srcdoc()).toContain('<body class="cc-on">');
    // the next visit is due to be shown, and (care after the removal yesterday) so is the check-in; the rating waits behind it
    expect(srcdoc()).toMatch(/data-cc="visit" data-s="ask"(?! hidden)/);
    expect(srcdoc()).toMatch(/data-cc="care" data-s="ask" data-day="1"(?! hidden)/);
    expect(srcdoc()).toMatch(/data-cc="rate"[^>]* hidden/);
    // it asked the server for the dentist's key, and nothing carried the page key
    expect(posted('/owner-key')).toHaveLength(1);
    expect(JSON.stringify(calls)).not.toContain(keyB64);
  });

  it('a page with no cards is shown exactly as before: no script in it, none allowed', async () => {
    await render(pageWith(null));
    expect(frame().getAttribute('sandbox')).toBe('allow-popups allow-popups-to-escape-sandbox');
    expect(srcdoc()).toBe(pageWith(null));
    expect(posted('/owner-key')).toHaveLength(0);
  });

  it('without the dentist\'s key the cards that need an answer stay away and the visit card is only a date', async () => {
    ownerKey = null;
    await render(page);
    expect(srcdoc()).toMatch(/data-cc="visit" data-s="plain"(?! hidden)/);
    expect(srcdoc()).toMatch(/data-cc="care"[^>]* hidden/);
    // restore the key for the following tests
    const pair = await webcrypto.subtle.generateKey({ name: 'RSA-OAEP', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['encrypt', 'decrypt']);
    privateKey = pair.privateKey;
    ownerKey = toBase64Url(new Uint8Array(await webcrypto.subtle.exportKey('spki', pair.publicKey)));
  });

  it('sends a tap as a locked answer only the dentist\'s key opens, with nothing readable in the request, and marks "Please call me" urgent', async () => {
    await render(page);
    await frameSays({ cc: 1, act: 'feel', card: 'care', v: 'call' });
    const sent = posted('/answer');
    expect(sent).toHaveLength(1);
    expect(sent[0]!.url).toBe(`/v1/public/patient-page/${ID}/answer`);
    expect(sent[0]!.init).toMatchObject({ method: 'POST', credentials: 'omit' });
    const body = JSON.parse(String(sent[0]!.init!.body)) as { box: string; urgent?: boolean };
    expect(body.urgent).toBe(true);
    expect(PATIENT_ANSWER_BOX_RE.test(body.box)).toBe(true);
    expect(Object.keys(body).sort()).toEqual(['box', 'urgent']);
    // the dentist's key opens it
    const aesRaw = await openSealedBytes(privateKey, body.box.split('.')[0]!);
    expect(aesRaw).not.toBeNull();
    const aes = await webcrypto.subtle.importKey('raw', aesRaw as BufferSource, 'AES-GCM', false, ['decrypt']);
    const sealed = Uint8Array.from(atob(body.box.split('.')[1]!.replace(/-/g, '+').replace(/_/g, '/')), (ch) => ch.charCodeAt(0));
    const plain = JSON.parse(new TextDecoder().decode(await webcrypto.subtle.decrypt({ name: 'AES-GCM', iv: sealed.slice(0, 12) }, aes, sealed.slice(12)))) as PatientAnswer;
    expect(plain).toMatchObject({ kind: 'feel', value: 'call', ref: 'd1' });
    // the phone remembers it, so the card opens answered next time
    expect(JSON.parse(localStorage.getItem(`cc.pp.${ID}`)!)).toEqual({ feel: { ref: 'd1', v: 'call' } });
  });

  it('answers a confirmation for the visit date on the page, once', async () => {
    await render(page);
    await frameSays({ cc: 1, act: 'confirm', card: 'visit', v: 'yes' });
    expect(posted('/answer')).toHaveLength(1);
    expect(JSON.parse(localStorage.getItem(`cc.pp.${ID}`)!)).toEqual({ confirm: facts().visit!.date });
  });

  it('ignores a message from any other window, and a message that is not exactly one of the page\'s', async () => {
    await render(page);
    await frameSays({ cc: 1, act: 'confirm', card: 'visit', v: 'yes' }, window);
    await frameSays({ cc: 1, act: 'confirm', card: 'visit', v: 'yes' }, null);
    await frameSays({ cc: 1, act: 'erase', card: 'visit', v: '' });
    await frameSays({ cc: 1, act: 'rate', card: 'rate', v: '9' });
    await frameSays('hello');
    expect(posted('/answer')).toHaveLength(0);
    expect(localStorage.getItem(`cc.pp.${ID}`)).toBeNull();
  });

  it('says so in one line, and does not remember the answer, when the answer could not be sent', async () => {
    answerOk = false;
    await render(page);
    await frameSays({ cc: 1, act: 'confirm', card: 'visit', v: 'yes' });
    expect(host!.querySelector('[data-testid="pv-notice"]')!.textContent).toContain('Could not send');
    expect(localStorage.getItem(`cc.pp.${ID}`)).toBeNull();
  });

  it('hands the phone a calendar file made right there for the visit (and sends nothing to the server)', async () => {
    const urls: Blob[] = [];
    vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => {
      urls.push(b as Blob);
      return 'blob:x';
    });
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    await render(page);
    await frameSays({ cc: 1, act: 'calendar', card: 'visit', v: '' });
    expect(click).toHaveBeenCalledTimes(1);
    const text = await urls[0]!.text();
    expect(text).toContain(`DTSTART:${facts().visit!.date.replace(/-/g, '')}T163000`);
    expect(posted('/answer')).toHaveLength(0);
  });
});

describe('the anonymous counts of a visit, and the early warning', () => {
  const beacons = () => posted('/beacon').map((x) => JSON.parse(String(x.init!.body)) as Record<string, unknown>);
  const answers = () => posted('/answer').map((x) => JSON.parse(String(x.init!.body)) as { box: string; urgent?: boolean; low?: boolean });

  it('says the page was opened once, with only a random id, and sends a first beacon that holds no key, no address and no word', async () => {
    await render(page);
    const visit = posted('/visit');
    expect(visit).toHaveLength(1);
    expect(visit[0]!.url).toBe(`/v1/public/patient-page/${ID}/visit`);
    expect(visit[0]!.init).toMatchObject({ method: 'POST', credentials: 'omit' });
    expect(Object.keys(JSON.parse(String(visit[0]!.init!.body)))).toEqual(['visitor']);
    expect(beacons()[0]).toMatchObject({ seconds: expect.any(Number) });
    expect(JSON.stringify(calls.filter((x) => /\/(visit|beacon)$/.test(x.url)))).not.toContain(keyB64);
    for (const b of beacons()) expect(Object.keys(b).every((k) => ['visitor', 'seconds', 'scroll', 'device', 'tap'].includes(k))).toBe(true);
    // the same browser keeps the same random id for the next visit
    expect(localStorage.getItem('cc.pp.visitor')).toBe((JSON.parse(String(visit[0]!.init!.body)) as { visitor: string }).visitor);
  });

  it('counts the card a tap names (confirm, rating, calendar), never what was chosen', async () => {
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => 'blob:x');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    await render(page);
    await frameSays({ cc: 1, act: 'confirm', card: 'visit', v: 'yes' });
    await frameSays({ cc: 1, act: 'rate', card: 'rate', v: '2' });
    await frameSays({ cc: 1, act: 'calendar', card: 'visit', v: '' });
    expect(beacons().map((b) => b.tap).filter(Boolean)).toEqual(['confirm', 'rate', 'calendar']);
    expect(JSON.stringify(beacons())).not.toMatch(/"v"|"2"|yes/);
  });

  it('a low private rating (1 to 3 stars) sets the clear low bit; a high one, a call request and the note that follows do not', async () => {
    await render(page);
    await frameSays({ cc: 1, act: 'rate', card: 'rate', v: '2' });
    await frameSays({ cc: 1, act: 'rate', card: 'rate', v: '5' });
    await frameSays({ cc: 1, act: 'feel', card: 'care', v: 'call' });
    await frameSays({ cc: 1, act: 'feel', card: 'care', v: 'pain' });
    const a = answers();
    expect(a.map((x) => [x.urgent ?? false, x.low ?? false])).toEqual([[false, true], [false, false], [true, false], [false, true]]);
    // the rating is stored under the number of the visit, so the dentist can follow it visit by visit
    const plain = await (async () => {
      const aesRaw = await openSealedBytes(privateKey, a[0]!.box.split('.')[0]!);
      const aes = await webcrypto.subtle.importKey('raw', aesRaw as BufferSource, 'AES-GCM', false, ['decrypt']);
      const sealed = Uint8Array.from(atob(a[0]!.box.split('.')[1]!.replace(/-/g, '+').replace(/_/g, '/')), (ch) => ch.charCodeAt(0));
      return JSON.parse(new TextDecoder().decode(await webcrypto.subtle.decrypt({ name: 'AES-GCM', iv: sealed.slice(0, 12) }, aes, sealed.slice(12)))) as PatientAnswer;
    })();
    expect(plain).toMatchObject({ kind: 'rating', value: '2', ref: 'v2' });
  });

  it('the two public review buttons are only COUNTED as taps: no answer is sent, whatever the patient rated before', async () => {
    await render(page);
    await frameSays({ cc: 1, act: 'rate', card: 'rate', v: '1' });
    const before = answers().length;
    await frameSays({ cc: 1, act: 'review_google', card: 'done', v: '' });
    await frameSays({ cc: 1, act: 'review_facebook', card: 'done', v: '' });
    expect(answers()).toHaveLength(before);
    expect(beacons().map((b) => b.tap).filter(Boolean)).toEqual(['rate', 'review_google', 'review_facebook']);
  });

  it('copies a starter phrase to the clipboard for the patient to finish in their own words, and says so', async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    await render(page);
    await frameSays({ cc: 1, act: 'prompt', card: 'done', v: '0' });
    expect(writeText).toHaveBeenCalledWith('What I liked most: ');
    expect(host!.querySelector('[data-testid="pv-notice"]')!.textContent).toContain('Copied');
    // a phone that will not copy gets a gentle line instead
    writeText.mockRejectedValueOnce(new Error('no'));
    await frameSays({ cc: 1, act: 'prompt', card: 'done', v: '1' });
    expect(host!.querySelector('[data-testid="pv-notice"]')!.textContent).toContain('Could not copy');
    // no phrase is sent anywhere
    expect(posted('/answer')).toHaveLength(0);
  });

  it('reports how far the page was read, from the frame\'s own scroll counter only', async () => {
    await render(page);
    await act(async () => void window.dispatchEvent(new MessageEvent('message', { data: { t: 'cc-scroll', pct: 95 }, source: frame().contentWindow })));
    await act(async () => void window.dispatchEvent(new MessageEvent('message', { data: { t: 'cc-scroll', pct: 5 }, source: window })));
    await frameSays({ cc: 1, act: 'confirm', card: 'visit', v: 'yes' });
    expect(beacons().at(-1)).toMatchObject({ tap: 'confirm', scroll: 95 });
  });

  it('counts nothing when the phone says do not track', async () => {
    Object.defineProperty(navigator, 'doNotTrack', { configurable: true, get: () => '1' });
    try {
      await render(page);
      expect(posted('/visit')).toHaveLength(0);
      expect(posted('/beacon')).toHaveLength(0);
    } finally {
      Object.defineProperty(navigator, 'doNotTrack', { configurable: true, get: () => null });
    }
  });
});
