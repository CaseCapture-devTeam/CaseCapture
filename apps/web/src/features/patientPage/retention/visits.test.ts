import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PATIENT_BEACON_TAPS, PATIENT_TAPS, patientBeaconBodySchema, SHARE_VISITOR_RE } from '@casecapture/shared';
import { FRAME_ACTS, type FrameAct } from './messages';
import { PATIENT_BEACON_EVERY_MS, PATIENT_VISITOR_KEY, optedOut, patientBeaconBody, patientVisitorId, startVisit, tapOf } from './visits';

const ID = 'AAAAAAAAAAAAAAAA';

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('the cards a tap stands for', () => {
  it('names the card, never the content: confirm, another time, how I feel, rating, calendar, WhatsApp and the two review buttons', () => {
    const map = Object.fromEntries(FRAME_ACTS.map((a) => [a, tapOf({ act: a as FrameAct })]));
    expect(map).toMatchObject({
      confirm: 'confirm',
      open_other: 'other_time',
      other: 'other_time',
      feel: 'feel',
      rate: 'rate',
      note: 'rate',
      calendar: 'calendar',
      care_wa: 'whatsapp',
      book: 'whatsapp',
      review_google: 'review_google',
      review: 'review_google',
      review_facebook: 'review_facebook',
    });
    // notifications are counted by what the phone ended up with, a copy of a phrase and a pick are not cards
    for (const a of ['notify_on', 'notify_off', 'notify_later', 'prompt', 'pick', 'back', 'again']) expect(map[a]).toBeNull();
    // every name is one the server accepts
    for (const v of Object.values(map)) if (v) expect(PATIENT_BEACON_TAPS as readonly string[]).toContain(v);
    expect(PATIENT_TAPS).toContain('review_google');
    expect(PATIENT_TAPS).toContain('review_facebook');
  });
});

describe('what a beacon holds', () => {
  it('is exactly what the server accepts: an id, a number of seconds, maybe the scroll, the screen kind and a card name', () => {
    const body = patientBeaconBody('visitor0000000001', 41.9, { scroll: 87.4, device: 'phone', tap: 'rate' });
    expect(body).toEqual({ visitor: 'visitor0000000001', seconds: 41, scroll: 87, device: 'phone', tap: 'rate' });
    expect(patientBeaconBodySchema.safeParse(body).success).toBe(true);
    expect(patientBeaconBody('visitor0000000001', -5, {})).toEqual({ visitor: 'visitor0000000001', seconds: 0 });
    expect(patientBeaconBody('visitor0000000001', 1e9, { scroll: 400 })).toEqual({ visitor: 'visitor0000000001', seconds: 86_400, scroll: 100 });
    // a page that cannot measure the scroll sends none
    expect('scroll' in patientBeaconBody('visitor0000000001', 3, { scroll: null })).toBe(false);
  });

  it('makes one random id per browser, keeps it, survives blocked storage, and never reuses the share link\'s id key', () => {
    const a = patientVisitorId();
    expect(SHARE_VISITOR_RE.test(a)).toBe(true);
    expect(patientVisitorId()).toBe(a);
    expect(localStorage.getItem(PATIENT_VISITOR_KEY)).toBe(a);
    expect(PATIENT_VISITOR_KEY).not.toBe('share.visitor');
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const b = patientVisitorId();
    expect(SHARE_VISITOR_RE.test(b)).toBe(true);
    expect(patientVisitorId()).toBe(b);
    vi.restoreAllMocks();
  });
});

describe('counting a visit', () => {
  const ok = () => Promise.resolve(new Response('{"ok":true}', { status: 200 }));
  const setup = (over: Partial<Parameters<typeof startVisit>[1]> = {}) => {
    const calls: { url: string; body: Record<string, unknown> | null; init: RequestInit }[] = [];
    const fetchFn = vi.fn((url: string, init: RequestInit) => {
      calls.push({ url, body: typeof init.body === 'string' ? JSON.parse(init.body) : null, init });
      return ok();
    });
    let now = 1_000_000;
    const t = startVisit(ID, { fetch: fetchFn as unknown as typeof fetch, now: () => now, visible: () => true, device: () => 'phone', optOut: () => false, ...over });
    return { calls, t, tick: (ms: number) => ((now += ms), vi.advanceTimersByTimeAsync(ms)) };
  };

  it('says "opened" once, then reports the time every 15 seconds, and a card at once; it never sends a key, an address or a word', async () => {
    const { calls, t, tick } = setup();
    await vi.advanceTimersByTimeAsync(0);
    expect(calls.map((c) => c.url)).toEqual([`/v1/public/patient-page/${ID}/visit`, `/v1/public/patient-page/${ID}/beacon`]);
    expect(calls[0]!.body).toEqual({ visitor: expect.stringMatching(SHARE_VISITOR_RE) });
    await tick(PATIENT_BEACON_EVERY_MS);
    expect(calls.at(-1)!.body).toMatchObject({ seconds: 15, device: 'phone' });
    t.scroll(60);
    t.tap('confirm');
    expect(calls.at(-1)!.body).toMatchObject({ tap: 'confirm', scroll: 60 });
    t.scroll(30); // the furthest point only grows
    await tick(PATIENT_BEACON_EVERY_MS);
    expect(calls.at(-1)!.body).toMatchObject({ scroll: 60 });
    for (const c of calls) {
      expect(c.init).toMatchObject({ method: 'POST', credentials: 'omit', cache: 'no-store' });
      expect(JSON.stringify(c)).not.toMatch(/key|#|http|@/i);
    }
    t.stop();
    const n = calls.length;
    await tick(PATIENT_BEACON_EVERY_MS * 3);
    expect(calls).toHaveLength(n);
  });

  it('holds a card tapped before the page was counted and sends it right after', async () => {
    let release: (r: Response) => void = () => undefined;
    const calls: string[] = [];
    const fetchFn = vi.fn((url: string, init: RequestInit) => {
      calls.push(`${url} ${String(init.body)}`);
      return url.endsWith('/visit') ? new Promise<Response>((r) => (release = r)) : ok();
    });
    const t = startVisit(ID, { fetch: fetchFn as unknown as typeof fetch, now: () => 5, visible: () => true, device: () => null, optOut: () => false });
    t.tap('calendar');
    expect(calls).toHaveLength(1);
    release(new Response('{}', { status: 200 }));
    await vi.advanceTimersByTimeAsync(0);
    expect(calls.some((c) => c.includes('"tap":"calendar"'))).toBe(true);
    t.stop();
  });

  it('counts nothing when the visit is refused (a dead page) or the phone is offline, and never throws', async () => {
    const refused = vi.fn(() => Promise.resolve(new Response('{}', { status: 404 })));
    const a = startVisit(ID, { fetch: refused as unknown as typeof fetch, optOut: () => false });
    await vi.advanceTimersByTimeAsync(PATIENT_BEACON_EVERY_MS * 2);
    expect(refused).toHaveBeenCalledTimes(1);
    a.tap('rate');
    a.stop();
    const offline = vi.fn(() => Promise.reject(new TypeError('offline')));
    const b = startVisit(ID, { fetch: offline as unknown as typeof fetch, optOut: () => false });
    await vi.advanceTimersByTimeAsync(PATIENT_BEACON_EVERY_MS);
    b.tap('rate');
    b.stop();
  });

  it('counts nothing for a page id of the wrong shape, or when the phone says do not track', async () => {
    const f = vi.fn(ok);
    startVisit('nope', { fetch: f as unknown as typeof fetch, optOut: () => false }).stop();
    startVisit(ID, { fetch: f as unknown as typeof fetch, optOut: () => true }).stop();
    await vi.advanceTimersByTimeAsync(PATIENT_BEACON_EVERY_MS);
    expect(f).not.toHaveBeenCalled();
    expect(optedOut({ doNotTrack: '1' })).toBe(true);
    expect(optedOut({ globalPrivacyControl: true })).toBe(true);
    expect(optedOut({ doNotTrack: '0' })).toBe(false);
    expect(optedOut({})).toBe(false);
  });

  it('uses the browser\'s sendBeacon when the page is being left', async () => {
    const sendBeacon = vi.fn(() => true);
    const f = vi.fn(ok);
    startVisit(ID, { fetch: f as unknown as typeof fetch, sendBeacon, optOut: () => false, now: () => 9, visible: () => true });
    await vi.advanceTimersByTimeAsync(0);
    window.dispatchEvent(new Event('pagehide'));
    expect(sendBeacon).toHaveBeenCalledWith(`/v1/public/patient-page/${ID}/beacon`, expect.stringContaining('"seconds"'));
  });
});
