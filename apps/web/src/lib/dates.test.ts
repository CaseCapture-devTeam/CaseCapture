import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_TIME_ZONE, wallToUtc } from '@casecapture/shared';
import { dateText, dateTimeText, timeText, toMs, userTimeZone } from './dates';

afterEach(() => vi.restoreAllMocks());

describe('userTimeZone', () => {
  it('is the zone of the device', () => {
    expect(userTimeZone()).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
  });
  it('falls back to Africa/Cairo when the device cannot tell', () => {
    vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(() => {
      throw new Error('no Intl');
    });
    expect(userTimeZone()).toBe(DEFAULT_TIME_ZONE);
  });
  it('falls back too when the device gives a zone name that does not exist', () => {
    const real = Intl.DateTimeFormat;
    vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(((...args: ConstructorParameters<typeof real>) => {
      if (args.length === 0) return { resolvedOptions: () => ({ timeZone: 'Mars/Olympus' }) } as Intl.DateTimeFormat;
      return new real(...args);
    }) as never);
    expect(userTimeZone()).toBe(DEFAULT_TIME_ZONE);
  });
});

describe('printing a moment', () => {
  const t = wallToUtc(2026, 10, 20, 0, 35, 0, 0, userTimeZone());
  it('prints a real moment on the dentist calendar', () => {
    expect(dateText(t, 'en-GB', { day: 'numeric', month: 'long', year: 'numeric' })).toBe('20 October 2026');
    expect(timeText(t, 'en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })).toBe('00:35');
    expect(dateTimeText(t, 'en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })).toMatch(/20 Oct.*00:35/);
  });
  it('prints NOTHING for 0, a tiny number, NaN, undefined, null, an empty or broken text', () => {
    for (const bad of [0, 1, 2, -5, Number.NaN, undefined, null, '', 'not a date', {}, [], new Date(Number.NaN), '1970-01-01T00:00:00Z']) {
      expect(dateText(bad, 'en-GB'), String(bad)).toBe('');
      expect(timeText(bad, 'en-GB'), String(bad)).toBe('');
      expect(dateTimeText(bad, 'en-GB'), String(bad)).toBe('');
    }
  });
  it('reads an ISO text and a Date too', () => {
    expect(dateText('2026-10-20T10:00:00Z', 'en-GB', { year: 'numeric' })).toBe('2026');
    expect(dateText(new Date(t), 'en-GB', { year: 'numeric' })).toBe('2026');
    expect(toMs('2026-10-20T10:00:00Z')).toBe(Date.UTC(2026, 9, 20, 10));
    expect(Number.isNaN(toMs(undefined))).toBe(true);
  });
});
