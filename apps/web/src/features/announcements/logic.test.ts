// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { AnnouncementDto } from '@casecapture/shared';
import { ctaOf, keepLast, newestFirst, parseAnnouncements, pickBanner, pickPopup, pickText } from './logic';

const make = (id: string, over: Partial<AnnouncementDto> = {}): AnnouncementDto => ({
  id,
  display: 'banner',
  title: { en: `Title ${id}`, ar: `عنوان ${id}` },
  body: { en: 'Body', ar: 'نص' },
  cta: null,
  dismissible: true,
  gift: null,
  deliveredAt: 1000,
  ...over,
});

describe('text', () => {
  it('picks the reader\'s language and falls back to the other one when it is empty', () => {
    expect(pickText({ en: 'Hello', ar: 'مرحبا' }, 'en')).toBe('Hello');
    expect(pickText({ en: 'Hello', ar: 'مرحبا' }, 'ar')).toBe('مرحبا');
    expect(pickText({ en: 'Hello', ar: '' }, 'ar')).toBe('Hello');
    expect(pickText({ en: '', ar: 'مرحبا' }, 'en')).toBe('مرحبا');
  });
});

describe('which message to show', () => {
  it('banners: newest first, one at a time, never a dismissed one, never a pop-up', () => {
    const list = [make('old', { deliveredAt: 1 }), make('new', { deliveredAt: 5 }), make('pop', { display: 'popup', deliveredAt: 9 })];
    expect(newestFirst(list).map((a) => a.id)).toEqual(['pop', 'new', 'old']);
    expect(pickBanner(list, new Set())!.id).toBe('new');
    expect(pickBanner(list, new Set(['new']))!.id).toBe('old');
    expect(pickBanner(list, new Set(['new', 'old']))).toBeNull();
    expect(pickBanner([], new Set())).toBeNull();
  });

  it('pop-ups: the newest one never shown, not dismissed', () => {
    const list = [make('a', { display: 'popup', deliveredAt: 1 }), make('b', { display: 'popup', deliveredAt: 2 }), make('c', { deliveredAt: 3 })];
    expect(pickPopup(list, new Set(), new Set())!.id).toBe('b');
    expect(pickPopup(list, new Set(['b']), new Set())!.id).toBe('a');
    expect(pickPopup(list, new Set(['b']), new Set(['a']))).toBeNull();
  });

  it('ties keep a stable order', () => {
    expect(newestFirst([make('b'), make('a')]).map((a) => a.id)).toEqual(['a', 'b']);
  });
});

describe('the button of a message', () => {
  it('has none, or the owner\'s label in the reader\'s language, or the default wording', () => {
    expect(ctaOf(make('a'), 'en', { canInvite: true })).toBeNull();
    expect(ctaOf(make('a', { cta: { kind: 'recharge' } }), 'en', { canInvite: true })).toEqual({ kind: 'recharge', label: null, url: null });
    expect(ctaOf(make('a', { cta: { kind: 'plans', label: { en: 'See offers', ar: 'العروض' } } }), 'ar', { canInvite: true })).toEqual({ kind: 'plans', label: 'العروض', url: null });
  });

  it('opens only plain https links: javascript:, http:, data: and relative addresses give no button', () => {
    const link = (url: string) => make('a', { cta: { kind: 'link', url, label: { en: 'Open', ar: 'افتح' } } });
    expect(ctaOf(link('https://example.com/x'), 'en', { canInvite: true })).toEqual({ kind: 'link', label: 'Open', url: 'https://example.com/x' });
    for (const bad of ['javascript:alert(1)', 'http://example.com', 'data:text/html,hi', '/pricing', '//evil.com', 'https://u:p@evil.com', '']) {
      expect(ctaOf(link(bad), 'en', { canInvite: true }), bad).toBeNull();
    }
    expect(ctaOf(make('a', { cta: { kind: 'link' } }), 'en', { canInvite: true })).toBeNull();
  });

  it('"invite" only when the invite feature is on for this dentist', () => {
    const a = make('a', { cta: { kind: 'invite' } });
    expect(ctaOf(a, 'en', { canInvite: true })).toMatchObject({ kind: 'invite' });
    expect(ctaOf(a, 'en', { canInvite: false })).toBeNull();
  });
});

describe('what comes from storage or the server is checked', () => {
  it('keeps well-formed messages and drops everything else', () => {
    const good = make('ok');
    const parsed = parseAnnouncements([good, null, 5, 'x', { id: 1 }, { ...good, id: 'bad-display', display: 'toast' }, { ...good, id: 'no-body', body: undefined }, { ...good, id: 'no-time', deliveredAt: 'now' }]);
    expect(parsed.map((a) => a.id)).toEqual(['ok']);
    expect(parseAnnouncements('nope')).toEqual([]);
    expect(parseAnnouncements(undefined)).toEqual([]);
  });

  it('defaults a missing "dismissible" to true and clips nothing else', () => {
    const raw = { ...make('x'), dismissible: undefined };
    expect(parseAnnouncements([raw])[0]!.dismissible).toBe(true);
    expect(parseAnnouncements([{ ...make('x'), dismissible: false }])[0]!.dismissible).toBe(false);
  });

  it('drops CTAs with an unknown kind', () => {
    const parsed = parseAnnouncements([make('bad-cta', { cta: { kind: 'buy_now' as 'recharge' } }), make('good-cta', { cta: { kind: 'recharge' } })]);
    expect(parsed.map((a) => [a.id, a.cta?.kind ?? null])).toEqual([
      ['bad-cta', null],
      ['good-cta', 'recharge'],
    ]);
  });
});

describe('keepLast', () => {
  it('keeps the newest entries', () => {
    expect(keepLast([1, 2, 3, 4], 2)).toEqual([3, 4]);
    expect(keepLast([1], 2)).toEqual([1]);
  });
});
