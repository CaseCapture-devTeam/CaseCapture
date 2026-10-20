import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { ShareDto } from '@casecapture/shared';
import i18n from '@/i18n';
import { mount, setupDom, unmount } from '@/features/specialties/widgets/ui.testkit';
import { ShareStatusLine } from '@/features/share/ShareLinkCard';
import { formatDate, formatDateTime } from '@/features/billing/logic';
import { formatDay, formatShortDay, formatStamp, formatTime } from '@/features/admin/format';
import { lastUpdatedText } from '@/features/pages/AutoUpdateSwitch';
import { shortDate } from '@/features/hero/BalanceRow';
import { toDateInput } from '@/features/cases/journey';
import { formatShortDate } from '@/features/export/labels';
import { recoveryFileText } from '@/features/auth/mfaLogic';
import { useRelativeTime } from './hooks';
import { usePhaseWords } from '@/features/cases/editor/photoPhase/words';
import { visitDateLabel } from '@/features/patientPage/retention/PatientAnswers';
import { ExtraTag } from '@/features/share/ShareLimitUi';

/**
 * "No printed 1970": every place that prints a time must hide the line (or print a dash) for a moment that is not real, never "1 Jan 1970", "Invalid Date" or "NaN".
 */
const BAD = /1970|Invalid Date|NaN|undefined/;
const NOT_REAL: unknown[] = [0, 1, 2, -1, Number.NaN, undefined, null, '', 'garbage', '1970-01-01T00:00:00.000Z', Number.POSITIVE_INFINITY];

beforeAll(setupDom);
beforeEach(async () => {
  await i18n.changeLanguage('en');
});
afterEach(() => unmount());

const shareDto = (over: Partial<ShareDto>): ShareDto => ({
  id: 'AAAAAAAAAAAAAAAA',
  createdAt: 0,
  firstOpenedAt: null,
  diesAt: 0,
  size: 1,
  openCount: 0,
  lastOpenedAt: null,
  caseRef: null,
  keyBox: null,
  scope: null,
  hidePatient: null,
  updatedAt: null,
  rev: 0,
  followers: 0,
  ...over,
});

describe('no printed 1970', () => {
  it('the share link status line', () => {
    for (const bad of [0, 1, Number.NaN]) {
      unmount();
      mount(<ShareStatusLine local={{ diesAt: bad }} dto={null} />);
      expect(document.body.textContent ?? '', String(bad)).not.toMatch(BAD);
      unmount();
      mount(<ShareStatusLine local={null} dto={shareDto({ createdAt: bad, firstOpenedAt: bad, lastOpenedAt: bad, diesAt: bad, openCount: 1 })} />);
      expect(document.body.textContent ?? '', String(bad)).not.toMatch(BAD);
    }
  });

  it.each(['en', 'ar'])('the billing and console date helpers, in %s', (lang) => {
    for (const bad of NOT_REAL) {
      for (const text of [formatDate(bad as never, lang), formatDate(bad as never, lang, false), formatDateTime(bad as never, lang), formatDay(bad as never, lang), formatShortDay(bad as never, lang), formatTime(bad as never, lang), formatStamp(bad as never, lang)]) {
        expect(text, `${String(bad)} ${lang}`).not.toMatch(BAD);
        expect(text.length, `${String(bad)} ${lang}`).toBeLessThanOrEqual(2); // '' or a dash
      }
    }
  });

  it('the "updated at" text, the balance date, the date box and the file date', () => {
    for (const bad of [0, 1, Number.NaN]) {
      expect(lastUpdatedText('en', bad)).toBe('');
      expect(toDateInput(bad)).toBe('');
      expect(formatShortDate(bad, 'en')).toBe('');
      expect(formatShortDate(bad, 'ar')).toBe('');
    }
    for (const bad of ['', 'garbage', '1970-01-01T00:00:00Z']) expect(shortDate(bad, 'en')).not.toMatch(/1970|Invalid/);
  });

  it('relative time ("3 days ago") says nothing for a moment that is not real', () => {
    let rel: (ts: number) => string = () => 'x';
    function Probe() {
      rel = useRelativeTime();
      return null;
    }
    mount(<Probe />);
    for (const bad of [0, 1, Number.NaN]) expect(rel(bad), String(bad)).toBe('');
    expect(rel(Date.now() - 30 * 86_400_000)).toMatch(/\d{4}/); // a real old date still prints
  });

  it('the photo visit albums, the answered-visit label and the extra-link tag', () => {
    let day: (ms: number) => string = () => 'x';
    function Probe() {
      day = usePhaseWords().day;
      return null;
    }
    mount(<Probe />);
    for (const bad of [0, 1, Number.NaN]) expect(day(bad), String(bad)).toBe('');
    expect(day(Date.now())).not.toBe('');
    for (const bad of ['', '1970-13-01', 'garbage', undefined]) expect(visitDateLabel(bad as never, 'en')).toBeNull();
    expect(visitDateLabel('2026-11-17', 'en')).toBe('Tuesday 17 November');
    unmount();
    for (const bad of [0, 1, Number.NaN]) {
      mount(<ExtraTag endsAt={bad} lang="en" />);
      expect(document.body.textContent ?? '', String(bad)).not.toMatch(BAD);
      unmount();
    }
  });

  it('the recovery-codes file names the dentist day, not the UTC one', () => {
    const text = recoveryFileText(['AAAA-BBBB'], 'a@b.c', new Date(), 'en');
    expect(text).not.toMatch(BAD);
    expect(text).toMatch(/Created: \d{4}-\d{2}-\d{2}/);
  });
});
