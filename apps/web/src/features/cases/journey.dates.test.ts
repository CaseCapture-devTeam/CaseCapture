import { describe, expect, it } from 'vitest';
import { formatVisit } from '@/features/patientPage/content';
import { fromDateInput, toDateInput } from './journey';

/**
 * Date boxes (<input type="date">): the day the dentist picks is the day that is stored and the day that is shown again, whatever the zone of the device and
 * whatever the clocks did that day. Run this file with different TZ values (TZ=America/New_York, TZ=Asia/Riyadh, TZ=Pacific/Auckland): it must pass in all of them.
 */
const DAYS = ['2026-01-01', '2026-03-08', '2026-03-29', '2026-04-23', '2026-04-24', '2026-10-25', '2026-10-29', '2026-11-01', '2026-12-31', '2027-01-18', '2028-02-29'];

describe('the day typed in a date box comes back as the same day', () => {
  it.each(DAYS)('%s', (day) => {
    const ms = fromDateInput(day);
    expect(ms).not.toBeNull();
    expect(toDateInput(ms!)).toBe(day);
    // noon of that day: no zone can move it to another day
    expect(new Date(ms!).getHours()).toBe(12);
  });
  it('refuses what is not a date and shows nothing for a missing time', () => {
    for (const bad of ['', '2026-13-01', '2026-02-30', '26-01-01', 'soon']) expect(fromDateInput(bad)).toBeNull();
    for (const bad of [0, 1, Number.NaN]) expect(toDateInput(bad)).toBe('');
  });
});

describe('a next-visit date is printed as it was picked', () => {
  it.each(DAYS)('%s', (day) => {
    const text = formatVisit(day, 'en');
    expect(text).toBe(
      new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${day}T12:00:00Z`)),
    );
    expect(text).toContain(String(Number(day.slice(8, 10))));
  });
  it('is null for a date that does not exist', () => {
    expect(formatVisit('2026-02-30', 'en')).toBeNull();
  });
});
