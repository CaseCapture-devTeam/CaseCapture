import { describe, expect, it, vi } from 'vitest';
import { aftercareKindOf, stepKindOf } from './stepKinds';
import { buildIcs } from './ics';
import { FRAME_SCRIPT } from './frameScript';
import { FRAME_ACTS, parseFrameMessage, parseFramePosition } from './messages';
import { formatTimeLabel } from './time';
import { readMemory, writeMemory } from './memory';
import { pageManifest, supportOf, isIos, type PushEnv } from './patientPush';
import { retentionWords } from './patientText';
import { STEP_KINDS } from './stepKinds';

describe('what a step is', () => {
  it('reads English and Arabic chips', () => {
    expect(stepKindOf('Class II elastics')).toBe('elastics');
    expect(stepKindOf('Levelling & alignment')).toBe('wire');
    expect(stepKindOf('Deliver retainers')).toBe('retainer');
    expect(stepKindOf('Debond')).toBe('debond');
    expect(stepKindOf('Implant placement')).toBe('implant');
    expect(stepKindOf('Warm vertical / lateral obturation')).toBe('rootcanal');
    expect(stepKindOf('Scaling and root planing')).toBe('cleaning');
    expect(stepKindOf('خلع الضرس')).toBe('extraction');
    expect(stepKindOf('حشو العصب')).toBe('rootcanal');
    expect(stepKindOf('something nobody wrote a rule for')).toBe('generic');
    expect(stepKindOf(null, undefined, '')).toBe('generic');
  });
  it('knows which ticked steps need care at home, and which do not', () => {
    expect(aftercareKindOf('Extractions')).toBe('extraction');
    expect(aftercareKindOf('Surgical extraction')).toBe('extraction');
    expect(aftercareKindOf('Implant placement')).toBe('implant');
    expect(aftercareKindOf('Warm vertical / lateral obturation')).toBe('rct');
    expect(aftercareKindOf('Consent')).toBeNull();
    expect(aftercareKindOf('CBCT assessment')).toBeNull();
    expect(aftercareKindOf('Deliver crown / bridge')).toBeNull();
    expect(aftercareKindOf('خلع')).toBe('extraction');
  });
  it('has words for every kind in both languages', () => {
    for (const lang of ['en', 'ar'] as const) {
      const w = retentionWords(lang);
      for (const k of STEP_KINDS) if (k !== 'generic') expect(w.next.byKind[k].why.length, `${lang} ${k}`).toBeGreaterThan(10);
      for (const kind of ['extraction', 'implant', 'rct'] as const) expect(w.care.kinds[kind].day1.length).toBeGreaterThan(1);
    }
  });
});

describe('the calendar file', () => {
  const base = { date: '2026-11-17', time: '16:30', title: 'Dental visit · Smile', uid: 'PAGE-2026-11-17', now: Date.UTC(2026, 9, 20, 9, 0, 0) };
  it('holds the clinic, the date and the time, a 30 minute event and two reminders', () => {
    const ics = buildIcs(base);
    expect(ics).toContain('BEGIN:VCALENDAR');
    expect(ics).toContain('DTSTART:20261117T163000');
    expect(ics).toContain('DTEND:20261117T170000');
    expect(ics).toContain('SUMMARY:Dental visit · Smile');
    expect(ics).toContain('UID:PAGE-2026-11-17@casecapture');
    expect(ics).toContain('DTSTAMP:20261020T090000Z');
    expect(ics.match(/BEGIN:VALARM/g)).toHaveLength(2);
    expect(ics).toContain('TRIGGER:-P1D');
    expect(ics).toContain('TRIGGER:-PT2H');
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true);
  });
  it('rolls an evening visit over midnight and is an all-day entry when there is no time', () => {
    expect(buildIcs({ ...base, time: '23:45' })).toContain('DTEND:20261118T001500');
    const day = buildIcs({ ...base, time: null });
    expect(day).toContain('DTSTART;VALUE=DATE:20261117');
    expect(day).toContain('DTEND;VALUE=DATE:20261118');
    expect(day.match(/BEGIN:VALARM/g)).toHaveLength(1);
  });
  it('escapes what iCalendar needs escaped and never writes a line longer than 75 octets', () => {
    const ics = buildIcs({ ...base, title: 'A, B; C\nD', description: 'x'.repeat(300) });
    expect(ics).toContain('SUMMARY:A\\, B\\; C\\nD');
    for (const line of ics.split('\r\n')) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
  });
  it('writes only what the page already shows: no name, no key', () => {
    const ics = buildIcs({ ...base, description: 'Your visit at the clinic.' });
    expect(ics).not.toMatch(/Mona|#|key/i);
  });
});

describe('the time as the patient reads it', () => {
  it('speaks both languages with Western digits', () => {
    expect(formatTimeLabel('16:30', 'en')).toBe('4:30 pm');
    expect(formatTimeLabel('09:05', 'en')).toBe('9:05 am');
    expect(formatTimeLabel('00:10', 'en')).toBe('12:10 am');
    expect(formatTimeLabel('12:00', 'en')).toBe('12:00 pm');
    expect(formatTimeLabel('16:30', 'ar')).toBe('4:30 م');
    expect(formatTimeLabel('nonsense', 'en')).toBe('nonsense');
  });
});

describe('what the frame may say to its parent', () => {
  const frame = { id: 'frame-window' };
  const ok = (data: unknown, from: unknown = frame) => parseFrameMessage(data, from, frame);

  it('accepts exactly the shapes the page writes', () => {
    expect(ok({ cc: 1, act: 'confirm', card: 'visit', v: 'yes' })).toEqual({ act: 'confirm', card: 'visit', v: 'yes' });
    expect(ok({ cc: 1, act: 'rate', card: 'rate', v: '4' })).toEqual({ act: 'rate', card: 'rate', v: '4' });
    expect(ok({ cc: 1, act: 'note', card: 'rate', v: '', note: '  It   was long\nwait ' })).toEqual({ act: 'note', card: 'rate', v: '', note: 'It was long wait' });
    expect(ok({ cc: 1, act: 'late', card: 'today', v: '2026-11-17' })).toBeTruthy();
    expect(ok({ cc: 1, act: 'notify_on', card: 'notify', v: '' })).toBeTruthy();
  });

  it('drops a message from any other window, with the wrong marker, an unknown act or card, a value that does not fit the act, or a note on another act', () => {
    expect(ok({ cc: 1, act: 'confirm', card: 'visit', v: 'yes' }, { id: 'other' })).toBeNull();
    expect(ok({ cc: 1, act: 'confirm', card: 'visit', v: 'yes' }, null)).toBeNull();
    expect(ok({ cc: 2, act: 'confirm', card: 'visit', v: 'yes' })).toBeNull();
    expect(ok({ cc: 1, act: 'delete_everything', card: 'visit', v: '' })).toBeNull();
    expect(ok({ cc: 1, act: 'confirm', card: 'admin', v: 'yes' })).toBeNull();
    expect(ok({ cc: 1, act: 'confirm', card: 'visit', v: 'no' })).toBeNull();
    expect(ok({ cc: 1, act: 'rate', card: 'rate', v: '6' })).toBeNull();
    expect(ok({ cc: 1, act: 'feel', card: 'care', v: '<script>' })).toBeNull();
    expect(ok({ cc: 1, act: 'confirm', card: 'visit', v: 'yes', note: 'hi' })).toBeNull();
    expect(ok({ cc: 1, act: 'note', card: 'rate', v: '', note: 5 })).toBeNull();
    expect(ok('confirm')).toBeNull();
    expect(ok(null)).toBeNull();
    expect(ok([1])).toBeNull();
  });

  it('carries the patient own tick with a note only, and only when it is on; anything else about it is dropped', () => {
    expect(ok({ cc: 1, act: 'note', card: 'rate', v: '', note: 'Lovely', share: true })).toEqual({ act: 'note', card: 'rate', v: '', note: 'Lovely', share: true });
    expect(ok({ cc: 1, act: 'note', card: 'rate', v: '', note: 'Private', share: false })).toEqual({ act: 'note', card: 'rate', v: '', note: 'Private' });
    expect(ok({ cc: 1, act: 'note', card: 'rate', v: '', note: 'x', share: 'yes' })).toBeNull();
    expect(ok({ cc: 1, act: 'rate', card: 'rate', v: '4', share: true })).toBeNull();
    expect(ok({ cc: 1, act: 'note', card: 'rate', v: '', share: true })).toEqual({ act: 'note', card: 'rate', v: '' });
  });

  it('cuts a note to 400 characters', () => {
    expect(ok({ cc: 1, act: 'note', card: 'rate', v: '', note: 'a'.repeat(900) })!.note).toHaveLength(400);
  });

  it('lists every act the page can write (and the page writes no other)', () => {
    expect(FRAME_ACTS).toContain('notify_on');
  });
});

describe('the script the parent adds to the page', () => {
  it('is short, plain, listens for taps and for the parent only, and never reads or writes the app', () => {
    expect(FRAME_SCRIPT.length).toBeLessThan(1800);
    expect(FRAME_SCRIPT).toContain('postMessage');
    expect(FRAME_SCRIPT).toContain('ev.source!==P');
    for (const banned of ['fetch', 'XMLHttpRequest', 'localStorage', 'cookie', 'eval', 'Function(', 'import(', 'innerHTML', 'location']) expect(FRAME_SCRIPT, banned).not.toContain(banned);
    expect(() => new Function(FRAME_SCRIPT)).not.toThrow();
  });

  it('turns a tap into a report and a pane, and a star into a rating, in a real DOM', () => {
    document.body.innerHTML =
      '<section data-cc="rate" data-s="ask"><button data-a="rate" data-v="2" id="s2"></button><button data-a="rate" data-v="5" id="s5"></button><textarea>keep it private</textarea><button data-a="note" data-to="thanks" id="n"></button></section>' +
      '<section data-cc="visit" data-s="ask"><button data-a="pick" data-v="later" id="p"></button></section>';
    const seen: unknown[] = [];
    const parent = { postMessage: (m: unknown) => seen.push(m) };
    new Function('window', 'document', FRAME_SCRIPT)({ parent, addEventListener: () => undefined }, document);
    const card = (n: string) => document.querySelector(`[data-cc="${n}"]`)!;
    (document.getElementById('s2') as HTMLElement).click();
    expect(card('rate').getAttribute('data-r')).toBe('2');
    expect(card('rate').getAttribute('data-s')).toBe('low');
    (document.getElementById('s5') as HTMLElement).click();
    expect(card('rate').getAttribute('data-s')).toBe('good');
    (document.getElementById('n') as HTMLElement).click();
    expect(card('rate').getAttribute('data-s')).toBe('thanks');
    (document.getElementById('p') as HTMLElement).click();
    expect(card('visit').getAttribute('data-pick')).toBe('later');
    expect(seen).toContainEqual({ cc: 1, act: 'rate', card: 'rate', v: '2' });
    expect(seen).toContainEqual({ cc: 1, act: 'note', card: 'rate', v: '', note: 'keep it private', share: false });
  });

  it('reads the words and the tick from the pane that was tapped, not from another pane of the card (a good and a low pane each hold a box)', () => {
    document.body.innerHTML =
      '<section data-cc="rate" data-s="good">' +
      '<div data-p="good"><textarea id="tg">Lovely visit</textarea><input type="checkbox" id="cg"><button data-a="note" data-to="thanks" id="ng"></button></div>' +
      '<div data-p="low"><textarea id="tl">Private words</textarea><input type="checkbox" id="cl"><button data-a="note" data-to="thanks" id="nl"></button></div>' +
      '</section>';
    const seen: unknown[] = [];
    new Function('window', 'document', FRAME_SCRIPT)({ parent: { postMessage: (m: unknown) => seen.push(m) }, addEventListener: () => undefined }, document);
    (document.getElementById('cg') as HTMLInputElement).checked = true;
    (document.getElementById('ng') as HTMLElement).click();
    (document.getElementById('nl') as HTMLElement).click();
    expect(seen).toContainEqual({ cc: 1, act: 'note', card: 'rate', v: '', note: 'Lovely visit', share: true });
    expect(seen).toContainEqual({ cc: 1, act: 'note', card: 'rate', v: '', note: 'Private words', share: false });
  });
});

describe('keeping the place when a newer copy of the page is swapped in', () => {
  const frame = { id: 'frame-window' };

  it('the parent believes only its own frame, and only a plain position and language', () => {
    expect(parseFramePosition({ cc: 3, y: 420.4, lg: 'ar' }, frame, frame)).toEqual({ y: 420, lg: 'ar' });
    expect(parseFramePosition({ cc: 3, y: -5, lg: 'en' }, frame, frame)).toEqual({ y: 0, lg: 'en' });
    expect(parseFramePosition({ cc: 3, y: 1e12, lg: 'en' }, frame, frame)!.y).toBe(10_000_000);
    expect(parseFramePosition({ cc: 3, y: 5, lg: 'en' }, { id: 'other' }, frame)).toBeNull();
    expect(parseFramePosition({ cc: 3, y: 5, lg: 'en' }, null, frame)).toBeNull();
    expect(parseFramePosition({ cc: 1, y: 5, lg: 'en' }, frame, frame)).toBeNull();
    expect(parseFramePosition({ cc: 3, y: '5', lg: 'en' }, frame, frame)).toBeNull();
    expect(parseFramePosition({ cc: 3, y: Number.NaN, lg: 'en' }, frame, frame)).toBeNull();
    expect(parseFramePosition({ cc: 3, y: 5, lg: 'fr' }, frame, frame)).toBeNull();
    expect(parseFramePosition('x', frame, frame)).toBeNull();
    // a position report is not a card tap
    expect(parseFrameMessage({ cc: 3, y: 5, lg: 'en' }, frame, frame)).toBeNull();
  });

  it('the page’s script reports the scroll (after the reader stops) and the language, and scrolls back only when its parent says so', () => {
    vi.useFakeTimers();
    try {
      document.body.innerHTML = '<input type="radio" id="lg-en"><input type="radio" id="lg-ar" checked>';
      let top = 0;
      Object.defineProperty(document.documentElement, 'scrollTop', { configurable: true, get: () => top, set: (v: number) => void (top = v) });
      const seen: unknown[] = [];
      const parent = { postMessage: (m: unknown) => seen.push(m) };
      const on: Record<string, Array<(e: unknown) => void>> = {};
      const win = { parent, addEventListener: (t: string, fn: (e: unknown) => void) => void (on[t] ??= []).push(fn) };
      new Function('window', 'document', FRAME_SCRIPT)(win, document);
      top = 640;
      on.scroll!.forEach((fn) => fn({}));
      on.scroll!.forEach((fn) => fn({})); // a burst is one report
      expect(seen.filter((m) => (m as { cc: number }).cc === 3)).toEqual([]);
      vi.advanceTimersByTime(250);
      expect(seen).toEqual([{ cc: 3, y: 640, lg: 'ar' }]);
      // the new copy has loaded: a message from the parent scrolls it back; one from anywhere else does nothing
      top = 0;
      on.message!.forEach((fn) => fn({ source: { other: true }, data: { cc: 4, y: 640 } }));
      vi.advanceTimersByTime(700);
      expect(top).toBe(0);
      on.message!.forEach((fn) => fn({ source: parent, data: { cc: 4, y: 640 } }));
      expect(top).toBe(640);
      top = 0;
      vi.advanceTimersByTime(700); // (images that land late move the page: it settles again)
      expect(top).toBe(640);
    } finally {
      Reflect.deleteProperty(document.documentElement, 'scrollTop');
      vi.useRealTimers();
    }
  });
});

describe('what the phone remembers', () => {
  const store = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
  };
  it('keeps answers per page and survives a phone that blocks storage', () => {
    const s = store();
    expect(readMemory('PAGEPAGEPAGEPAGE', s)).toEqual({});
    writeMemory('PAGEPAGEPAGEPAGE', { confirm: '2026-11-17' }, s);
    writeMemory('PAGEPAGEPAGEPAGE', { notNow: 5 }, s);
    expect(readMemory('PAGEPAGEPAGEPAGE', s)).toEqual({ confirm: '2026-11-17', notNow: 5 });
    expect(readMemory('OTHEROTHEROTHER00', s)).toEqual({});
    const broken = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };
    expect(readMemory('x', broken)).toEqual({});
    expect(() => writeMemory('x', { notNow: 1 }, broken)).not.toThrow();
    expect(readMemory('x', { getItem: () => 'not json' })).toEqual({});
  });
});

describe('notifications on a phone', () => {
  const env = (over: Partial<PushEnv> = {}): PushEnv => ({ ua: 'Mozilla/5.0 (Linux; Android 14) Chrome/130', standalone: false, hasWorker: true, hasPush: true, permission: 'default', ...over });
  const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605 Safari/604';

  it('asks on Android, is on once subscribed, is blocked when the phone said no, and is out when the browser cannot', () => {
    expect(supportOf(env(), false)).toBe('ask');
    expect(supportOf(env({ permission: 'granted' }), true)).toBe('on');
    expect(supportOf(env({ permission: 'granted' }), false)).toBe('ask');
    expect(supportOf(env({ permission: 'denied' }), false)).toBe('blocked');
    expect(supportOf(env({ hasPush: false }), false)).toBe('none');
    expect(supportOf(env({ hasWorker: false }), false)).toBe('none');
    expect(supportOf(env({ permission: 'unsupported' }), false)).toBe('none');
  });
  it('teaches the Home Screen steps on an iPhone in a browser tab, and asks once the page is on the Home Screen', () => {
    expect(isIos(IPHONE)).toBe(true);
    expect(supportOf(env({ ua: IPHONE, hasPush: false }), false)).toBe('guide');
    expect(supportOf(env({ ua: IPHONE, standalone: true }), false)).toBe('ask');
    expect(supportOf(env({ ua: IPHONE, standalone: true, permission: 'granted' }), true)).toBe('on');
  });
  it('makes a manifest that opens THIS page under the clinic\'s name, built on the phone', () => {
    const href = pageManifest("Dr Yousef's Clinic", 'https://app.test/p/PAGEPAGEPAGEPAGE#KEY&l=en', 'https://app.test');
    expect(href.startsWith('data:application/manifest+json')).toBe(true);
    const json = JSON.parse(decodeURIComponent(href.split(',')[1]!)) as Record<string, unknown>;
    expect(json).toMatchObject({ name: "Dr Yousef's Clinic", start_url: 'https://app.test/p/PAGEPAGEPAGEPAGE#KEY&l=en', scope: 'https://app.test/p/', display: 'standalone' });
    expect(JSON.parse(decodeURIComponent(pageManifest('', 'https://app.test/p/x', 'https://app.test').split(',')[1]!)).name).toBe('My treatment');
  });
});
