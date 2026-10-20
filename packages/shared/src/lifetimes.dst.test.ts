import { describe, expect, it } from 'vitest';
import { wallToUtc, zonedParts } from './dates.js';
import { PATIENT_PAGE_DAYS, PATIENT_PAGE_TTL_SECONDS, patientPageEndsAt, patientPageStopsAt } from './patientPage.js';
import { SHARE_IDLE_DAYS, SHARE_TTL_SECONDS, shareDiesAt, shareStopsAt } from './share.js';
import { TEAM_CASE_DAYS, TEAM_INVITE_DAYS, teamCaseEndsAt, teamCaseStopsAt, teamInviteEndsAt } from './teamCase.js';

/**
 * The rule behind the October bug: every "works until" the dentist reads is N CALENDAR days later at the same clock time in their own zone, and the SERVER'S own
 * rule is never earlier than that date, whatever the zone and whatever the clocks did in between.
 */
const ZONES = ['Africa/Cairo', 'Asia/Riyadh', 'Europe/London', 'America/New_York', 'Pacific/Auckland', 'Asia/Kolkata', 'Pacific/Honolulu', 'Australia/Lord_Howe'];
const wall = (ms: number, tz: string): string => {
  const p = zonedParts(ms, tz);
  const z = (n: number) => String(n).padStart(2, '0');
  return `${p.year}-${z(p.month)}-${z(p.day)} ${z(p.hour)}:${z(p.minute)}`;
};
/** Many moments through the year, including the minutes around midnight and the days around every clock change of 2026-2027. */
const moments = (tz: string): number[] => {
  const out: number[] = [];
  for (let day = 0; day < 540; day += 3) {
    for (const [h, m] of [[0, 5], [0, 35], [12, 0], [23, 55]] as const) out.push(wallToUtc(2026, 6, 1 + day, h, m, 0, 0, tz));
  }
  return out.filter(Number.isFinite);
};

describe('the 90-day patient page', () => {
  it('THE BUG: updated 20 Oct 2026 00:35 (Cairo) works until 18 Jan 2027 00:35, and the server keeps it alive at least until then', () => {
    const updated = wallToUtc(2026, 10, 20, 0, 35, 0, 0, 'Africa/Cairo');
    expect(wall(patientPageEndsAt(updated, 'Africa/Cairo'), 'Africa/Cairo')).toBe('2027-01-18 00:35');
    expect(patientPageStopsAt(updated)).toBeGreaterThanOrEqual(patientPageEndsAt(updated, 'Africa/Cairo'));
    expect(patientPageStopsAt(updated)).toBeGreaterThanOrEqual(patientPageEndsAt(updated, 'Pacific/Auckland'));
    // the old maths
    expect(wall(updated + PATIENT_PAGE_DAYS * 86_400_000, 'Africa/Cairo')).toBe('2027-01-17 23:35');
  });
  it.each(ZONES)('%s: the shown end is never after the real end, for every moment of the year', (tz) => {
    for (const t of moments(tz)) {
      expect(patientPageEndsAt(t, tz), `${wall(t, tz)}`).toBeLessThanOrEqual(patientPageStopsAt(t));
    }
  });
  it('the bytes outlive the page', () => {
    expect(PATIENT_PAGE_TTL_SECONDS).toBeGreaterThan((PATIENT_PAGE_DAYS + 1) * 86400);
  });
});

describe('the 7-day share link', () => {
  it.each(ZONES)('%s: the shown end is never after the real end', (tz) => {
    for (const t of moments(tz)) {
      expect(shareDiesAt({ createdAt: t, lastOpenedAt: null }, tz)).toBeLessThanOrEqual(shareStopsAt({ createdAt: t, lastOpenedAt: null }));
      expect(shareDiesAt({ createdAt: 1, lastOpenedAt: t }, tz)).toBeLessThanOrEqual(shareStopsAt({ createdAt: 1, lastOpenedAt: t }));
    }
  });
  it('7 days after Sunday 25 Oct 2026 23:30 in London is Sunday 1 Nov 23:30, an hour later than 7 x 24 hours', () => {
    const t = wallToUtc(2026, 10, 25, 23, 30, 0, 0, 'Europe/London');
    expect(wall(shareDiesAt({ createdAt: t, lastOpenedAt: null }, 'Europe/London'), 'Europe/London')).toBe('2026-11-01 23:30');
  });
  it('the bytes outlive the link', () => {
    expect(SHARE_TTL_SECONDS).toBeGreaterThanOrEqual((SHARE_IDLE_DAYS + 2) * 86400);
  });
});

describe('the 180-day shared case and the 14-day invite', () => {
  it.each(ZONES)('%s: a case is never stopped before the date shown', (tz) => {
    for (const t of moments(tz)) expect(teamCaseEndsAt(t, tz)).toBeLessThanOrEqual(teamCaseStopsAt(t));
  });
  it('an invite sent 20 Oct 2026 00:35 in Cairo ends 3 Nov 00:35 on the wall, not 2 Nov 23:35', () => {
    const t = wallToUtc(2026, 10, 20, 0, 35, 0, 0, 'Africa/Cairo');
    expect(wall(teamInviteEndsAt(t, 'Africa/Cairo'), 'Africa/Cairo')).toBe('2026-11-03 00:35');
    expect(TEAM_INVITE_DAYS).toBe(14);
    expect(TEAM_CASE_DAYS).toBe(180);
  });
});
